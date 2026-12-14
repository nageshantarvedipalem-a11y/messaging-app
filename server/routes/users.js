const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { pool, toUser } = require("../db");

const router = express.Router();
const publicUrl = () =>
  process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:5000";

const profileDir = path.join(__dirname, "../uploads/profiles");
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      fs.mkdirSync(profileDir, { recursive: true });
      cb(null, profileDir);
    },
    filename: (req, file, cb) =>
      cb(null, `${Date.now()}_profile${path.extname(file.originalname)}`),
  }),
});

const randomString = (len) => {
  const chars = "abcdefghijkmnstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
};

// ---- Phone login with OTP ----
// OTP_DISPLAY=true (default) returns the code in the API response so the app
// can show it on screen. Set OTP_DISPLAY=false once a real SMS/Firebase sender
// is connected.
const OTP_TTL_MIN = 5;
const OTP_MAX_ATTEMPTS = 5;
const showOtp = () => String(process.env.OTP_DISPLAY || "true").toLowerCase() !== "false";

// Keep "+" and digits only. Expect a country code, e.g. +919876543210
const normalizePhone = (p) => {
  const s = String(p || "").replace(/[^\d+]/g, "");
  const digits = s.replace(/\+/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  return "+" + digits;
};

router.post("/request-otp", async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  if (!phone) return res.status(400).json({ msg: "Enter a valid phone number with country code" });
  try {
    const [recent] = await pool.query(
      "SELECT created_at FROM otp_codes WHERE phone_number = ? AND created_at > NOW() - INTERVAL 30 SECOND",
      [phone]
    );
    if (recent.length) return res.status(429).json({ msg: "Please wait 30 seconds before asking for a new OTP" });

    const code = String(Math.floor(100000 + Math.random() * 900000));
    await pool.query(
      `REPLACE INTO otp_codes (phone_number, code, attempts, expires_at, created_at)
       VALUES (?, ?, 0, NOW() + INTERVAL ? MINUTE, NOW())`,
      [phone, code, OTP_TTL_MIN]
    );
    const [existing] = await pool.query("SELECT id FROM users WHERE phone_number = ?", [phone]);
    const body = { success: true, phone, isNewUser: !existing.length, expiresInMinutes: OTP_TTL_MIN };
    if (showOtp()) body.otp = code; // display mode, until SMS/Firebase is added
    res.json(body);
  } catch (err) {
    console.error("request-otp error:", err);
    res.status(500).json({ msg: "Could not send OTP" });
  }
});

router.post("/verify-otp", async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const otp = String(req.body.otp || "").trim();
  const name = String(req.body.name || "").trim();
  if (!phone || !otp) return res.status(400).json({ msg: "Phone and OTP are required" });
  try {
    const [rows] = await pool.query(
      "SELECT code, attempts, expires_at < NOW() AS expired FROM otp_codes WHERE phone_number = ?",
      [phone]
    );
    if (!rows.length) return res.status(400).json({ msg: "Request an OTP first" });
    const rec = rows[0];
    if (rec.expired) return res.status(400).json({ msg: "OTP expired, request a new one" });
    if (rec.attempts >= OTP_MAX_ATTEMPTS) return res.status(429).json({ msg: "Too many attempts, request a new OTP" });
    if (rec.code !== otp) {
      await pool.query("UPDATE otp_codes SET attempts = attempts + 1 WHERE phone_number = ?", [phone]);
      return res.status(400).json({ msg: "Incorrect OTP" });
    }
    await pool.query("DELETE FROM otp_codes WHERE phone_number = ?", [phone]);

    const [found] = await pool.query("SELECT * FROM users WHERE phone_number = ?", [phone]);
    if (found.length) return res.json({ success: true, userData: toUser(found[0]) });

    // New user: name is optional here; the app can ask for it on a profile step
    const displayName = name || phone;
    const userId = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "user"}_${randomString(8)}`;
    await pool.query("INSERT INTO users (user_id, name, phone_number) VALUES (?, ?, ?)", [userId, displayName, phone]);
    const [created] = await pool.query("SELECT * FROM users WHERE user_id = ?", [userId]);
    res.status(201).json({ success: true, isNewUser: true, userData: toUser(created[0]) });
  } catch (err) {
    console.error("verify-otp error:", err);
    res.status(500).json({ msg: "Could not verify OTP" });
  }
});

// ---- End-to-end encryption public keys ----
// Only public keys are stored. Private keys never leave the user's device.
router.post("/keys", async (req, res) => {
  const { userId, keyId, publicKey } = req.body || {};
  if (!userId || !/^[A-Za-z0-9_-]{8,32}$/.test(keyId || "") || !publicKey || publicKey.length > 2000) {
    return res.status(400).json({ msg: "Invalid key" });
  }
  try {
    const jwk = JSON.parse(publicKey);
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || jwk.d) return res.status(400).json({ msg: "Invalid key" });
    const [u] = await pool.query("SELECT id FROM users WHERE user_id = ?", [userId]);
    if (!u.length) return res.status(404).json({ msg: "User not found" });
    const [existing] = await pool.query("SELECT user_id FROM user_keys WHERE key_id = ?", [keyId]);
    if (existing.length && existing[0].user_id !== userId) return res.status(409).json({ msg: "Key id in use" });
    if (!existing.length) {
      await pool.query("INSERT INTO user_keys (key_id, user_id, public_key) VALUES (?, ?, ?)", [keyId, userId, publicKey]);
      // Senders holding queued messages for this user can send them now
      const io = req.app.get("io");
      if (io) io.emit("keyPublished", { userId });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ msg: "Invalid key" });
  }
});

router.patch("/update-user", upload.single("profileImage"), async (req, res) => {
  const { userId, name, email } = req.body;
  if (!userId) return res.status(404).json({ message: "UserId not found" });
  try {
    const [rows] = await pool.query("SELECT * FROM users WHERE user_id = ?", [userId]);
    if (!rows.length) return res.status(404).json({ message: "User not found" });
    const user = rows[0];

    const updates = {};
    if (name) updates.name = name;
    if (email) updates.email = email.trim().toLowerCase();
    if (req.file) {
      if (user.profile) {
        const old = path.join(profileDir, path.basename(user.profile));
        if (fs.existsSync(old)) fs.unlinkSync(old);
      }
      updates.profile = `${publicUrl()}/profiles/${req.file.filename}`;
    }
    if (Object.keys(updates).length) {
      await pool.query("UPDATE users SET ? WHERE user_id = ?", [updates, userId]);
    }
    const [fresh] = await pool.query("SELECT * FROM users WHERE user_id = ?", [userId]);
    res.json({ message: "User updated successfully", user: toUser(fresh[0]) });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(400).json({ message: "Email already in use" });
    }
    console.error("update-user error:", err);
    res.status(500).json({ message: "Error updating user" });
  }
});

// Toggle block / unblock
router.post("/block-user/:userId", async (req, res) => {
  const { userId } = req.params;
  const { blockedUserId } = req.body;
  try {
    const [r] = await pool.query(
      "DELETE FROM blocked_users WHERE user_id = ? AND blocked_user_id = ?",
      [userId, blockedUserId]
    );
    if (r.affectedRows) return res.json({ message: "User unblocked" });
    await pool.query(
      "INSERT INTO blocked_users (user_id, blocked_user_id) VALUES (?, ?)",
      [userId, blockedUserId]
    );
    res.json({ message: "User blocked" });
  } catch (err) {
    res.status(500).json({ message: "Error", error: err.message });
  }
});

router.get("/blocked-users/:userId", async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT blocked_user_id FROM blocked_users WHERE user_id = ?",
      [req.params.userId]
    );
    res.json({ blockedUsers: rows.map((r) => r.blocked_user_id) });
  } catch (err) {
    res.status(500).json({ message: "Error fetching blocked users." });
  }
});

// Public key lookups (mounted at /users/keys in server.js)
const keysRouter = express.Router();
keysRouter.get("/current/:userId", async (req, res) => {
  const [rows] = await pool.query(
    "SELECT key_id, public_key FROM user_keys WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
    [req.params.userId]
  );
  if (!rows.length) return res.status(404).json({ msg: "No key yet" });
  res.json({ keyId: rows[0].key_id, publicKey: rows[0].public_key });
});
keysRouter.get("/id/:keyId", async (req, res) => {
  const [rows] = await pool.query("SELECT user_id, public_key FROM user_keys WHERE key_id = ?", [req.params.keyId]);
  if (!rows.length) return res.status(404).json({ msg: "Unknown key" });
  res.json({ userId: rows[0].user_id, publicKey: rows[0].public_key });
});

module.exports = router;
module.exports.keysRouter = keysRouter;
module.exports.normalizePhone = normalizePhone;
