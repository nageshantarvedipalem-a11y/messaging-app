import { API_URL } from "../config";
import React, {
  useContext,
  createContext,
  useMemo,
  useEffect,
  useRef,
  useState,
} from "react";
import { io } from "socket.io-client";
import axios from "axios";

//imports contexts
import { useToast } from "./ToastContext";
import { useAuth } from "./AuthContext";
import { ensureIdentity, encryptFor, decryptText, e2eSupported, NoRecipientKeyError } from "../services/e2e";
import { addToOutbox, loadOutbox, removeFromOutbox, pendingFor } from "../services/outbox";
import { loadChatList, saveChatList, loadMessages, saveMessages } from "../services/chatCache";
import { watchSocket } from "../services/net";

// Decrypt the text of a list of messages (non-encrypted text passes through)
const decryptAll = (list) =>
  Promise.all((list || []).map(async (m) => (m && m.message ? { ...m, message: await decryptText(m.message) } : m)));

//socket
const chatContext = createContext(null);
let socket;
const getSocket = () => {
  if (!socket) {
    socket = io(`${API_URL}`);
    watchSocket(socket);
  }
  return socket;
};

const ChatContext = ({ children }) => {
  //context
  const { isAuthenticated, user } = useAuth();
  const { notifySuccess, notifyError, notifyWarning } = useToast();

  //creating memo
  const socket = useMemo(() => getSocket(), []);

  //states
  const [messages, setMessages] = useState([]);
  const cachedChats = useMemo(() => loadChatList(user && user.userId), [user && user.userId]);
  const [chatList, setChatList] = useState(() => (cachedChats && cachedChats.list) || []);
  const [activeUsers, setActiveUsers] = useState([]);
  const [selectedUser, setSelectedUser] = useState({});

  const [selectedChatUserId, setSelectedChatUserId] = useState("");
  const [totalUnseenMsgCount, setTotalUnseenMsgCount] = useState(() => (cachedChats && cachedChats.unseen) || 0);
  const [currentUserId, setCurrentUserId] = useState();

  const [selectedFilePrev, setSelectedFilePrev] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [productUrl, setProductUrl] = useState(null);
  const [chatId, setChatId] = useState(null);

  const [isRequesting, setIsRequesting] = useState(false);
  const [isCallbackRequest, setIsCallBackRequest] = useState(false);
  const [isUserBlocked, setIsUserBlocked] = useState(false);
  const [isBlockedMe, setIsblockedByMe] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isChatListLoading, setIsChatListLoading] = useState(!cachedChats);
  const [isMessageSent, setIsMessageSent] = useState(false);

  // Text is end-to-end encrypted before it leaves this device.
  // If the contact has no key yet (never opened the app), the message waits
  // in this device's outbox with a clock icon and sends itself later.
  const warnedRef = useRef(new Set());
  const sendMessage = async (peerId, message, fileUrl, productUrl) => {
    if (!socket) return false;
    let body = message;
    if (message && String(message).trim()) {
      if (!e2eSupported()) {
        notifyError("This browser can't encrypt messages. Please update it.");
        return false;
      }
      try {
        await ensureIdentity(user.userId);
        body = await encryptFor(peerId, String(message));
      } catch (err) {
        if (err instanceof NoRecipientKeyError) {
          const item = {
            tempId: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            receiverId: peerId,
            message: String(message),
            fileUrl: fileUrl || null,
            productUrl: productUrl || null,
            timestamp: new Date().toISOString(),
          };
          addToOutbox(user.userId, item);
          setMessages((prev) => [...prev, { ...item, _id: item.tempId, senderId: user.userId, pending: true }]);
          if (!warnedRef.current.has(peerId)) {
            warnedRef.current.add(peerId);
            notifyWarning("They haven't opened the app yet. Your message will send automatically when they do.");
          }
          return true;
        }
        notifyError(err.message || "Could not encrypt the message");
        return false;
      }
    }
    socket.emit("privateMessage", {
      senderId: user.userId,
      receiverId: peerId,
      message: body,
      fileUrl,
      productUrl,
    });
    return true;
  };

  // Try to send everything waiting in the outbox (optionally only for one contact)
  const flushingRef = useRef(false);
  const flushOutbox = async (onlyPeerId) => {
    if (!socket || !socket.connected || !user || !user.userId || flushingRef.current) return;
    const items = loadOutbox(user.userId).filter((m) => !onlyPeerId || m.receiverId === onlyPeerId);
    if (!items.length) return;
    flushingRef.current = true;
    try {
      await ensureIdentity(user.userId);
      for (const m of items) {
        let body;
        try {
          body = await encryptFor(m.receiverId, m.message);
        } catch {
          continue; // still no key: keep waiting
        }
        socket.emit("privateMessage", {
          senderId: user.userId,
          receiverId: m.receiverId,
          message: body,
          fileUrl: m.fileUrl,
          productUrl: m.productUrl,
        });
        removeFromOutbox(user.userId, m.tempId);
        setMessages((prev) => prev.filter((x) => x._id !== m.tempId));
      }
    } finally {
      flushingRef.current = false;
    }
  };

  const chatRetryRef = useRef({ timer: null, wait: 3000 });
  const fetchChatsLists = async () => {
    if (user.userId) {
      clearTimeout(chatRetryRef.current.timer);
      try {
        await ensureIdentity(user.userId).catch(() => {});
        const response = await fetch(
          `${API_URL}/users/chatlists/chat-list/${user.userId}`
        );
        if (!response.ok) throw new Error(`server ${response.status}`);
        const data = await response.json();

        const list = await Promise.all(
          (data.userDetails || []).map(async (c) =>
            c.chatPartner && c.chatPartner.lastMessage
              ? { ...c, chatPartner: { ...c.chatPartner, lastMessage: await decryptText(c.chatPartner.lastMessage) } }
              : c
          )
        );
        setIsChatListLoading(false);
        setChatList(list);
        setTotalUnseenMsgCount(data.totalUnseenCount);
        saveChatList(user.userId, { list, unseen: data.totalUnseenCount || 0 });
        chatRetryRef.current.wait = 3000;
      } catch (err) {
        // Server asleep or offline: keep showing the saved chats and try again shortly
        console.warn("Chat list not refreshed:", err);
        const r = chatRetryRef.current;
        r.timer = setTimeout(() => fetchChatsListsRef.current(), r.wait);
        r.wait = Math.min(r.wait * 2, 30000);
      }
    }
  };

  const fetchChatsListsRef = useRef(fetchChatsLists);
  fetchChatsListsRef.current = fetchChatsLists;

  const markMessagesAsSeen = async (chatId) => {
    try {
      await axios.put(`${API_URL}/users/chats/mark-seen/${chatId}`, {
        currentUserId,
      });

      setChatList((prevList) => {
        let unseenMessagesCountToSubtract = 0;
        const updatedList = prevList.map((partner) => {
          if (partner.chatPartner.peerId === selectedChatUserId) {
            unseenMessagesCountToSubtract = partner.unseenMessagesCount;
            return {
              ...partner,
              ...partner.chatPartner,
              unseenMessagesCount: 0,
            };
          }
          return partner;
        });
        setTotalUnseenMsgCount(
          (prevTotal) => prevTotal - unseenMessagesCountToSubtract
        );
        return updatedList;
      });
    } catch (error) {
      console.error("Error marking messages as seen:", error);
    }
  };

  const fetchChatMessages = async (peerId) => {
    if (peerId) {
      // Show saved messages at once, then replace them with the server's copy
      const saved = loadMessages(user.userId, peerId);
      if (saved) setMessages([...saved, ...pendingFor(user.userId, peerId)]);
      try {
        const response = await fetch(
          `${API_URL}/users/chats/${user.userId}/${peerId}`
        );
        if (!response.ok) throw new Error("Failed to fetch messages");

        const chat = await response.json();
        await ensureIdentity(user.userId).catch(() => {});
        setChatId(chat.chat ? chat.chat._id : null);
        const fresh = await decryptAll(chat.messages);
        saveMessages(user.userId, peerId, fresh);
        setMessages([...fresh, ...pendingFor(user.userId, peerId)]);
      } catch (err) {
        if (!saved) setMessages(pendingFor(user.userId, peerId));
      }
    }
  };

  const deleteMessage = async (messageId, senderId) => {
    if (messageId && senderId) {
      try {
        const response = await fetch(
          `${API_URL}/users/chats/delete-message/${messageId}?senderId=${senderId}`,
          {
            method: "DELETE",
          }
        );
        const data = await response.json();
        if (response.ok) {
          setMessages((prevMessages) =>
            prevMessages.filter((msg) => msg._id !== messageId)
          );
          notifyWarning(data.message);
        }
      } catch (error) {
        notifyError("Failed to delete message:" + error);
      }
    }
  };
  const deleteChat = async () => {
    if (selectedChatUserId && currentUserId && chatId) {
      const userId = currentUserId;
      try {
        const response = await fetch(
          `${API_URL}/users/chats/delete-chat/${chatId}`,
          {
            method: "DELETE",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ userId }),
          }
        );

        if (response.ok) {
          const result = await response.json();
          fetchChatMessages(selectedChatUserId);
          notifyWarning(result.message);
        }
      } catch (error) {
        notifyError("Error:" + error);
      }
    }
  };

  const blockUser = async () => {
    const userId = user.userId;
    if (selectedChatUserId) {
      try {
        const response = await fetch(
          `${API_URL}/users/auth/block-user/${userId}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ blockedUserId: selectedChatUserId }),
          }
        );

        if (!response.ok) {
          throw new Error("Failed to block/unblock user");
        }

        const data = await response.json();
        // notifySuccess(data.message);
        if (socket) {
          socket.emit("blocked", { selectedChatUserId });
        }
        const userBlockedList = await fetchBlockedUsers(userId);
        setIsblockedByMe(userBlockedList.includes(selectedChatUserId));
      } catch (error) {
        notifyError("Error:" + error);
      }
    }
  };

  const fetchBlockedUsers = async (userId) => {
    if (!userId) {
      notifyError("User Id not found");
      return;
    }
    try {
      const response = await fetch(
        `${API_URL}/users/auth/blocked-users/${userId}`
      );
      if (!response.ok) throw new Error("Failed to fetch blocked users");
      const data = await response.json();
      return data ? data.blockedUsers : [];
    } catch (error) {
      notifyError("Error fetching blocked users:" + error);
      return [];
    }
  };
  const sendCallbackRequest = async () => {
    const sendData = {
      buyerName: user.name,
      buyerEmail: user.email,
      buyerPhoneNumber: user.phoneNumber,
      currentUserId: currentUserId,
      profile: user.profile,
      sellerEmail: selectedUser.email,
      sellerUserId: selectedChatUserId,
    };
    if (sendData) {
      setIsRequesting(true);
      try {
        const response = await fetch(
          `${API_URL}/users/send-call-back-request`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify(sendData),
          }
        );
        const data = await response.json();
        if (response.ok) {
          notifySuccess(data.message);
          if (socket) {
            const name = selectedUser.name;
            socket.emit("sendNotification", { selectedChatUserId, name });
          }
          setIsRequesting(false);
          setIsCallBackRequest(false);
        } else {
          notifyError(data.message);
          setIsRequesting(false);
        }
      } catch (err) {
        notifyError(err);
        setIsRequesting(false);
        throw err;
      }
    } else {
      notifyError("Try again");
    }
  };

  //useEffects
  // Create/load this user's encryption keys after login
  useEffect(() => {
    if (isAuthenticated && user && user.userId) ensureIdentity(user.userId).catch(() => {});
  }, [isAuthenticated, user && user.userId]);

  useEffect(() => {
    if (!socket) return console.log("error in socket");
    const notifyBlockedUser = async () => {
      if (selectedChatUserId) {
        const selectedUserBlockedList = await fetchBlockedUsers(
          selectedChatUserId
        );
        setIsUserBlocked(selectedUserBlockedList.includes(currentUserId));
      }
    };
    socket.on("notifyBlocked", notifyBlockedUser);
    return () => {
      socket.off("notifyBlocked", notifyBlockedUser);
    };
  }, [socket, selectedChatUserId, currentUserId]);

  useEffect(() => {
    const fetchBlockedStatus = async () => {
      if (selectedChatUserId) {
        const userBlockedList = await fetchBlockedUsers(currentUserId);
        const selectedUserBlockedList = await fetchBlockedUsers(
          selectedChatUserId
        );
        setIsblockedByMe(userBlockedList.includes(selectedChatUserId));
        setIsUserBlocked(selectedUserBlockedList.includes(currentUserId));
      }
    };

    fetchBlockedStatus();
  }, [currentUserId, selectedChatUserId]);

  useEffect(() => {
    if (currentUserId) fetchChatsLists();
  }, [currentUserId]);

  // Join my room on the server, and again after every reconnect: a server
  // restart forgets rooms, and without it no messages or calls reach me
  useEffect(() => {
    if (!isAuthenticated) return;
    setCurrentUserId(user.userId);
    if (!socket) return;
    let first = true;
    const join = () => {
      socket.emit("joinChat", user.userId);
      socket.emit("activeUser", user.userId);
      // Back online (or the server woke up): bring the saved chats up to date
      if (!first) fetchChatsLists();
      first = false;
    };
    join();
    socket.on("connect", join);
    return () => socket.off("connect", join);
  }, [isAuthenticated, user, socket]);

  // Keep the open chat's latest messages on this device
  useEffect(() => {
    if (!user || !user.userId || !selectedChatUserId) return;
    const mine = messages.filter(
      (m) =>
        (m.senderId === user.userId && m.receiverId === selectedChatUserId) ||
        (m.senderId === selectedChatUserId && m.receiverId === user.userId) ||
        (m.senderId === user.userId && !m.receiverId)
    );
    if (mine.length) saveMessages(user.userId, selectedChatUserId, mine);
  }, [messages, selectedChatUserId]);

  useEffect(() => {
    if (!socket) {
      console.error("Socket not connected");
      return;
    }

    const handleActiveUsers = (users) => {
      setActiveUsers(users);
    };
    socket.on("updateActiveUsers", handleActiveUsers);
    return () => {
      socket.off("updateActiveUsers", handleActiveUsers);
    };
  }, [socket, user]);

  useEffect(() => {
    if (!socket) {
      console.error("Socket not connected");
      return;
    }

    const handleMessageReceived = async ({
      _id,
      senderId,
      receiverId,
      message: rawMessage,
      fileUrl,
      productUrl,
      timestamp,
      delivered,
      seen,
    }) => {
      if (user && user.userId) await ensureIdentity(user.userId).catch(() => {});
      const message = rawMessage ? await decryptText(rawMessage) : rawMessage;
      fetchChatsLists();
      const isCurrentChat =
        (currentUserId === receiverId && selectedChatUserId === senderId) ||
        (currentUserId === senderId && selectedChatUserId === receiverId);

      if (isCurrentChat) {
        setMessages((prevMessages) => [
          ...prevMessages,
          { _id, senderId, receiverId, message, fileUrl, productUrl, timestamp, delivered, seen },
        ]);
        setIsMessageSent(true);
        // Chat is open and on screen: it's read now (sender gets blue ticks)
        if (receiverId === currentUserId && chatId && document.visibilityState === "visible") {
          markMessagesAsSeen(chatId);
        }
      }

      if (receiverId === currentUserId && !isCurrentChat) {
        notifySuccess("New message received");
        fetchChatsLists();
      }

      if (selectedChatUserId) {
        fetchChatMessages(selectedChatUserId);
      }
    };

    socket.on("messageReceived", handleMessageReceived);
    return () => {
      socket.off("messageReceived", handleMessageReceived);
    };
  }, [socket, currentUserId, selectedChatUserId, isChatOpen, chatId]);

  // Coming back to a tab with the chat open counts as reading it
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && chatId && selectedChatUserId) markMessagesAsSeen(chatId);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [chatId, selectedChatUserId]);

  // Live tick updates for messages I sent
  useEffect(() => {
    if (!socket) return;
    const onDelivered = ({ to }) =>
      setMessages((prev) =>
        prev.map((m) => (m.receiverId === to && !m.pending ? { ...m, delivered: true } : m))
      );
    const onSeen = ({ by }) =>
      setMessages((prev) =>
        prev.map((m) => (m.receiverId === by && !m.pending ? { ...m, delivered: true, seen: true } : m))
      );
    // A contact just opened the app and has a key: send what was waiting for them
    const onKey = ({ userId }) => flushOutbox(userId);
    const onConnect = () => flushOutbox();
    socket.on("messagesDelivered", onDelivered);
    socket.on("messagesSeen", onSeen);
    socket.on("keyPublished", onKey);
    socket.on("connect", onConnect);
    const timer = setInterval(() => flushOutbox(), 60 * 1000);
    flushOutbox();
    return () => {
      socket.off("messagesDelivered", onDelivered);
      socket.off("messagesSeen", onSeen);
      socket.off("keyPublished", onKey);
      socket.off("connect", onConnect);
      clearInterval(timer);
    };
  }, [socket, user && user.userId]);

  return (
    <chatContext.Provider
      value={{
        socket,
        sendMessage,
        messages,
        chatList,
        selectedChatUserId,
        setSelectedChatUserId,
        fetchChatsLists,
        fetchChatMessages,
        deleteMessage,
        blockUser,
        isUserBlocked,
        isBlockedMe,
        isRequesting,
        selectedFilePrev,
        setSelectedFilePrev,
        selectedFile,
        setSelectedFile,
        productUrl,
        setProductUrl,
        deleteChat,
        fetchBlockedUsers,
        currentUserId,
        isCallbackRequest,
        setIsCallBackRequest,
        setIsUserBlocked,
        setIsblockedByMe,
        setCurrentUserId,
        sendCallbackRequest,
        setSelectedUser,
        selectedUser,
        chatId,
        setChatId,
        isChatOpen,
        setIsChatOpen,
        isChatListLoading,
        markMessagesAsSeen,
        setChatList,
        totalUnseenMsgCount,
        activeUsers,
        isMessageSent,
      }}
    >
      {children}
    </chatContext.Provider>
  );
};

export default ChatContext;

export const useChat = () => {
  return useContext(chatContext);
};
