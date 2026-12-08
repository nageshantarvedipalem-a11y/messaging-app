import { useEffect, useState } from "react";
import PhoneLogin from "./phoneLogin";
import DesktopQrLogin from "./desktopQrLogin";

// Large screens with a mouse get the QR screen; phones/tablets get phone + OTP.
const DESKTOP_QUERY = "(min-width: 900px) and (pointer: fine)";
const isDesktop = () =>
  typeof window !== "undefined" && window.matchMedia && window.matchMedia(DESKTOP_QUERY).matches;

function Login() {
  const [desktop, setDesktop] = useState(isDesktop());
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => setDesktop(mq.matches);
    mq.addEventListener ? mq.addEventListener("change", onChange) : mq.addListener(onChange);
    return () =>
      mq.removeEventListener ? mq.removeEventListener("change", onChange) : mq.removeListener(onChange);
  }, []);
  return desktop ? <DesktopQrLogin /> : <PhoneLogin />;
}

export default Login;
