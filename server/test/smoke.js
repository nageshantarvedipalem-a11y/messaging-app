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

  console.log("Smoke test passed");
  process.exit(0);
})().catch((e) => { console.error("Smoke test failed:", e.message); process.exit(1); });
