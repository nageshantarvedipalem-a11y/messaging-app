# Messaging App

Real-time chat with audio/video calls.

- **Frontend:** React (in `/`), hosted on Hostinger: https://steady-green-dove-24.hostingersite.com
- **Backend:** Node.js + Express + Socket.IO (in `/server`), hosted on Render
- **Databases** (tables are created automatically when the backend starts):
  - **Cassandra** stores 1:1 messages, group messages, chat lists and call logs.
  - **MySQL** (Hostinger) stores users, OTP codes, encryption public keys, blocks and group info.

### Why Cassandra for messages

Chat apps such as Discord store messages in Cassandra or ScyllaDB. Both use an **LSM-tree**: a write goes to the commit log and an in-memory MemTable, which is later flushed to an immutable SSTable on disk. Compaction merges SSTables in the background, and Bloom filters skip SSTables that cannot contain a key. Writes are sequential appends, so heavy message traffic stays fast. MySQL's B-tree, by contrast, updates pages in place.

The data model (see `server/cassandra.js`) follows the same pattern:

| Table | Partition key | Sorted by | Used for |
|---|---|---|---|
| `messages` | `(chat_id, bucket)` | `message_id` timeuuid, newest first | Loading a 1:1 chat |
| `group_messages` | `(group_id, bucket)` | `message_id` timeuuid, newest first | Loading a group chat |
| `chat_buckets` / `group_buckets` | `chat_id` / `group_id` | `bucket` | Skipping empty time ranges |
| `chats_by_user` | `user_id` | `peer_id` | The chat list (inbox) |
| `chat_reads` | `chat_id` | `user_id` | Read receipts and unread counts |
| `call_logs_by_user` | `user_id` | `call_id`, newest first | Call history (one copy per person) |
| `calls` | `call_id` | n/a | Finding both copies to update a call's status |

A `bucket` is a 10-day window, so no partition grows without limit. Loading a chat reads only the newest buckets, up to 1,000 messages. Queries never use JOINs or `ALLOW FILTERING`; each one reads a single partition.
- **Calls:** WebRTC via PeerJS

Login is by **phone number + OTP**. Friends add each other by phone number.

**Desktop login by QR code:** on a computer (wide screen + mouse), `/login` shows a QR code. Scan it with the phone's camera while logged in on the phone, tap **Link this computer**, and the computer logs in as that user. Codes expire after 2 minutes and work once. Phones and tablets get the phone + OTP screen instead.

**OTP on screen (current mode):** while the backend env var `OTP_DISPLAY=true` (default), the 6-digit code is shown on the login screen under the OTP box, so no SMS is needed for testing.
**Going live with Firebase:** replace the two functions in `src/services/otpService.js` with Firebase phone auth (`signInWithPhoneNumber` / `confirmationResult.confirm`), then set `OTP_DISPLAY=false` on Render so codes are never returned by the API.

## Run locally

```bash
cd server
cp .env.example .env   # fill in your MySQL details (Cassandra defaults to localhost)
docker compose up -d   # starts Cassandra on port 9042 (needs Docker Desktop)
npm install
npm run dev
```

In another terminal, from the project root:

```bash
npm install
npm start
```

The app opens at http://localhost:3000 and talks to the backend at http://localhost:5000.

## Deploy

### Backend on Render
1. In Hostinger hPanel → Databases → **Remote MySQL**, allow access for database `u356539949_messaging` from **any host (%)**. Note the MySQL hostname shown there.
2. On Render: **New → Blueprint**, pick this repo (it reads `render.yaml`).
3. Set `DB_HOST` (hostname from step 1) and `DB_PASSWORD` in the service's Environment tab.
4. When it's live, open `https://<your-service>.onrender.com/health` — it should say `{"status":"ok"}`.

### Frontend on Hostinger
`.github/workflows/ci-cd.yml` builds and tests on every push. On `main` it uploads the frontend by FTP, and Render redeploys the backend once the checks pass.
Add these in GitHub → Settings → Secrets and variables → Actions:

| Name | Type | Value |
| --- | --- | --- |
| `FTP_SERVER` | secret | your FTP host |
| `FTP_USERNAME` | secret | your FTP username |
| `FTP_PASSWORD` | secret | your FTP password |
| `REACT_APP_API_URL` | variable | your Render URL, e.g. `https://messaging-app-api-g4ol.onrender.com` |

## Notes
- Render's free plan sleeps when idle (first request takes ~30–50 s) and its disk is wiped on each deploy, so uploaded photos/files don't persist long-term.
