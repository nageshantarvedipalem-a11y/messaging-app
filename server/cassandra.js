// Cassandra holds the high-volume, append-only data: messages, chat lists and
// call logs. MySQL keeps users, OTP codes, keys and group metadata (see db.js).
//
// Data model follows the Discord pattern: every conversation is split into
// time buckets, and each (conversation, bucket) is one partition sorted by a
// timeuuid. Writes are appends to an LSM-tree (commit log -> memtable ->
// SSTable), and reading a chat touches only its newest partitions.
const cassandra = require("cassandra-driver");

const { TimeUuid } = cassandra.types;
const KEYSPACE = process.env.CASSANDRA_KEYSPACE || "messaging";
const BUCKET_MS = 10 * 24 * 60 * 60 * 1000; // 10 days per partition

function clientOptions(withKeyspace) {
  const opts = {
    localDataCenter: process.env.CASSANDRA_DC || "datacenter1",
    queryOptions: { prepare: true },
  };
  if (process.env.CASSANDRA_SECURE_BUNDLE) {
    // DataStax Astra / any cloud that hands out a secure connect bundle
    opts.cloud = { secureConnectBundle: process.env.CASSANDRA_SECURE_BUNDLE };
  } else {
    opts.contactPoints = (process.env.CASSANDRA_CONTACT_POINTS || "127.0.0.1").split(",").map((s) => s.trim());
    opts.protocolOptions = { port: Number(process.env.CASSANDRA_PORT || 9042) };
  }
  if (process.env.CASSANDRA_USERNAME) {
    opts.credentials = { username: process.env.CASSANDRA_USERNAME, password: process.env.CASSANDRA_PASSWORD || "" };
  }
  if (withKeyspace) opts.keyspace = KEYSPACE;
  return opts;
}

let client = null;

const schema = [
  // 1:1 messages, one partition per chat per 10 days
  `CREATE TABLE IF NOT EXISTS messages (
    chat_id int, bucket int, message_id timeuuid,
    sender_id text, receiver_id text,
    message text, file_url text, product_url text,
    PRIMARY KEY ((chat_id, bucket), message_id)
  ) WITH CLUSTERING ORDER BY (message_id DESC)`,
  // Which buckets a chat has, so reads skip empty time ranges
  `CREATE TABLE IF NOT EXISTS chat_buckets (
    chat_id int, bucket int,
    PRIMARY KEY (chat_id, bucket)
  ) WITH CLUSTERING ORDER BY (bucket DESC)`,
  // Read receipts: everything up to last_read is "seen" by user_id
  `CREATE TABLE IF NOT EXISTS chat_reads (
    chat_id int, user_id text, last_read timeuuid,
    PRIMARY KEY (chat_id, user_id)
  )`,
  // Each user's chat list (inbox), one partition per user
  `CREATE TABLE IF NOT EXISTS chats_by_user (
    user_id text, peer_id text, chat_id int,
    last_message text, updated_at timestamp,
    PRIMARY KEY (user_id, peer_id)
  )`,
  // Group messages, same bucketing as 1:1
  `CREATE TABLE IF NOT EXISTS group_messages (
    group_id text, bucket int, message_id timeuuid,
    sender_id text, message text, file_url text, kind text,
    PRIMARY KEY ((group_id, bucket), message_id)
  ) WITH CLUSTERING ORDER BY (message_id DESC)`,
  `CREATE TABLE IF NOT EXISTS group_buckets (
    group_id text, bucket int,
    PRIMARY KEY (group_id, bucket)
  ) WITH CLUSTERING ORDER BY (bucket DESC)`,
  // Call history: one row per participant, newest first
  `CREATE TABLE IF NOT EXISTS call_logs_by_user (
    user_id text, call_id timeuuid,
    direction text, peer_id text, peer_name text, peer_profile text,
    call_type text, status text, started_at timestamp, ended_at timestamp,
    PRIMARY KEY (user_id, call_id)
  ) WITH CLUSTERING ORDER BY (call_id DESC)`,
  // call_id -> both participants, to update their rows
  `CREATE TABLE IF NOT EXISTS calls (
    call_id timeuuid PRIMARY KEY, caller_id text, receiver_id text
  )`,
];

async function initCassandra() {
  const admin = new cassandra.Client(clientOptions(false));
  try {
    await admin.connect();
    if (!process.env.CASSANDRA_SECURE_BUNDLE) {
      const rf = Number(process.env.CASSANDRA_REPLICATION || 1);
      await admin.execute(
        `CREATE KEYSPACE IF NOT EXISTS ${KEYSPACE}
         WITH replication = {'class': 'SimpleStrategy', 'replication_factor': ${rf}}`
      );
    }
  } finally {
    await admin.shutdown();
  }
  const c = new cassandra.Client(clientOptions(true));
  await c.connect();
  for (const cql of schema) await c.execute(cql);
  client = c;
}

function cql(query, params) {
  if (!client) return Promise.reject(new Error("Cassandra is not connected yet"));
  return client.execute(query, params, { prepare: true });
}

function batch(queries) {
  if (!client) return Promise.reject(new Error("Cassandra is not connected yet"));
  return client.batch(queries, { prepare: true });
}

const bucketOf = (date) => Math.floor(new Date(date).getTime() / BUCKET_MS);

// Read a bucketed conversation newest-first, stopping at `since` or `limit`.
// Returns rows oldest-first, ready to display.
async function readConversation({ table, bucketTable, key, id, since, limit = 1000, columns = "*" }) {
  const sinceId = TimeUuid.min(since || new Date(0));
  const minBucket = bucketOf(since || 0);
  const buckets = await cql(`SELECT bucket FROM ${bucketTable} WHERE ${key} = ? AND bucket >= ?`, [id, minBucket]);
  const out = [];
  for (const { bucket } of buckets.rows) {
    const left = limit - out.length;
    if (left <= 0) break;
    const r = await cql(
      `SELECT ${columns} FROM ${table} WHERE ${key} = ? AND bucket = ? AND message_id > ? LIMIT ${left}`,
      [id, bucket, sinceId]
    );
    out.push(...r.rows);
  }
  return out.reverse();
}

module.exports = { initCassandra, cql, batch, bucketOf, readConversation, TimeUuid };
