const mysql = require("mysql2/promise");

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  dateStrings: false,
  charset: "utf8mb4",
});

const schema = [
  `CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id VARCHAR(100) NOT NULL UNIQUE,
    name VARCHAR(150) NOT NULL,
    email VARCHAR(190) NULL UNIQUE,
    phone_number VARCHAR(20) NULL UNIQUE,
    profile VARCHAR(500) DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) CHARACTER SET utf8mb4`,
  `CREATE TABLE IF NOT EXISTS otp_codes (
    phone_number VARCHAR(20) PRIMARY KEY,
    code VARCHAR(6) NOT NULL,
    attempts INT DEFAULT 0,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  ) CHARACTER SET utf8mb4`,
  `CREATE TABLE IF NOT EXISTS user_keys (
    key_id VARCHAR(32) PRIMARY KEY,
    user_id VARCHAR(100) NOT NULL,
    public_key TEXT NOT NULL,
    created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
    INDEX (user_id, created_at)
  ) CHARACTER SET utf8mb4`,
  `CREATE TABLE IF NOT EXISTS blocked_users (
    user_id VARCHAR(100) NOT NULL,
    blocked_user_id VARCHAR(100) NOT NULL,
    PRIMARY KEY (user_id, blocked_user_id)
  ) CHARACTER SET utf8mb4`,
  `CREATE TABLE IF NOT EXISTS chats (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_a VARCHAR(100) NOT NULL,
    user_b VARCHAR(100) NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY pair (user_a, user_b)
  ) CHARACTER SET utf8mb4`,
  `CREATE TABLE IF NOT EXISTS chat_deletions (
    chat_id INT NOT NULL,
    user_id VARCHAR(100) NOT NULL,
    deleted_at DATETIME(3) NOT NULL,
    PRIMARY KEY (chat_id, user_id)
  ) CHARACTER SET utf8mb4`,
  `CREATE TABLE IF NOT EXISTS messages (
    id INT AUTO_INCREMENT PRIMARY KEY,
    chat_id INT NOT NULL,
    sender_id VARCHAR(100) NOT NULL,
    receiver_id VARCHAR(100) NOT NULL,
    message TEXT NULL,
    file_url VARCHAR(500) NULL,
    product_url VARCHAR(500) NULL,
    seen TINYINT(1) DEFAULT 0,
    delivered TINYINT(1) DEFAULT 0,
    timestamp DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
    INDEX (chat_id),
    INDEX (receiver_id, seen)
  ) CHARACTER SET utf8mb4`,
  `CREATE TABLE IF NOT EXISTS chat_partners (
    user_id VARCHAR(100) NOT NULL,
    peer_id VARCHAR(100) NOT NULL,
    last_message TEXT NULL,
    timestamp DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (user_id, peer_id)
  ) CHARACTER SET utf8mb4`,
  `CREATE TABLE IF NOT EXISTS call_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    caller_id VARCHAR(100) NOT NULL,
    caller_name VARCHAR(150),
    caller_profile VARCHAR(500),
    receiver_id VARCHAR(100) NOT NULL,
    receiver_name VARCHAR(150),
    receiver_profile VARCHAR(500),
    call_type ENUM('audio','video') NOT NULL,
    status ENUM('missed','completed') DEFAULT 'missed',
    duration INT DEFAULT 0,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    caller_deleted TINYINT(1) DEFAULT 0,
    receiver_deleted TINYINT(1) DEFAULT 0,
    INDEX (caller_id),
    INDEX (receiver_id)
  ) CHARACTER SET utf8mb4`,
  `CREATE TABLE IF NOT EXISTS chat_groups (
    id INT AUTO_INCREMENT PRIMARY KEY,
    group_id VARCHAR(100) NOT NULL UNIQUE,
    name VARCHAR(150) NOT NULL,
    icon VARCHAR(500) DEFAULT '',
    description VARCHAR(500) DEFAULT '',
    created_by VARCHAR(100) NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_message TEXT NULL,
    last_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)
  ) CHARACTER SET utf8mb4`,
  `CREATE TABLE IF NOT EXISTS group_members (
    group_id VARCHAR(100) NOT NULL,
    user_id VARCHAR(100) NOT NULL,
    role ENUM('admin','member') DEFAULT 'member',
    joined_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
    last_read_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (group_id, user_id),
    INDEX (user_id)
  ) CHARACTER SET utf8mb4`,
  `CREATE TABLE IF NOT EXISTS group_messages (
    id INT AUTO_INCREMENT PRIMARY KEY,
    group_id VARCHAR(100) NOT NULL,
    sender_id VARCHAR(100) NOT NULL,
    message TEXT NULL,
    file_url VARCHAR(500) NULL,
    kind ENUM('text','system') DEFAULT 'text',
    timestamp DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
    INDEX (group_id, timestamp)
  ) CHARACTER SET utf8mb4`,
];

// Columns added after the first release (CREATE TABLE IF NOT EXISTS won't add them)
const migrations = [
  "ALTER TABLE messages ADD COLUMN delivered TINYINT(1) DEFAULT 0 AFTER seen",
  "ALTER TABLE messages ADD INDEX receiver_delivered (receiver_id, delivered)",
];

async function initDb() {
  for (const sql of schema) {
    await pool.query(sql);
  }
  for (const sql of migrations) {
    try {
      await pool.query(sql);
    } catch (err) {
      // Already applied: duplicate column / duplicate index
      if (err.errno !== 1060 && err.errno !== 1061) throw err;
    }
  }
}

// Shape a users row the way the frontend expects it
function toUser(row) {
  if (!row) return null;
  return {
    _id: row.id,
    userId: row.user_id,
    name: row.name,
    email: row.email || "",
    phoneNumber: row.phone_number || "",
    profile: row.profile,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toMessage(row) {
  return {
    _id: row.id,
    senderId: row.sender_id,
    receiverId: row.receiver_id,
    message: row.message,
    fileUrl: row.file_url,
    productUrl: row.product_url,
    seen: !!row.seen,
    delivered: !!row.delivered || !!row.seen,
    timestamp: row.timestamp,
  };
}

// Find (or create) the chat between two users. Pair is stored sorted.
async function getChat(u1, u2, create = false) {
  const [a, b] = [u1, u2].sort();
  const [rows] = await pool.query(
    "SELECT * FROM chats WHERE user_a = ? AND user_b = ?",
    [a, b]
  );
  if (rows.length) return rows[0];
  if (!create) return null;
  await pool.query(
    "INSERT IGNORE INTO chats (user_a, user_b) VALUES (?, ?)",
    [a, b]
  );
  const [again] = await pool.query(
    "SELECT * FROM chats WHERE user_a = ? AND user_b = ?",
    [a, b]
  );
  return again[0];
}

module.exports = { pool, initDb, toUser, toMessage, getChat };
