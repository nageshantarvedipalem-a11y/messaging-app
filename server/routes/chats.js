const express = require("express");
const { pool, toUser, toMessage, getChat } = require("../db");
const { normalizePhone } = require("./users");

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
async function saveMessage({ senderId, receiverId, message, fileUrl, productUrl }) {
  const chat = await getChat(senderId, receiverId, true);
  const [r] = await pool.query(
    `INSERT INTO messages (chat_id, sender_id, receiver_id, message, file_url, product_url)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [chat.id, senderId, receiverId, message || null, fileUrl || null, productUrl || null]
  );
  await pool.query("UPDATE chats SET updated_at = NOW() WHERE id = ?", [chat.id]);
  const [rows] = await pool.query("SELECT * FROM messages WHERE id = ?", [r.insertId]);
  const preview = message || (fileUrl ? "📎 File" : "");
  await updateChatPartner(senderId, receiverId, preview);
  await updateChatPartner(receiverId, senderId, preview);
  return toMessage(rows[0]);
}

// Add a contact by phone number (email also accepted)
router.post("/chatlists/add-chatlist", async (req, res) => {
  const { userId, lastMessage } = req.body;
  const contact = String(req.body.contact || req.body.chatPartnerEmail || "").trim();
  if (!userId || !contact) {
    return res.status(400).json({ error: "userId and a phone number are required." });
  }
  try {
    let rows;
    if (contact.includes("@")) {
      [rows] = await pool.query("SELECT * FROM users WHERE email = ?", [contact.toLowerCase()]);
    } else {
      const phone = normalizePhone(contact);
      if (!phone) return res.status(400).json({ error: "Enter a valid phone number with country code." });
      [rows] = await pool.query("SELECT * FROM users WHERE phone_number = ?", [phone]);
    }
    if (!rows.length) return res.status(404).json({ error: "No user with that number yet. Send them an invite link." });
    const peerId = rows[0].user_id;
    if (peerId === userId) return res.status(400).json({ error: "That's your own number." });
    await pool.query(
      `INSERT IGNORE INTO chat_partners (user_id, peer_id, last_message) VALUES (?, ?, ?)`,
      [userId, peerId, lastMessage || ""]
    );
    res.json({ success: true });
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
    await pool.query(
      "UPDATE messages SET seen = 1 WHERE chat_id = ? AND receiver_id = ? AND seen = 0",
      [req.params.chatId, req.body.currentUserId]
    );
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
