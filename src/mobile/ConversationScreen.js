import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  IoArrowBack, IoVideocam, IoCall, IoEllipsisVertical, IoAttach, IoCamera,
  IoSend, IoCheckmark, IoCheckmarkDone, IoClose, IoDocumentText, IoTrashOutline,
} from "react-icons/io5";
import { API_URL } from "../config";
import { useChat } from "../contexts/ChatContext";
import { useCall } from "../contexts/CallContext";
import { useToast } from "../contexts/ToastContext";
import { Avatar, bubbleTime, dayLabel, fileKind } from "./common";

const MAX_FILE = 30 * 1024 * 1024;

function Attachment({ url }) {
  const kind = fileKind(url);
  if (kind === "image")
    return (
      <a href={url} target="_blank" rel="noreferrer">
        <img className="m-bubble-media" src={url} alt="" />
      </a>
    );
  if (kind === "video") return <video className="m-bubble-media" src={url} controls />;
  if (kind === "audio") return <audio src={url} controls />;
  const name = decodeURIComponent(url.split("/").pop() || "file").replace(/^\d+-/, "");
  return (
    <a className="m-bubble-file" href={url} target="_blank" rel="noreferrer">
      <IoDocumentText size={28} />
      <span>{name}</span>
    </a>
  );
}

export default function ConversationScreen() {
  const { peerId } = useParams();
  const navigate = useNavigate();
  const { notifyWarning, notifyError } = useToast();
  const {
    chatList, messages, sendMessage, fetchChatMessages, fetchChatsLists, markMessagesAsSeen,
    setSelectedChatUserId, setSelectedUser, chatId, currentUserId, activeUsers,
    deleteMessage, deleteChat, blockUser, isUserBlocked, isBlockedMe,
  } = useChat();
  const { initiateCall } = useCall();

  const [text, setText] = useState("");
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState("");
  const [sending, setSending] = useState(false);
  const [menu, setMenu] = useState(false);
  const [activeMsg, setActiveMsg] = useState(null);
  const listRef = useRef(null);
  const fileRef = useRef(null);
  const camRef = useRef(null);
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
  }, [messages, preview]);

  useEffect(() => {
    const close = (e) => menuRef.current && !menuRef.current.contains(e.target) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const pickFile = (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > MAX_FILE) return notifyWarning("File is larger than 30 MB.");
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };

  const clearFile = () => {
    setFile(null);
    setPreview("");
  };

  const upload = async () => {
    const form = new FormData();
    form.append("senderId", currentUserId);
    form.append("file", file);
    const res = await fetch(`${API_URL}/upload-file`, { method: "POST", body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Upload failed");
    return data.fileUrl;
  };

  const send = async () => {
    if (sending || (!text.trim() && !file)) return;
    setSending(true);
    try {
      const fileUrl = file ? await upload() : "";
      await sendMessage(peerId, text.trim(), fileUrl);
      setText("");
      clearFile();
      fetchChatsLists();
    } catch (err) {
      notifyError(err.message);
    } finally {
      setSending(false);
    }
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

      {preview && (
        <div className="m-preview">
          {file && file.type.startsWith("image/") ? (
            <img src={preview} alt="" />
          ) : (
            <div className="m-preview-file">
              <IoDocumentText size={24} /> {file && file.name}
            </div>
          )}
          <button className="m-icon-btn dark" aria-label="Remove file" onClick={clearFile}>
            <IoClose size={22} />
          </button>
        </div>
      )}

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
        <footer className="m-composer">
          <div className="m-composer-box">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && send()}
              placeholder="Message"
            />
            <button className="m-icon-btn dark" aria-label="Attach file" onClick={() => fileRef.current.click()}>
              <IoAttach size={22} />
            </button>
            {!text && (
              <button className="m-icon-btn dark" aria-label="Camera" onClick={() => camRef.current.click()}>
                <IoCamera size={22} />
              </button>
            )}
          </div>
          <button
            className="m-send"
            aria-label="Send"
            disabled={sending || (!text.trim() && !file)}
            onClick={send}
          >
            <IoSend size={20} />
          </button>
          <input ref={fileRef} type="file" hidden onChange={pickFile} />
          <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={pickFile} />
        </footer>
      )}
    </div>
  );
}
