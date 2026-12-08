import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import PhoneInput from "react-phone-input-2";
import "react-phone-input-2/lib/style.css";
import axios from "axios";
import { IoArrowBack, IoCamera } from "react-icons/io5";
import { ClipLoader } from "react-spinners";
import { API_URL, APP_NAME } from "../config";
import { useAuth } from "../contexts/AuthContext";
import { requestOtp, verifyOtp } from "../services/otpService";
import { Avatar } from "./common";
import "./mobile.css";

const RESEND_SECONDS = 30;

export default function MobileLogin() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const { signIn, isAuthenticated } = useAuth();

  const [step, setStep] = useState("phone"); // phone | otp | profile
  const [phone, setPhone] = useState("");
  const [shownOtp, setShownOtp] = useState("");
  const [digits, setDigits] = useState(Array(6).fill(""));
  const [seconds, setSeconds] = useState(RESEND_SECONDS);
  const [newUser, setNewUser] = useState(null); // user created by OTP, needs profile
  const [name, setName] = useState("");
  const [photo, setPhoto] = useState(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const boxes = useRef([]);
  const photoInput = useRef(null);

  useEffect(() => {
    if (isAuthenticated) navigate(safeNext, { replace: true });
  }, [isAuthenticated, navigate, safeNext]);

  useEffect(() => {
    if (step !== "otp" || seconds <= 0) return;
    const t = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [step, seconds]);

  const sendCode = async () => {
    setError("");
    if (phone.replace(/\D/g, "").length < 8) {
      setError("Enter a valid phone number");
      return;
    }
    setBusy(true);
    try {
      const res = await requestOtp("+" + phone);
      setShownOtp(res.otp || "");
      setDigits(Array(6).fill(""));
      setSeconds(RESEND_SECONDS);
      setStep("otp");
      setTimeout(() => boxes.current[0] && boxes.current[0].focus(), 50);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (code) => {
    setError("");
    setBusy(true);
    try {
      const res = await verifyOtp("+" + phone, code);
      if (res.isNewUser) {
        setNewUser(res.userData);
        setStep("profile");
      } else {
        signIn(res.userData);
      }
    } catch (err) {
      setError(err.message);
      setDigits(Array(6).fill(""));
      setTimeout(() => boxes.current[0] && boxes.current[0].focus(), 50);
    } finally {
      setBusy(false);
    }
  };

  const setDigit = (i, value) => {
    const v = value.replace(/\D/g, "");
    if (v.length > 1) {
      // pasted / autofilled code
      const arr = v.slice(0, 6).split("");
      const filled = Array(6).fill("").map((_, k) => arr[k] || "");
      setDigits(filled);
      if (arr.length >= 6) submitCode(filled.join(""));
      else boxes.current[arr.length] && boxes.current[arr.length].focus();
      return;
    }
    const nextDigits = [...digits];
    nextDigits[i] = v;
    setDigits(nextDigits);
    if (v && i < 5) boxes.current[i + 1].focus();
    if (nextDigits.every((d) => d)) submitCode(nextDigits.join(""));
  };

  const onKey = (i, e) => {
    if (e.key === "Backspace" && !digits[i] && i > 0) boxes.current[i - 1].focus();
  };

  const pickPhoto = (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    setPhoto(f);
    setPhotoPreview(URL.createObjectURL(f));
  };

  const saveProfile = async () => {
    setError("");
    if (!name.trim()) {
      setError("Enter your name");
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append("userId", newUser.userId);
      form.append("name", name.trim());
      if (photo) form.append("profileImage", photo);
      const res = await axios.patch(`${API_URL}/users/auth/update-user`, form);
      signIn(res.data.user);
    } catch (err) {
      setError(err.response?.data?.message || "Could not save profile");
    } finally {
      setBusy(false);
    }
  };

  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");

  return (
    <div className="m-auth">
      {step === "phone" && (
        <div className="m-auth-body">
          <h1>Enter your phone number</h1>
          <p className="m-muted">{APP_NAME} will send a 6-digit code to verify your phone number.</p>
          <PhoneInput
            country="in"
            value={phone}
            onChange={setPhone}
            enableSearch
            countryCodeEditable={false}
            onEnterKeyPress={sendCode}
            containerClass="m-phone"
            inputProps={{ name: "phone", autoFocus: true, inputMode: "tel" }}
          />
          {error && <div className="m-error">{error}</div>}
          <button className="m-btn" disabled={busy} onClick={sendCode}>
            Continue
          </button>
        </div>
      )}

      {step === "otp" && (
        <div className="m-auth-body">
          <button className="m-auth-back" aria-label="Back" onClick={() => setStep("phone")}>
            <IoArrowBack size={24} />
          </button>
          <h1>Verify your number</h1>
          <p className="m-muted">
            Enter the 6-digit code sent to
            <br />
            <strong className="m-dark">+{phone}</strong>
          </p>
          <div className="m-otp-boxes">
            {digits.map((d, i) => (
              <input
                key={i}
                ref={(el) => (boxes.current[i] = el)}
                value={d}
                inputMode="numeric"
                autoComplete={i === 0 ? "one-time-code" : "off"}
                maxLength={6}
                onChange={(e) => setDigit(i, e.target.value)}
                onKeyDown={(e) => onKey(i, e)}
                onFocus={(e) => e.target.select()}
              />
            ))}
          </div>
          {error && <div className="m-error">{error}</div>}
          <div className="m-resend">
            Didn't receive the code?
            <br />
            {seconds > 0 ? (
              <span>
                Resend in {mm}:{ss}
              </span>
            ) : (
              <button className="m-link" onClick={sendCode}>
                Resend code
              </button>
            )}
          </div>
          {shownOtp && (
            <div className="m-otp-shown">
              Your code: <strong>{shownOtp}</strong>
              <small>Shown on screen for testing. SMS will be added later.</small>
            </div>
          )}
        </div>
      )}

      {step === "profile" && (
        <div className="m-auth-body">
          <h1>Set up your profile</h1>
          <button className="m-profile-pick" onClick={() => photoInput.current.click()}>
            {photoPreview ? (
              <img src={photoPreview} alt="" />
            ) : (
              <Avatar name={name || "?"} size={120} />
            )}
            <span className="m-profile-cam">
              <IoCamera size={18} />
            </span>
          </button>
          <input ref={photoInput} type="file" accept="image/*" hidden onChange={pickPhoto} />
          <label className="m-label">Your name</label>
          <input
            className="m-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Type your name"
            autoFocus
          />
          {error && <div className="m-error">{error}</div>}
          <button className="m-btn" disabled={busy} onClick={saveProfile}>
            Continue
          </button>
        </div>
      )}

      {busy && (
        <div className="m-busy">
          <ClipLoader color="#0e9f6e" size={28} />
        </div>
      )}
    </div>
  );
}
