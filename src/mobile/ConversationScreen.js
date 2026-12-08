import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  IoArrowBack, IoVideocam, IoCall, IoEllipsisVertical, IoCheckmark, IoCheckmarkDone, IoTrashOutline,
} from "react-icons/io5";
import { useChat } from "../contexts/ChatContext";
import { useCall } from "../contexts/CallContext";
import { Avatar, bubbleTime, dayLabel } from "./common";
import Composer, { Attachment } from "./Composer";

export default function ConversationScreen() {
  const { peerId } = useParams();
  const navigate = useNavigate();
  const {
    chatList, messages, sendMessage, fetchChatMessages, fetchChatsLists, markMessagesAsSeen,
    setSelectedChatUserId, setSelectedUser, chatId, currentUserId, activeUsers,
    deleteMessage, deleteChat, blockUser, isUserBlocked, isBlockedMe,
  } = useChat();
  const { initiateCall } = useCall();

  const [menu, setMenu] = useState(false);
  const [activeMsg, setActiveMsg] = useState(null);
  const listRef = useRef(null);
  const menuRef = useRef(null);

  const peer = useMemo(() => {
    const row = (chatList || []).find((c) => c.chatPartner.peerId === peerId);
    return row && row.userDetail;
  }, [chatList, peerId]);

  useEffect(() => {
    setSelectedChatUserId(peerId);
    fetchChatMessages(peerId);
    return () => setSelectedChatUserId("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peerId]);

  useEffect(() => {
    if (peer) setSelectedUser(peer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peer]);

  useEffect(() => {
    if (chatId) markMessagesAsSeen(chatId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, messages.length]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages]);

  useEffect(() => {
    const close = (e) => menuRef.current && !menuRef.current.contains(e.target) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const send = async (text, fileUrl) => {
    await sendMessage(peerId, text, fileUrl);
    fetchChatsLists();
  };

  const call = (type) => peer && initiateCall({ userId: peer.userId, name: peer.name, profile: peer.profile }, type);

  const online = activeUsers.includes(peerId);
  const blocked = isBlockedMe || isUserBlocked;

  let lastDay = "";
  return (
    <div className="m-screen m-chat">
      <header className="m-topbar m-chat-top">
        <button className="m-icon-btn" aria-label="Back" onClick={() => navigate("/")}>
          <IoArrowBack size={24} />
        </button>
        <Avatar name={peer ? peer.name : "?"} src={peer && peer.profile} size={38} />
        <div className="m-topbar-title">
          <span>{peer ? peer.name : "Chat"}</span>
          <small>{online ? "online" : peer && peer.phoneNumber}</small>
        </div>
        <div className="m-topbar-actions">
          <button className="m-icon-btn" aria-label="Video call" disabled={blocked} onClick={() => call("video")}>
            <IoVideocam size={22} />
          </button>
          <button className="m-icon-btn" aria-label="Voice call" disabled={blocked} onClick={() => call("audio")}>
            <IoCall size={20} />
          </button>
          <div className="m-menu-wrap" ref={menuRef}>
            <button className="m-icon-btn" aria-label="Menu" onClick={() => setMenu((m) => !m)}>
              <IoEllipsisVertical size={22} />
            </button>
            {menu && (
              <div className="m-menu">
                <button
                  onClick={() => {
                    setMenu(false);
                    deleteChat();
                  }}
                >
                  Clear chat
                </button>
                <button
                  onClick={() => {
                    setMenu(false);
                    blockUser();
                  }}
                >
                  {isBlockedMe ? "Unblock" : "Block"}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="m-messages" ref={listRef} onClick={() => setActiveMsg(null)}>
        {!messages.length && <div className="m-chat-hint">Say hi to {peer ? peer.name : "your contact"} 👋</div>}
        {messages.map((m, i) => {
          const mine = m.senderId === currentUserId;
          const day = dayLabel(m.timestamp);
          const showDay = day !== lastDay;
          lastDay = day;
          const id = m._id || `tmp-${i}`;
          return (
            <Fragment key={id}>
              {showDay && <div className="m-day">{day}</div>}
              <div className={`m-bubble-row ${mine ? "mine" : ""}`}>
                <div
                  className={`m-bubble ${mine ? "mine" : ""}`}
                  onClick={(e) => {
                    if (!mine || !m._id) return;
                    e.stopPropagation();
                    setActiveMsg(activeMsg === id ? null : id);
                  }}
                >
                  {m.fileUrl && <Attachment url={m.fileUrl} />}
                  {m.message && <span className="m-bubble-text">{m.message}</span>}
                  <span className="m-bubble-meta">
                    {bubbleTime(m.timestamp)}
                    {mine &&
                      (m.seen ? (
                        <IoCheckmarkDone size={16} className="m-tick seen" />
                      ) : m._id ? (
                        <IoCheckmarkDone size={16} className="m-tick" />
                      ) : (
                        <IoCheckmark size={16} className="m-tick" />
                      ))}
                  </span>
                </div>
                {activeMsg === id && (
                  <button
                    className="m-bubble-delete"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMsg(null);
                      deleteMessage(m._id, m.senderId);
                    }}
                  >
                    <IoTrashOutline size={16} /> Delete
                  </button>
                )}
              </div>
            </Fragment>
          );
        })}
      </main>

      {blocked ? (
        <div className="m-blocked">
          {isBlockedMe ? (
            <>
              You blocked this contact.{" "}
              <button className="m-link" onClick={blockUser}>
                Unblock
              </button>
            </>
          ) : (
            "You can't send messages to this contact."
          )}
        </div>
      ) : (
        <Composer senderId={currentUserId} onSend={send} />
      )}
    </div>
  );
}
