const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const cors = require("cors");
const multer = require("multer");
const { Server } = require("socket.io");
require("dotenv").config();

const crypto = require("crypto");
const { initDb, pool, toUser } = require("./db");
const usersRouter = require("./routes/users");
const { router: chatsRouter, saveMessage } = require("./routes/chats");
const callsRouter = require("./routes/calls");
const groups = require("./routes/groups");

const PORT = process.env.PORT || 5000;
const publicUrl = () =>
  process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;

// CLIENT_URL can be a comma-separated list; "*" (default) allows any origin
const allowedOrigins = (process.env.CLIENT_URL || "*").split(",").map((s) => s.trim());
const corsOrigin = allowedOrigins.includes("*") ? "*" : allowedOrigins;

const app = express();
app.use(cors({ origin: corsOrigin }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const uploadsDir = path.join(__dirname, "uploads");
app.use("/chat", express.static(path.join(uploadsDir, "chat")));
app.use("/profiles", express.static(path.join(uploadsDir, "profiles")));

app.get("/", (req, res) => res.json({ status: "ok", app: "Messaging App API" }));
app.get("/health", (req, res) => res.json({ status: "ok" }));

app.use("/users/auth", usersRouter);
app.use("/users/keys", usersRouter.keysRouter);
app.use("/", chatsRouter);
app.use("/call", callsRouter);
app.use("/groups", groups.router);

// Chat file uploads
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const safeId = String(req.body.senderId || "unknown").replace(/[^a-zA-Z0-9_-]/g, "");
      const dir = path.join(uploadsDir, "chat", safeId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) =>
      cb(null, `${Date.now()}-${file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_")}`),
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
});

app.post("/upload-file", upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ message: "File upload failed" });
  const safeId = String(req.body.senderId || "unknown").replace(/[^a-zA-Z0-9_-]/g, "");
  const fileUrl = `${publicUrl()}/chat/${safeId}/${req.file.filename}`;
  res.json({ message: "File uploaded successfully", fileUrl });
});

// STUN/TURN for calls. Set TURN_URLS (comma-separated), TURN_USERNAME and
// TURN_CREDENTIAL on Render to relay calls across mobile networks.
app.get("/ice-servers", (req, res) => {
  const iceServers = [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  ];
  const turn = (process.env.TURN_URLS || "").split(",").map((u) => u.trim()).filter(Boolean);
  if (turn.length) {
    iceServers.push({
      urls: turn,
      username: process.env.TURN_USERNAME || "",
      credential: process.env.TURN_CREDENTIAL || "",
    });
  }
  res.json({ iceServers });
});

const server = http.createServer(app);

// Our own PeerJS signalling server for audio/video calls (client path: /peerjs)
// PeerJS's WebSocket server rejects every upgrade outside its own path, which
// broke socket.io's WebSocket transport. Give it a private server object and
// hand it only /peerjs upgrades; socket.io handles the rest.
const { ExpressPeerServer } = require("peer");
const peerHttp = http.createServer();
app.use("/peerjs", ExpressPeerServer(peerHttp, { path: "/", proxied: true }));
server.on("upgrade", (req, socket, head) => {
  if (req.url.startsWith("/peerjs")) peerHttp.emit("upgrade", req, socket, head);
});
const io = new Server(server, {
  cors: { origin: corsOrigin, methods: ["GET", "POST"] },
});
app.set("io", io);

// ---- Desktop login by QR code ----
// The desktop asks for a short-lived token and waits in a socket room.
// A phone that is already logged in scans the QR and approves the token,
// and the desktop receives that user's profile.
const LINK_TTL_MS = 2 * 60 * 1000;
const linkTokens = new Map(); // token -> { socketId, expires }

setInterval(() => {
  const now = Date.now();
  for (const [t, v] of linkTokens) if (v.expires < now) linkTokens.delete(t);
}, 30 * 1000).unref();

app.post("/users/auth/link-approve", async (req, res) => {
  const { token, userId, keyBundle } = req.body || {};
  const entry = token && linkTokens.get(token);
  if (!entry || entry.expires < Date.now()) {
    return res.status(400).json({ msg: "This QR code has expired. Refresh it on the computer." });
  }
  try {
    const [rows] = await pool.query("SELECT * FROM users WHERE user_id = ?", [userId]);
    if (!rows.length) return res.status(404).json({ msg: "Log in on your phone first." });
    linkTokens.delete(token);
    // keyBundle = the user's private key encrypted to the computer; the server can't read it
    io.to(entry.socketId).emit("link:approved", { userData: toUser(rows[0]), keyBundle: keyBundle || null });
    res.json({ success: true });
  } catch (err) {
    console.error("link-approve error:", err);
    res.status(500).json({ msg: "Could not link device" });
  }
});

const activeUsers = new Set();
const MAX_CALL_SIZE = 4;
const callRooms = new Map(); // roomId -> Map(userId -> { peerId, name, profile })

function leaveCallRoom(roomId, userId) {
  const room = callRooms.get(roomId);
  if (!room || !room.delete(userId)) return;
  for (const id of room.keys()) io.to(id).emit("call-room-left", { roomId, userId });
  if (!room.size) callRooms.delete(roomId);
}
const userSocketMap = new Map();
const activeCalls = new Map();

io.on("connection", (socket) => {
  socket.on("link:create", (_, reply) => {
    for (const [t, v] of linkTokens) if (v.socketId === socket.id) linkTokens.delete(t);
    const token = crypto.randomBytes(16).toString("hex");
    linkTokens.set(token, { socketId: socket.id, expires: Date.now() + LINK_TTL_MS });
    if (typeof reply === "function") reply({ token, expiresIn: LINK_TTL_MS });
  });

  socket.on("privateMessage", async (data) => {
    try {
      const room = io.sockets.adapter.rooms.get(data.receiverId);
      const saved = await saveMessage(data, !!(room && room.size));
      socket.emit("messageReceived", saved);
      socket.to(data.receiverId).emit("messageReceived", saved);
    } catch (err) {
      console.error("Error saving message:", err);
    }
  });

  // Group message: only members can post; delivered to every member's room
  socket.on("groupMessage", async (data, reply) => {
    const done = typeof reply === "function" ? reply : () => {};
    try {
      const { groupId, senderId } = data || {};
      if (!groupId || !senderId || (!data.message && !data.fileUrl)) return done({ error: "Empty message" });
      if (!(await groups.membership(groupId, senderId))) return done({ error: "You are not a member of this group." });
      const saved = await groups.saveGroupMessage({
        groupId,
        senderId,
        message: String(data.message || "").slice(0, 10000),
        fileUrl: data.fileUrl,
      });
      await groups.emitToMembers(io, groupId, "groupMessageReceived", saved);
      done({ ok: true, message: saved });
    } catch (err) {
      console.error("Error saving group message:", err);
      done({ error: "Could not send" });
    }
  });

  socket.on("sendNotification", ({ selectedChatUserId, name }) => {
    io.to(selectedChatUserId).emit("receiveNotification", name);
  });

  socket.on("blocked", ({ selectedChatUserId }) => {
    socket.to(selectedChatUserId).emit("notifyBlocked");
  });

  socket.on("activeUser", (userId) => {
    userSocketMap.set(socket.id, userId);
    activeUsers.add(userId);
    io.emit("updateActiveUsers", Array.from(activeUsers));
  });

  // A device came online: everything waiting for it is now delivered
  socket.on("joinChat", async (userId) => {
    if (!userId) return;
    socket.join(userId);
    try {
      const [rows] = await pool.query(
        "SELECT DISTINCT sender_id FROM messages WHERE receiver_id = ? AND delivered = 0",
        [userId]
      );
      if (!rows.length) return;
      await pool.query("UPDATE messages SET delivered = 1 WHERE receiver_id = ? AND delivered = 0", [userId]);
      for (const r of rows) io.to(r.sender_id).emit("messagesDelivered", { to: userId });
    } catch (err) {
      console.error("delivered update error:", err.message);
    }
  });

  socket.on("call-user", ({ from, to, name, profile, callType, rName, rProfile, roomId }) => {
    if (!from || !to) return;
    activeCalls.set(from, to);
    io.to(to).emit("call-invitation", { from, name, profile, callType, roomId });
    io.to(from).emit("recipientUser-details", { userId: to, name: rName, profile: rProfile, callType });
  });

  socket.on("call-rejected", ({ from }) => {
    io.to(from).emit("call-rejected", { message: "Call was rejected" });
    const me = userSocketMap.get(socket.id);
    if (me) socket.to(me).emit("call-answered-elsewhere");
  });
  socket.on("call-accepted", ({ from, peerId }) => {
    io.to(from).emit("call-accepted", { peerId });
    // stop ringing on this user's other devices
    const me = userSocketMap.get(socket.id);
    if (me) socket.to(me).emit("call-answered-elsewhere");
  });
  socket.on("video-status", ({ to, status }) => io.to(to).emit("video-status", { status }));
  socket.on("audio-status", ({ to, status }) => io.to(to).emit("audio-status", { status }));

  socket.on("call-ended", ({ from, to }) => {
    if (!from || !to) return;
    io.to(from).emit("call-ended", { from, to });
    io.to(to).emit("call-ended", { from, to });
    activeCalls.delete(from);
  });

  socket.on("call-not-answered", ({ to }) => {
    if (to) io.to(to).emit("call-not-answered", { message: "The call was not answered." });
  });

  // ---- Group calls: a room of up to 4 people, everyone connected to everyone ----
  socket.on("call-room-join", ({ roomId, userId, peerId, name, profile } = {}, reply) => {
    const done = typeof reply === "function" ? reply : () => {};
    if (!roomId || !userId || !peerId) return done({ error: "Missing call details" });
    let room = callRooms.get(roomId);
    if (!room) callRooms.set(roomId, (room = new Map()));
    if (!room.has(userId) && room.size >= MAX_CALL_SIZE) return done({ error: "This call is full." });
    const others = [...room.entries()].filter(([id]) => id !== userId).map(([id, v]) => ({ userId: id, ...v }));
    room.set(userId, { peerId, name: name || "", profile: profile || "" });
    socket.data.callRoom = { roomId, userId };
    for (const o of others) io.to(o.userId).emit("call-room-joined", { roomId, userId, name, profile, size: room.size });
    done({ others, size: room.size });
  });

  // Ring someone new into a call that's already going
  socket.on("call-room-add", ({ roomId, from, to, name, profile, callType } = {}, reply) => {
    const done = typeof reply === "function" ? reply : () => {};
    const room = callRooms.get(roomId);
    if (!room || !room.has(from)) return done({ error: "The call has ended." });
    if (room.has(to)) return done({ error: "Already in the call." });
    if (room.size >= MAX_CALL_SIZE) return done({ error: `A call can have up to ${MAX_CALL_SIZE} people.` });
    io.to(to).emit("call-invitation", { from, name, profile, callType, roomId, group: true });
    done({ ok: true });
  });

  socket.on("call-room-decline", ({ roomId, to, name } = {}) => {
    if (to) io.to(to).emit("call-room-declined", { roomId, name });
  });

  socket.on("call-room-leave", ({ roomId, userId } = {}) => {
    leaveCallRoom(roomId, userId);
    if (socket.data.callRoom && socket.data.callRoom.roomId === roomId) socket.data.callRoom = null;
  });

  socket.on("disconnect", () => {
    if (socket.data.callRoom) leaveCallRoom(socket.data.callRoom.roomId, socket.data.callRoom.userId);
    for (const [t, v] of linkTokens) if (v.socketId === socket.id) linkTokens.delete(t);
    const userId = userSocketMap.get(socket.id);
    if (!userId) return;
    userSocketMap.delete(socket.id);
    if (![...userSocketMap.values()].includes(userId)) activeUsers.delete(userId);
    io.emit("updateActiveUsers", Array.from(activeUsers));
    if (activeUsers.has(userId)) return; // still online on another device
    for (const [caller, recipient] of activeCalls.entries()) {
      if (caller === userId || recipient === userId) {
        io.to(caller).emit("call-ended", { from: userId, to: caller === userId ? recipient : caller });
        io.to(recipient).emit("call-ended", { from: userId, to: caller === userId ? recipient : caller });
        activeCalls.delete(caller);
      }
    }
  });
});

// Create tables; if the database isn't reachable yet, keep retrying
// so the tables appear as soon as access works (no restart needed).
let dbReady = false;
function setupDb(attempt = 1) {
  initDb()
    .then(() => {
      dbReady = true;
      console.log("MySQL connected, tables ready");
    })
    .catch((err) => {
      const wait = Math.min(60, attempt * 5);
      console.error(`MySQL connection error: ${err.message} (retrying in ${wait}s)`);
      setTimeout(() => setupDb(attempt + 1), wait * 1000).unref();
    });
}
setupDb();
app.get("/health/db", (req, res) => res.status(dbReady ? 200 : 503).json({ db: dbReady ? "ok" : "not ready" }));

server.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
