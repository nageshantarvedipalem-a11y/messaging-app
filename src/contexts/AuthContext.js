import React, { createContext, useContext, useState } from "react";
import { API_URL } from "../config";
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

  // No password: enter a name and email to start chatting
  const join = async (name, email) => {
    setIsLoading(true);
    try {
      const res = await fetch(`${API_URL}/users/auth/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email }),
      });
      const data = await res.json();
      if (!res.ok || !data.userData) throw new Error(data.msg || "Could not join");
      setUser(data.userData);
      setAuthenticated(true);
      notifySuccess(`Welcome, ${data.userData.name}!`);
    } catch (err) {
      notifyError(err.message || "Something went wrong");
    } finally {
      setIsLoading(false);
    }
  };

  const logOut = () => {
    localStorage.removeItem(STORAGE_KEY);
    setUserState({});
    setAuthenticated(false);
  };

  return (
    <AuthContext.Provider
      value={{ user, setUser, isAuthenticated, setAuthenticated, isLoading, join, logOut }}
    >
      {children}
    </AuthContext.Provider>
  );
};
