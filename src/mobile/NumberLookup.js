import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { API_URL } from "../config";
import { useAuth } from "../contexts/AuthContext";
import { useChat } from "../contexts/ChatContext";
import { Avatar } from "./common";

export const digitsOf = (s) => String(s || "").replace(/\D/g, "");

// Does a stored number match what was typed? "98765 43210" matches "+919876543210".
export const phoneMatches = (stored, typed) => {
  const t = digitsOf(typed);
  return t.length >= 3 && digitsOf(stored).includes(t);
};

// When the search text looks like a phone number, look it up on the server
// so registered people show up even before they are in your contacts.
export default function NumberLookup({ query, hide = [] }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { fetchChatsLists } = useChat();
  const [state, setState] = useState({ status: "idle", users: [], error: "" });
  const digits = digitsOf(query);
  const looksLikePhone = digits.length >= 6 && /^[\d\s+()-]+$/.test(query.trim());

  useEffect(() => {
    if (!looksLikePhone || !user?.userId) {
      setState({ status: "idle", users: [], error: "" });
      return;
    }
    setState((s) => ({ ...s, status: "loading" }));
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `${API_URL}/users/lookup?phone=${encodeURIComponent(query.trim())}&userId=${encodeURIComponent(user.userId)}`,
          { signal: ctrl.signal }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) setState({ status: "none", users: [], error: data.error || "Not found" });
        else setState({ status: "found", users: data.users || [], error: "" });
      } catch (e) {
        if (e.name !== "AbortError") setState({ status: "none", users: [], error: "Could not search" });
      }
    }, 400);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query, looksLikePhone, user?.userId]);

  if (!looksLikePhone || state.status === "idle") return null;

  const open = async (u) => {
    await fetch(`${API_URL}/chatlists/add-chatlist`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: user.userId, contact: u.phoneNumber, lastMessage: "" }),
    }).catch(() => {});
    fetchChatsLists();
    navigate(`/chat/${u.userId}`);
  };

  const users = state.users.filter((u) => !hide.includes(u.userId));
  return (
    <div className="m-lookup">
      <div className="m-section">Search by number</div>
      {state.status === "loading" && <div className="m-empty small">Searching…</div>}
      {state.status === "none" && <div className="m-empty small">{state.error}</div>}
      {state.status === "found" && !users.length && (
        <div className="m-empty small">Already in your chats above.</div>
      )}
      {users.length > 0 && (
        <ul className="m-list">
          {users.map((u) => (
            <li key={u.userId} onClick={() => open(u)}>
              <Avatar name={u.name} src={u.profile} />
              <div className="m-row-main">
                <span className="m-row-name">{u.name}</span>
                <span className="m-row-sub">{u.phoneNumber}</span>
              </div>
              <button className="m-btn m-btn-small">Message</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
