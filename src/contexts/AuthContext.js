import React, { createContext, useContext, useState } from "react";
import { clearChatCache } from "../services/chatCache";
import { useToast } from "./ToastContext";

const AuthContext = createContext();
export const useAuth = () => useContext(AuthContext);

const STORAGE_KEY = "userData";

const readStoredUser = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && parsed.userId ? parsed : null;
  } catch {
    return null;
  }
};

export const AuthProvider = ({ children }) => {
  const { notifySuccess, notifyError } = useToast();
  const stored = readStoredUser();
  const [user, setUserState] = useState(stored || {});
  const [isAuthenticated, setAuthenticated] = useState(!!stored);
  const [isLoading, setIsLoading] = useState(false);

  // remember=false keeps the login only until this browser tab/window closes
  const setUser = (u, remember) => {
    setUserState(u || {});
    if (!u || !u.userId) return;
    const keep = remember === undefined ? !sessionStorage.getItem(STORAGE_KEY) : remember;
    (keep ? localStorage : sessionStorage).setItem(STORAGE_KEY, JSON.stringify(u));
    (keep ? sessionStorage : localStorage).removeItem(STORAGE_KEY);
  };

  // Called after the OTP is verified
  const signIn = (userData, remember = true) => {
    setUser(userData, remember);
    setAuthenticated(true);
    notifySuccess(`Welcome, ${userData.name}!`);
  };

  const logOut = () => {
    clearChatCache(); // don't leave this person's chats on a shared device
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    setUserState({});
    setAuthenticated(false);
  };

  return (
    <AuthContext.Provider
      value={{ user, setUser, isAuthenticated, setAuthenticated, isLoading, setIsLoading, signIn, logOut, notifyError }}
    >
      {children}
    </AuthContext.Provider>
  );
};
