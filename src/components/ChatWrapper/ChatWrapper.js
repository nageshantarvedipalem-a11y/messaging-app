import React, { useEffect, useState, useRef } from "react";
import { NavLink, useNavigate, Outlet } from "react-router-dom";

//icons
import userIcon from "../../assets/icon/user-icon.png";
import logo from "../../assets/logo/logo.svg";

//css styles
import "./ChatWrapper.css";

// import context
import { useAuth } from "../../contexts/AuthContext";
import { useChat } from "../../contexts/ChatContext";
import { useCall } from "../../contexts/CallContext";

// import react-icons
import { PiChatCircleTextLight } from "react-icons/pi";
import { IoSettingsOutline } from "react-icons/io5";
import { TbPhone } from "react-icons/tb";
import { GoPencil } from "react-icons/go";

// import components
import Modal from "../Modal/callModal";
import AcceptCallModal from "../Modal/AcceptCallModal";

const ChatWrapper = () => {
  // contexts
  const { isAuthenticated, user, logOut: doLogOut } = useAuth();
  const { incomingCall, isCalling, isMinimize } = useCall();

  // hooks
  const navigate = useNavigate();

  // states
  const [isProfileVisible, setIsProfileVisible] = useState(false);
  const { selectedChatUserId, selectedUser } = useChat();

  // ref
  const profileWrapperRef = useRef(null);
  const profileToggleRef = useRef(null);

  const handleProfileImageError = (event) => {
    event.target.src = userIcon;
  };

  useEffect(() => {
    if (!isAuthenticated) {
      navigate("/join", { replace: true });
    }
  }, [user, isAuthenticated]);

  const toggleProfileVisibility = () => {
    setIsProfileVisible((prev) => !prev);
  };

  // Close when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (
        profileWrapperRef.current &&
        !profileWrapperRef.current.contains(event.target) &&
        profileToggleRef.current &&
        !profileToggleRef.current.contains(event.target)
      ) {
        setIsProfileVisible(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const logOut = () => {
    doLogOut();
    navigate("/join");
  };
  return (
    <div className="chat-wrapper">
      <div className="msg-header">
        <div className="logo-container">
          <img src={logo} alt="logo" className="msg-logo" />
        </div>
        <div className="msg-title-wrapper">
          <span className="msg-title">Messaging App</span>
        </div>
      </div>
      <div className="sidebar-and-content-wrapper">
        <div
          className={`msg-sidebar ${
            selectedChatUserId ? "disable-sidebar" : "msg-sidebar"
          }`}
        >
          <div className="msg-icon">
            <div className="logo-container">
              <img src={logo} alt="logo" className="msg-logo" />
            </div>
            <NavLink
              to="/"
              className={({ isActive }) =>
                isActive
                  ? "active-icon msg-sidebar-icon"
                  : "msg-sidebar-icon"
              }
            >
              <PiChatCircleTextLight
                className="msg-sidebar-icon-t"
                color="white"
              />
              <span className="msg-sidebar-icon-title">Chats</span>
            </NavLink>
            <NavLink
              to="/call"
              className={({ isActive }) =>
                isActive
                  ? "active-icon msg-sidebar-icon"
                  : "msg-sidebar-icon"
              }
            >
              <TbPhone className="msg-sidebar-icon-t" color="white" />
              <span className="msg-sidebar-icon-title">Calls</span>
            </NavLink>
          </div>
          <div className="user-and-setting-icon">
            <NavLink
              to="/setting"
              className={({ isActive }) =>
                isActive
                  ? "active-icon msg-sidebar-icon"
                  : "msg-sidebar-icon"
              }
            >
              <IoSettingsOutline
                className="msg-sidebar-icon-t"
                color="white"
              />
              <span className="msg-sidebar-icon-title">Settings</span>
            </NavLink>

            <div className="msg-sidebar-icon msg-user-profile-icon">
              <img
                className="user-profile"
                src={user ? user.profile : userIcon}
                alt={user.name}
                onError={handleProfileImageError}
                title="Profile"
                onClick={toggleProfileVisibility}
                ref={profileToggleRef}
              />
              <span className="msg-sidebar-icon-title">Account</span>
              <div
                ref={profileWrapperRef}
                className={`msg-user-profile-wrapper ${
                  isProfileVisible ? "visible" : "hidden"
                }`}
              >
                <div className="msg-user-profile">
                  <img
                    className="msg-user-profile"
                    src={user ? user.profile : userIcon}
                    alt={user.name}
                    onError={handleProfileImageError}
                    title="Profile"
                  />
                  <div className="msg-edit-profile-icon-wr">
                    <GoPencil color="white" size={16} />
                  </div>
                  <div className="msg-edit-profile-option-wr">
                    <div className="msg-edit-profile-optn-item">
                      <span>View image</span>
                    </div>
                    <div
                      className="msg-edit-profile-optn-item"
                      onClick={() => {
                        navigate("/setting");
                        setIsProfileVisible(false);
                      }}
                    >
                      <span>Change image</span>
                    </div>
                  </div>
                </div>
                <div className="msg-user-name-wr">
                  <span>{user.name}</span>
                  <div
                    className="msg-user-edit-icon-wr"
                    onClick={() => {
                      navigate("/setting");
                      setIsProfileVisible(false);
                    }}
                  >
                    <GoPencil color="white" size={16} />
                  </div>
                </div>
                <div className="msg-user-email-wr">
                  <div className="msg-user-email-lbl-wr">
                    <small>Email address</small>
                    <button
                      className="msg-user-profile-change-email-btn"
                      onClick={() => {
                        navigate("/setting");
                        setIsProfileVisible(false);
                      }}
                    >
                      Change
                    </button>
                  </div>
                  <span className="msg-user-profile-email">{user.email}</span>
                </div>
                <div className="h-line"></div>
                <button
                  className="msg-user-profile-logout-btn"
                  onClick={logOut}
                >
                  Log out
                </button>
                <p className="lgout-note">
                  After logging out, your chats will remain saved and will not
                  be deleted.
                </p>
              </div>
            </div>
          </div>
        </div>
        <div className="msg-outlet">
          <Outlet />
        </div>
      </div>

      {incomingCall && (
        <div className="Incomming-call-Modal">
          <AcceptCallModal />
        </div>
      )}

      {isCalling && !incomingCall && (
        <div className={`${!isMinimize ? "Modal" : "minimize-modal"}`}>
          <Modal />
        </div>
      )}
    </div>
  );
};

export default ChatWrapper;
