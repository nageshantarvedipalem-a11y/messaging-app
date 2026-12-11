// End-to-end encryption for 1-to-1 messages.
//
// Each user has an ECDH P-256 key pair. The private key stays in this browser
// (localStorage); only the public key is sent to the server. For each pair of
// users we derive a shared AES-256-GCM key (ECDH -> HKDF), so the server and
// database only ever see ciphertext:
//
//   e2e1.<senderKeyId>.<recipientKeyId>.<iv>.<ciphertext>   (base64url parts)
//
// A linked computer receives the same private key from the phone over the QR
// link, wrapped with a one-time key the server never sees.
import { API_URL } from "../config";

const STORE = "e2e_identity_v1"; // stored per user: e2e_identity_v1:<userId>
const storeKey = (userId) => `${STORE}:${userId}`;
const PREFIX = "e2e1.";
const subtle = window.crypto && window.crypto.subtle;
const ECDH = { name: "ECDH", namedCurve: "P-256" };

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64u = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

export const isEncrypted = (text) => typeof text === "string" && text.startsWith(PREFIX);
export const e2eSupported = () => !!subtle;

// ---------- identity ----------
let identity = null; // { userId, keyId, publicJwk, privateKey(CryptoKey) }

const loadStored = (userId) => {
  try {
    return JSON.parse(localStorage.getItem(storeKey(userId)) || "null");
  } catch {
    return null;
  }
};

async function importPrivate(jwk) {
  return subtle.importKey("jwk", jwk, ECDH, true, ["deriveBits"]);
}
async function importPublic(jwk) {
  return subtle.importKey("jwk", jwk, ECDH, true, []);
}

async function registerPublicKey(userId, keyId, publicJwk) {
  await fetch(`${API_URL}/users/auth/keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, keyId, publicKey: JSON.stringify(publicJwk) }),
  });
}

// Load this user's keys, creating them on first use, and publish the public key.
let inflight = null; // { userId, promise } so parallel callers share one key

export function ensureIdentity(userId) {
  if (!subtle || !userId) return Promise.resolve(null);
  if (identity && identity.userId === userId) return Promise.resolve(identity);
  if (inflight && inflight.userId === userId) return inflight.promise;
  const promise = loadOrCreate(userId).finally(() => {
    if (inflight && inflight.promise === promise) inflight = null;
  });
  inflight = { userId, promise };
  return promise;
}

async function loadOrCreate(userId) {
  let stored = loadStored(userId);
  if (!stored || stored.userId !== userId) {
    const pair = await subtle.generateKey(ECDH, true, ["deriveBits"]);
    stored = {
      userId,
      keyId: b64u(crypto.getRandomValues(new Uint8Array(12))),
      publicJwk: await subtle.exportKey("jwk", pair.publicKey),
      privateJwk: await subtle.exportKey("jwk", pair.privateKey),
    };
    localStorage.setItem(storeKey(userId), JSON.stringify(stored));
  }
  identity = {
    userId,
    keyId: stored.keyId,
    publicJwk: stored.publicJwk,
    privateKey: await importPrivate(stored.privateJwk),
  };
  registerPublicKey(userId, stored.keyId, stored.publicJwk).catch(() => {});
  return identity;
}

export function forgetLoadedIdentity() {
  identity = null;
}

// ---------- public key directory ----------
const byId = new Map(); // keyId -> CryptoKey
const currentFor = new Map(); // userId -> { keyId, at }

async function keyById(keyId) {
  if (byId.has(keyId)) return byId.get(keyId);
  const res = await fetch(`${API_URL}/users/keys/id/${encodeURIComponent(keyId)}`);
  if (!res.ok) throw new Error("key not found");
  const { publicKey } = await res.json();
  const key = await importPublic(JSON.parse(publicKey));
  byId.set(keyId, key);
  return key;
}

async function currentKeyOf(userId) {
  const cached = currentFor.get(userId);
  if (cached && Date.now() - cached.at < 60 * 1000) return cached.keyId;
  const res = await fetch(`${API_URL}/users/keys/current/${encodeURIComponent(userId)}`);
  if (!res.ok) return null;
  const { keyId, publicKey } = await res.json();
  if (!byId.has(keyId)) byId.set(keyId, await importPublic(JSON.parse(publicKey)));
  currentFor.set(userId, { keyId, at: Date.now() });
  return keyId;
}

// ---------- shared keys ----------
const shared = new Map(); // "myKeyId|theirKeyId" -> AES key

async function sharedKey(myKeyId, theirKeyId) {
  const id = `${myKeyId}|${theirKeyId}`;
  if (shared.has(id)) return shared.get(id);
  const theirPub = await keyById(theirKeyId);
  const bits = await subtle.deriveBits({ name: "ECDH", public: theirPub }, identity.privateKey, 256);
  const hkdf = await subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  const salt = enc.encode([myKeyId, theirKeyId].sort().join("|"));
  const key = await subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: enc.encode("messaging-app-e2e-v1") },
    hkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  shared.set(id, key);
  return key;
}

// ---------- messages ----------
export class NoRecipientKeyError extends Error {}

export async function encryptFor(peerUserId, plaintext) {
  if (!identity) throw new Error("Encryption is not ready yet");
  const peerKeyId = await currentKeyOf(peerUserId);
  if (!peerKeyId) throw new NoRecipientKeyError("This contact needs to open the app once before you can message them securely.");
  const key = await sharedKey(identity.keyId, peerKeyId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc.encode(`${identity.keyId}.${peerKeyId}`);
  const ct = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, enc.encode(plaintext));
  return `${PREFIX}${identity.keyId}.${peerKeyId}.${b64u(iv)}.${b64u(ct)}`;
}

const plainCache = new Map();

export async function decryptText(text) {
  if (!isEncrypted(text)) return text;
  if (plainCache.has(text)) return plainCache.get(text);
  if (!identity) return "🔒 Encrypted message";
  const [senderKeyId, recipientKeyId, ivPart, ctPart] = text.slice(PREFIX.length).split(".");
  let mine, theirs;
  if (senderKeyId === identity.keyId) [mine, theirs] = [senderKeyId, recipientKeyId];
  else if (recipientKeyId === identity.keyId) [mine, theirs] = [recipientKeyId, senderKeyId];
  else return "🔒 Sent before you logged in on this device";
  try {
    const key = await sharedKey(mine, theirs);
    const aad = enc.encode(`${senderKeyId}.${recipientKeyId}`);
    const pt = await subtle.decrypt({ name: "AES-GCM", iv: unb64u(ivPart), additionalData: aad }, key, unb64u(ctPart));
    const out = dec.decode(pt);
    plainCache.set(text, out);
    return out;
  } catch {
    return "🔒 Could not decrypt this message";
  }
}

// ---------- moving the key to a linked computer (QR login) ----------
// Computer: make a one-time key pair and put its public half in the QR link.
export async function createLinkKey() {
  const pair = await subtle.generateKey(ECDH, true, ["deriveBits"]);
  const pubRaw = await subtle.exportKey("raw", pair.publicKey);
  return { privateKey: pair.privateKey, publicParam: b64u(pubRaw) };
}

async function wrapKeyFrom(myPrivate, theirPublic) {
  const bits = await subtle.deriveBits({ name: "ECDH", public: theirPublic }, myPrivate, 256);
  return subtle.importKey("raw", bits, "AES-GCM", false, ["encrypt", "decrypt"]);
}

// Phone: encrypt this user's private key to the computer's one-time key.
export async function wrapIdentityFor(publicParam, userId) {
  const stored = loadStored(userId);
  if (!stored || !publicParam) return null;
  const computerPub = await subtle.importKey("raw", unb64u(publicParam), ECDH, false, []);
  const eph = await subtle.generateKey(ECDH, true, ["deriveBits"]);
  const key = await wrapKeyFrom(eph.privateKey, computerPub);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = enc.encode(JSON.stringify(stored));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, payload);
  return {
    eph: b64u(await subtle.exportKey("raw", eph.publicKey)),
    iv: b64u(iv),
    ct: b64u(ct),
  };
}

// Computer: unwrap the phone's key and keep it.
export async function unwrapIdentity(bundle, linkPrivateKey, userId) {
  if (!bundle || !linkPrivateKey) return false;
  try {
    const phonePub = await subtle.importKey("raw", unb64u(bundle.eph), ECDH, false, []);
    const key = await wrapKeyFrom(linkPrivateKey, phonePub);
    const pt = await subtle.decrypt({ name: "AES-GCM", iv: unb64u(bundle.iv) }, key, unb64u(bundle.ct));
    const stored = JSON.parse(dec.decode(pt));
    if (stored.userId !== userId) return false;
    localStorage.setItem(storeKey(userId), JSON.stringify(stored));
    identity = null;
    return true;
  } catch {
    return false;
  }
}
