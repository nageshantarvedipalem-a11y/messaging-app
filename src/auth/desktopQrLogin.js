import { useEffect, useRef, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { io } from "socket.io-client";
import { MdOutlineRefresh, MdLockOutline } from "react-icons/md";
import logo from "../assets/logo/logo.svg";
import { API_URL, APP_NAME } from "../config";
import { useAuth } from "../contexts/AuthContext";
import PhoneLogin from "./phoneLogin";
import { createLinkKey, unwrapIdentity, e2eSupported } from "../services/e2e";
import "./desktopQrLogin.css";

function DesktopQrLogin() {
  const navigate = useNavigate();
  const { signIn, isAuthenticated } = useAuth();
  const [mode, setMode] = useState("qr"); // "qr" | "phone"
  const [remember, setRemember] = useState(true);
  const [token, setToken] = useState("");
  const [expired, setExpired] = useState(false);
  const socketRef = useRef(null);
  const timerRef = useRef(null);
  const rememberRef = useRef(remember);
  const linkKeyRef = useRef(null); // one-time key so the phone can send our encryption key
  const [linkParam, setLinkParam] = useState("");
  rememberRef.current = remember;

  useEffect(() => {
    if (isAuthenticated) navigate("/", { replace: true });
  }, [isAuthenticated, navigate]);

  const requestToken = useCallback(async () => {
    if (e2eSupported()) {
      const lk = await createLinkKey();
      linkKeyRef.current = lk.privateKey;
      setLinkParam(lk.publicParam);
    }
    const s = socketRef.current;
    if (!s) return;
    setExpired(false);
    setToken("");
    s.emit("link:create", null, ({ token, expiresIn }) => {
      setToken(token);
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setExpired(true), expiresIn);
    });
  }, []);

  useEffect(() => {
    if (mode !== "qr") return;
    const s = io(API_URL);
    socketRef.current = s;
    s.on("connect", requestToken);
    s.on("link:approved", async ({ userData, keyBundle }) => {
      // Keep the phone's encryption key so old and new messages can be read here
      if (keyBundle) await unwrapIdentity(keyBundle, linkKeyRef.current, userData.userId);
      clearTimeout(timerRef.current);
      signIn(userData, rememberRef.current);
    });
    return () => {
      clearTimeout(timerRef.current);
      s.disconnect();
      socketRef.current = null;
    };
  }, [mode, requestToken, signIn]);

  const linkUrl = token
    ? `${window.location.origin}/link?token=${token}${linkParam ? `&k=${linkParam}` : ""}`
    : "";

  return (
    <div className="dq-page">
      <header className="dq-brand">
        <img src={logo} alt="" />
        <span>{APP_NAME}</span>
      </header>

      <main className="dq-card">
        {mode === "qr" ? (
          <>
            <div className="dq-left">
              <h1>Use {APP_NAME} on your computer</h1>
              <ol className="dq-steps">
                <li>
                  <span className="dq-num">1</span>
                  Open {APP_NAME} on your phone and log in with your number
                </li>
                <li>
                  <span className="dq-num">2</span>
                  Point your phone's camera at this QR code
                </li>
                <li>
                  <span className="dq-num">3</span>
                  Open the link and tap <strong>Link this computer</strong>
                </li>
              </ol>
            </div>

            <div className="dq-right">
              <div className={`dq-qr ${expired ? "dq-qr-expired" : ""}`} data-link={linkUrl}>
                {linkUrl ? (
                  <QRCodeSVG value={linkUrl} size={232} level="M" marginSize={2} />
                ) : (
                  <div className="dq-qr-loading">Loading QR code…</div>
                )}
                {expired && (
                  <button className="dq-refresh" onClick={requestToken}>
                    <MdOutlineRefresh size={28} />
                    <span>Get a new code</span>
                  </button>
                )}
              </div>
            </div>

            <div className="dq-bottom">
              <label className="dq-remember">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                Keep me logged in on this computer
              </label>
              <button className="dq-switch" onClick={() => setMode("phone")}>
                Log in with phone number ›
              </button>
            </div>
          </>
        ) : (
          <div className="dq-phone">
            <PhoneLogin embedded remember={remember} onBack={() => setMode("qr")} />
          </div>
        )}
      </main>

      <footer className="dq-footer">
        <MdLockOutline /> Codes expire after 2 minutes and work only once
      </footer>
    </div>
  );
}

export default DesktopQrLogin;
