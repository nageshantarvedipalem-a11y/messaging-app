const express = require("express");
const { pool } = require("../db");
const { cql, batch, TimeUuid } = require("../cassandra");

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
    const id = TimeUuid.now();
    const now = id.getDate();
    const row = `INSERT INTO call_logs_by_user (user_id, call_id, direction, peer_id, peer_name, peer_profile,
                 call_type, status, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'missed', ?, ?)`;
    await batch([
      { query: "INSERT INTO calls (call_id, caller_id, receiver_id) VALUES (?, ?, ?)", params: [id, callerId, receiverId] },
      { query: row, params: [callerId, id, "outgoing", receiverId, receiver.name, receiver.profile, callType, now, now] },
      { query: row, params: [receiverId, id, "incoming", callerId, caller.name, caller.profile, callType, now, now] },
    ]);
    res.status(201).json({ message: "Call record created", call: { _id: id.toString() } });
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
    let callId;
    try {
      callId = TimeUuid.fromString(String(id));
    } catch {
      return res.status(404).json({ error: "Call record not found" });
    }
    const c = await cql("SELECT caller_id, receiver_id FROM calls WHERE call_id = ?", [callId]);
    if (!c.rows.length) return res.status(404).json({ error: "Call record not found" });
    const sets = endedAt ? "status = ?, ended_at = ?" : "status = ?";
    const params = endedAt ? [status, new Date(endedAt)] : [status];
    // Update only rows that still exist (a user may have deleted theirs)
    for (const userId of [c.rows[0].caller_id, c.rows[0].receiver_id]) {
      await cql(`UPDATE call_logs_by_user SET ${sets} WHERE user_id = ? AND call_id = ? IF EXISTS`, [
        ...params,
        userId,
        callId,
      ]);
    }
    res.json({ message: "Call record updated" });
  } catch (err) {
    res.status(500).json({ error: "Failed to update call record" });
  }
});

router.get("/fetch-call-logs", async (req, res) => {
  const { userId } = req.query;
  if (!userId) return res.status(400).json({ error: "userId is required" });
  try {
    const r = await cql("SELECT * FROM call_logs_by_user WHERE user_id = ?", [userId]);
    res.json(
      r.rows
        // Show all outgoing calls, and incoming ones only when missed
        .filter((c) => c.direction === "outgoing" || c.status === "missed")
        .map((c) => ({
          _id: c.call_id.toString(),
          recipient: { userId: c.peer_id, name: c.peer_name, profile: c.peer_profile },
          status: c.status,
          callDirection: c.direction,
          startedAt: c.started_at,
          endedAt: c.ended_at,
          callType: c.call_type,
        }))
    );
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/delete-call-logs/delete/:callId", async (req, res) => {
  const { userId } = req.body;
  const { callId } = req.params;
  try {
    // Each user has their own copy, so deleting it doesn't touch the other side
    await cql("DELETE FROM call_logs_by_user WHERE user_id = ? AND call_id = ?", [userId, TimeUuid.fromString(callId)]);
    res.json({ success: true, message: "Call log deleted successfully" });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.delete("/delete-call-logs/delete-all", async (req, res) => {
  const { userId } = req.body;
  try {
    await cql("DELETE FROM call_logs_by_user WHERE user_id = ?", [userId]);
    res.json({ success: true, message: "All call logs deleted successfully" });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
