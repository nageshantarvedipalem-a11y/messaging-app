import { API_URL } from "../config";
import React, {
  useContext,
  createContext,
  useEffect,
  useState,
  useRef,
} from "react";
import Peer from "peerjs";
import { useChat } from "./ChatContext";
import { useAuth } from "./AuthContext";
import { useToast } from "./ToastContext";
import useRingTone from "../components/playRingtone";
import axios from "axios";
import { useCallLogs } from "./CallLogsContext";
const context = createContext(null);

// STUN/TURN servers come from the backend so TURN passwords stay on the server
let iceCache = null;
async function fetchIceServers() {
  if (iceCache) return iceCache;
  try {
    const res = await fetch(`${API_URL}/ice-servers`);
    const data = await res.json();
    if (Array.isArray(data.iceServers) && data.iceServers.length) iceCache = data.iceServers;
  } catch {}
  return iceCache || [{ urls: "stun:stun.l.google.com:19302" }];
}

const CallContext = ({ children }) => {
  const { user } = useAuth();
  const { socket, selectedChatUserId } = useChat();
  const { notifySuccess, notifyError, notifyWarning } = useToast();
  const { fetchCallHistory } = useCallLogs();

  // State variables
  const [myPeerId, setMyPeerId] = useState("");
  const [incomingCall, setIncomingCall] = useState(null);
  const [isCalling, setIsCalling] = useState(false);
  const [isCallActive, setIsCallActive] = useState(false);
  const [playRingtone, setPlayRingtone] = useState(false);
  const [isRinging, setIsRinging] = useState(false);
  const [callNotAnswered, setCallNotAnswered] = useState(false);
  const [callerDetails, setCallerDetails] = useState({});
  const [currentCallType, setCurrentCallType] = useState(null);
  const [displayDuration, setDisplayDuration] = useState("00:00");
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoStatusOfPartner, setVideoStatusOfPartner] = useState(true);
  const [audioStatusOfPartner, setAudioStatusOfPartner] = useState(true);
  const [isMinimize, setMinimize] = useState(false);
  const [onCallClose, setOnCallClose] = useState(false);
  const [callId, setCallId] = useState("");
  const [callStatus, setCallStatus] = useState("");
  const [callEndAt, setCallEndAt] = useState("");
  const [recipientUser, setRecipientUser]=useState({});
  // Group calls: everyone else in the call, each with their own stream
  const [participants, setParticipants] = useState([]); // [{ userId, name, profile, stream }]
  const [isGroupCall, setIsGroupCall] = useState(false);
  const roomIdRef = useRef(null);
  const groupModeRef = useRef(false);
  const connsRef = useRef(new Map()); // userId -> MediaConnection
  const leavingRef = useRef(false);
  const callerRef = useRef({}); // who invited me (for the effect's handlers)
  const groupRef = useRef({}); // latest group helpers, for socket/peer handlers

  // Refs for streaming and timers
  const currentStream = useRef(null);
  const peerStream = useRef(null);
  const peerRef = useRef(null);
  const devicePeerIdRef = useRef("");
  const answeredStreamRef = useRef(null); // set when this device accepted
  const mediaConnRef = useRef(null);
  const handleHangUpRef = useRef(null);
  const failCallRef = useRef(null);
  const timeOut = useRef();
  const startTimeRef = useRef(null);
  const timerIntervalRef = useRef(null);
  const callDurationRef = useRef("00:00");

  useEffect(() => {
    if (user?.userId) {
      let peer = null;
      let cancelled = false;
      setMyPeerId(user.userId); // identity used in signalling
      const newDeviceId = () =>
        `${String(user.userId).replace(/[^A-Za-z0-9]+/g, "-")}-${Math.random().toString(36).slice(2, 10)}`;
      devicePeerIdRef.current = newDeviceId();
      let retryTimer = null;
      let attempt = 0;

      // Keep the call connection alive: a backend restart (every deploy, or
      // Render waking up) drops it, and without it calls ring but never connect.
      const scheduleReconnect = () => {
        if (cancelled || retryTimer) return;
        const wait = Math.min(15000, 1000 * 2 ** attempt++);
        retryTimer = setTimeout(() => {
          retryTimer = null;
          if (cancelled) return;
          if (!peer || peer.destroyed) createPeer();
          else if (peer.disconnected) {
            try {
              peer.reconnect();
            } catch {
              scheduleReconnect();
            }
          }
        }, wait);
      };

      // Media arrives only after this device accepted the call
      const onIncomingMedia = (conn) => {
        const meta = conn.metadata || {};
        if (meta.roomId) {
          // Someone who just joined my group call is connecting to me
          if (meta.roomId === roomIdRef.current && currentStream.current) {
            conn.answer(currentStream.current);
            groupRef.current.enterGroupMode();
            groupRef.current.attachConn(meta.userId, meta.name, meta.profile, conn);
          } else {
            conn.close();
          }
          return;
        }
        const stream = answeredStreamRef.current;
        if (!stream) {
          conn.close();
          return;
        }
        answeredStreamRef.current = null;
        mediaConnRef.current = conn;
        conn.answer(stream);
        watchConnection(conn);
        const caller = callerRef.current;
        groupRef.current.trackConn(caller.userId, caller.name, caller.profile, conn);
        conn.on("stream", (remoteStream) => {
          peerStream.current = remoteStream;
          setIsCallActive(true);
          setIsCalling(true);
          setCallNotAnswered(false);
        });
        conn.on("close", () => {
          if (groupModeRef.current) return; // handled per person (trackConn)
          handleHangUpRef.current && handleHangUpRef.current(user.userId);
          stopCallTimer();
        });
      };

      const createPeer = async () => {
        const iceServers = await fetchIceServers();
        if (cancelled) return;
        if (peer && !peer.destroyed) peer.destroy();
        const api = new URL(API_URL);
        const secure = api.protocol === "https:";
        peer = new Peer(devicePeerIdRef.current, {
          host: api.hostname,
          port: Number(api.port) || (secure ? 443 : 80),
          path: "/peerjs",
          secure,
          config: { iceServers },
        });
        peerRef.current = peer;
        peer.on("open", () => {
          attempt = 0;
        });
        peer.on("error", (e) => {
          console.warn("Call connection error:", e.type || e.message);
          if (e.type === "peer-unavailable") {
            failCallRef.current && failCallRef.current("Couldn't reach them. Ask them to reopen the app and try again.");
          } else if (e.type === "unavailable-id") {
            devicePeerIdRef.current = newDeviceId(); // old id still held by the server
            peer.destroy();
            scheduleReconnect();
          } else if (["network", "server-error", "socket-error", "socket-closed"].includes(e.type)) {
            scheduleReconnect();
          }
        });
        peer.on("disconnected", () => !peer.destroyed && scheduleReconnect());
        peer.on("call", onIncomingMedia);
      };
      createPeer();

      // The chat socket reconnected, so the server is back: retry right away
      const onSocketConnect = () => {
        attempt = 0;
        clearTimeout(retryTimer);
        retryTimer = null;
        if (!peer || peer.destroyed) createPeer();
        else if (peer.disconnected) {
          try {
            peer.reconnect();
          } catch {
            scheduleReconnect();
          }
        }
      };
      socket.on("connect", onSocketConnect);

      const handleCallInvitation = ({ from, name, profile, callType, roomId, group }) => {
        if (group && (currentStream.current || groupModeRef.current)) return; // already in a call
        callerRef.current = { userId: from, name, profile };
        setIncomingCall({ from, roomId, group: !!group });
        setPlayRingtone(true);
        setCallNotAnswered(false);
        setIsCalling(false);
        setCallerDetails({ userId: from, name, profile, callType, roomId, group: !!group });
        fetchCallHistory();
        if (group) {
          clearTimeout(timeOut.current);
          timeOut.current = setTimeout(() => {
            setIncomingCall((cur) => (cur && cur.roomId === roomId ? null : cur));
            setPlayRingtone(false);
          }, 30000);
        }
      };

      const handleRecipientDetails = ({ userId, name, profile, callType }) => {
        setCallerDetails({ userId, name, profile, callType });
      };

      const handleCallRejected = () => {
        setCallNotAnswered(true);
        removeStreaming();
        setMinimize(false);
        setIsRinging(false);
        setCallStatus("missed");
        fetchCallHistory();
      };

      const handleCallNotAnswered = () => {
        setIncomingCall(null);
        setPlayRingtone(false);
        setIsRinging(false);
        removeStreaming();
        setCallStatus("missed");
        fetchCallHistory();
      };

      const handleCallEnded = ({ from, to } = {}) => {
        if (groupModeRef.current) return; // in a group call people leave one by one
        if (roomIdRef.current) socket.emit("call-room-leave", { roomId: roomIdRef.current, userId: user.userId });
        roomIdRef.current = null;
        setPlayRingtone(false);
        setIncomingCall(null);
        setIsCalling(false);
        removeStreaming();
        setIsCallActive(false);
        setIsRinging(false);
        notifySuccess("call ended");
        fetchCallHistory();

        if (from && from !== user.userId) {
          const currentDate = new Date().toISOString();
          setCallStatus("completed");
          setCallEndAt(currentDate);
        }
      };

      socket.on("call-invitation", handleCallInvitation);
      socket.on("recipientUser-details", handleRecipientDetails);
      socket.on("call-rejected", handleCallRejected);
      socket.on("call-not-answered", handleCallNotAnswered);
      socket.on("call-ended", handleCallEnded);


      socket.on("video-status", ({ status }) =>
        setVideoStatusOfPartner(status)
      );
      socket.on("audio-status", ({ status }) =>
        setAudioStatusOfPartner(status)
      );

      // Caller side: the other person accepted on one of their devices
      const handleAccepted = async ({ peerId }) => {
        setIsRinging(false);
        fetchCallHistory();
        clearTimeout(timeOut.current);
        if (!peerId || !currentStream.current) return;
        if (!(await waitForPeer())) {
          failCallRef.current && failCallRef.current("Couldn't connect the call. Check your internet and try again.");
          return;
        }
        const stream = currentStream.current;
        if (!stream) return; // hung up while we were reconnecting
        const conn = peerRef.current.call(peerId, stream);
        mediaConnRef.current = conn;
        watchConnection(conn);
        const r = groupRef.current.recipient || {};
        groupRef.current.trackConn(r.userId, r.name, r.profile, conn);
        groupRef.current.joinRoom();
        conn.on("stream", (remoteStream) => {
          peerStream.current = remoteStream;
          setIsCallActive(true);
        });
        conn.on("close", () => {
          if (groupModeRef.current) return; // handled per person (trackConn)
          handleHangUpRef.current && handleHangUpRef.current(user.userId);
          clearTimeout(timeOut.current);
          stopCallTimer();
        });
      };
      // Callee side: answered or declined on another of my devices
      const handleAnsweredElsewhere = () => {
        setIncomingCall(null);
        setPlayRingtone(false);
      };
      socket.on("call-answered-elsewhere", handleAnsweredElsewhere);

      // Group call roster changes
      const onRoomJoined = ({ roomId, userId, name, profile, size }) => {
        if (roomId !== roomIdRef.current) return;
        groupRef.current.upsertParticipant({ userId, name, profile }); // tile shows "Connecting…"
        // The other half of a 1:1 call joins too; only a 3rd person makes it a group call
        if (size > 2) groupRef.current.enterGroupMode();
      };
      const onRoomLeft = ({ roomId, userId }) => {
        if (roomId === roomIdRef.current) groupRef.current.removeParticipant(userId);
      };
      const onRoomDeclined = ({ roomId, name }) => {
        if (roomId === roomIdRef.current) notifyWarning(`${name || "They"} didn't join the call`);
      };
      socket.on("call-room-joined", onRoomJoined);
      socket.on("call-room-left", onRoomLeft);
      socket.on("call-room-declined", onRoomDeclined);
      socket.on("call-accepted", handleAccepted);

      // Cleanup on component unmount
      return () => {
        cancelled = true;
        clearTimeout(retryTimer);
        socket.off("connect", onSocketConnect);
        peer && peer.destroy();
        socket.off("call-answered-elsewhere", handleAnsweredElsewhere);
        socket.off("call-room-joined", onRoomJoined);
        socket.off("call-room-left", onRoomLeft);
        socket.off("call-room-declined", onRoomDeclined);
        socket.off("call-invitation", handleCallInvitation);
        socket.off("recipientUser-details", handleRecipientDetails);
        socket.off("call-rejected", handleCallRejected);
        socket.off("call-not-answered", handleCallNotAnswered);
        socket.off("call-ended", handleCallEnded);
        socket.off("call-accepted");
        socket.off("video-status");
        socket.off("audio-status");
        notifySuccess("");
      };
    }
  }, [user, socket]);

  // ---------- group calls ----------
  const upsertParticipant = (p) =>
    setParticipants((list) => {
      const i = list.findIndex((x) => x.userId === p.userId);
      if (i === -1) return [...list, { stream: null, ...p }];
      const next = [...list];
      next[i] = { ...next[i], ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) };
      return next;
    });

  const enterGroupMode = () => {
    if (groupModeRef.current) return;
    groupModeRef.current = true;
    setIsGroupCall(true);
  };

  // Remember a connection to one person; in group mode its end only removes them
  const trackConn = (userId, name, profile, conn) => {
    if (!userId) return;
    connsRef.current.set(userId, conn);
    upsertParticipant({ userId, name, profile });
    conn.on("stream", (stream) => upsertParticipant({ userId, stream }));
    conn.on("close", () => {
      if (groupModeRef.current && connsRef.current.get(userId) === conn) removeParticipant(userId);
    });
  };

  // A new person connecting to everyone in a group call
  const attachConn = (userId, name, profile, conn) => {
    trackConn(userId, name, profile, conn);
    conn.on("stream", () => {
      setIsCallActive(true);
      setIsCalling(true);
    });
    setTimeout(() => {
      const p = connsRef.current.get(userId);
      if (p === conn && !conn.remoteStream) {
        notifyWarning(`Couldn't connect to ${name || "one person"}`);
        removeParticipant(userId);
      }
    }, 25000);
  };

  const removeParticipant = (userId) => {
    const conn = connsRef.current.get(userId);
    connsRef.current.delete(userId);
    if (conn) {
      try {
        conn.close();
      } catch {}
    }
    setParticipants((list) => list.filter((p) => p.userId !== userId));
    // Last other person left: the call is over for me too
    if (groupModeRef.current && !leavingRef.current && connsRef.current.size === 0) {
      groupRef.current.leave && groupRef.current.leave("Call ended");
    }
  };

  const joinRoom = () =>
    new Promise((resolve) => {
      if (!roomIdRef.current || !peerRef.current) return resolve({ error: "No call" });
      socket.emit(
        "call-room-join",
        {
          roomId: roomIdRef.current,
          userId: user.userId,
          peerId: devicePeerIdRef.current,
          name: user.name,
          profile: user.profile,
        },
        resolve
      );
    });

  // Ring someone into the current call
  const addToCall = (contact) =>
    new Promise((resolve) => {
      if (!roomIdRef.current) return resolve({ error: "No call in progress" });
      socket.emit(
        "call-room-add",
        {
          roomId: roomIdRef.current,
          from: user.userId,
          to: contact.userId,
          name: user.name,
          profile: user.profile,
          callType: currentCallType,
        },
        (res) => {
          if (res && res.error) notifyError(res.error);
          else notifySuccess(`Calling ${contact.name}…`);
          resolve(res || {});
        }
      );
    });

  // Accept an invite into a group call: connect to everyone already there
  const acceptGroupCall = async (callType) => {
    const invite = incomingCall;
    setIncomingCall(null);
    setPlayRingtone(false);
    clearTimeout(timeOut.current);
    setCurrentCallType(callType);
    if (!currentStream.current) {
      currentStream.current = await navigator.mediaDevices.getUserMedia({ video: callType === "video", audio: true });
    }
    roomIdRef.current = invite.roomId;
    enterGroupMode();
    setRecipientUser({ name: callerDetails.name, profile: callerDetails.profile });
    setIsCalling(true);
    if (!(await waitForPeer())) {
      failCall("Couldn't connect the call. Check your internet and try again.");
      return;
    }
    const res = await joinRoom();
    if (res.error) {
      failCall(res.error);
      return;
    }
    for (const o of res.others || []) {
      const conn = peerRef.current.call(o.peerId, currentStream.current, {
        metadata: { roomId: invite.roomId, userId: user.userId, name: user.name, profile: user.profile },
      });
      attachConn(o.userId, o.name, o.profile, conn);
    }
  };

  groupRef.current = { enterGroupMode, attachConn, trackConn, upsertParticipant, removeParticipant, joinRoom, recipient: recipientUser };

  // Wait (up to 10s) until this device is registered with the call server
  const waitForPeer = (ms = 10000) =>
    new Promise((resolve) => {
      const p = peerRef.current;
      if (p && p.open) return resolve(true);
      const started = Date.now();
      const tick = setInterval(() => {
        const cur = peerRef.current;
        if (cur && cur.open) {
          clearInterval(tick);
          resolve(true);
        } else if (Date.now() - started > ms) {
          clearInterval(tick);
          resolve(false);
        } else if (cur && cur.disconnected && !cur.destroyed) {
          try {
            cur.reconnect();
          } catch {}
        }
      }, 300);
    });

  // End a call that can't connect, with a message instead of "Calling…" forever
  const failCall = (message) => {
    if (!currentStream.current && !mediaConnRef.current) return; // no call in progress
    notifyError(message);
    handleHangUpRef.current && handleHangUpRef.current(user.userId);
  };
  failCallRef.current = failCall;

  // Give up if audio/video doesn't start flowing, e.g. a network that blocks
  // direct calls (needs a TURN relay)
  const watchConnection = (conn) => {
    const timer = setTimeout(() => {
      if (mediaConnRef.current === conn && !peerStream.current) {
        failCall("Couldn't connect the call. Your network may be blocking calls.");
      }
    }, 25000);
    conn.on("stream", () => clearTimeout(timer));
    conn.on("close", () => clearTimeout(timer));
    conn.on("iceStateChanged", (state) => {
      if (state === "failed" && mediaConnRef.current === conn) {
        clearTimeout(timer);
        failCall("Couldn't connect the call. Your network may be blocking calls.");
      }
    });
  };

  const acceptCall = async (callType) => {
    try {
      clearTimeout(timeOut.current);

      if (!incomingCall) return;
      if (incomingCall.group) return await acceptGroupCall(callType);
      roomIdRef.current = incomingCall.roomId || null;

      setPlayRingtone(false);
      setCurrentCallType(callType);

      // Ensure currentStream is set up
      if (!currentStream.current) {
        const mediaConstraints = {
          video: callType === "video",
          audio: true,
        };
        currentStream.current = await navigator.mediaDevices.getUserMedia(
          mediaConstraints
        );
      }

      answeredStreamRef.current = currentStream.current;
      setIncomingCall(null);

      // Make sure the call connection is up before telling the caller where to connect
      if (!(await waitForPeer())) {
        answeredStreamRef.current = null;
        failCall("Couldn't connect the call. Check your internet and try again.");
        return;
      }

      // Tell the caller which device to connect to; media follows via peer.on("call")
      socket.emit("call-accepted", {
        from: callerDetails.userId,
        callType,
        peerId: devicePeerIdRef.current,
      });
      joinRoom();
      fetchCallHistory();
    } catch (err) {
      console.error("Error in acceptCall:", err.message, err);
      if (["NotAllowedError", "NotFoundError"].includes(err.name)) {
        alert("Please allow access to camera and microphone.");
      }
    }
  };

  const handleHangUp = (id) => {
    if (groupModeRef.current) return leaveGroupCall();
    let to;
    if (id !== callerDetails.userId) {
      to = callerDetails.userId || selectedChatUserId;
      if (isCallActive) {
        const currentDate = new Date().toISOString();
        setCallStatus("completed");
        setCallEndAt(currentDate);
      } else {
        setCallStatus("missed");
        
      }
    }
    // Notify the remote peer about the hang-up
    socket.emit("call-ended", { from: id, to });
    if (roomIdRef.current) socket.emit("call-room-leave", { roomId: roomIdRef.current, userId: user.userId });
    roomIdRef.current = null;
    connsRef.current.clear();
    setParticipants([]);
    answeredStreamRef.current = null;
    if (mediaConnRef.current) {
      const c = mediaConnRef.current;
      mediaConnRef.current = null;
      try { c.close(); } catch {}
    }
    removeStreaming();
    setIsCallActive(false);
    setIsCalling(false);
    setIsRinging(false);
    setIncomingCall(null);
    stopCallTimer();
    clearTimeout(timeOut.current);
    // notifySuccess("Call ended");
  };

  handleHangUpRef.current = handleHangUp;

  // Leave a group call; the others carry on
  const leaveGroupCall = (message = "You left the call") => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    if (roomIdRef.current) socket.emit("call-room-leave", { roomId: roomIdRef.current, userId: user.userId });
    for (const conn of connsRef.current.values()) {
      try {
        conn.close();
      } catch {}
    }
    connsRef.current.clear();
    if (mediaConnRef.current) {
      try {
        mediaConnRef.current.close();
      } catch {}
      mediaConnRef.current = null;
    }
    answeredStreamRef.current = null;
    roomIdRef.current = null;
    groupModeRef.current = false;
    setIsGroupCall(false);
    setParticipants([]);
    removeStreaming();
    setIsCallActive(false);
    setIsCalling(false);
    setIsRinging(false);
    setIncomingCall(null);
    stopCallTimer();
    clearTimeout(timeOut.current);
    notifySuccess(message);
    leavingRef.current = false;
  };
  groupRef.current.leave = leaveGroupCall;

  const rejectCall = () => {
    if (incomingCall && incomingCall.group) {
      socket.emit("call-room-decline", { roomId: incomingCall.roomId, to: callerDetails.userId, name: user.name });
      setIncomingCall(null);
      setPlayRingtone(false);
      clearTimeout(timeOut.current);
      return;
    }
    setIncomingCall(null);
    setPlayRingtone(false);
    setIsRinging(false);
    clearTimeout(timeOut.current);
    socket.emit("call-rejected", { from: callerDetails.userId });
    fetchCallHistory();

  };

  const removeStreaming = () => {
    // Clear timeout and reset peer stream
    clearTimeout(timeOut.current);
    peerStream.current = null;

    // Stop and release local media tracks
    if (currentStream.current) {
      currentStream.current.getTracks().forEach((track) => track.stop());
      currentStream.current = null;
    }
    // Reset media and partner statuses
    setAudioEnabled(true);
    setVideoEnabled(true);
    setAudioStatusOfPartner(true);
    setVideoStatusOfPartner(true);
  };

  const initiateCall = async (recipientUser, callType) => {
    try {
      const { name, profile, userId } = recipientUser;
      setRecipientUser(recipientUser);

      if (isMinimize) {
        setMinimize(false);
        return;
      }

      // Reset call states
      setCallNotAnswered(false);
      setCurrentCallType(callType);
      setAudioEnabled(true);
      setVideoEnabled(true);
      setAudioStatusOfPartner(true);
      setVideoStatusOfPartner(true);
      setMinimize(false);
      setOnCallClose(false);
      setCallEndAt("");
      setCallStatus("");
      setCallId("");

      // Stop and clear existing stream
      if (currentStream.current) {
        currentStream.current.getTracks().forEach((track) => track.stop());
        currentStream.current = null;
      }

      // Determine media constraints
      const mediaConstraints = {
        video: callType === "video" && videoEnabled,
        audio: audioEnabled,
      };

      // Acquire a new media stream
      currentStream.current = await navigator.mediaDevices.getUserMedia(
        mediaConstraints
      );

      // Every call gets a room, so more people can be added later
      roomIdRef.current = `call_${user.userId}_${Date.now().toString(36)}`;
      groupModeRef.current = false;
      setIsGroupCall(false);
      setParticipants([]);
      connsRef.current.clear();

      // Notify recipient
      socket.emit("call-user", {
        roomId: roomIdRef.current,
        from: user.userId,
        to: userId,
        name: user.name,
        profile: user.profile,
        callType,
        rName: name,
        rProfile: profile,
      });

      // Ring the other person; we connect once they accept (see handleAccepted)
      setIsCalling(true);
      setIsRinging(true);

      const callLogsData = {
        callerId: user.userId,
        receiverId: userId,
        callType,
      };
      storeCallLogs(callLogsData);

      // Set a timeout for unanswered calls
      timeOut.current = setTimeout(() => {
        if (!isCallActive) {
          socket.emit("call-not-answered", { to: userId });
          setCallNotAnswered(true);
          setIsRinging(false);
          removeStreaming();
        }
      }, 30000);

    } catch (err) {
      console.error("Error in initiateCall:", err.message, err);
      if (["NotAllowedError", "NotFoundError"].includes(err.name)) {
        alert("Please allow access to camera and microphone.");
      }
    }
  };

  const toggleVideo = (id) => {
    if (!currentStream.current) return;

    const to =
      id === callerDetails.userId
        ? selectedChatUserId
        : callerDetails.userId || myPeerId;
    const videoTrack = currentStream.current.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.enabled = !videoTrack.enabled;
      setVideoEnabled(videoTrack.enabled);
      socket.emit("video-status", { to, status: videoTrack.enabled });
    }
  };

  const toggleAudio = (id) => {
    if (!currentStream.current) return;

    const to =
      id === callerDetails.userId
        ? selectedChatUserId
        : callerDetails.userId || myPeerId;
    const audioTrack = currentStream.current.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.enabled = !audioTrack.enabled;
      setAudioEnabled(audioTrack.enabled);
      socket.emit("audio-status", { to, status: audioTrack.enabled });
    }
  };

  const startCallDuration = () => {
    startTimeRef.current = Date.now();

    timerIntervalRef.current = setInterval(() => {
      const elapsedSeconds = Math.floor(
        (Date.now() - startTimeRef.current) / 1000
      );
      const formattedDuration = formatDuration(elapsedSeconds);
      callDurationRef.current = formattedDuration;
      setDisplayDuration(formattedDuration);
    }, 1000);
  };

  const stopCallTimer = () => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    callDurationRef.current = "00:00";
    setDisplayDuration("00:00");
  };

  const formatDuration = (durationInSeconds) => {
    const minutes = Math.floor(durationInSeconds / 60);
    const seconds = durationInSeconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(
      2,
      "0"
    )}`;
  };

  const storeCallLogs = async (callLogsData) => {
    try {
      if (!callLogsData) {
        notifyError("Reciever data not found");
        return;
      }
      const { callerId, receiverId, callType } = callLogsData;
      const response = await axios.post(
        `${API_URL}/call/callhistories/call-logs`,
        {
          callerId,
          receiverId,
          callType,
        }
      );
      setCallId(response.data.call._id);
    } catch (error) {
      console.log(
        `Error creating call: ${error.response?.data?.error || error.message}`
      );
    }
  };

  const updateCallLogs = async () => {
    try {
      // console.log("status:", callStatus);
      // console.log("callId:", callId);
      if (!callId && !callStatus) {
        console.log("data not found");
        return;
      }
      const response = await axios.patch(
        `${API_URL}/call/update-call-logs`,
        {
          id: callId,
          status: callStatus,
          endedAt: callEndAt,
        }
      );

    } catch (error) {
      console.log(
        `Error updating call: ${error.response?.data?.error || error.message}`
      );
    }
  };
  useEffect(() => {
    if (callStatus && callId && callEndAt) updateCallLogs();
  }, [callStatus, callId, callEndAt]);

  useRingTone({ playRingtone, isRinging });

  return (
    <context.Provider
      value={{
        participants,
        isGroupCall,
        addToCall,
        myPeerId,
        currentStream,
        peerStream,
        isCallActive,
        isCalling,
        incomingCall,
        setIsCalling,
        initiateCall,
        acceptCall,
        rejectCall,
        handleHangUp,
        setPlayRingtone,
        setIsRinging,
        callNotAnswered,
        setCallNotAnswered,
        callerDetails,
        currentCallType,
        displayDuration,
        toggleVideo,
        toggleAudio,
        audioEnabled,
        videoEnabled,
        videoStatusOfPartner,
        audioStatusOfPartner,
        isMinimize,
        setMinimize,
        onCallClose,
        setOnCallClose,
        recipientUser
      }}
    >
      {children}
    </context.Provider>
  );
};

export default CallContext;
export const useCall = () => useContext(context);
