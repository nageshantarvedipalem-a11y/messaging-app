const express = require("express");
const { pool } = require("../db");

const router = express.Router();

router.post("/callhistories/call-logs", async (req, res) => {
  const { callerId, receiverId, callType } = req.body;
  try {
    const [users] = await pool.query(
      "SELECT user_id, name, profile FROM users WHERE user_id IN (?, ?)",
      [callerId, receiverId]
    );
    const caller = users.find((u) => u.user_id === callerId);
    const receiver = users.find((u) => u.user_id === receiverId);
    if (!caller || !receiver) {
      return res.status(404).json({ error: "Caller or receiver not found" });
    }
    const [r] = await pool.query(
      `INSERT INTO call_logs (caller_id, caller_name, caller_profile,
        receiver_id, receiver_name, receiver_profile, call_type)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [caller.user_id, caller.name, caller.profile, receiver.user_id, receiver.name, receiver.profile, callType]
    );
    res.status(201).json({ message: "Call record created", call: { _id: r.insertId } });
  } catch (err) {
    console.error("Error creating call record:", err);
    res.status(500).json({ error: "Failed to create call record" });
  }
});

router.patch("/update-call-logs", async (req, res) => {
  const { id, status, endedAt } = req.body;
  if (!["missed", "completed"].includes(status)) {
    return res.status(400).json({ error: 'Invalid status. Only "missed" or "completed" are allowed.' });
  }
  try {
    const [r] = await pool.query(
      "UPDATE call_logs SET status = ?, ended_at = COALESCE(?, ended_at) WHERE id = ?",
      [status, endedAt ? new Date(endedAt) : null, id]
    );
    if (!r.affectedRows) return res.status(404).json({ error: "Call record not found" });
    res.json({ message: "Call record updated" });
  } catch (err) {
    res.status(500).json({ error: "Failed to update call record" });
  }
});

router.get("/fetch-call-logs", async (req, res) => {
  const { userId } = req.query;
  if (!userId) return res.status(400).json({ error: "userId is required" });
  try {
    const [rows] = await pool.query(
      `SELECT * FROM call_logs
       WHERE (receiver_id = ? AND status = 'missed' AND receiver_deleted = 0)
          OR (caller_id = ? AND caller_deleted = 0)
       ORDER BY started_at DESC`,
      [userId, userId]
    );
    res.json(
      rows.map((c) => {
        const outgoing = c.caller_id === userId;
        return {
          _id: c.id,
          recipient: outgoing
            ? { userId: c.receiver_id, name: c.receiver_name, profile: c.receiver_profile }
            : { userId: c.caller_id, name: c.caller_name, profile: c.caller_profile },
          status: c.status,
          callDirection: outgoing ? "outgoing" : "incoming",
          startedAt: c.started_at,
          endedAt: c.ended_at,
          callType: c.call_type,
        };
      })
    );
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/delete-call-logs/delete/:callId", async (req, res) => {
  const { userId } = req.body;
  const { callId } = req.params;
  try {
    await pool.query(
      `UPDATE call_logs SET
        caller_deleted = IF(caller_id = ?, 1, caller_deleted),
        receiver_deleted = IF(receiver_id = ?, 1, receiver_deleted)
       WHERE id = ?`,
      [userId, userId, callId]
    );
    await pool.query("DELETE FROM call_logs WHERE id = ? AND caller_deleted = 1 AND receiver_deleted = 1", [callId]);
    res.json({ success: true, message: "Call log deleted successfully" });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.delete("/delete-call-logs/delete-all", async (req, res) => {
  const { userId } = req.body;
  try {
    await pool.query(
      `UPDATE call_logs SET
        caller_deleted = IF(caller_id = ?, 1, caller_deleted),
        receiver_deleted = IF(receiver_id = ?, 1, receiver_deleted)
       WHERE caller_id = ? OR receiver_id = ?`,
      [userId, userId, userId, userId]
    );
    await pool.query("DELETE FROM call_logs WHERE caller_deleted = 1 AND receiver_deleted = 1");
    res.json({ success: true, message: "All call logs deleted successfully" });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
