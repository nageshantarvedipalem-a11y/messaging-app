// Group chats: create, list, members, messages.
// Messages are pushed over socket.io to each member's own user room.
const express = require("express");
const crypto = require("crypto");
const { pool, toUser } = require("../db");
const { cql, batch, bucketOf, readConversation, TimeUuid } = require("../cassandra");

const router = express.Router();
const MAX_MEMBERS = 256;

const newGroupId = () => `g_${crypto.randomBytes(8).toString("hex")}`;

function toGroupMessage(row, names) {
  return {
    _id: row.message_id.toString(),
    groupId: row.group_id,
    senderId: row.sender_id,
    senderName: names.get(row.sender_id) || "",
    message: row.message,
    fileUrl: row.file_url,
    kind: row.kind,
    timestamp: row.message_id.getDate(),
  };
}

// user_id -> name, for showing who sent each group message
async function namesFor(userIds) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return new Map();
  const [rows] = await pool.query("SELECT user_id, name FROM users WHERE user_id IN (?)", [ids]);
  return new Map(rows.map((r) => [r.user_id, r.name]));
}

async function membership(groupId, userId) {
  const [rows] = await pool.query(
    "SELECT * FROM group_members WHERE group_id = ? AND user_id = ?",
    [groupId, userId]
  );
  return rows[0] || null;
}

async function memberIds(groupId) {
  const [rows] = await pool.query("SELECT user_id FROM group_members WHERE group_id = ?", [groupId]);
  return rows.map((r) => r.user_id);
}

async function userName(userId) {
  const [rows] = await pool.query("SELECT name FROM users WHERE user_id = ?", [userId]);
  return rows.length ? rows[0].name : "Someone";
}

// Save a message (text or system note), update the group preview, return it
async function saveGroupMessage({ groupId, senderId, message, fileUrl, kind = "text" }) {
  const id = TimeUuid.now();
  const bucket = bucketOf(id.getDate());
  await batch([
    {
      query: `INSERT INTO group_messages (group_id, bucket, message_id, sender_id, message, file_url, kind)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [groupId, bucket, id, senderId, message || null, fileUrl || null, kind],
    },
    { query: "INSERT INTO group_buckets (group_id, bucket) VALUES (?, ?)", params: [groupId, bucket] },
  ]);
  const row = { message_id: id, group_id: groupId, sender_id: senderId, message, file_url: fileUrl, kind };
  const msg = toGroupMessage(row, await namesFor([senderId]));
  let preview = message || (fileUrl ? "📎 File" : "");
  if (kind === "text") preview = `${msg.senderName}: ${preview}`;
  await pool.query("UPDATE chat_groups SET last_message = ?, last_at = ? WHERE group_id = ?", [
    preview,
    id.getDate(),
    groupId,
  ]);
  return msg;
}

// Send an event to every member's user room
async function emitToMembers(io, groupId, event, payload, extraUserIds = []) {
  if (!io) return;
  const ids = new Set([...(await memberIds(groupId)), ...extraUserIds]);
  for (const id of ids) io.to(id).emit(event, payload);
}

async function groupDetail(groupId) {
  const [g] = await pool.query("SELECT * FROM chat_groups WHERE group_id = ?", [groupId]);
  if (!g.length) return null;
  const [members] = await pool.query(
    `SELECT gm.role, gm.joined_at, u.* FROM group_members gm
     JOIN users u ON u.user_id = gm.user_id
     WHERE gm.group_id = ? ORDER BY gm.role = 'admin' DESC, u.name ASC`,
    [groupId]
  );
  const row = g[0];
  return {
    groupId: row.group_id,
    name: row.name,
    icon: row.icon,
    description: row.description,
    createdBy: row.created_by,
    createdAt: row.created_at,
    members: members.map((m) => ({ ...toUser(m), role: m.role })),
  };
}

// Create a group: creator becomes admin
router.post("/create", async (req, res) => {
  const { userId, icon } = req.body || {};
  const name = String(req.body.name || "").trim().slice(0, 100);
  const ids = [...new Set((req.body.memberIds || []).filter((id) => id && id !== userId))];
  if (!userId || !name) return res.status(400).json({ error: "Group name is required." });
  if (!ids.length) return res.status(400).json({ error: "Add at least one member." });
  if (ids.length + 1 > MAX_MEMBERS) return res.status(400).json({ error: `A group can have up to ${MAX_MEMBERS} members.` });
  try {
    const [found] = await pool.query("SELECT user_id FROM users WHERE user_id IN (?)", [[userId, ...ids]]);
    const valid = new Set(found.map((r) => r.user_id));
    if (!valid.has(userId)) return res.status(404).json({ error: "User not found." });
    const members = ids.filter((id) => valid.has(id));
    if (!members.length) return res.status(400).json({ error: "Add at least one member." });

    const groupId = newGroupId();
    await pool.query("INSERT INTO chat_groups (group_id, name, icon, created_by) VALUES (?, ?, ?, ?)", [
      groupId,
      name,
      icon || "",
      userId,
    ]);
    const now = new Date();
    await pool.query("INSERT INTO group_members (group_id, user_id, role, joined_at, last_read_at) VALUES ?", [
      [[groupId, userId, "admin", now, now], ...members.map((id) => [groupId, id, "member", now, now])],
    ]);
    const creator = await userName(userId);
    const note = await saveGroupMessage({ groupId, senderId: userId, message: `${creator} created group "${name}"`, kind: "system" });
    const io = req.app.get("io");
    await emitToMembers(io, groupId, "groupsUpdated", { groupId });
    await emitToMembers(io, groupId, "groupMessageReceived", note);
    res.status(201).json({ success: true, group: await groupDetail(groupId) });
  } catch (err) {
    console.error("create group error:", err);
    res.status(500).json({ error: "Could not create group." });
  }
});

// Groups for a user, newest activity first, with unread counts
router.get("/list/:userId", async (req, res) => {
  const { userId } = req.params;
  try {
    const [rows] = await pool.query(
      `SELECT g.*, gm.role, gm.last_read_at,
        (SELECT COUNT(*) FROM group_members x WHERE x.group_id = g.group_id) AS member_count
       FROM group_members gm JOIN chat_groups g ON g.group_id = gm.group_id
       WHERE gm.user_id = ? ORDER BY g.last_at DESC`,
      [userId]
    );
    // Unread = other people's text messages after my read marker (capped at 999)
    const unseenCounts = await Promise.all(
      rows.map(async (r) => {
        const msgs = await readConversation({
          table: "group_messages",
          bucketTable: "group_buckets",
          key: "group_id",
          id: r.group_id,
          since: r.last_read_at,
          limit: 999,
          columns: "sender_id, kind",
        });
        return msgs.filter((m) => m.sender_id !== userId && m.kind === "text").length;
      })
    );
    rows.forEach((r, i) => (r.unseen = unseenCounts[i]));
    let totalUnseen = 0;
    const groups = rows.map((r) => {
      const unseen = Number(r.unseen) || 0;
      totalUnseen += unseen;
      return {
        groupId: r.group_id,
        name: r.name,
        icon: r.icon,
        role: r.role,
        memberCount: Number(r.member_count) || 0,
        lastMessage: r.last_message || "",
        timestamp: r.last_at,
        unseen,
      };
    });
    res.json({ groups, totalUnseen });
  } catch (err) {
    console.error("group list error:", err);
    res.status(500).json({ error: "Could not load groups." });
  }
});

// Group info with members (members only)
router.get("/:groupId", async (req, res) => {
  try {
    const me = await membership(req.params.groupId, req.query.userId);
    if (!me) return res.status(403).json({ error: "You are not a member of this group." });
    res.json({ group: await groupDetail(req.params.groupId), role: me.role });
  } catch (err) {
    res.status(500).json({ error: "Could not load group." });
  }
});

// Messages since the member joined
router.get("/:groupId/messages", async (req, res) => {
  try {
    const me = await membership(req.params.groupId, req.query.userId);
    if (!me) return res.status(403).json({ error: "You are not a member of this group." });
    const rows = await readConversation({
      table: "group_messages",
      bucketTable: "group_buckets",
      key: "group_id",
      id: req.params.groupId,
      since: me.joined_at,
    });
    const names = await namesFor(rows.map((m) => m.sender_id));
    res.json({ messages: rows.map((m) => toGroupMessage(m, names)) });
  } catch (err) {
    res.status(500).json({ error: "Could not load messages." });
  }
});

router.post("/:groupId/read", async (req, res) => {
  try {
    await pool.query("UPDATE group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?", [
      new Date(),
      req.params.groupId,
      req.body.userId,
    ]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Could not mark as read." });
  }
});

// Rename / change icon / description (admins only)
router.patch("/:groupId", async (req, res) => {
  const { groupId } = req.params;
  const { userId } = req.body || {};
  try {
    const me = await membership(groupId, userId);
    if (!me || me.role !== "admin") return res.status(403).json({ error: "Only admins can edit the group." });
    const updates = {};
    if (typeof req.body.name === "string" && req.body.name.trim()) updates.name = req.body.name.trim().slice(0, 100);
    if (typeof req.body.icon === "string") updates.icon = req.body.icon;
    if (typeof req.body.description === "string") updates.description = req.body.description.slice(0, 500);
    if (!Object.keys(updates).length) return res.status(400).json({ error: "Nothing to update." });
    await pool.query("UPDATE chat_groups SET ? WHERE group_id = ?", [updates, groupId]);
    const io = req.app.get("io");
    if (updates.name) {
      const note = await saveGroupMessage({
        groupId,
        senderId: userId,
        message: `${await userName(userId)} changed the group name to "${updates.name}"`,
        kind: "system",
      });
      await emitToMembers(io, groupId, "groupMessageReceived", note);
    }
    await emitToMembers(io, groupId, "groupsUpdated", { groupId });
    res.json({ success: true, group: await groupDetail(groupId) });
  } catch (err) {
    res.status(500).json({ error: "Could not update group." });
  }
});

// Add members (admins only)
router.post("/:groupId/members", async (req, res) => {
  const { groupId } = req.params;
  const { userId } = req.body || {};
  const ids = [...new Set(req.body.memberIds || [])];
  try {
    const me = await membership(groupId, userId);
    if (!me || me.role !== "admin") return res.status(403).json({ error: "Only admins can add members." });
    if (!ids.length) return res.status(400).json({ error: "Choose someone to add." });
    const [users] = await pool.query(
      `SELECT user_id, name FROM users WHERE user_id IN (?)
       AND user_id NOT IN (SELECT user_id FROM group_members WHERE group_id = ?)`,
      [ids, groupId]
    );
    if (!users.length) return res.status(400).json({ error: "They are already in the group." });
    const count = (await memberIds(groupId)).length;
    if (count + users.length > MAX_MEMBERS) return res.status(400).json({ error: `A group can have up to ${MAX_MEMBERS} members.` });
    const now = new Date();
    await pool.query("INSERT INTO group_members (group_id, user_id, role, joined_at, last_read_at) VALUES ?", [
      users.map((u) => [groupId, u.user_id, "member", now, now]),
    ]);
    const note = await saveGroupMessage({
      groupId,
      senderId: userId,
      message: `${await userName(userId)} added ${users.map((u) => u.name).join(", ")}`,
      kind: "system",
    });
    const io = req.app.get("io");
    await emitToMembers(io, groupId, "groupMessageReceived", note);
    await emitToMembers(io, groupId, "groupsUpdated", { groupId });
    res.json({ success: true, group: await groupDetail(groupId) });
  } catch (err) {
    console.error("add members error:", err);
    res.status(500).json({ error: "Could not add members." });
  }
});

// Remove a member (admin) or leave (yourself)
router.delete("/:groupId/members/:memberId", async (req, res) => {
  const { groupId, memberId } = req.params;
  const userId = req.query.userId;
  try {
    const me = await membership(groupId, userId);
    if (!me) return res.status(403).json({ error: "You are not a member of this group." });
    const leaving = memberId === userId;
    if (!leaving && me.role !== "admin") return res.status(403).json({ error: "Only admins can remove members." });
    const target = await membership(groupId, memberId);
    if (!target) return res.status(404).json({ error: "Not a member." });

    await pool.query("DELETE FROM group_members WHERE group_id = ? AND user_id = ?", [groupId, memberId]);
    const io = req.app.get("io");
    const rest = await memberIds(groupId);
    if (!rest.length) {
      // Last person left: delete the group
      const buckets = await cql("SELECT bucket FROM group_buckets WHERE group_id = ?", [groupId]);
      for (const { bucket } of buckets.rows) {
        await cql("DELETE FROM group_messages WHERE group_id = ? AND bucket = ?", [groupId, bucket]);
      }
      await cql("DELETE FROM group_buckets WHERE group_id = ?", [groupId]);
      await pool.query("DELETE FROM chat_groups WHERE group_id = ?", [groupId]);
      if (io) io.to(memberId).emit("groupsUpdated", { groupId });
      return res.json({ success: true, deleted: true });
    }
    // Keep at least one admin
    if (target.role === "admin") {
      const [admins] = await pool.query("SELECT 1 FROM group_members WHERE group_id = ? AND role = 'admin'", [groupId]);
      if (!admins.length) {
        await pool.query(
          "UPDATE group_members SET role = 'admin' WHERE group_id = ? ORDER BY joined_at ASC LIMIT 1",
          [groupId]
        );
      }
    }
    const name = await userName(memberId);
    const note = await saveGroupMessage({
      groupId,
      senderId: userId,
      message: leaving ? `${name} left` : `${await userName(userId)} removed ${name}`,
      kind: "system",
    });
    await emitToMembers(io, groupId, "groupMessageReceived", note);
    await emitToMembers(io, groupId, "groupsUpdated", { groupId }, [memberId]);
    res.json({ success: true });
  } catch (err) {
    console.error("remove member error:", err);
    res.status(500).json({ error: "Could not remove member." });
  }
});

// Admins can make another member admin
router.post("/:groupId/admins/:memberId", async (req, res) => {
  const { groupId, memberId } = req.params;
  try {
    const me = await membership(groupId, req.body.userId);
    if (!me || me.role !== "admin") return res.status(403).json({ error: "Only admins can do that." });
    await pool.query("UPDATE group_members SET role = 'admin' WHERE group_id = ? AND user_id = ?", [groupId, memberId]);
    await emitToMembers(req.app.get("io"), groupId, "groupsUpdated", { groupId });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Could not update member." });
  }
});

module.exports = { router, saveGroupMessage, membership, emitToMembers };
