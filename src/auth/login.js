import useIsMobile from "../hooks/useIsMobile";
import DesktopQrLogin from "./desktopQrLogin";
import MobileLogin from "../mobile/MobileLogin";

// Computers get the QR screen; phones/tablets get the mobile phone + OTP flow.
function Login() {
  return useIsMobile() ? <MobileLogin /> : <DesktopQrLogin />;
}

export default Login;
