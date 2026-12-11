import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { IoPeople, IoPersonAdd, IoSearch, IoClose, IoShareSocial, IoCall, IoVideocam } from "react-icons/io5";
import { API_URL, APP_NAME } from "../config";
import { useAuth } from "../contexts/AuthContext";
import { useChat } from "../contexts/ChatContext";
import { useCall } from "../contexts/CallContext";
import { Avatar, TopBar } from "./common";
import NumberLookup, { phoneMatches } from "./NumberLookup";

export default function ContactsScreen() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const forCall = params.get("for") === "call";
  const { user } = useAuth();
  const { chatList, fetchChatsLists } = useChat();
  const { initiateCall } = useCall();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [number, setNumber] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const contacts = useMemo(() => {
    const list = (chatList || []).map((c) => c.userDetail).filter(Boolean);
    list.sort((a, b) => a.name.localeCompare(b.name));
    const q = query.trim().toLowerCase();
    return q ? list.filter((u) => u.name.toLowerCase().includes(q) || phoneMatches(u.phoneNumber, q)) : list;
  }, [chatList, query]);

  const addContact = async () => {
    setError("");
    const digits = number.replace(/\D/g, "");
    if (digits.length < 6 || digits.length > 15) {
      setError("Enter a valid phone number, e.g. 98765 43210");
      return;
    }
    setSaving(true);
    try {
      const contact = number.trim(); // server adds your country code if it's missing
      const res = await fetch(`${API_URL}/chatlists/add-chatlist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.userId, contact, lastMessage: "" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not add contact");
      await fetchChatsLists();
      setSheet(false);
      setNumber("");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const invite = async () => {
    const data = {
      title: APP_NAME,
      text: `Let's chat on ${APP_NAME}! Log in with your phone number:`,
      url: window.location.origin,
    };
    if (navigator.share) {
      try {
        await navigator.share(data);
      } catch {}
    } else {
      navigator.clipboard && navigator.clipboard.writeText(`${data.text} ${data.url}`);
      alert("Invite link copied.");
    }
  };

  return (
    <div className="m-screen">
      {searching ? (
        <header className="m-topbar m-topbar-search">
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search contacts" />
          <button
            className="m-icon-btn"
            aria-label="Close search"
            onClick={() => {
              setSearching(false);
              setQuery("");
            }}
          >
            <IoClose size={24} />
          </button>
        </header>
      ) : (
        <TopBar back title={forCall ? "Select contact to call" : "Select contact"} subtitle={`${contacts.length} contacts`}>
          <button className="m-icon-btn" aria-label="Search" onClick={() => setSearching(true)}>
            <IoSearch size={22} />
          </button>
        </TopBar>
      )}

      <main className="m-content">
        <ul className="m-list m-actions">
          {!forCall && (
            <li onClick={() => navigate("/group/new", { replace: true })}>
              <span className="m-action-icon">
                <IoPeople size={20} />
              </span>
              <span className="m-row-name">New group</span>
            </li>
          )}
          <li onClick={() => setSheet(true)}>
            <span className="m-action-icon">
              <IoPersonAdd size={20} />
            </span>
            <span className="m-row-name">New contact</span>
          </li>
          <li onClick={invite}>
            <span className="m-action-icon">
              <IoShareSocial size={20} />
            </span>
            <span className="m-row-name">Invite a friend</span>
          </li>
        </ul>

        {query && <NumberLookup query={query} hide={contacts.map((c) => c.userId)} />}
        <div className="m-section">Contacts on {APP_NAME}</div>
        {!contacts.length ? (
          <div className="m-empty small">No contacts yet. Add one with their phone number.</div>
        ) : (
          <ul className="m-list">
            {contacts.map((u) => (
              <li key={u.userId} onClick={() => !forCall && navigate(`/chat/${u.userId}`, { replace: true })}>
                <Avatar name={u.name} src={u.profile} />
                <div className="m-row-main">
                  <span className="m-row-name">{u.name}</span>
                  <span className="m-row-sub">{u.phoneNumber}</span>
                </div>
                {forCall && (
                  <>
                    <button className="m-icon-btn green" aria-label="Voice call" onClick={() => initiateCall(u, "audio")}>
                      <IoCall size={20} />
                    </button>
                    <button className="m-icon-btn green" aria-label="Video call" onClick={() => initiateCall(u, "video")}>
                      <IoVideocam size={22} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </main>

      {sheet && (
        <div className="m-sheet-backdrop" onClick={() => setSheet(false)}>
          <div className="m-sheet" onClick={(e) => e.stopPropagation()}>
            <h3>New contact</h3>
            <label className="m-label">Phone number</label>
            <input
              className="m-input"
              autoFocus
              inputMode="tel"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addContact()}
              placeholder="+91 98765 43210"
            />
            {error && <div className="m-error">{error}</div>}
            <button className="m-btn" disabled={saving} onClick={addContact}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
