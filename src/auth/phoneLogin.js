import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import PhoneInput from "react-phone-input-2";
import "react-phone-input-2/lib/style.css";
import { ClipLoader } from "react-spinners";
import logo from "../assets/logo/logo.svg";
import { useAuth } from "../contexts/AuthContext";
import { APP_NAME } from "../config";
import { requestOtp, verifyOtp } from "../services/otpService";
import "./styles.css";

function PhoneLogin({ remember = true, onBack, embedded = false }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const { signIn, isAuthenticated, notifyError } = useAuth();

  const [step, setStep] = useState("phone"); // "phone" | "otp"
  const [phone, setPhone] = useState(""); // digits incl. country code, no "+"
  const [name, setName] = useState("");
  const [isNewUser, setIsNewUser] = useState(false);
  const [shownOtp, setShownOtp] = useState(""); // on-screen OTP (until SMS/Firebase)
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isAuthenticated) navigate(safeNext, { replace: true });
  }, [isAuthenticated, navigate, safeNext]);

  const sendOtp = async (e) => {
    e && e.preventDefault();
    setError("");
    if (phone.replace(/\D/g, "").length < 8) {
      setError("Enter a valid phone number");
      return;
    }
    setLoading(true);
    try {
      const res = await requestOtp("+" + phone);
      setIsNewUser(res.isNewUser);
      setShownOtp(res.otp || "");
      setOtp("");
      setStep("otp");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const confirmOtp = async (e) => {
    e.preventDefault();
    setError("");
    if (!/^\d{6}$/.test(otp)) {
      setError("Enter the 6-digit OTP");
      return;
    }
    if (isNewUser && !name.trim()) {
      setError("Enter your name");
      return;
    }
    setLoading(true);
    try {
      const res = await verifyOtp("+" + phone, otp, name.trim());
      signIn(res.userData, remember);
    } catch (err) {
      setError(err.message);
      notifyError && notifyError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const form = (
      <div className="form-container">
        <div className="title-container">
          <div className="auth-logo-container">
            <img className="logo-icon" src={logo} alt="logo" />
          </div>
          <span className="sign-with">{APP_NAME}</span>
        </div>

        {step === "phone" ? (
          <form onSubmit={sendOtp} className="sign-form">
            <div className="input-wrapper">
              <label>Phone number</label>
              <PhoneInput
                country="in"
                value={phone}
                onChange={setPhone}
                enableSearch
                onEnterKeyPress={sendOtp}
                containerClass="phone-input"
                inputProps={{ name: "phone", autoFocus: true }}
              />
            </div>
            {error && <span className="error">{error}</span>}
            <div className="input-wrapper">
              <input type="submit" value="Send OTP" />
            </div>
          </form>
        ) : (
          <form onSubmit={confirmOtp} className="sign-form">
            <div className="otp-sent-to">
              OTP sent to <strong>+{phone}</strong>{" "}
              <button type="button" className="link-btn" onClick={() => setStep("phone")}>
                Change
              </button>
            </div>

            {isNewUser && (
              <div className="input-wrapper">
                <label>Your name</label>
                <input
                  className="inputField"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="name"
                />
              </div>
            )}

            <div className="input-wrapper">
              <label>Enter OTP</label>
              <input
                className="inputField otp-field"
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="6-digit code"
                autoFocus={!isNewUser}
              />
            </div>

            {shownOtp && (
              <div className="otp-display">
                Your OTP is <strong>{shownOtp}</strong>
                <small>Shown on screen for testing. SMS will be added later.</small>
              </div>
            )}

            {error && <span className="error">{error}</span>}
            <div className="input-wrapper">
              <input type="submit" value="Verify & continue" />
            </div>
            <button type="button" className="link-btn resend" onClick={sendOtp}>
              Resend OTP
            </button>
          </form>
        )}
        {onBack && (
          <button type="button" className="link-btn back-to-qr" onClick={onBack}>
            ← Log in with QR code instead
          </button>
        )}
      </div>
  );

  return (
    <div className={embedded ? "phone-login-embedded" : "sign-container"}>
      {form}
      {loading && (
        <div className="loading-animation-container">
          <div className="loading-animation">
            <ClipLoader color="#01A066" loading size={19} />
            <span style={{ color: "white" }}>Please wait...</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default PhoneLogin;
