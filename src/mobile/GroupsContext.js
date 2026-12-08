import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { API_URL } from "../config";
import { useAuth } from "../contexts/AuthContext";
import { useChat } from "../contexts/ChatContext";

const GroupsContext = createContext(null);

export const groupApi = async (path, { method = "GET", body } = {}) => {
  const res = await fetch(`${API_URL}/groups${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data;
};

// Group list + unread total, kept fresh over the socket
export function GroupsProvider({ children }) {
  const { user } = useAuth();
  const { socket } = useChat();
  const userId = user && user.userId;
  const [groups, setGroups] = useState([]);
  const [totalUnseen, setTotalUnseen] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const openGroup = useRef(""); // group whose chat is on screen
  const timer = useRef(null);

  const fetchGroups = useCallback(async () => {
    if (!userId) return;
    try {
      const data = await groupApi(`/list/${encodeURIComponent(userId)}`);
      setGroups(data.groups || []);
      setTotalUnseen(data.totalUnseen || 0);
    } catch (err) {
      console.error("groups:", err.message);
    } finally {
      setLoaded(true);
    }
  }, [userId]);

  // Coalesce bursts of socket events into one refetch
  const refreshSoon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(fetchGroups, 250);
  }, [fetchGroups]);

  useEffect(() => {
    fetchGroups();
  }, [fetchGroups]);

  useEffect(() => {
    if (!socket) return;
    socket.on("groupMessageReceived", refreshSoon);
    socket.on("groupsUpdated", refreshSoon);
    socket.on("connect", refreshSoon);
    return () => {
      socket.off("groupMessageReceived", refreshSoon);
      socket.off("groupsUpdated", refreshSoon);
      socket.off("connect", refreshSoon);
      clearTimeout(timer.current);
    };
  }, [socket, refreshSoon]);

  const markRead = useCallback(
    async (groupId) => {
      if (!userId || !groupId) return;
      try {
        await groupApi(`/${groupId}/read`, { method: "POST", body: { userId } });
        setGroups((gs) => {
          const g = gs.find((x) => x.groupId === groupId);
          if (g && g.unseen) setTotalUnseen((t) => Math.max(0, t - g.unseen));
          return gs.map((x) => (x.groupId === groupId ? { ...x, unseen: 0 } : x));
        });
      } catch {}
    },
    [userId]
  );

  return (
    <GroupsContext.Provider value={{ groups, totalUnseen, loaded, fetchGroups, markRead, openGroup, socket, userId }}>
      {children}
    </GroupsContext.Provider>
  );
}

export const useGroups = () => useContext(GroupsContext);
