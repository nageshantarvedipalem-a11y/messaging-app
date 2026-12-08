import { useEffect } from "react";
import { Routes, Route, Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useCall } from "../contexts/CallContext";
import CallModal from "../components/Modal/callModal";
import AcceptCallModal from "../components/Modal/AcceptCallModal";
import ChatsScreen from "./ChatsScreen";
import ConversationScreen from "./ConversationScreen";
import CallsScreen from "./CallsScreen";
import ContactsScreen from "./ContactsScreen";
import { SettingsScreen, ProfileScreen, PrivacyScreen } from "./SettingsScreens";
import "./mobile.css";

export default function MobileApp() {
  const { isAuthenticated } = useAuth();
  const { incomingCall, isCalling, isMinimize } = useCall();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isAuthenticated) navigate("/login", { replace: true });
  }, [isAuthenticated, navigate]);

  if (!isAuthenticated) return null;

  return (
    <div className="m-app">
      <Routes>
        <Route path="/" element={<ChatsScreen />} />
        <Route path="/chat/:peerId" element={<ConversationScreen />} />
        <Route path="/call" element={<CallsScreen />} />
        <Route path="/contacts" element={<ContactsScreen />} />
        <Route path="/setting" element={<SettingsScreen />} />
        <Route path="/setting/profile" element={<ProfileScreen />} />
        <Route path="/setting/privacy" element={<PrivacyScreen />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      {incomingCall && (
        <div className="Incomming-call-Modal">
          <AcceptCallModal />
        </div>
      )}
      {isCalling && !incomingCall && (
        <div className={!isMinimize ? "Modal" : "minimize-modal"}>
          <CallModal />
        </div>
      )}
    </div>
  );
}
