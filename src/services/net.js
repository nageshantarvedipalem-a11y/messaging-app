// Network layer for talking to our backend, WhatsApp-style:
// - Reads (GET/HEAD) retry quietly for about a minute on network errors or
//   502/503/504, which covers a Render redeploy or a free-plan wake-up.
// - Writes (POST/PUT/PATCH/DELETE) are never retried, so nothing is sent twice.
// - While the server or the live socket is unreachable, a "Connecting…" bar
//   shows (see ConnectionBar) and /health is checked until it's back.
import axios from "axios";
import { API_URL } from "../config";

const RETRY_DELAYS = [1000, 2000, 4000, 8000, 15000, 30000];
const RETRY_STATUS = new Set([502, 503, 504]);
const SAFE = new Set(["GET", "HEAD"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- connection state ----
const listeners = new Set();
let serverDown = false;
let socketDown = false;
let pinging = false;

export const isConnecting = () => serverDown || socketDown;

export function onConnectionChange(fn) {
  listeners.add(fn);
  fn(isConnecting());
  return () => listeners.delete(fn);
}

const notify = () => listeners.forEach((fn) => fn(isConnecting()));

function setServerDown(down) {
  if (serverDown === down) return;
  serverDown = down;
  notify();
  if (down) pingUntilUp();
}

export function setSocketDown(down) {
  if (socketDown === down) return;
  socketDown = down;
  notify();
}

// Check /health every few seconds until the server answers again
async function pingUntilUp() {
  if (pinging) return;
  pinging = true;
  while (serverDown) {
    await sleep(5000);
    try {
      const r = await nativeFetch(`${API_URL}/health`, { cache: "no-store" });
      if (r.ok) setServerDown(false);
    } catch {}
  }
  pinging = false;
}

// Messages that only mean "couldn't reach the server"
export const isNetworkError = (msg) =>
  /failed to fetch|network ?error|load failed|networkerror|err_network|timeout/i.test(String(msg || ""));

// ---- fetch ----
const nativeFetch = window.fetch.bind(window);

async function apiFetch(input, init = {}) {
  const url = typeof input === "string" ? input : input && input.url;
  if (!url || !url.startsWith(API_URL)) return nativeFetch(input, init);
  const method = String(init.method || (input && input.method) || "GET").toUpperCase();
  const canRetry = SAFE.has(method);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await nativeFetch(input, init);
      if (RETRY_STATUS.has(res.status)) {
        setServerDown(true);
        if (canRetry && attempt < RETRY_DELAYS.length) {
          await sleep(RETRY_DELAYS[attempt]);
          continue;
        }
      } else {
        setServerDown(false);
      }
      return res;
    } catch (err) {
      if (err && err.name === "AbortError") throw err;
      setServerDown(true);
      if (!canRetry || attempt >= RETRY_DELAYS.length) throw err;
      await sleep(RETRY_DELAYS[attempt]);
    }
  }
}

// ---- axios ----
function installAxios() {
  axios.interceptors.response.use(
    (res) => {
      if (String(res.config.url || "").startsWith(API_URL)) setServerDown(false);
      return res;
    },
    async (error) => {
      const cfg = error.config || {};
      if (!String(cfg.url || "").startsWith(API_URL)) throw error;
      const status = error.response && error.response.status;
      const unreachable = !error.response || RETRY_STATUS.has(status);
      if (!unreachable) {
        setServerDown(false);
        throw error;
      }
      setServerDown(true);
      const attempt = cfg.__attempt || 0;
      if (!SAFE.has(String(cfg.method || "get").toUpperCase()) || attempt >= RETRY_DELAYS.length) throw error;
      await sleep(RETRY_DELAYS[attempt]);
      return axios({ ...cfg, __attempt: attempt + 1 });
    }
  );
}

let installed = false;
export function installNetwork() {
  if (installed) return;
  installed = true;
  window.fetch = apiFetch;
  installAxios();
}

// Socket.io: show "Connecting…" while the live connection is down
export function watchSocket(socket) {
  socket.on("connect", () => setSocketDown(false));
  socket.on("disconnect", () => setSocketDown(true));
  socket.on("connect_error", () => setSocketDown(true));
}
