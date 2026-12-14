const express = require("express");
const { pool, toUser, toMessage, getChat } = require("../db");
const { cql, batch, bucketOf, readConversation, TimeUuid } = require("../cassandra");

const router = express.Router();

// Save a message to Cassandra, refresh both users' chat lists, return it
async function saveMessage({ senderId, receiverId, message, fileUrl, productUrl }) {
  const chat = await getChat(senderId, receiverId, true);
  const id = TimeUuid.now();
  const now = id.getDate();
  const bucket = bucketOf(now);
  const preview = message || (fileUrl ? "📎 File" : "");
  const inbox = "UPDATE chats_by_user SET chat_id = ?, last_message = ?, updated_at = ? WHERE user_id = ? AND peer_id = ?";
  await batch([
    {
      query: `INSERT INTO messages (chat_id, bucket, message_id, sender_id, receiver_id, message, file_url, product_url)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [chat.id, bucket, id, senderId, receiverId, message || null, fileUrl || null, productUrl || null],
    },
    { query: "INSERT INTO chat_buckets (chat_id, bucket) VALUES (?, ?)", params: [chat.id, bucket] },
    { query: inbox, params: [chat.id, preview, now, senderId, receiverId] },
    { query: inbox, params: [chat.id, preview, now, receiverId, senderId] },
  ]);
  await pool.query("UPDATE chats SET updated_at = NOW() WHERE id = ?", [chat.id]);
  return toMessage(
    { message_id: id, sender_id: senderId, receiver_id: receiverId, message, file_url: fileUrl, product_url: productUrl },
    chat.id,
    false
  );
}

// When `userId` last read chat `chatId` (a Date), or epoch
async function lastRead(chatId, userId) {
  const r = await cql("SELECT last_read FROM chat_reads WHERE chat_id = ? AND user_id = ?", [chatId, userId]);
  return r.rows.length && r.rows[0].last_read ? r.rows[0].last_read.getDate() : new Date(0);
}

// Messages from peerId that userId hasn't read yet (capped at 999)
async function unreadCount(chatId, userId, peerId) {
  const rows = await readConversation({
    table: "messages",
    bucketTable: "chat_buckets",
    key: "chat_id",
    id: chatId,
    since: await lastRead(chatId, userId),
    limit: 999,
    columns: "sender_id",
  });
  return rows.filter((r) => r.sender_id === peerId).length;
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
    const chat = await getChat(userId, peerId, true);
    // Only add if not already in the list (keep its last message)
    const had = await cql("SELECT peer_id FROM chats_by_user WHERE user_id = ? AND peer_id = ?", [userId, peerId]);
    if (!had.rows.length) {
      await cql(
        "INSERT INTO chats_by_user (user_id, peer_id, chat_id, last_message, updated_at) VALUES (?, ?, ?, ?, ?)",
        [userId, peerId, chat.id, lastMessage || "", new Date()]
      );
    }
    res.json({ success: true, user: toUser(rows[0]) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error." });
  }
});

router.get("/users/chatlists/chat-list/:userId", async (req, res) => {
  const { userId } = req.params;
  try {
    const inbox = (await cql("SELECT * FROM chats_by_user WHERE user_id = ?", [userId])).rows;
    inbox.sort((x, y) => (y.updated_at || 0) - (x.updated_at || 0));
    const ids = inbox.map((p) => p.peer_id);
    const [users] = ids.length ? await pool.query("SELECT * FROM users WHERE user_id IN (?)", [ids]) : [[]];
    const byId = new Map(users.map((u) => [u.user_id, u]));
    const counts = await Promise.all(
      inbox.map((p) => (p.chat_id == null ? 0 : unreadCount(p.chat_id, userId, p.peer_id)))
    );
    let totalUnseenCount = 0;
    const userDetails = inbox.map((p, i) => {
      const count = counts[i];
      totalUnseenCount += count;
      const u = byId.get(p.peer_id);
      return {
        chatPartner: { peerId: p.peer_id, lastMessage: p.last_message, timestamp: p.updated_at },
        userDetail: u ? toUser(u) : null,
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
    await cql("UPDATE chat_reads SET last_read = ? WHERE chat_id = ? AND user_id = ?", [
      TimeUuid.now(),
      Number(req.params.chatId),
      req.body.currentUserId,
    ]);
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
    const [chatId, uuid] = String(messageId).split("_");
    let id;
    try {
      id = TimeUuid.fromString(uuid);
    } catch {
      return res.status(400).json({ message: "Bad message id." });
    }
    const key = [Number(chatId), bucketOf(id.getDate()), id];
    const found = await cql("SELECT sender_id FROM messages WHERE chat_id = ? AND bucket = ? AND message_id = ?", key);
    if (found.rows.length && found.rows[0].sender_id === senderId) {
      await cql("DELETE FROM messages WHERE chat_id = ? AND bucket = ? AND message_id = ?", key);
      return res.json({ message: "Message deleted" });
    }
    res.status(404).json({ message: "Message not found or already deleted." });
  } catch (err) {
    res.status(500).json({ message: "Error deleting message." });
  }
});

// "Delete chat" hides earlier messages for this user only
router.delete("/users/chats/delete-chat/:chatId", async (req, res) => {
  try {
    await pool.query(
      `INSERT INTO chat_deletions (chat_id, user_id, deleted_at) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE deleted_at = VALUES(deleted_at)`,
      [req.params.chatId, req.body.userId, new Date()]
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
    const rows = await readConversation({
      table: "messages",
      bucketTable: "chat_buckets",
      key: "chat_id",
      id: chat.id,
      since,
    });
    // A message is seen once the receiver's read marker passes it
    const peerRead = await lastRead(chat.id, peerId);
    const myRead = await lastRead(chat.id, userId);
    res.json({
      messages: rows.map((m) =>
        toMessage(m, chat.id, m.message_id.getDate() <= (m.receiver_id === userId ? myRead : peerRead))
      ),
      chat: { _id: chat.id, participants: [chat.user_a, chat.user_b], updatedAt: chat.updated_at },
    });
  } catch (err) {
    res.status(500).json({ message: "Server error" });
  }
});

module.exports = { router, saveMessage };
