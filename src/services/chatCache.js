// Keep the chat list and recent messages on this device, like WhatsApp,
// so the app opens with your chats straight away, even while the server wakes up.
const MAX_MESSAGES = 100;

const read = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full: drop old message caches and carry on
    Object.keys(localStorage)
      .filter((k) => k.startsWith("msgcache:"))
      .forEach((k) => localStorage.removeItem(k));
  }
};

export const loadChatList = (userId) => (userId && read(`chatcache:${userId}`)) || null;
export const saveChatList = (userId, data) => userId && write(`chatcache:${userId}`, data);

export const loadMessages = (userId, peerId) => (userId && peerId && read(`msgcache:${userId}:${peerId}`)) || null;
export const saveMessages = (userId, peerId, messages) =>
  userId &&
  peerId &&
  write(
    `msgcache:${userId}:${peerId}`,
    (messages || []).filter((m) => !m.pending).slice(-MAX_MESSAGES)
  );

export const clearChatCache = () =>
  Object.keys(localStorage)
    .filter((k) => k.startsWith("chatcache:") || k.startsWith("msgcache:"))
    .forEach((k) => localStorage.removeItem(k));
