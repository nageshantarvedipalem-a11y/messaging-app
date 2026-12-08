import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  IoArrowBack, IoArrowForward, IoCheckmark, IoClose, IoSearch, IoEllipsisVertical,
  IoPersonAdd, IoExitOutline, IoCamera, IoPencil,
} from "react-icons/io5";
import { useChat } from "../contexts/ChatContext";
import { useToast } from "../contexts/ToastContext";
import { Avatar, TopBar, bubbleTime, dayLabel, colorFor } from "./common";
import Composer, { Attachment, uploadFile } from "./Composer";
import { groupApi, useGroups } from "./GroupsContext";

// ---------- shared: pick contacts ----------
function useContacts(excludeIds = []) {
  const { chatList } = useChat();
  return useMemo(() => {
    const skip = new Set(excludeIds);
    const list = (chatList || []).map((c) => c.userDetail).filter((u) => u && !skip.has(u.userId));
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [chatList, excludeIds]);
}

function MemberPicker({ title, subtitle, contacts, selected, setSelected, onNext, nextLabel, busy }) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? contacts.filter((u) => u.name.toLowerCase().includes(q) || (u.phoneNumber || "").includes(q)) : contacts;
  }, [contacts, query]);
  const toggle = (u) =>
    setSelected((s) => (s.some((x) => x.userId === u.userId) ? s.filter((x) => x.userId !== u.userId) : [...s, u]));

  return (
    <div className="m-screen">
      {searching ? (
        <header className="m-topbar m-topbar-search">
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search contacts" />
          <button className="m-icon-btn" aria-label="Close search" onClick={() => { setSearching(false); setQuery(""); }}>
            <IoClose size={24} />
          </button>
        </header>
      ) : (
        <TopBar back title={title} subtitle={subtitle}>
          <button className="m-icon-btn" aria-label="Search" onClick={() => setSearching(true)}>
            <IoSearch size={22} />
          </button>
        </TopBar>
      )}

      {selected.length > 0 && (
        <div className="m-chips">
          {selected.map((u) => (
            <button key={u.userId} className="m-chip" onClick={() => toggle(u)} aria-label={`Remove ${u.name}`}>
              <span className="m-avatar-wrap">
                <Avatar name={u.name} src={u.profile} size={48} />
                <span className="m-chip-x"><IoClose size={12} /></span>
              </span>
              <span className="m-chip-name">{u.name.split(" ")[0]}</span>
            </button>
          ))}
        </div>
      )}

      <main className="m-content">
        {!contacts.length ? (
          <div className="m-empty small">No contacts to add. Add contacts by phone number first.</div>
        ) : (
          <ul className="m-list">
            {shown.map((u) => {
              const on = selected.some((x) => x.userId === u.userId);
              return (
                <li key={u.userId} onClick={() => toggle(u)} aria-selected={on} role="option">
                  <span className="m-avatar-wrap">
                    <Avatar name={u.name} src={u.profile} />
                    {on && <span className="m-check"><IoCheckmark size={13} /></span>}
                  </span>
                  <div className="m-row-main">
                    <span className="m-row-name">{u.name}</span>
                    <span className="m-row-sub">{u.phoneNumber}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>

      {selected.length > 0 && (
        <button className="m-fab" aria-label={nextLabel} disabled={busy} onClick={onNext}>
          {nextLabel === "Next" ? <IoArrowForward size={24} /> : <IoCheckmark size={26} />}
        </button>
      )}
    </div>
  );
}

// ---------- new group: pick members, then name ----------
export function NewGroupScreen() {
  const navigate = useNavigate();
  const { notifyError } = useToast();
  const { userId, fetchGroups } = useGroups();
  const contacts = useContacts();
  const [selected, setSelected] = useState([]);
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState(null);
  const [iconPreview, setIconPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const iconRef = useRef(null);

  if (step === 1) {
    return (
      <MemberPicker
        title="New group"
        subtitle={selected.length ? `${selected.length} of ${contacts.length} selected` : "Add members"}
        contacts={contacts}
        selected={selected}
        setSelected={setSelected}
        nextLabel="Next"
        onNext={() => setStep(2)}
      />
    );
  }

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const iconUrl = icon ? await uploadFile(icon, userId) : "";
      const data = await groupApi("/create", {
        method: "POST",
        body: { userId, name: name.trim(), icon: iconUrl, memberIds: selected.map((u) => u.userId) },
      });
      await fetchGroups();
      navigate(`/group/${data.group.groupId}`, { replace: true });
    } catch (err) {
      notifyError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="m-screen">
      <TopBar back onBack={() => setStep(1)} title="New group" subtitle="Add a name" />
      <main className="m-content m-pad">
        <div className="m-group-new">
          <button className="m-group-icon-pick" aria-label="Group photo" onClick={() => iconRef.current.click()}>
            {iconPreview ? <img src={iconPreview} alt="" /> : <IoCamera size={28} />}
          </button>
          <input
            className="m-input"
            autoFocus
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
            placeholder="Group name"
          />
          <input
            ref={iconRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files && e.target.files[0];
              e.target.value = "";
              if (f) {
                setIcon(f);
                setIconPreview(URL.createObjectURL(f));
              }
            }}
          />
        </div>
        <div className="m-section">Members: {selected.length}</div>
        <div className="m-member-grid">
          {selected.map((u) => (
            <div key={u.userId} className="m-chip">
              <Avatar name={u.name} src={u.profile} size={48} />
              <span className="m-chip-name">{u.name.split(" ")[0]}</span>
            </div>
          ))}
        </div>
      </main>
      <button className="m-fab" aria-label="Create group" disabled={!name.trim() || busy} onClick={create}>
        <IoCheckmark size={26} />
      </button>
    </div>
  );
}

// ---------- load one group's info ----------
function useGroupInfo(groupId) {
  const { userId, socket } = useGroups();
  const [group, setGroup] = useState(null);
  const [role, setRole] = useState("member");
  const [gone, setGone] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await groupApi(`/${groupId}?userId=${encodeURIComponent(userId)}`);
      setGroup(data.group);
      setRole(data.role);
      setGone(false);
    } catch {
      setGone(true);
    }
  }, [groupId, userId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!socket) return;
    const onUpdate = (e) => e && e.groupId === groupId && load();
    socket.on("groupsUpdated", onUpdate);
    return () => socket.off("groupsUpdated", onUpdate);
  }, [socket, groupId, load]);

  return { group, role, gone, reload: load, setGroup };
}

const memberLine = (group, userId) => {
  if (!group) return "";
  const names = group.members.filter((m) => m.userId !== userId).map((m) => m.name);
  return ["You", ...names].join(", ");
};

// ---------- group conversation ----------
export function GroupChatScreen() {
  const { groupId } = useParams();
  const navigate = useNavigate();
  const { notifyError } = useToast();
  const { userId, socket, markRead, groups, fetchGroups } = useGroups();
  const { group, gone } = useGroupInfo(groupId);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [menu, setMenu] = useState(false);
  const listRef = useRef(null);
  const menuRef = useRef(null);
  const listEntry = groups.find((g) => g.groupId === groupId);

  useEffect(() => {
    let live = true;
    setLoading(true);
    groupApi(`/${groupId}/messages?userId=${encodeURIComponent(userId)}`)
      .then((d) => live && setMessages(d.messages || []))
      .catch(() => live && setMessages([]))
      .finally(() => live && setLoading(false));
    markRead(groupId);
    return () => {
      live = false;
    };
  }, [groupId, userId, markRead]);

  useEffect(() => {
    if (!socket) return;
    const onMsg = (m) => {
      if (!m || m.groupId !== groupId) return;
      setMessages((list) => (list.some((x) => x._id === m._id) ? list : [...list, m]));
      markRead(groupId);
    };
    socket.on("groupMessageReceived", onMsg);
    return () => socket.off("groupMessageReceived", onMsg);
  }, [socket, groupId, markRead]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages]);

  useEffect(() => {
    const close = (e) => menuRef.current && !menuRef.current.contains(e.target) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const send = (text, fileUrl) =>
    new Promise((resolve, reject) => {
      if (!socket || !socket.connected) return reject(new Error("Not connected. Check your internet."));
      socket.timeout(15000).emit("groupMessage", { groupId, senderId: userId, message: text, fileUrl }, (err, res) => {
        if (err) return reject(new Error("Message not sent. Try again."));
        if (res && res.error) return reject(new Error(res.error));
        if (res && res.message) {
          setMessages((list) => (list.some((x) => x._id === res.message._id) ? list : [...list, res.message]));
        }
        resolve();
      });
    });

  const leave = async () => {
    setMenu(false);
    if (!window.confirm(`Exit "${group ? group.name : "this group"}"?`)) return;
    try {
      await groupApi(`/${groupId}/members/${encodeURIComponent(userId)}?userId=${encodeURIComponent(userId)}`, { method: "DELETE" });
      await fetchGroups();
      navigate("/", { replace: true });
    } catch (err) {
      notifyError(err.message);
    }
  };

  const title = group ? group.name : listEntry ? listEntry.name : "Group";
  const icon = group ? group.icon : listEntry && listEntry.icon;
  let lastDay = "";
  let lastSender = "";

  return (
    <div className="m-screen m-chat">
      <header className="m-topbar m-chat-top">
        <button className="m-icon-btn" aria-label="Back" onClick={() => navigate("/")}>
          <IoArrowBack size={24} />
        </button>
        <button className="m-chat-head" onClick={() => !gone && navigate(`/group/${groupId}/info`)}>
          <Avatar name={title} src={icon} size={38} group />
          <div className="m-topbar-title">
            <span>{title}</span>
            <small>{gone ? "You're no longer a member" : group ? memberLine(group, userId) : "tap for group info"}</small>
          </div>
        </button>
        {!gone && (
          <div className="m-topbar-actions">
            <div className="m-menu-wrap" ref={menuRef}>
              <button className="m-icon-btn" aria-label="Menu" onClick={() => setMenu((m) => !m)}>
                <IoEllipsisVertical size={22} />
              </button>
              {menu && (
                <div className="m-menu">
                  <button onClick={() => navigate(`/group/${groupId}/info`)}>Group info</button>
                  <button onClick={leave}>Exit group</button>
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="m-messages" ref={listRef}>
        {loading && !messages.length && <div className="m-chat-hint">Loading…</div>}
        {messages.map((m) => {
          const day = dayLabel(m.timestamp);
          const showDay = day !== lastDay;
          lastDay = day;
          if (m.kind === "system") {
            lastSender = "";
            return (
              <Fragment key={m._id}>
                {showDay && <div className="m-day">{day}</div>}
                <div className="m-system">{m.message}</div>
              </Fragment>
            );
          }
          const mine = m.senderId === userId;
          const showName = !mine && (m.senderId !== lastSender || showDay);
          lastSender = m.senderId;
          return (
            <Fragment key={m._id}>
              {showDay && <div className="m-day">{day}</div>}
              <div className={`m-bubble-row ${mine ? "mine" : ""} ${showName ? "first" : ""}`}>
                <div className={`m-bubble ${mine ? "mine" : ""}`}>
                  {showName && (
                    <span className="m-sender" style={{ color: colorFor(m.senderName) }}>
                      {m.senderName || "Former member"}
                    </span>
                  )}
                  {m.fileUrl && <Attachment url={m.fileUrl} />}
                  {m.message && <span className="m-bubble-text">{m.message}</span>}
                  <span className="m-bubble-meta">{bubbleTime(m.timestamp)}</span>
                </div>
              </div>
            </Fragment>
          );
        })}
      </main>

      {gone ? (
        <div className="m-blocked">You can't send messages to this group because you're no longer a member.</div>
      ) : (
        <Composer senderId={userId} onSend={send} />
      )}
    </div>
  );
}

// ---------- group info ----------
export function GroupInfoScreen() {
  const { groupId } = useParams();
  const navigate = useNavigate();
  const { notifyError, notifySuccess } = useToast();
  const { userId, fetchGroups } = useGroups();
  const { group, role, gone, reload } = useGroupInfo(groupId);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [sheet, setSheet] = useState(null);
  const iconRef = useRef(null);
  const isAdmin = role === "admin";

  if (gone) {
    return (
      <div className="m-screen">
        <TopBar back title="Group info" />
        <div className="m-empty">You're no longer a member of this group.</div>
      </div>
    );
  }
  if (!group) {
    return (
      <div className="m-screen">
        <TopBar back title="Group info" />
        <div className="m-empty">Loading…</div>
      </div>
    );
  }

  const q = (id) => encodeURIComponent(id);
  const patch = async (body) => {
    try {
      await groupApi(`/${groupId}`, { method: "PATCH", body: { userId, ...body } });
      await reload();
      fetchGroups();
    } catch (err) {
      notifyError(err.message);
    }
  };

  const removeMember = async (m) => {
    setSheet(null);
    if (!window.confirm(`Remove ${m.name} from "${group.name}"?`)) return;
    try {
      await groupApi(`/${groupId}/members/${q(m.userId)}?userId=${q(userId)}`, { method: "DELETE" });
      reload();
    } catch (err) {
      notifyError(err.message);
    }
  };

  const makeAdmin = async (m) => {
    setSheet(null);
    try {
      await groupApi(`/${groupId}/admins/${q(m.userId)}`, { method: "POST", body: { userId } });
      notifySuccess(`${m.name} is now a group admin`);
      reload();
    } catch (err) {
      notifyError(err.message);
    }
  };

  const leave = async () => {
    if (!window.confirm(`Exit "${group.name}"?`)) return;
    try {
      await groupApi(`/${groupId}/members/${q(userId)}?userId=${q(userId)}`, { method: "DELETE" });
      await fetchGroups();
      navigate("/", { replace: true });
    } catch (err) {
      notifyError(err.message);
    }
  };

  return (
    <div className="m-screen">
      <TopBar back title="Group info" />
      <main className="m-content">
        <section className="m-group-hero">
          <button
            className="m-hero-avatar"
            disabled={!isAdmin}
            aria-label="Change group photo"
            onClick={() => iconRef.current.click()}
          >
            <Avatar name={group.name} src={group.icon} size={104} group />
            {isAdmin && (
              <span className="m-hero-cam">
                <IoCamera size={18} />
              </span>
            )}
          </button>
          <input
            ref={iconRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files && e.target.files[0];
              e.target.value = "";
              if (!f) return;
              try {
                patch({ icon: await uploadFile(f, userId) });
              } catch (err) {
                notifyError(err.message);
              }
            }}
          />
          {editing ? (
            <div className="m-inline-edit">
              <input
                className="m-input"
                autoFocus
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && name.trim()) {
                    setEditing(false);
                    patch({ name: name.trim() });
                  }
                }}
              />
              <button
                className="m-icon-btn green"
                aria-label="Save name"
                disabled={!name.trim()}
                onClick={() => {
                  setEditing(false);
                  patch({ name: name.trim() });
                }}
              >
                <IoCheckmark size={22} />
              </button>
            </div>
          ) : (
            <h2>
              {group.name}
              {isAdmin && (
                <button
                  className="m-icon-btn dark"
                  aria-label="Edit group name"
                  onClick={() => {
                    setName(group.name);
                    setEditing(true);
                  }}
                >
                  <IoPencil size={18} />
                </button>
              )}
            </h2>
          )}
          <p>Group · {group.members.length} members</p>
        </section>

        <div className="m-section">{group.members.length} members</div>
        <ul className="m-list">
          {isAdmin && (
            <li onClick={() => navigate(`/group/${groupId}/add`)}>
              <span className="m-action-icon">
                <IoPersonAdd size={20} />
              </span>
              <span className="m-row-name">Add members</span>
            </li>
          )}
          {group.members.map((m) => {
            const me = m.userId === userId;
            return (
              <li key={m.userId} onClick={() => !me && setSheet(m)}>
                <Avatar name={m.name} src={m.profile} />
                <div className="m-row-main">
                  <div className="m-row-top">
                    <span className="m-row-name">{me ? "You" : m.name}</span>
                    {m.role === "admin" && <span className="m-tag">Group admin</span>}
                  </div>
                  <span className="m-row-sub">{m.phoneNumber}</span>
                </div>
              </li>
            );
          })}
        </ul>

        <ul className="m-list m-danger-list">
          <li onClick={leave}>
            <IoExitOutline size={22} />
            <span>Exit group</span>
          </li>
        </ul>
      </main>

      {sheet && (
        <div className="m-sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="m-sheet m-sheet-menu" onClick={(e) => e.stopPropagation()}>
            <h3>{sheet.name}</h3>
            <button onClick={() => navigate(`/chat/${sheet.userId}`)}>Message {sheet.name}</button>
            {isAdmin && sheet.role !== "admin" && <button onClick={() => makeAdmin(sheet)}>Make group admin</button>}
            {isAdmin && (
              <button className="danger" onClick={() => removeMember(sheet)}>
                Remove {sheet.name}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- add members (admins) ----------
export function AddMembersScreen() {
  const { groupId } = useParams();
  const navigate = useNavigate();
  const { notifyError } = useToast();
  const { userId } = useGroups();
  const { group } = useGroupInfo(groupId);
  const existing = useMemo(() => (group ? group.members.map((m) => m.userId) : []), [group]);
  const contacts = useContacts(existing);
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);

  const add = async () => {
    setBusy(true);
    try {
      await groupApi(`/${groupId}/members`, {
        method: "POST",
        body: { userId, memberIds: selected.map((u) => u.userId) },
      });
      navigate(-1);
    } catch (err) {
      notifyError(err.message);
      setBusy(false);
    }
  };

  return (
    <MemberPicker
      title="Add members"
      subtitle={group ? group.name : ""}
      contacts={contacts}
      selected={selected}
      setSelected={setSelected}
      nextLabel="Add"
      busy={busy}
      onNext={add}
    />
  );
}

