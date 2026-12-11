import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { MdComputer } from "react-icons/md";
import { API_URL, APP_NAME } from "../config";
import { useAuth } from "../contexts/AuthContext";
import "./styles.css";
import { ensureIdentity, wrapIdentityFor } from "../services/e2e";

// Opened on the phone after scanning the desktop QR code
function LinkDevice() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const { user, isAuthenticated } = useAuth();
  const [status, setStatus] = useState("ask"); // ask | busy | done | error
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!isAuthenticated) {
      const next = `/link?token=${encodeURIComponent(token)}`;
      navigate(`/login?next=${encodeURIComponent(next)}`, { replace: true });
    }
  }, [isAuthenticated, navigate, token]);

  const approve = async () => {
    setStatus("busy");
    try {
      // Send our encryption key to the computer, locked with its one-time key
      let keyBundle = null;
      const k = params.get("k");
      if (k) {
        await ensureIdentity(user.userId);
        keyBundle = await wrapIdentityFor(k, user.userId);
      }
      const res = await fetch(`${API_URL}/users/auth/link-approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, userId: user.userId, keyBundle }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.msg || "Could not link");
      setStatus("done");
    } catch (err) {
      setMessage(err.message);
      setStatus("error");
    }
  };

  if (!isAuthenticated) return null;

  return (
    <div className="sign-container">
      <div className="form-container link-device">
        <MdComputer size={56} color="#2dd4a3" />
        {status === "done" ? (
          <>
            <h2>Computer linked</h2>
            <p>You can now use {APP_NAME} on your computer.</p>
            <button className="primary-btn" onClick={() => navigate("/", { replace: true })}>
              Back to chats
            </button>
          </>
        ) : (
          <>
            <h2>Link this computer?</h2>
            <p>
              The computer will be logged in as <strong>{user.name}</strong>
              {user.phoneNumber ? ` (${user.phoneNumber})` : ""}. Only continue if
              you scanned the code on your own computer.
            </p>
            {status === "error" && <span className="error">{message}</span>}
            <button className="primary-btn" disabled={status === "busy"} onClick={approve}>
              {status === "busy" ? "Linking…" : "Link this computer"}
            </button>
            <button className="link-btn" onClick={() => navigate("/", { replace: true })}>
              Cancel
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default LinkDevice;
