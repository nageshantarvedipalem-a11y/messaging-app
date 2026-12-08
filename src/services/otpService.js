// Phone OTP login.
// Today: our backend makes the code and (while OTP_DISPLAY=true on the server)
// sends it back so the app shows it on screen.
// Later: swap requestOtp/verifyOtp for Firebase phone auth
// (signInWithPhoneNumber + confirmationResult.confirm) and keep the same shape.
import { API_URL } from "../config";

async function post(path, body) {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.msg || "Something went wrong");
  return data;
}

// -> { phone, isNewUser, otp? }   (otp only present in on-screen mode)
export const requestOtp = (phone) => post("/users/auth/request-otp", { phone });

// -> { userData }
export const verifyOtp = (phone, otp, name) =>
  post("/users/auth/verify-otp", { phone, otp, name });
