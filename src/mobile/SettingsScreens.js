import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import {
  IoKeyOutline, IoLockClosedOutline, IoShareSocialOutline, IoLogOutOutline,
  IoChevronForward, IoCamera, IoPersonOutline, IoCallOutline,
} from "react-icons/io5";
import { API_URL, APP_NAME } from "../config";
import { useAuth } from "../contexts/AuthContext";
import { useChat } from "../contexts/ChatContext";
import { useToast } from "../contexts/ToastContext";
import { Avatar, TopBar } from "./common";
import BottomNav from "./BottomNav";

function Row({ icon, title, sub, onClick, danger }) {
  return (
    <li className={`m-setting-row ${danger ? "danger" : ""}`} onClick={onClick}>
      <span className="m-setting-icon">{icon}</span>
      <div className="m-row-main">
        <span className="m-row-name">{title}</span>
        {sub && <span className="m-row-sub">{sub}</span>}
      </div>
      {!danger && <IoChevronForward className="m-chevron" />}
    </li>
  );
}

export function SettingsScreen() {
  const navigate = useNavigate();
  const { user, logOut } = useAuth();

  const invite = async () => {
    const data = { title: APP_NAME, text: `Let's chat on ${APP_NAME}!`, url: window.location.origin };
    if (navigator.share) {
      try {
        await navigator.share(data);
      } catch {}
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(`${data.text} ${data.url}`);
      alert("Invite link copied.");
    }
  };

  return (
    <div className="m-screen">
      <TopBar title="Settings" />
      <main className="m-content">
        <div className="m-profile-card" onClick={() => navigate("/setting/profile")}>
          <Avatar name={user.name} src={user.profile} size={64} />
          <div className="m-row-main">
            <span className="m-profile-name">{user.name}</span>
            <span className="m-row-sub">{user.phoneNumber}</span>
          </div>
          <IoChevronForward className="m-chevron" />
        </div>
        <ul className="m-list">
          <Row icon={<IoKeyOutline size={22} />} title="Account" sub="Name, profile photo, phone number" onClick={() => navigate("/setting/profile")} />
          <Row icon={<IoLockClosedOutline size={22} />} title="Privacy" sub="Blocked contacts" onClick={() => navigate("/setting/privacy")} />
          <Row icon={<IoShareSocialOutline size={22} />} title="Invite a friend" onClick={invite} />
          <Row
            icon={<IoLogOutOutline size={22} />}
            title="Log out"
            danger
            onClick={() => {
              logOut();
              navigate("/login");
            }}
          />
        </ul>
      </main>
      <BottomNav />
    </div>
  );
}

export function ProfileScreen() {
  const { user, setUser } = useAuth();
  const { notifySuccess, notifyError } = useToast();
  const [name, setName] = useState(user.name || "");
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);

  const save = async (fields) => {
    setSaving(true);
    try {
      const form = new FormData();
      form.append("userId", user.userId);
      Object.entries(fields).forEach(([k, v]) => form.append(k, v));
      const res = await axios.patch(`${API_URL}/users/auth/update-user`, form);
      setUser(res.data.user);
      notifySuccess("Profile updated");
    } catch (err) {
      notifyError(err.response?.data?.message || "Could not update profile");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="m-screen">
      <TopBar back title="Profile" />
      <main className="m-content m-pad">
        <button className="m-profile-pick" onClick={() => fileRef.current.click()} disabled={saving}>
          <Avatar name={user.name} src={user.profile} size={130} />
          <span className="m-profile-cam">
            <IoCamera size={18} />
          </span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => e.target.files[0] && save({ profileImage: e.target.files[0] })}
        />
        <div className="m-field">
          <IoPersonOutline size={22} />
          <div className="m-row-main">
            <label className="m-label">Name</label>
            <input className="m-input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        </div>
        <button className="m-btn" disabled={saving || !name.trim() || name.trim() === user.name} onClick={() => save({ name: name.trim() })}>
          Save name
        </button>
        <div className="m-field">
          <IoCallOutline size={22} />
          <div className="m-row-main">
            <label className="m-label">Phone</label>
            <span className="m-dark">{user.phoneNumber}</span>
          </div>
        </div>
      </main>
    </div>
  );
}

export function PrivacyScreen() {
  const { user } = useAuth();
  const { chatList, fetchBlockedUsers } = useChat();
  const { notifyError } = useToast();
  const [blocked, setBlocked] = useState([]);

  const load = async () => setBlocked((await fetchBlockedUsers(user.userId)) || []);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const unblock = async (id) => {
    try {
      await fetch(`${API_URL}/users/auth/block-user/${user.userId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blockedUserId: id }),
      });
      load();
    } catch {
      notifyError("Could not unblock");
    }
  };

  const nameOf = (id) => {
    const row = (chatList || []).find((c) => c.chatPartner.peerId === id);
    return row && row.userDetail ? row.userDetail : { name: id, phoneNumber: "" };
  };

  return (
    <div className="m-screen">
      <TopBar back title="Privacy" />
      <main className="m-content">
        <div className="m-section">Blocked contacts</div>
        {!blocked.length ? (
          <div className="m-empty small">You haven't blocked anyone.</div>
        ) : (
          <ul className="m-list">
            {blocked.map((id) => {
              const u = nameOf(id);
              return (
                <li key={id}>
                  <Avatar name={u.name} src={u.profile} />
                  <div className="m-row-main">
                    <span className="m-row-name">{u.name}</span>
                    <span className="m-row-sub">{u.phoneNumber}</span>
                  </div>
                  <button className="m-btn m-btn-small m-btn-outline" onClick={() => unblock(id)}>
                    Unblock
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="m-note">Blocked contacts can't message or call you.</p>
      </main>
    </div>
  );
}
