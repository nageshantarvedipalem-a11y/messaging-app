// Messages waiting for the contact's encryption key (they haven't opened the
// app yet). Kept on this device only, and sent automatically once the key
// exists, like WhatsApp's clock icon.
const keyFor = (userId) => `outbox:${userId}`;

export function loadOutbox(userId) {
  try {
    return JSON.parse(localStorage.getItem(keyFor(userId)) || "[]");
  } catch {
    return [];
  }
}

function saveOutbox(userId, items) {
  localStorage.setItem(keyFor(userId), JSON.stringify(items));
}

export function addToOutbox(userId, item) {
  const items = loadOutbox(userId);
  items.push(item);
  saveOutbox(userId, items);
}

export function removeFromOutbox(userId, tempId) {
  saveOutbox(userId, loadOutbox(userId).filter((m) => m.tempId !== tempId));
}

// Pending items for one chat, shaped like messages (with a clock icon)
export function pendingFor(userId, peerId) {
  return loadOutbox(userId)
    .filter((m) => m.receiverId === peerId)
    .map((m) => ({ ...m, _id: m.tempId, senderId: userId, pending: true }));
}
