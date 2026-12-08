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
  const a = (await (await post("/users/auth/join", { name: "CI Alice", email: "alice@ci.test" })).json()).userData;
  const b = (await (await post("/users/auth/join", { name: "CI Bob", email: "bob@ci.test" })).json()).userData;
  assert(a && b && a.userId !== b.userId, "join creates users");

  const again = (await (await post("/users/auth/join", { name: "x", email: "ALICE@ci.test" })).json()).userData;
  assert.strictEqual(again.userId, a.userId, "re-join returns same user");

  assert((await (await post("/chatlists/add-chatlist", { userId: a.userId, chatPartnerEmail: "bob@ci.test" })).json()).success);
  const list = await (await fetch(`${B}/users/chatlists/chat-list/${a.userId}`)).json();
  assert.strictEqual(list.userDetails[0].userDetail.userId, b.userId, "contact appears in chat list");

  const call = await (await post("/call/callhistories/call-logs", { callerId: a.userId, receiverId: b.userId, callType: "audio" })).json();
  assert(call.call && call.call._id, "call log created");
  const logs = await (await fetch(`${B}/call/fetch-call-logs?userId=${a.userId}`)).json();
  assert.strictEqual(logs.length, 1, "call log listed");

  await post(`/users/auth/block-user/${a.userId}`, { blockedUserId: b.userId });
  const bl = await (await fetch(`${B}/users/auth/blocked-users/${a.userId}`)).json();
  assert.deepStrictEqual(bl.blockedUsers, [b.userId], "block works");

  console.log("Smoke test passed");
  process.exit(0);
})().catch((e) => { console.error("Smoke test failed:", e.message); process.exit(1); });
