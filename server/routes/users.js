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

// Join: no password. Returns the user for this email, creating it if new.
router.post("/join", async (req, res) => {
  const name = (req.body.name || "").trim();
  const email = (req.body.email || "").trim().toLowerCase();
  if (!name || !email) {
    return res.status(400).json({ msg: "Name and email are required" });
  }
  try {
    const [rows] = await pool.query("SELECT * FROM users WHERE email = ?", [email]);
    if (rows.length) {
      return res.json({ success: true, userData: toUser(rows[0]) });
    }
    const userId = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${randomString(8)}`;
    await pool.query(
      "INSERT INTO users (user_id, name, email) VALUES (?, ?, ?)",
      [userId, name, email]
    );
    const [created] = await pool.query("SELECT * FROM users WHERE user_id = ?", [userId]);
    res.status(201).json({ success: true, userData: toUser(created[0]) });
  } catch (err) {
    console.error("join error:", err);
    res.status(500).json({ msg: "Could not join" });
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

module.exports = router;
