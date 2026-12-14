import { API_URL } from "../config";
import React, {
  useContext,
  createContext,
  useMemo,
  useEffect,
  useState,
} from "react";
import { io } from "socket.io-client";
import axios from "axios";

//imports contexts
import { useToast } from "./ToastContext";
import { useAuth } from "./AuthContext";
import { ensureIdentity, encryptFor, decryptText, e2eSupported } from "../services/e2e";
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
  const [chatList, setChatList] = useState([]);
  const [activeUsers, setActiveUsers] = useState([]);
  const [selectedUser, setSelectedUser] = useState({});

  const [selectedChatUserId, setSelectedChatUserId] = useState("");
  const [totalUnseenMsgCount, setTotalUnseenMsgCount] = useState(0);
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
  const [isChatListLoading, setIsChatListLoading] = useState(true);
  const [isMessageSent, setIsMessageSent] = useState(false);

  // Text is end-to-end encrypted before it leaves this device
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

  const fetchChatsLists = async () => {
    if (user.userId) {
      try {
        await ensureIdentity(user.userId).catch(() => {});
        const response = await fetch(
          `${API_URL}/users/chatlists/chat-list/${user.userId}`
        );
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
      } catch (err) {
        notifyError("Error fetching chats:" + err);
        setIsChatListLoading(false);
      }
    }
  };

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
      try {
        const response = await fetch(
          `${API_URL}/users/chats/${user.userId}/${peerId}`
        );
        if (!response.ok) throw new Error("Failed to fetch messages");

        const chat = await response.json();
        await ensureIdentity(user.userId).catch(() => {});
        setChatId(chat.chat ? chat.chat._id : null);
        setMessages(await decryptAll(chat.messages));
      } catch (err) {
        // notifyError('Error fetching chats:' + err)
        setMessages([]);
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

  useEffect(() => {
    if (isAuthenticated) {
      setCurrentUserId(user.userId);
      if (socket) {
        socket.emit("joinChat", user.userId);
        socket.emit("activeUser", user.userId);
      }
    }
  }, [isAuthenticated, user, socket]);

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
      senderId,
      receiverId,
      message: rawMessage,
      fileUrl,
      productUrl,
      timestamp,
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
          { senderId, receiverId, message, fileUrl, productUrl, timestamp },
        ]);
        setIsMessageSent(true);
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
  }, [socket, currentUserId, selectedChatUserId, isChatOpen]);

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
