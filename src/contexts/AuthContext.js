import React, { createContext, useContext, useState } from "react";
import { useToast } from "./ToastContext";

const AuthContext = createContext();
export const useAuth = () => useContext(AuthContext);

const STORAGE_KEY = "userData";

const readStoredUser = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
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

  const setUser = (u) => {
    setUserState(u || {});
    if (u && u.userId) localStorage.setItem(STORAGE_KEY, JSON.stringify(u));
  };

  // Called after the OTP is verified
  const signIn = (userData) => {
    setUser(userData);
    setAuthenticated(true);
    notifySuccess(`Welcome, ${userData.name}!`);
  };

  const logOut = () => {
    localStorage.removeItem(STORAGE_KEY);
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
