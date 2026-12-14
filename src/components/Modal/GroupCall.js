import { useState } from "react";
import { IoPersonAddOutline, IoCloseSharp } from "react-icons/io5";
import NameIcon from "../NameIcon";
import { useCall } from "../../contexts/CallContext";
import { useChat } from "../../contexts/ChatContext";
import { useAuth } from "../../contexts/AuthContext";

export const MAX_CALL_SIZE = 4;

// Attach a MediaStream to a <video>/<audio> element once
const attach = (stream) => (el) => {
  if (el && stream && el.srcObject !== stream) el.srcObject = stream;
};

function Tile({ name, profile, stream, isVideo, isMe }) {
  const hasVideo = isVideo && stream && stream.getVideoTracks().some((t) => t.enabled && t.readyState === "live");
  return (
    <div className="group-call-tile">
      {hasVideo ? (
        <video ref={attach(stream)} autoPlay playsInline muted={isMe} className="group-call-video" />
      ) : (
        <div className="group-call-avatar">
          {profile ? <img src={profile} alt="" /> : <NameIcon name={name} size={56} />}
          {!isMe && !stream && <span className="group-call-status">Connecting…</span>}
          {/* Voice call (or camera off): still play their audio */}
          {!isMe && stream && <audio ref={attach(stream)} autoPlay />}
        </div>
      )}
      <span className="group-call-name">{isMe ? "You" : name}</span>
    </div>
  );
}

// Grid of everyone in a group call (up to 4 people)
export function GroupCallGrid() {
  const { participants, currentStream, currentCallType } = useCall();
  const { user } = useAuth();
  const isVideo = currentCallType === "video";
  const count = participants.length + 1;
  return (
    <div className={`group-call-grid count-${count}`}>
      {participants.map((p) => (
        <Tile key={p.userId} {...p} isVideo={isVideo} />
      ))}
      <Tile name={user.name} profile={user.profile} stream={currentStream.current} isVideo={isVideo} isMe />
    </div>
  );
}

// "Add person" button + contact picker
export function AddPersonButton() {
  const { participants, addToCall, recipientUser, callerDetails } = useCall();
  const { chatList } = useChat();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(null);

  if (participants.length + 1 >= MAX_CALL_SIZE) return null;
  const inCall = new Set([
    ...participants.map((p) => p.userId),
    recipientUser && recipientUser.userId,
    callerDetails && callerDetails.userId,
  ]);
  const contacts = (chatList || [])
    .map((c) => c.userDetail)
    .filter((u) => u && u.userId && !inCall.has(u.userId));

  return (
    <>
      <div className="call-handlers" title="Add person" onClick={() => setOpen(true)}>
        <IoPersonAddOutline size={20} className="call-handlers-icon" />
      </div>
      {open && (
        <div className="add-person-panel" onClick={(e) => e.stopPropagation()}>
          <div className="add-person-head">
            <span>Add to call</span>
            <IoCloseSharp size={22} style={{ cursor: "pointer" }} onClick={() => setOpen(false)} />
          </div>
          {!contacts.length && <p className="add-person-empty">No other contacts to add.</p>}
          {contacts.map((u) => (
            <button
              key={u.userId}
              className="add-person-row"
              disabled={busy === u.userId}
              onClick={async () => {
                setBusy(u.userId);
                const res = await addToCall(u);
                setBusy(null);
                if (!res.error) setOpen(false);
              }}
            >
              {u.profile ? <img src={u.profile} alt="" /> : <NameIcon name={u.name} size={36} />}
              <span>{u.name}</span>
              <span className="add-person-action">{busy === u.userId ? "Calling…" : "Call"}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
