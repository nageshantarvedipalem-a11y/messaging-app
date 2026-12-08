import { NavLink } from "react-router-dom";
import { IoChatbubbleEllipsesOutline, IoCallOutline, IoSettingsOutline } from "react-icons/io5";
import { useChat } from "../contexts/ChatContext";
import { useGroups } from "./GroupsContext";

export default function BottomNav() {
  const { totalUnseenMsgCount: direct } = useChat();
  const { totalUnseen: inGroups } = useGroups();
  const totalUnseenMsgCount = (direct || 0) + (inGroups || 0);
  const tab = ({ isActive }) => (isActive ? "m-tab active" : "m-tab");
  return (
    <nav className="m-bottomnav">
      <NavLink to="/" end className={tab}>
        <span className="m-tab-icon">
          <IoChatbubbleEllipsesOutline size={24} />
          {totalUnseenMsgCount > 0 && <b className="m-tab-badge">{totalUnseenMsgCount}</b>}
        </span>
        Chats
      </NavLink>
      <NavLink to="/call" className={tab}>
        <span className="m-tab-icon">
          <IoCallOutline size={24} />
        </span>
        Calls
      </NavLink>
      <NavLink to="/setting" className={tab}>
        <span className="m-tab-icon">
          <IoSettingsOutline size={24} />
        </span>
        Settings
      </NavLink>
    </nav>
  );
}

