# Messaging App

Real-time chat with audio/video calls.

- **Frontend:** React (in `/`), hosted on Hostinger: https://steady-green-dove-24.hostingersite.com
- **Backend:** Node.js + Express + Socket.IO (in `/server`), hosted on Render
- **Database:** MySQL (Hostinger). Tables are created automatically when the backend starts.
- **Calls:** WebRTC via PeerJS

Login is by **phone number + OTP**. Friends add each other by phone number.

**Desktop login by QR code:** on a computer (wide screen + mouse), `/login` shows a QR code. Scan it with the phone's camera while logged in on the phone, tap **Link this computer**, and the computer logs in as that user. Codes expire after 2 minutes and work once. Phones and tablets get the phone + OTP screen instead.

**OTP on screen (current mode):** while the backend env var `OTP_DISPLAY=true` (default), the 6-digit code is shown on the login screen under the OTP box, so no SMS is needed for testing.
**Going live with Firebase:** replace the two functions in `src/services/otpService.js` with Firebase phone auth (`signInWithPhoneNumber` / `confirmationResult.confirm`), then set `OTP_DISPLAY=false` on Render so codes are never returned by the API.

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
