# Messaging App

Real-time chat with audio/video calls.

- **Frontend:** React (in `/`), hosted on Hostinger: https://steady-green-dove-24.hostingersite.com
- **Backend:** Node.js + Express + Socket.IO (in `/server`), hosted on Render
- **Database:** MySQL (Hostinger). Tables are created automatically when the backend starts.
- **Calls:** WebRTC via PeerJS

No passwords: people join with a name and email, and friends add them by that email.

## Run locally

```bash
cd server
cp .env.example .env   # fill in your MySQL details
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
