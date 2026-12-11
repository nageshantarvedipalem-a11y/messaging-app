import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { IoSearch, IoEllipsisVertical, IoClose, IoChatbubbleEllipses, IoImageOutline } from "react-icons/io5";
import { useAuth } from "../contexts/AuthContext";
import { useChat } from "../contexts/ChatContext";
import { APP_NAME } from "../config";
import { Avatar, listTime, TopBar } from "./common";
import BottomNav from "./BottomNav";
import { useGroups } from "./GroupsContext";
import NumberLookup, { phoneMatches } from "./NumberLookup";

export default function ChatsScreen() {
  const navigate = useNavigate();
  const { logOut } = useAuth();
  const { chatList, fetchChatsLists, currentUserId, activeUsers, isChatListLoading } = useChat();
  const { groups } = useGroups();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (currentUserId) fetchChatsLists();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserId]);

  useEffect(() => {
    const close = (e) => menuRef.current && !menuRef.current.contains(e.target) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  // One list: direct chats and groups, newest activity first
  const rows = useMemo(() => {
    const direct = (chatList || [])
      .filter((c) => c.userDetail)
      .map((c) => ({
        key: c.chatPartner.peerId,
        to: `/chat/${c.chatPartner.peerId}`,
        name: c.userDetail.name,
        phone: c.userDetail.phoneNumber || "",
        src: c.userDetail.profile,
        online: activeUsers.includes(c.chatPartner.peerId),
        last: c.chatPartner.lastMessage || "",
        time: c.chatPartner.timestamp,
        unread: c.unseenMessagesCount,
      }));
    const grouped = (groups || []).map((g) => ({
      key: g.groupId,
      to: `/group/${g.groupId}`,
      name: g.name,
      phone: "",
      src: g.icon,
      group: true,
      last: g.lastMessage,
      time: g.timestamp,
      unread: g.unseen,
    }));
    const all = [...direct, ...grouped].sort((a, b) => new Date(b.time || 0) - new Date(a.time || 0));
    const q = query.trim().toLowerCase();
    return q ? all.filter((r) => r.name.toLowerCase().includes(q) || phoneMatches(r.phone, q)) : all;
  }, [chatList, groups, activeUsers, query]);

  return (
    <div className="m-screen">
      {searching ? (
        <header className="m-topbar m-topbar-search">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or number"
          />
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
        <TopBar title={APP_NAME}>
          <button className="m-icon-btn" aria-label="Search" onClick={() => setSearching(true)}>
            <IoSearch size={22} />
          </button>
          <div className="m-menu-wrap" ref={menuRef}>
            <button className="m-icon-btn" aria-label="Menu" onClick={() => setMenu((m) => !m)}>
              <IoEllipsisVertical size={22} />
            </button>
            {menu && (
              <div className="m-menu">
                <button onClick={() => navigate("/contacts")}>New chat</button>
                <button onClick={() => navigate("/group/new")}>New group</button>
                <button onClick={() => navigate("/setting")}>Settings</button>
                <button
                  onClick={() => {
                    logOut();
                    navigate("/login");
                  }}
                >
                  Log out
                </button>
              </div>
            )}
          </div>
        </TopBar>
      )}

      <main className="m-content">
        {isChatListLoading && !rows.length ? (
          <div className="m-empty">Loading chats…</div>
        ) : !rows.length ? (
          <div className="m-empty">
            <IoChatbubbleEllipses size={48} color="#0e9f6e" />
            <p>{query ? "No chats match your search." : "No chats yet."}</p>
            {query && <NumberLookup query={query} />}
            {!query && (
              <button className="m-btn m-btn-small" onClick={() => navigate("/contacts")}>
                Start a chat
              </button>
            )}
          </div>
        ) : (
          <ul className="m-list">
            {rows.map((r) => {
              const isFile = r.last.includes("📎");
              return (
                <li key={r.key} onClick={() => navigate(r.to)}>
                  <div className="m-avatar-wrap">
                    <Avatar name={r.name} src={r.src} group={r.group} />
                    {r.online && <span className="m-online-dot" />}
                  </div>
                  <div className="m-row-main">
                    <div className="m-row-top">
                      <span className="m-row-name">{r.name}</span>
                      <span className={`m-row-time ${r.unread ? "unread" : ""}`}>{listTime(r.time)}</span>
                    </div>
                    <div className="m-row-bottom">
                      <span className="m-row-sub">
                        {isFile && <IoImageOutline size={15} />}
                        {r.last || (r.group ? "Group created" : "Tap to chat")}
                      </span>
                      {r.unread > 0 && <b className="m-badge">{r.unread}</b>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>

      <button className="m-fab" aria-label="New chat" onClick={() => navigate("/contacts")}>
        <IoChatbubbleEllipses size={24} />
      </button>
      <BottomNav />
    </div>
  );
}
