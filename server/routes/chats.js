const express = require("express");
const { pool, toUser, toMessage, getChat } = require("../db");

const router = express.Router();

// Upsert the chat-list entry userId -> peerId
async function updateChatPartner(userId, peerId, lastMessage) {
  await pool.query(
    `INSERT INTO chat_partners (user_id, peer_id, last_message, timestamp)
     VALUES (?, ?, ?, NOW(3))
     ON DUPLICATE KEY UPDATE last_message = VALUES(last_message), timestamp = NOW(3)`,
    [userId, peerId, lastMessage]
  );
}

// Save a message and return it in frontend shape
// `online` = the receiver has a connected device, so it's delivered right away
async function saveMessage({ senderId, receiverId, message, fileUrl, productUrl }, online = false) {
  const chat = await getChat(senderId, receiverId, true);
  const [r] = await pool.query(
    `INSERT INTO messages (chat_id, sender_id, receiver_id, message, file_url, product_url, delivered)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [chat.id, senderId, receiverId, message || null, fileUrl || null, productUrl || null, online ? 1 : 0]
  );
  await pool.query("UPDATE chats SET updated_at = NOW() WHERE id = ?", [chat.id]);
  const [rows] = await pool.query("SELECT * FROM messages WHERE id = ?", [r.insertId]);
  const preview = message || (fileUrl ? "📎 File" : "");
  await updateChatPartner(senderId, receiverId, preview);
  await updateChatPartner(receiverId, senderId, preview);
  return toMessage(rows[0]);
}

// Possible stored forms of a number someone typed. If they left out the
// country code, use the searching user's own country code (e.g. +91).
async function phoneCandidates(input, callerUserId) {
  const raw = String(input || "").trim();
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2); // 00 91 ... -> 91 ...
  if (digits.length < 6 || digits.length > 15) return [];
  const out = new Set();
  if (raw.startsWith("+") || raw.startsWith("00")) {
    out.add("+" + digits);
    return [...out];
  }
  const national = digits.replace(/^0+/, ""); // 098765... -> 98765...
  let cc = "";
  if (callerUserId) {
    const [me] = await pool.query("SELECT phone_number FROM users WHERE user_id = ?", [callerUserId]);
    const myPhone = me.length ? me[0].phone_number || "" : "";
    // Country code = caller's number minus its last 10 digits (works for +91, +1, +44 ...)
    if (/^\+\d{11,15}$/.test(myPhone)) cc = myPhone.slice(1, myPhone.length - 10);
  }
  if (cc) out.add("+" + cc + national);
  out.add("+" + digits); // typed with country code but no "+"
  return [...out];
}

async function findUserByContact(contact, callerUserId) {
  if (contact.includes("@")) {
    const [rows] = await pool.query("SELECT * FROM users WHERE email = ?", [contact.toLowerCase()]);
    return { rows };
  }
  const candidates = await phoneCandidates(contact, callerUserId);
  if (!candidates.length) return { invalid: true, rows: [] };
  const [rows] = await pool.query("SELECT * FROM users WHERE phone_number IN (?)", [candidates]);
  // Prefer the caller's-country match when two forms both exist
  rows.sort((x, y) => candidates.indexOf(x.phone_number) - candidates.indexOf(y.phone_number));
  return { rows };
}

// Look up a registered user by phone number (for search)
router.get("/users/lookup", async (req, res) => {
  const { phone, userId } = req.query;
  try {
    const { rows, invalid } = await findUserByContact(String(phone || ""), userId);
    if (invalid) return res.status(400).json({ error: "Enter a valid phone number." });
    const found = rows.filter((r) => r.user_id !== userId).map(toUser);
    if (!found.length) return res.status(404).json({ error: "This number isn't on the app yet." });
    res.json({ users: found });
  } catch (err) {
    console.error("lookup error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
});

// Add a contact by phone number (email also accepted)
router.post("/chatlists/add-chatlist", async (req, res) => {
  const { userId, lastMessage } = req.body;
  const contact = String(req.body.contact || req.body.chatPartnerEmail || "").trim();
  if (!userId || !contact) {
    return res.status(400).json({ error: "userId and a phone number are required." });
  }
  try {
    const { rows, invalid } = await findUserByContact(contact, userId);
    if (invalid) return res.status(400).json({ error: "Enter a valid phone number." });
    if (!rows.length) return res.status(404).json({ error: "This number isn't on the app yet. Send them an invite link." });
    const peerId = rows[0].user_id;
    if (peerId === userId) return res.status(400).json({ error: "That's your own number." });
    await pool.query(
      `INSERT IGNORE INTO chat_partners (user_id, peer_id, last_message) VALUES (?, ?, ?)`,
      [userId, peerId, lastMessage || ""]
    );
    res.json({ success: true, user: toUser(rows[0]) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error." });
  }
});

router.get("/users/chatlists/chat-list/:userId", async (req, res) => {
  const { userId } = req.params;
  try {
    const [partners] = await pool.query(
      `SELECT cp.peer_id, cp.last_message, cp.timestamp, u.*,
        (SELECT COUNT(*) FROM messages m
          WHERE m.sender_id = cp.peer_id AND m.receiver_id = cp.user_id AND m.seen = 0) AS unseen
       FROM chat_partners cp
       LEFT JOIN users u ON u.user_id = cp.peer_id
       WHERE cp.user_id = ?
       ORDER BY cp.timestamp DESC`,
      [userId]
    );
    let totalUnseenCount = 0;
    const userDetails = partners.map((p) => {
      const count = Number(p.unseen) || 0;
      totalUnseenCount += count;
      return {
        chatPartner: { peerId: p.peer_id, lastMessage: p.last_message, timestamp: p.timestamp },
        userDetail: p.user_id ? toUser(p) : null,
        unseenMessagesCount: count,
      };
    });
    res.json({ userDetails, totalUnseenCount });
  } catch (err) {
    console.error("chat-list error:", err);
    res.status(500).json({ error: "An error occurred while fetching chat partners." });
  }
});

router.put("/users/chats/mark-seen/:chatId", async (req, res) => {
  try {
    const me = req.body.currentUserId;
    const [r] = await pool.query(
      "UPDATE messages SET seen = 1, delivered = 1 WHERE chat_id = ? AND receiver_id = ? AND seen = 0",
      [req.params.chatId, me]
    );
    // Turn the sender's ticks blue right away
    if (r.affectedRows) {
      const [c] = await pool.query("SELECT user_a, user_b FROM chats WHERE id = ?", [req.params.chatId]);
      const io = req.app.get("io");
      if (c.length && io) {
        const peer = c[0].user_a === me ? c[0].user_b : c[0].user_a;
        io.to(peer).emit("messagesSeen", { by: me });
      }
    }
    res.json({ message: "Messages marked as seen" });
  } catch (err) {
    res.status(500).json({ error: "An error occurred while marking messages as seen" });
  }
});

router.delete("/users/chats/delete-message/:messageId", async (req, res) => {
  const { messageId } = req.params;
  const { senderId } = req.query;
  if (!messageId || !senderId) {
    return res.status(400).json({ message: "Missing required parameters." });
  }
  try {
    const [r] = await pool.query(
      "DELETE FROM messages WHERE id = ? AND sender_id = ?",
      [messageId, senderId]
    );
    if (r.affectedRows) return res.json({ message: "Message deleted" });
    res.status(404).json({ message: "Message not found or already deleted." });
  } catch (err) {
    res.status(500).json({ message: "Error deleting message." });
  }
});

// "Delete chat" hides earlier messages for this user only
router.delete("/users/chats/delete-chat/:chatId", async (req, res) => {
  try {
    await pool.query(
      `INSERT INTO chat_deletions (chat_id, user_id, deleted_at) VALUES (?, ?, NOW(3))
       ON DUPLICATE KEY UPDATE deleted_at = NOW(3)`,
      [req.params.chatId, req.body.userId]
    );
    res.json({ message: "Chat deleted" });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete chat" });
  }
});

router.get("/users/chats/:userId/:peerId", async (req, res) => {
  const { userId, peerId } = req.params;
  try {
    const chat = await getChat(userId, peerId);
    if (!chat) return res.status(404).json({ message: "Chat not found" });
    const [del] = await pool.query(
      "SELECT deleted_at FROM chat_deletions WHERE chat_id = ? AND user_id = ?",
      [chat.id, userId]
    );
    const since = del.length ? del[0].deleted_at : new Date(0);
    const [rows] = await pool.query(
      "SELECT * FROM messages WHERE chat_id = ? AND timestamp > ? ORDER BY timestamp ASC, id ASC",
      [chat.id, since]
    );
    res.json({
      messages: rows.map(toMessage),
      chat: { _id: chat.id, participants: [chat.user_a, chat.user_b], updatedAt: chat.updated_at },
    });
  } catch (err) {
    res.status(500).json({ message: "Server error" });
  }
});

module.exports = { router, saveMessage };
