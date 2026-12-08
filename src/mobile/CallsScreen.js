import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { IoCall, IoVideocam, IoArrowUp, IoArrowDown, IoEllipsisVertical, IoTrashOutline } from "react-icons/io5";
import { MdAddIcCall } from "react-icons/md";
import { useCallLogs } from "../contexts/CallLogsContext";
import { useCall } from "../contexts/CallContext";
import { Avatar, callTime, TopBar } from "./common";
import BottomNav from "./BottomNav";

export default function CallsScreen() {
  const navigate = useNavigate();
  const { callHistory, fetchCallHistory, deleteCallLog, deleteAllCallLogs } = useCallLogs();
  const { initiateCall } = useCall();
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    fetchCallHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const calls = callHistory || [];

  return (
    <div className="m-screen">
      <TopBar title="Calls">
        <div className="m-menu-wrap">
          <button className="m-icon-btn" aria-label="Menu" onClick={() => setMenu((m) => !m)}>
            <IoEllipsisVertical size={22} />
          </button>
          {menu && (
            <div className="m-menu">
              <button
                onClick={() => {
                  setMenu(false);
                  setEditing((e) => !e);
                }}
              >
                {editing ? "Done" : "Edit call log"}
              </button>
              <button
                onClick={async () => {
                  setMenu(false);
                  if (window.confirm("Clear your whole call log?")) {
                    await deleteAllCallLogs();
                    fetchCallHistory();
                  }
                }}
              >
                Clear call log
              </button>
            </div>
          )}
        </div>
      </TopBar>

      <main className="m-content">
        {!calls.length ? (
          <div className="m-empty">
            <IoCall size={44} color="#0e9f6e" />
            <p>No calls yet. Start one from a chat.</p>
          </div>
        ) : (
          <>
            <div className="m-section">Recent</div>
            <ul className="m-list">
              {calls.map((c) => {
                const missed = c.status === "missed" && c.callDirection === "incoming";
                const Icon = c.callType === "video" ? IoVideocam : IoCall;
                return (
                  <li key={c._id}>
                    <Avatar name={c.recipient.name} src={c.recipient.profile} />
                    <div className="m-row-main">
                      <span className={`m-row-name ${missed ? "missed" : ""}`}>{c.recipient.name}</span>
                      <span className="m-row-sub">
                        {c.callDirection === "outgoing" ? (
                          <IoArrowUp className="m-dir out" size={14} />
                        ) : (
                          <IoArrowDown className={`m-dir ${missed ? "missed" : "in"}`} size={14} />
                        )}
                        {callTime(c.startedAt)}
                      </span>
                    </div>
                    {editing ? (
                      <button
                        className="m-icon-btn danger"
                        aria-label="Delete call"
                        onClick={async () => {
                          await deleteCallLog(c._id);
                          fetchCallHistory();
                        }}
                      >
                        <IoTrashOutline size={20} />
                      </button>
                    ) : (
                      <button
                        className="m-icon-btn green"
                        aria-label={`Call ${c.recipient.name}`}
                        onClick={() => initiateCall(c.recipient, c.callType)}
                      >
                        <Icon size={22} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </main>

      <button className="m-fab" aria-label="New call" onClick={() => navigate("/contacts?for=call")}>
        <MdAddIcCall size={24} />
      </button>
      <BottomNav />
    </div>
  );
}
