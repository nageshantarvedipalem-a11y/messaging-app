// Smoke test: run against a live server with an empty MySQL database.
// Usage: API_URL=http://localhost:5000 node test/smoke.js
const assert = require("assert");
const B = (process.env.API_URL || "http://localhost:5000").replace(/\/$/, "");
const J = { "Content-Type": "application/json" };
const post = (p, body) => fetch(B + p, { method: "POST", headers: J, body: JSON.stringify(body) });

(async () => {
  for (let i = 0; i < 30; i++) {
    try { if ((await fetch(B + "/health")).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  const login = async (phone, name) => {
    const r = await (await post("/users/auth/request-otp", { phone })).json();
    assert(r.otp && /^\d{6}$/.test(r.otp), "OTP shown in display mode");
    const bad = await post("/users/auth/verify-otp", { phone, otp: "000000", name });
    assert.strictEqual(bad.status, 400, "wrong OTP rejected");
    const v = await (await post("/users/auth/verify-otp", { phone, otp: r.otp, name })).json();
    assert(v.userData && v.userData.phoneNumber === phone, "verify-otp signs in");
    return v.userData;
  };
  const a = await login("+919000000001", "CI Alice");
  const b = await login("+919000000002", "CI Bob");
  assert(a.userId !== b.userId, "two users");

  const reuse = await post("/users/auth/verify-otp", { phone: "+919000000001", otp: "123456" });
  assert.strictEqual(reuse.status, 400, "OTP cannot be reused");

  assert((await (await post("/chatlists/add-chatlist", { userId: a.userId, contact: "+91 90000 00002" })).json()).success, "add contact by phone");
  const list = await (await fetch(`${B}/users/chatlists/chat-list/${a.userId}`)).json();
  assert.strictEqual(list.userDetails[0].userDetail.userId, b.userId, "contact appears in chat list");

  const call = await (await post("/call/callhistories/call-logs", { callerId: a.userId, receiverId: b.userId, callType: "audio" })).json();
  assert(call.call && call.call._id, "call log created");
  const logs = await (await fetch(`${B}/call/fetch-call-logs?userId=${a.userId}`)).json();
  assert.strictEqual(logs.length, 1, "call log listed");

  await post(`/users/auth/block-user/${a.userId}`, { blockedUserId: b.userId });
  const bl = await (await fetch(`${B}/users/auth/blocked-users/${a.userId}`)).json();
  assert.deepStrictEqual(bl.blockedUsers, [b.userId], "block works");

  // Groups
  const c = await login("+919000000003", "CI Carol");
  const g = await (await post("/groups/create", { userId: a.userId, name: "CI Team", memberIds: [b.userId] })).json();
  assert(g.group && g.group.members.length === 2, "group created with 2 members");
  const gid = g.group.groupId;
  const gl = await (await fetch(`${B}/groups/list/${b.userId}`)).json();
  assert.strictEqual(gl.groups[0].groupId, gid, "member sees the group");
  const denied = await post(`/groups/${gid}/members`, { userId: b.userId, memberIds: [c.userId] });
  assert.strictEqual(denied.status, 403, "only admins add members");
  await post(`/groups/${gid}/members`, { userId: a.userId, memberIds: [c.userId] });
  const gm = await (await fetch(`${B}/groups/${gid}/messages?userId=${c.userId}`)).json();
  assert(gm.messages.some((m) => m.kind === "system" && m.message.includes("added")), "new member sees the 'added' note");
  const outsider = await fetch(`${B}/groups/${gid}/messages?userId=nobody`);
  assert.strictEqual(outsider.status, 403, "non-members can't read");
  await fetch(`${B}/groups/${gid}/members/${a.userId}?userId=${a.userId}`, { method: "DELETE" });
  const info = await (await fetch(`${B}/groups/${gid}?userId=${b.userId}`)).json();
  assert(info.group.members.some((m) => m.role === "admin"), "an admin remains after the admin leaves");

  // Search by number without the country code uses the searcher's own (+91)
  const lk = await (await fetch(`${B}/users/lookup?phone=${encodeURIComponent("90000 00002")}&userId=${a.userId}`)).json();
  assert(lk.users && lk.users[0].userId === b.userId, "lookup without +91 finds the user");
  const lk0 = await (await fetch(`${B}/users/lookup?phone=${encodeURIComponent("09000000002")}&userId=${a.userId}`)).json();
  assert(lk0.users && lk0.users[0].userId === b.userId, "lookup with leading 0 finds the user");
  const miss = await fetch(`${B}/users/lookup?phone=9111111111&userId=${a.userId}`);
  assert.strictEqual(miss.status, 404, "unknown number -> 404");

  // WhatsApp-style ticks: sent -> delivered (when B connects) -> read (blue)
  const { io } = require("socket.io-client");
  const connect = (userId) =>
    new Promise((res, rej) => {
      const s = io(B, { transports: ["websocket"], reconnection: false });
      s.on("connect", () => {
        s.emit("joinChat", userId);
        setTimeout(() => res(s), 500);
      });
      s.on("connect_error", rej);
    });
  const waitFor = (sock, event, ms = 5000) =>
    new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error(`no ${event} event`)), ms);
      sock.once(event, (d) => { clearTimeout(t); res(d); });
    });
  const sa = await connect(a.userId);
  const mine = waitFor(sa, "messageReceived");
  sa.emit("privateMessage", { senderId: a.userId, receiverId: b.userId, message: "tick test" });
  const sent = await mine;
  assert(sent._id && sent.delivered === false && sent.seen === false, "B offline: single tick");
  const deliveredEvt = waitFor(sa, "messagesDelivered");
  const sb = await connect(b.userId);
  assert.strictEqual((await deliveredEvt).to, b.userId, "B came online: A told it's delivered");
  let conv = await (await fetch(`${B}/users/chats/${a.userId}/${b.userId}`)).json();
  assert(conv.messages[0].delivered && !conv.messages[0].seen, "stored as delivered");
  const live = waitFor(sa, "messageReceived");
  sa.emit("privateMessage", { senderId: a.userId, receiverId: b.userId, message: "while online" });
  assert.strictEqual((await live).delivered, true, "B online: delivered straight away");
  const seenEvt = waitFor(sa, "messagesSeen");
  await fetch(`${B}/users/chats/mark-seen/${conv.chat._id}`, {
    method: "PUT", headers: J, body: JSON.stringify({ currentUserId: b.userId }),
  });
  assert.strictEqual((await seenEvt).by, b.userId, "A told B read it");
  conv = await (await fetch(`${B}/users/chats/${a.userId}/${b.userId}`)).json();
  assert(conv.messages.every((m) => m.seen), "stored as read");
  const keyEvt = waitFor(sb, "keyPublished");

  // E2E public keys: store public key, refuse private key material
  const jwk = JSON.stringify({ kty: "EC", crv: "P-256", x: "x", y: "y" });
  assert((await (await post("/users/auth/keys", { userId: a.userId, keyId: "testkey0001", publicKey: jwk })).json()).success, "public key stored");
  const cur = await (await fetch(`${B}/users/keys/current/${a.userId}`)).json();
  assert.strictEqual(cur.keyId, "testkey0001", "current key returned");
  assert.strictEqual((await keyEvt).userId, a.userId, "new key announced so queued messages can send");
  // Group calls: rooms of up to 4, join tells the others, leave too
  const ack = (sock, ev, data) => new Promise((res) => sock.emit(ev, data, res));
  const room = `call_test_${Date.now()}`;
  const j1 = await ack(sa, "call-room-join", { roomId: room, userId: a.userId, peerId: "pa", name: "A" });
  assert(j1.others.length === 0, "first in the room");
  const joinedEvt = waitFor(sa, "call-room-joined");
  const j2 = await ack(sb, "call-room-join", { roomId: room, userId: b.userId, peerId: "pb", name: "B" });
  assert(j2.others.length === 1 && j2.others[0].peerId === "pa", "second sees the first's peer id");
  assert.strictEqual((await joinedEvt).size, 2, "first told someone joined");
  // Ringing someone who's already in the call is refused
  assert((await ack(sa, "call-room-add", { roomId: room, from: a.userId, to: b.userId })).error, "can't add someone already in");
  for (let i = 0; i < 2; i++)
    await ack(sa, "call-room-join", { roomId: room, userId: `filler${i}`, peerId: `pf${i}` });
  assert((await ack(sa, "call-room-join", { roomId: room, userId: "fifth", peerId: "p5" })).error, "room is capped at 4");
  sa.emit("call-room-leave", { roomId: room, userId: "filler1" });
  const leftEvt = waitFor(sb, "call-room-left");
  sa.emit("call-room-leave", { roomId: room, userId: a.userId });
  assert.strictEqual((await leftEvt).userId, "filler1", "others told when someone leaves");

  sa.close();
  sb.close();
  const priv = await post("/users/auth/keys", { userId: a.userId, keyId: "testkey0002", publicKey: JSON.stringify({ kty: "EC", crv: "P-256", d: "secret" }) });
  assert.strictEqual(priv.status, 400, "private key rejected");
  const ice = await (await fetch(`${B}/ice-servers`)).json();
  assert(Array.isArray(ice.iceServers) && ice.iceServers.length, "ice servers listed");

  console.log("Smoke test passed");
  process.exit(0);
})().catch((e) => { console.error("Smoke test failed:", e.message); process.exit(1); });
