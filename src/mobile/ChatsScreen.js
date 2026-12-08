import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { IoSearch, IoEllipsisVertical, IoClose, IoChatbubbleEllipses, IoImageOutline } from "react-icons/io5";
import { useAuth } from "../contexts/AuthContext";
import { useChat } from "../contexts/ChatContext";
import { APP_NAME } from "../config";
import { Avatar, listTime, TopBar } from "./common";
import BottomNav from "./BottomNav";

export default function ChatsScreen() {
  const navigate = useNavigate();
  const { logOut } = useAuth();
  const { chatList, fetchChatsLists, currentUserId, activeUsers, isChatListLoading } = useChat();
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

  const rows = useMemo(() => {
    const list = (chatList || []).filter((c) => c.userDetail);
    const q = query.trim().toLowerCase();
    return q
      ? list.filter(
          (c) =>
            c.userDetail.name.toLowerCase().includes(q) ||
            (c.userDetail.phoneNumber || "").includes(q)
        )
      : list;
  }, [chatList, query]);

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
            {!query && (
              <button className="m-btn m-btn-small" onClick={() => navigate("/contacts")}>
                Start a chat
              </button>
            )}
          </div>
        ) : (
          <ul className="m-list">
            {rows.map(({ chatPartner, userDetail, unseenMessagesCount }) => {
              const last = chatPartner.lastMessage || "";
              const isFile = last.includes("📎");
              return (
                <li key={chatPartner.peerId} onClick={() => navigate(`/chat/${chatPartner.peerId}`)}>
                  <div className="m-avatar-wrap">
                    <Avatar name={userDetail.name} src={userDetail.profile} />
                    {activeUsers.includes(chatPartner.peerId) && <span className="m-online-dot" />}
                  </div>
                  <div className="m-row-main">
                    <div className="m-row-top">
                      <span className="m-row-name">{userDetail.name}</span>
                      <span className={`m-row-time ${unseenMessagesCount ? "unread" : ""}`}>
                        {listTime(chatPartner.timestamp)}
                      </span>
                    </div>
                    <div className="m-row-bottom">
                      <span className="m-row-sub">
                        {isFile && <IoImageOutline size={15} />}
                        {last || "Tap to chat"}
                      </span>
                      {unseenMessagesCount > 0 && <b className="m-badge">{unseenMessagesCount}</b>}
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
