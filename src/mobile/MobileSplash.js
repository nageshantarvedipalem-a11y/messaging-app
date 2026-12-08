import logo from "../assets/logo/logo.svg";
import { APP_NAME } from "../config";

const MobileSplash = () => (
  <div className="m-splash">
    <div className="m-splash-center">
      <div className="m-splash-logo">
        <img src={logo} alt="" />
      </div>
      <span className="m-splash-name">{APP_NAME}</span>
    </div>
    <div className="m-splash-foot">Chat · Call · Share</div>
  </div>
);

export default MobileSplash;
