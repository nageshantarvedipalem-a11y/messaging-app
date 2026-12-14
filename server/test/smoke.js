// Smoke test: run against a live server with empty MySQL and Cassandra databases.
// Usage: API_URL=http://localhost:5000 node test/smoke.js
const assert = require("assert");
const B = (process.env.API_URL || "http://localhost:5000").replace(/\/$/, "");
const J = { "Content-Type": "application/json" };
const post = (p, body) => fetch(B + p, { method: "POST", headers: J, body: JSON.stringify(body) });

// Name the step we're on, so a hang reports where it stopped
let stage = "start";
const step = (name) => { stage = name; console.log("..", name); };
setTimeout(() => { console.error(`Smoke test timed out at: ${stage}`); process.exit(1); }, 4 * 60 * 1000);

(async () => {
  step("waiting for MySQL + Cassandra")
  // Wait until both MySQL and Cassandra have their tables
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(B + "/health/db")).ok) break; } catch {}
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
  step("login");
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

  step("groups");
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

  // 1:1 messages over the socket, stored in Cassandra
  const { io } = require("socket.io-client");
  const connect = (userId) =>
    new Promise((res) => {
      const s = io(B, { transports: ["websocket"] });
      s.on("connect", () => {
        s.emit("joinChat", userId);
        setTimeout(() => res(s), 500); // let the server put us in our room
      });
    });
  step("socket connect");
  const sa = await connect(a.userId);
  const sb = await connect(b.userId);
  step("1:1 message over socket");
  const got = new Promise((res) => sb.once("messageReceived", res));
  sa.emit("privateMessage", { senderId: a.userId, receiverId: b.userId, message: "hello from cassandra" });
  const msg = await got;
  assert(msg._id && msg.message === "hello from cassandra", "message delivered live");
  step("chat list + history");
  const bList = await (await fetch(`${B}/users/chatlists/chat-list/${b.userId}`)).json();
  assert.strictEqual(bList.totalUnseenCount, 1, "receiver has 1 unread");
  assert.strictEqual(bList.userDetails[0].chatPartner.lastMessage, "hello from cassandra", "chat list preview");
  let conv = await (await fetch(`${B}/users/chats/${b.userId}/${a.userId}`)).json();
  assert.strictEqual(conv.messages.length, 1, "history loads from Cassandra");
  assert.strictEqual(conv.messages[0].seen, false, "not seen yet");
  await fetch(`${B}/users/chats/mark-seen/${conv.chat._id}`, {
    method: "PUT", headers: J, body: JSON.stringify({ currentUserId: b.userId }),
  });
  conv = await (await fetch(`${B}/users/chats/${a.userId}/${b.userId}`)).json();
  assert.strictEqual(conv.messages[0].seen, true, "sender sees the blue tick");
  const bList2 = await (await fetch(`${B}/users/chatlists/chat-list/${b.userId}`)).json();
  assert.strictEqual(bList2.totalUnseenCount, 0, "unread cleared");
  const notMine = await fetch(`${B}/users/chats/delete-message/${msg._id}?senderId=${b.userId}`, { method: "DELETE" });
  assert.strictEqual(notMine.status, 404, "can't delete someone else's message");
  const delMsg = await fetch(`${B}/users/chats/delete-message/${msg._id}?senderId=${a.userId}`, { method: "DELETE" });
  assert.strictEqual(delMsg.status, 200, "sender deletes message");
  conv = await (await fetch(`${B}/users/chats/${a.userId}/${b.userId}`)).json();
  assert.strictEqual(conv.messages.length, 0, "deleted message is gone");

  step("group message over socket");
  const gReply = await new Promise((res) =>
    sb.emit("groupMessage", { groupId: gid, senderId: b.userId, message: "hi group" }, res)
  );
  assert(gReply.ok, "group message sent");
  const cGroups = await (await fetch(`${B}/groups/list/${c.userId}`)).json();
  assert.strictEqual(cGroups.groups[0].unseen, 1, "group unread for other member");
  const gm2 = await (await fetch(`${B}/groups/${gid}/messages?userId=${c.userId}`)).json();
  assert(gm2.messages.some((m) => m.message === "hi group" && m.senderName === "CI Bob"), "group message stored with sender name");
  sa.close();
  sb.close();

  step("call status + delete");
  await fetch(`${B}/call/update-call-logs`, {
    method: "PATCH", headers: J, body: JSON.stringify({ id: call.call._id, status: "completed" }),
  });
  const bLogs = await (await fetch(`${B}/call/fetch-call-logs?userId=${b.userId}`)).json();
  assert.strictEqual(bLogs.length, 0, "completed incoming call is hidden");
  await fetch(`${B}/call/delete-call-logs/delete/${call.call._id}`, {
    method: "DELETE", headers: J, body: JSON.stringify({ userId: a.userId }),
  });
  const aLogs = await (await fetch(`${B}/call/fetch-call-logs?userId=${a.userId}`)).json();
  assert.strictEqual(aLogs.length, 0, "caller deleted their call log");

  step("keys"); // store public key, refuse private key material
  const jwk = JSON.stringify({ kty: "EC", crv: "P-256", x: "x", y: "y" });
  assert((await (await post("/users/auth/keys", { userId: a.userId, keyId: "testkey0001", publicKey: jwk })).json()).success, "public key stored");
  const cur = await (await fetch(`${B}/users/keys/current/${a.userId}`)).json();
  assert.strictEqual(cur.keyId, "testkey0001", "current key returned");
  const priv = await post("/users/auth/keys", { userId: a.userId, keyId: "testkey0002", publicKey: JSON.stringify({ kty: "EC", crv: "P-256", d: "secret" }) });
  assert.strictEqual(priv.status, 400, "private key rejected");
  const ice = await (await fetch(`${B}/ice-servers`)).json();
  assert(Array.isArray(ice.iceServers) && ice.iceServers.length, "ice servers listed");

  console.log("Smoke test passed");
  process.exit(0);
})().catch((e) => { console.error("Smoke test failed:", e.message); process.exit(1); });
