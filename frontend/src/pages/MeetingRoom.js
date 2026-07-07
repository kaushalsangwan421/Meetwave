import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import * as mediasoupClient from 'mediasoup-client';
import { getApiErrorMessage, meetingApi } from '../utils/api';
import VideoTile from '../components/VideoTile';
import ControlBar from '../components/ControlBar';
import ChatPanel from '../components/ChatPanel';
import ParticipantPanel from '../components/ParticipantPanel';
import MeetingInfo from '../components/MeetingInfo';
import WorkspacePanel from '../components/WorkspacePanel';
import styles from './MeetingRoom.module.css';

const SOCKET_TIMEOUT_MS = 10000;
const HOST_TOKEN_KEY = 'hostToken';
const HOST_MEETING_CODE_KEY = 'hostMeetingCode';
const COHOST_ROLE_KEY = 'coHostRoleKey';
const COHOST_MEETING_CODE_KEY = 'coHostMeetingCode';
const SESSION_ID_KEY = 'meetingSessionId';
const SESSION_MEETING_CODE_KEY = 'meetingSessionCode';
const DEFAULT_JOINING_STATE = {
  title: 'Joining meeting...',
  message: 'Setting up your audio and video.'
};
const MEDIA_SERVER = process.env.REACT_APP_MEDIA_SERVER || getDefaultMediaServerUrl(3001);

export default function MeetingRoom() {
  const { roomCode: routeRoomCode } = useParams();
  const roomCode = (routeRoomCode || '').toUpperCase();
  const navigate = useNavigate();
  const myName = sessionStorage.getItem('participantName') || 'Guest';
  const storedHostMeetingCode = sessionStorage.getItem(HOST_MEETING_CODE_KEY);
  const storedHostToken = storedHostMeetingCode === roomCode
    ? sessionStorage.getItem(HOST_TOKEN_KEY) || ''
    : '';
  const storedCoHostMeetingCode = sessionStorage.getItem(COHOST_MEETING_CODE_KEY);
  const storedRoleKey = storedCoHostMeetingCode === roomCode
    ? sessionStorage.getItem(COHOST_ROLE_KEY) || ''
    : '';
  const storedSessionMeetingCode = sessionStorage.getItem(SESSION_MEETING_CODE_KEY);
  const storedSessionId = storedSessionMeetingCode === roomCode
    ? sessionStorage.getItem(SESSION_ID_KEY) || ''
    : '';
  const initialHostState = sessionStorage.getItem('isHost') === 'true' && Boolean(storedHostToken);

  const socketRef = useRef(null);
  const deviceRef = useRef(null);
  const sendTransportRef = useRef(null);
  const recvTransportRef = useRef(null);
  const producersRef = useRef({});
  const consumersRef = useRef({});
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const joinedRef = useRef(false);
  const endingMeetingRef = useRef(false);
  const chatOpenRef = useRef(false);
  const noticeTimerRef = useRef(null);
  const localSocketIdRef = useRef('');
  const selfPermissionsRef = useRef(defaultPermissions(initialHostState));
  const roomSettingsRef = useRef(defaultRoomSettings());
  const reconnectingRef = useRef(false);
  const recordingRef = useRef({ recorder: null, stream: null, chunks: [], mimeType: '' });
  const recognitionRef = useRef(null);
  const localRecordingRef = useRef(false);
  const qualityProfileRef = useRef('high');

  const [peers, setPeers] = useState({});
  const [pendingRequests, setPendingRequests] = useState([]);
  const [selfPermissions, setSelfPermissions] = useState(defaultPermissions(initialHostState));
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [localStream, setLocalStream] = useState(null);
  const [localScreenStream, setLocalScreenStream] = useState(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [sharedFiles, setSharedFiles] = useState([]);
  const [polls, setPolls] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [captions, setCaptions] = useState([]);
  const [whiteboardStrokes, setWhiteboardStrokes] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [handRaised, setHandRaised] = useState(false);
  const [meetingData, setMeetingData] = useState(null);
  const [meetingLocked, setMeetingLocked] = useState(false);
  const [hostPrivileges, setHostPrivileges] = useState(initialHostState);
  const [meetingRole, setMeetingRole] = useState(initialHostState ? 'host' : storedRoleKey ? 'cohost' : 'participant');
  const [canModerate, setCanModerate] = useState(initialHostState || Boolean(storedRoleKey));
  const [roomSettings, setRoomSettings] = useState(defaultRoomSettings());
  const [networkQuality, setNetworkQuality] = useState(readNetworkQuality());
  const [localRecordingActive, setLocalRecordingActive] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [connected, setConnected] = useState(false);
  const [joining, setJoining] = useState(true);
  const [joinError, setJoinError] = useState('');
  const [duration, setDuration] = useState(0);
  const [notice, setNotice] = useState(null);
  const [joiningState, setJoiningState] = useState(DEFAULT_JOINING_STATE);

  useEffect(() => {
    selfPermissionsRef.current = selfPermissions;
  }, [selfPermissions]);

  useEffect(() => {
    roomSettingsRef.current = roomSettings;
  }, [roomSettings]);

  const clearHostSession = useCallback(() => {
    if (sessionStorage.getItem(HOST_MEETING_CODE_KEY) === roomCode) {
      sessionStorage.removeItem(HOST_TOKEN_KEY);
      sessionStorage.removeItem(HOST_MEETING_CODE_KEY);
    }
    sessionStorage.setItem('isHost', 'false');
  }, [roomCode]);

  const clearCoHostSession = useCallback(() => {
    if (sessionStorage.getItem(COHOST_MEETING_CODE_KEY) === roomCode) {
      sessionStorage.removeItem(COHOST_ROLE_KEY);
      sessionStorage.removeItem(COHOST_MEETING_CODE_KEY);
    }
  }, [roomCode]);

  const clearResumeSession = useCallback(() => {
    if (sessionStorage.getItem(SESSION_MEETING_CODE_KEY) === roomCode) {
      sessionStorage.removeItem(SESSION_ID_KEY);
      sessionStorage.removeItem(SESSION_MEETING_CODE_KEY);
    }
  }, [roomCode]);

  const showNotice = useCallback((message, tone = 'info') => {
    if (!message) return;
    clearTimeout(noticeTimerRef.current);
    setNotice({ message, tone });
    noticeTimerRef.current = setTimeout(() => setNotice(null), 3500);
  }, []);

  const appendMessage = useCallback((message) => {
    setMessages((prev) => [...prev.slice(-199), message]);
    if (!chatOpenRef.current) {
      setUnreadCount((count) => count + 1);
    }
  }, []);

  const disposeResources = useCallback((disconnectSocket = true) => {
    Object.values(consumersRef.current).forEach((consumer) => {
      try {
        consumer.close();
      } catch {}
    });
    consumersRef.current = {};

    Object.values(producersRef.current).forEach((producer) => {
      try {
        producer.close();
      } catch {}
    });
    producersRef.current = {};

    sendTransportRef.current?.close();
    recvTransportRef.current?.close();
    sendTransportRef.current = null;
    recvTransportRef.current = null;
    deviceRef.current = null;

    stopStream(screenStreamRef.current);
    stopStream(localStreamRef.current);
    screenStreamRef.current = null;
    localStreamRef.current = null;
    localSocketIdRef.current = '';
    joinedRef.current = false;

    if (disconnectSocket) {
      socketRef.current?.disconnect();
    }
    socketRef.current = null;
  }, []);

  const cleanupSession = useCallback((disconnectSocket = true) => {
    disposeResources(disconnectSocket);
    setConnected(false);
    setLocalStream(null);
    setLocalScreenStream(null);
    setScreenSharing(false);
    setChatOpen(false);
    setParticipantsOpen(false);
    setInfoOpen(false);
    setToolsOpen(false);
    setPeers({});
    setPendingRequests([]);
    setMessages([]);
    setSharedFiles([]);
    setPolls([]);
    setQuestions([]);
    setCaptions([]);
    setWhiteboardStrokes([]);
    setUnreadCount(0);
    setMicOn(false);
    setCamOn(false);
    setHandRaised(false);
    setSelfPermissions(defaultPermissions(false));
    setMeetingRole('participant');
    setCanModerate(false);
    setRoomSettings(defaultRoomSettings());
    recordingRef.current = { recorder: null, stream: null, chunks: [], mimeType: '' };
    localRecordingRef.current = false;
    setLocalRecordingActive(false);
    setTranscribing(false);
  }, [disposeResources]);

  const resetMediaForRecovery = useCallback(async () => {
    Object.values(consumersRef.current).forEach((consumer) => {
      try {
        consumer.close();
      } catch {}
    });
    consumersRef.current = {};

    Object.values(producersRef.current).forEach((producer) => {
      try {
        producer.close();
      } catch {}
    });
    producersRef.current = {};

    sendTransportRef.current?.close();
    recvTransportRef.current?.close();
    sendTransportRef.current = null;
    recvTransportRef.current = null;
    deviceRef.current = null;

    stopStream(screenStreamRef.current);
    screenStreamRef.current = null;
    setLocalScreenStream(null);
    setScreenSharing(false);
    setPeers({});
  }, []);

  const stopLocalScreenShare = useCallback(async ({ notifyServer = true, showMessage = false } = {}) => {
    const producer = producersRef.current.screen;
    if (notifyServer && producer) {
      try {
        await emitWithAck(socketRef.current, 'close-producer', { producerId: producer.id }, 5000);
      } catch {}
    }

    try {
      producer?.close();
    } catch {}

    delete producersRef.current.screen;
    stopStream(screenStreamRef.current);
    screenStreamRef.current = null;
    setLocalScreenStream(null);
    setScreenSharing(false);

    if (showMessage) {
      showNotice('Screen sharing stopped.', 'info');
    }
  }, [showNotice]);

  const produceTrack = useCallback(async (track, source) => {
    if (!sendTransportRef.current || !track) return null;
    const producer = await sendTransportRef.current.produce({ track, appData: { source } });
    producersRef.current[source] = producer;
    return producer;
  }, []);

  const syncSelfPermissions = useCallback(async (nextPermissions) => {
    const normalized = {
      audioAllowed: Boolean(nextPermissions?.audioAllowed),
      videoAllowed: Boolean(nextPermissions?.videoAllowed),
      screenAllowed: Boolean(nextPermissions?.screenAllowed)
    };

    selfPermissionsRef.current = normalized;
    setSelfPermissions(normalized);

    if (!normalized.audioAllowed) {
      const track = localStreamRef.current?.getAudioTracks()[0];
      if (track) track.enabled = false;

      const producer = producersRef.current.audio;
      if (producer) {
        try {
          producer.pause();
          await emitWithAck(socketRef.current, 'pause-producer', { producerId: producer.id }, 5000);
        } catch {}
      }

      setMicOn(false);
    }

    if (!normalized.videoAllowed) {
      const track = localStreamRef.current?.getVideoTracks()[0];
      if (track) track.enabled = false;

      const producer = producersRef.current.camera;
      if (producer) {
        try {
          producer.pause();
          await emitWithAck(socketRef.current, 'pause-producer', { producerId: producer.id }, 5000);
        } catch {}
      }

      setCamOn(false);
    }

    if (!normalized.screenAllowed && screenStreamRef.current) {
      await stopLocalScreenShare({ notifyServer: false, showMessage: false });
    }
  }, [stopLocalScreenShare]);

  const consumeRemote = useCallback(async (producerId, fromSocketId, producerMeta = {}, peerMeta = {}) => {
    if (!recvTransportRef.current || !deviceRef.current || consumersRef.current[producerId]) {
      return consumersRef.current[producerId] || null;
    }

    const { params } = await emitWithAck(socketRef.current, 'consume', {
      producerId,
      rtpCapabilities: deviceRef.current.rtpCapabilities,
      transportId: recvTransportRef.current.id
    });

    const consumer = await recvTransportRef.current.consume(params);
    consumersRef.current[producerId] = consumer;

    const mediaEntry = {
      producerId,
      kind: params.kind,
      source: params.source || producerMeta.source || inferSource(params.kind),
      paused: Boolean(params.producerPaused),
      stream: new MediaStream([consumer.track])
    };

    setPeers((prev) => {
      const peer = mergePeerInfo(prev[fromSocketId] || createPeerState(peerMeta), peerMeta);
      return { ...prev, [fromSocketId]: upsertPeerMedia(peer, producerId, mediaEntry) };
    });

    return consumer;
  }, []);

  const applyModerationAction = useCallback(async ({ type, by }) => {
    if (type === 'mute-audio') {
      const track = localStreamRef.current?.getAudioTracks()[0];
      if (track) track.enabled = false;

      const producer = producersRef.current.audio;
      if (producer) {
        try {
          producer.pause();
          await emitWithAck(socketRef.current, 'pause-producer', { producerId: producer.id }, 5000);
        } catch {}
      }

      setMicOn(false);
      showNotice(`${by || 'Host'} muted your microphone.`, 'warning');
      return;
    }

    if (type === 'lock-audio') {
      await syncSelfPermissions({ ...selfPermissionsRef.current, audioAllowed: false });
      showNotice(`${by || 'Host'} blocked your microphone until they allow it again.`, 'warning');
      return;
    }

    if (type === 'unlock-audio') {
      await syncSelfPermissions({ ...selfPermissionsRef.current, audioAllowed: true });
      showNotice(`${by || 'Host'} allowed your microphone again.`, 'info');
      return;
    }

    if (type === 'lock-video') {
      await syncSelfPermissions({ ...selfPermissionsRef.current, videoAllowed: false });
      showNotice(`${by || 'Host'} blocked your camera until they allow it again.`, 'warning');
      return;
    }

    if (type === 'unlock-video') {
      await syncSelfPermissions({ ...selfPermissionsRef.current, videoAllowed: true });
      showNotice(`${by || 'Host'} allowed your camera again.`, 'info');
      return;
    }

    if (type === 'allow-screen') {
      await syncSelfPermissions({ ...selfPermissionsRef.current, screenAllowed: true });
      showNotice(`${by || 'Host'} approved screen sharing for you.`, 'info');
      return;
    }

    if (type === 'revoke-screen') {
      await syncSelfPermissions({ ...selfPermissionsRef.current, screenAllowed: false });
      await stopLocalScreenShare({ notifyServer: false, showMessage: false });
      showNotice(`${by || 'Host'} revoked your screen sharing access.`, 'warning');
      return;
    }

    if (type === 'stop-screen-share') {
      await stopLocalScreenShare({ notifyServer: false, showMessage: false });
      showNotice(`${by || 'Host'} stopped your screen share.`, 'warning');
      return;
    }

    if (type === 'request-camera-on') {
      showNotice(`${by || 'Host'} requested that you turn your camera on.`, 'info');
      return;
    }

    if (type === 'promote-cohost' || type === 'demote-cohost') {
      showNotice(`${by || 'Host'} updated your meeting role.`, 'info');
    }
  }, [showNotice, stopLocalScreenShare, syncSelfPermissions]);

  const completeJoin = useCallback(async (joinResult, stream, activeSocket = socketRef.current) => {
    if (!activeSocket || activeSocket !== socketRef.current) {
      return;
    }

    if (!activeSocket.connected) {
      await waitForSocketConnection(activeSocket);
    }

    localSocketIdRef.current = activeSocket.id || localSocketIdRef.current;

    if (!joinResult.isHost && storedHostToken) {
      clearHostSession();
    }

    if (joinResult.sessionId) {
      sessionStorage.setItem(SESSION_ID_KEY, joinResult.sessionId);
      sessionStorage.setItem(SESSION_MEETING_CODE_KEY, roomCode);
    }
    if (joinResult.role === 'cohost' && joinResult.roleKey) {
      sessionStorage.setItem(COHOST_ROLE_KEY, joinResult.roleKey);
      sessionStorage.setItem(COHOST_MEETING_CODE_KEY, roomCode);
    } else if (joinResult.role !== 'cohost') {
      clearCoHostSession();
    }

    setHostPrivileges(Boolean(joinResult.isHost));
    setMeetingRole(joinResult.role || (joinResult.isHost ? 'host' : 'participant'));
    setCanModerate(Boolean(joinResult.canModerate));
    setMeetingLocked(Boolean(joinResult.locked));
    setPendingRequests(joinResult.pendingRequests || []);
    setRoomSettings(normalizeRoomSettings(joinResult.settings));
    setMessages(joinResult.roomState?.messages || []);
    setSharedFiles(joinResult.roomState?.files || []);
    setPolls(joinResult.roomState?.polls || []);
    setQuestions(joinResult.roomState?.questions || []);
    setCaptions(joinResult.roomState?.captions || []);
    setWhiteboardStrokes(joinResult.roomState?.whiteboardStrokes || []);
    await syncSelfPermissions(joinResult.permissions || defaultPermissions(joinResult.isHost));

    const device = new mediasoupClient.Device();
    await device.load({ routerRtpCapabilities: joinResult.rtpCapabilities });
    deviceRef.current = device;

    await createSendTransport(activeSocket, device, sendTransportRef);
    await createRecvTransport(activeSocket, device, recvTransportRef);

    if (stream) {
      const audioTrack = stream.getAudioTracks()[0];
      const videoTrack = stream.getVideoTracks()[0];
      const currentPermissions = joinResult.permissions || defaultPermissions(joinResult.isHost);

      if (audioTrack) {
        audioTrack.enabled = Boolean(currentPermissions.audioAllowed);
        setMicOn(Boolean(currentPermissions.audioAllowed));
        if (currentPermissions.audioAllowed) {
          await produceTrack(audioTrack, 'audio');
        }
      } else {
        setMicOn(false);
      }

      if (videoTrack) {
        videoTrack.enabled = Boolean(currentPermissions.videoAllowed);
        setCamOn(Boolean(currentPermissions.videoAllowed));
        if (currentPermissions.videoAllowed) {
          await produceTrack(videoTrack, 'camera');
        }
      } else {
        setCamOn(false);
      }
    } else {
      setMicOn(false);
      setCamOn(false);
    }

    const initialPeers = {};
    for (const peer of joinResult.existingPeers || []) {
      initialPeers[peer.socketId] = createPeerState(peer);
    }
    setPeers(initialPeers);

    for (const peer of joinResult.existingPeers || []) {
      for (const producer of peer.producers || []) {
        await consumeRemote(producer.producerId, peer.socketId, producer, peer);
      }
    }

    joinedRef.current = true;
    reconnectingRef.current = false;
    setJoiningState(DEFAULT_JOINING_STATE);
    setJoining(false);
    setJoinError('');
    setConnected(true);

    if (!joinResult.isHost) {
      try {
        const meeting = await meetingApi.addParticipant(roomCode, myName);
        setMeetingData(meeting);
      } catch (error) {
      showNotice(getApiErrorMessage(error, 'Joined the call, but could not update the participant list.'), 'warning');
      }
    }
  }, [
    clearHostSession,
    clearCoHostSession,
    consumeRemote,
    createSendTransport,
    createRecvTransport,
    myName,
    produceTrack,
    roomCode,
    showNotice,
    storedHostToken,
    syncSelfPermissions
  ]);

  const requestNotificationPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    if (window.Notification.permission !== 'default') {
      return window.Notification.permission;
    }
    try {
      return await window.Notification.requestPermission();
    } catch {
      return 'denied';
    }
  }, []);

  const playNotificationTone = useCallback(() => {
    if (typeof window === 'undefined' || !window.AudioContext || roomSettingsRef.current.notificationsEnabled === false) {
      return;
    }

    try {
      const audioContext = new window.AudioContext();
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(920, audioContext.currentTime);
      gain.gain.setValueAtTime(0.05, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + 0.3);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start();
      oscillator.stop(audioContext.currentTime + 0.32);
      oscillator.onended = () => {
        audioContext.close().catch(() => {});
      };
    } catch {}
  }, []);

  const notifyUser = useCallback(async (title, body) => {
    if (roomSettingsRef.current.notificationsEnabled === false || typeof document === 'undefined') {
      return;
    }
    if (document.visibilityState === 'visible') {
      return;
    }

    const permission = await requestNotificationPermission();
    if (permission === 'granted') {
      try {
        new window.Notification(title, { body });
      } catch {}
    }
  }, [requestNotificationPermission]);

  const recoverMeetingSession = useCallback(async (socket, stream) => {
    if (!socket || socket !== socketRef.current) {
      return;
    }

    await resetMediaForRecovery();

    const deviceInfo = getClientDeviceInfo();
    const sessionId = sessionStorage.getItem(SESSION_MEETING_CODE_KEY) === roomCode
      ? sessionStorage.getItem(SESSION_ID_KEY) || ''
      : '';
    const hostToken = sessionStorage.getItem(HOST_MEETING_CODE_KEY) === roomCode
      ? sessionStorage.getItem(HOST_TOKEN_KEY) || ''
      : '';
    const moderatorKey = sessionStorage.getItem(COHOST_MEETING_CODE_KEY) === roomCode
      ? sessionStorage.getItem(COHOST_ROLE_KEY) || ''
      : '';

    const joinResult = await emitWithAck(socket, 'resume-session', {
      roomId: roomCode,
      name: myName,
      sessionId,
      hostToken,
      moderatorKey,
      deviceInfo
    }, 8000);

    await completeJoin(joinResult, stream || localStreamRef.current, socket);
    showNotice('Meeting connection restored.', 'info');
  }, [completeJoin, myName, resetMediaForRecovery, roomCode, showNotice]);

  useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) {
      setUnreadCount(0);
    }
  }, [chatOpen]);

  useEffect(() => {
    const timer = setInterval(() => setDuration((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => () => {
    clearTimeout(noticeTimerRef.current);
  }, []);

  useEffect(() => {
    const updateQuality = () => {
      const nextQuality = readNetworkQuality(connected);
      setNetworkQuality(nextQuality);

      const track = localStreamRef.current?.getVideoTracks?.()[0];
      if (!track || typeof track.applyConstraints !== 'function') {
        return;
      }

      const targetProfile = nextQuality.level === 'poor' ? 'low' : 'high';
      if (qualityProfileRef.current === targetProfile) {
        return;
      }

      qualityProfileRef.current = targetProfile;
      const constraints = targetProfile === 'low'
        ? { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 12, max: 15 } }
        : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } };

      track.applyConstraints(constraints).catch(() => {});
    };

    updateQuality();
    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    const events = ['change'];
    if (connection?.addEventListener) {
      events.forEach((eventName) => connection.addEventListener(eventName, updateQuality));
    }
    window.addEventListener('online', updateQuality);
    window.addEventListener('offline', updateQuality);

    return () => {
      if (connection?.removeEventListener) {
        events.forEach((eventName) => connection.removeEventListener(eventName, updateQuality));
      }
      window.removeEventListener('online', updateQuality);
      window.removeEventListener('offline', updateQuality);
    };
  }, [connected]);

  useEffect(() => {
    let cancelled = false;

    const failJoin = (message) => {
      if (cancelled) return;
      stopTranscription();
      void stopMeetingRecording({ download: true, updateRoom: false });
      cleanupSession();
      clearHostSession();
      clearCoHostSession();
      clearResumeSession();
      setJoiningState(DEFAULT_JOINING_STATE);
      setJoining(false);
      setJoinError(message);
    };

    async function init() {
      try {
        const meeting = await meetingApi.join(roomCode);
        if (cancelled) return;
        setMeetingData(meeting);
        setMeetingLocked(Boolean(meeting.locked));
      } catch (error) {
        failJoin(getApiErrorMessage(error, 'Meeting not found or has already ended.'));
        return;
      }

      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1
          }
        });

        if (cancelled) {
          stopStream(stream);
          return;
        }

        localStreamRef.current = stream;
        setLocalStream(stream);
        setMicOn(stream.getAudioTracks().length > 0);
        setCamOn(stream.getVideoTracks().length > 0);
      } catch {
        setMicOn(false);
        setCamOn(false);
        showNotice('Camera or microphone is unavailable. You can still wait for approval and join.', 'warning');
      }

      setJoiningState(DEFAULT_JOINING_STATE);
      const socket = io(MEDIA_SERVER, {
        transports: ['websocket', 'polling'],
        reconnectionAttempts: 12,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        timeout: SOCKET_TIMEOUT_MS
      });
      socketRef.current = socket;

      socket.on('connect', () => {
        setConnected(true);
        localSocketIdRef.current = socket.id;
        if (joinedRef.current && reconnectingRef.current && !endingMeetingRef.current) {
          void recoverMeetingSession(socket, stream).catch(() => {
            failJoin('Connection could not be restored. Please join again.');
          });
        }
      });
      socket.on('disconnect', () => {
        setConnected(false);
        if (joinedRef.current && !endingMeetingRef.current) {
          reconnectingRef.current = true;
          showNotice('Connection dropped. Rejoining the meeting...', 'warning');
        }
      });
      socket.on('connect_error', () => {
        if (joinedRef.current && !endingMeetingRef.current) {
          reconnectingRef.current = true;
          return;
        }
        if (!joinedRef.current && !endingMeetingRef.current) {
          failJoin('Could not connect to the media server. Start the backend and try again.');
        }
      });

      socket.on('join-approved', (joinResult) => {
        if (socket !== socketRef.current) {
          return;
        }
        void completeJoin(joinResult, stream, socket);
      });

      socket.on('join-denied', ({ reason }) => {
        failJoin(reason || 'The host denied your request to join.');
      });

      socket.on('meeting-ended', ({ endedBy } = {}) => {
        if (endingMeetingRef.current) return;
        failJoin(endedBy ? `${endedBy} ended the meeting for everyone.` : 'The host ended the meeting for everyone.');
      });

      socket.on('peer-joined', ({ socketId, name, isHost, role, permissions }) => {
        setPeers((prev) => ({
          ...prev,
          [socketId]: mergePeerInfo(prev[socketId] || createPeerState({ name, isHost, role, permissions }), {
            name,
            isHost,
            role,
            permissions
          })
        }));
      });

      socket.on('peer-left', ({ socketId }) => {
        setPeers((prev) => {
          const next = { ...prev };
          delete next[socketId];
          return next;
        });
      });

      socket.on('new-producer', async ({ socketId, producerId, kind, source, name, isHost, role, permissions }) => {
        try {
          await consumeRemote(producerId, socketId, { kind, source }, { name, isHost, role, permissions });
        } catch {}
      });

      socket.on('producer-paused', ({ socketId, producerId, source }) => {
        setPeers((prev) => (
          prev[socketId]
            ? { ...prev, [socketId]: updatePeerMediaPause(prev[socketId], producerId, source, true) }
            : prev
        ));
      });

      socket.on('producer-resumed', ({ socketId, producerId, source }) => {
        setPeers((prev) => (
          prev[socketId]
            ? { ...prev, [socketId]: updatePeerMediaPause(prev[socketId], producerId, source, false) }
            : prev
        ));
      });

      socket.on('producer-closed', ({ producerId, socketId, source }) => {
        if (socketId && socketId === localSocketIdRef.current) {
          if (source === 'screen') {
            void stopLocalScreenShare({ notifyServer: false, showMessage: false });
          }
          return;
        }

        const consumer = consumersRef.current[producerId];
        if (consumer) {
          try {
            consumer.close();
          } catch {}
          delete consumersRef.current[producerId];
        }

        if (!socketId) return;
        setPeers((prev) => (
          prev[socketId]
            ? { ...prev, [socketId]: removePeerMedia(prev[socketId], producerId) }
            : prev
        ));
      });

      socket.on('chat-message', appendMessage);
      socket.on('chat-message-pinned', ({ messageId, pinned }) => {
        setMessages((prev) => prev.map((message) => (
          message.id === messageId ? { ...message, pinned: Boolean(pinned) } : message
        )));
      });
      socket.on('file-shared', (file) => {
        setSharedFiles((prev) => [...prev.slice(-59), file]);
        if (file?.senderName && file.senderId !== localSocketIdRef.current) {
          playNotificationTone();
          void notifyUser('New shared file', `${file.senderName} shared ${file.name}.`);
        }
      });
      socket.on('polls-updated', ({ polls: nextPolls = [] }) => {
        setPolls(nextPolls);
      });
      socket.on('questions-updated', ({ questions: nextQuestions = [] }) => {
        setQuestions(nextQuestions);
      });
      socket.on('caption-added', (caption) => {
        setCaptions((prev) => [...prev.slice(-159), caption]);
      });
      socket.on('whiteboard-updated', ({ stroke }) => {
        setWhiteboardStrokes((prev) => [...prev.slice(-399), stroke]);
      });
      socket.on('whiteboard-cleared', () => {
        setWhiteboardStrokes([]);
      });
      socket.on('peer-role-updated', ({ socketId, role, isHost }) => {
        setPeers((prev) => (
          prev[socketId]
            ? { ...prev, [socketId]: mergePeerInfo(prev[socketId], { role, isHost }) }
            : prev
        ));
      });
      socket.on('role-updated', ({ role, roleKey, updatedBy }) => {
        setMeetingRole(role || 'participant');
        setHostPrivileges(role === 'host');
        setCanModerate(role === 'host' || role === 'cohost');
        if (role === 'cohost' && roleKey) {
          sessionStorage.setItem(COHOST_ROLE_KEY, roleKey);
          sessionStorage.setItem(COHOST_MEETING_CODE_KEY, roomCode);
        } else if (role !== 'cohost') {
          clearCoHostSession();
        }
        if (updatedBy) {
          showNotice(role === 'cohost' ? `${updatedBy} made you a co-host.` : `${updatedBy} updated your role.`, 'info');
        }
      });
      socket.on('system-message', (message) => {
        appendMessage(message);
        showNotice(message.message, 'info');
      });

      socket.on('hand-raised', ({ socketId, raised }) => {
        setPeers((prev) => (
          prev[socketId]
            ? { ...prev, [socketId]: { ...prev[socketId], handRaised: Boolean(raised) } }
            : prev
        ));
      });

      socket.on('room-settings-updated', ({ locked, settings, updatedBy }) => {
        setMeetingLocked(Boolean(locked));
        setMeetingData((prev) => (prev ? { ...prev, locked: Boolean(locked) } : prev));
        if (settings) {
          setRoomSettings(normalizeRoomSettings(settings));
        }
        if (updatedBy && updatedBy !== myName) {
          showNotice(`${updatedBy} updated the room controls.`, 'info');
        }
      });

      socket.on('pending-requests-updated', ({ pendingRequests: nextPendingRequests = [] }) => {
        setPendingRequests(nextPendingRequests);
      });

      socket.on('join-request', ({ request }) => {
        if (request?.name) {
          showNotice(`${request.name} is waiting for approval.`, 'info');
          playNotificationTone();
          void notifyUser('Join request', `${request.name} is waiting for approval.`);
        }
      });

      socket.on('screen-share-request', ({ name }) => {
        showNotice(name ? `${name} requested screen sharing access.` : 'A participant requested screen sharing access.', 'info');
        playNotificationTone();
      });

      socket.on('peer-permissions-updated', ({ socketId, permissions, screenRequested }) => {
        if (!socketId) return;

        if (socketId === localSocketIdRef.current) {
          void syncSelfPermissions(permissions);
          return;
        }

        setPeers((prev) => (
          prev[socketId]
            ? {
                ...prev,
                [socketId]: {
                  ...prev[socketId],
                  permissions: permissions || prev[socketId].permissions,
                  screenRequested: Boolean(screenRequested)
                }
              }
            : prev
        ));
      });

      socket.on('moderation-action', (payload) => {
        void applyModerationAction(payload);
      });

      socket.on('removed-by-host', ({ by }) => {
        failJoin(by ? `${by} removed you from the meeting.` : 'The host removed you from the meeting.');
      });

      try {
        await waitForSocketConnection(socket);
        localSocketIdRef.current = socket.id;

        const deviceInfo = getClientDeviceInfo();
        if (storedSessionId) {
          setJoiningState({
            title: 'Restoring meeting...',
            message: 'Recovering your last approved session and media streams.'
          });

          try {
            const resumedJoinResult = await emitWithAck(socket, 'resume-session', {
              roomId: roomCode,
              name: myName,
              sessionId: storedSessionId,
              hostToken: storedHostToken,
              moderatorKey: storedRoleKey,
              deviceInfo
            }, 8000);

            if (cancelled) return;
            await completeJoin(resumedJoinResult, stream, socket);
            return;
          } catch {}
        }

        if (storedHostToken) {
          setJoiningState({
            title: 'Joining as host...',
            message: 'Connecting your host controls and waiting room.'
          });

          try {
            const hostJoinResult = await emitWithAck(socket, 'join-room', {
              roomId: roomCode,
              name: myName,
              hostToken: storedHostToken,
              deviceInfo
            });

            if (cancelled) return;
            await completeJoin(hostJoinResult, stream, socket);
            return;
          } catch (error) {
            const message = String(error?.message || '').toLowerCase();
            const canFallbackToGuest = message.includes('guest') || message.includes('host') || message.includes('restore');
            if (!canFallbackToGuest) {
              throw error;
            }

            clearHostSession();
            setHostPrivileges(false);
          }
        }

        if (storedRoleKey) {
          setJoiningState({
            title: 'Joining as co-host...',
            message: 'Restoring moderator controls and room tools.'
          });

          try {
            const coHostJoinResult = await emitWithAck(socket, 'join-room', {
              roomId: roomCode,
              name: myName,
              moderatorKey: storedRoleKey,
              deviceInfo
            });

            if (cancelled) return;
            await completeJoin(coHostJoinResult, stream, socket);
            return;
          } catch {
            clearCoHostSession();
            setCanModerate(false);
            setMeetingRole('participant');
          }
        }

        setJoiningState({
          title: 'Waiting for host approval...',
          message: 'Keep this tab open while the host reviews your request.'
        });

        const requestResult = await emitWithAck(socket, 'request-join', {
          roomId: roomCode,
          name: myName,
          deviceInfo
        });

        if (cancelled) return;
        if (requestResult.message) {
          setJoiningState({
            title: 'Waiting for host approval...',
            message: requestResult.message
          });
        }
      } catch (error) {
        failJoin(error.message || 'Failed to join the meeting.');
      }
    }

    init();

    return () => {
      cancelled = true;
      clearTimeout(noticeTimerRef.current);
      stopTranscription();
      void stopMeetingRecording({ download: false, updateRoom: false });
      disposeResources();
    };
  }, [
    appendMessage,
    applyModerationAction,
    cleanupSession,
    clearHostSession,
    clearCoHostSession,
    clearResumeSession,
    completeJoin,
    consumeRemote,
    disposeResources,
    myName,
    notifyUser,
    playNotificationTone,
    recoverMeetingSession,
    roomCode,
    showNotice,
    stopLocalScreenShare,
    storedCoHostMeetingCode,
    storedHostToken,
    storedRoleKey,
    storedSessionId,
    syncSelfPermissions
  ]);

  const toggleMic = useCallback(async () => {
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (!track) return;

    const nextValue = !micOn;
    if (nextValue && !selfPermissionsRef.current.audioAllowed) {
      showNotice('The host must allow your microphone before you can unmute.', 'warning');
      return;
    }

    track.enabled = nextValue;
    const producer = producersRef.current.audio;

    try {
      if (nextValue) {
        if (producer) {
          producer.resume();
          await emitWithAck(socketRef.current, 'resume-producer', { producerId: producer.id }, 5000);
        } else {
          await produceTrack(track, 'audio');
        }
      } else if (producer) {
        producer.pause();
        await emitWithAck(socketRef.current, 'pause-producer', { producerId: producer.id }, 5000);
      }
      setMicOn(nextValue);
    } catch (error) {
      track.enabled = !nextValue;
      showNotice(error.message || 'Could not update your microphone.', 'error');
    }
  }, [micOn, produceTrack, showNotice]);

  const toggleCam = useCallback(async () => {
    const track = localStreamRef.current?.getVideoTracks()[0];
    if (!track) return;

    const nextValue = !camOn;
    if (nextValue && !selfPermissionsRef.current.videoAllowed) {
      showNotice('The host must allow your camera before you can turn it on.', 'warning');
      return;
    }

    track.enabled = nextValue;
    const producer = producersRef.current.camera;

    try {
      if (nextValue) {
        if (producer) {
          producer.resume();
          await emitWithAck(socketRef.current, 'resume-producer', { producerId: producer.id }, 5000);
        } else {
          await produceTrack(track, 'camera');
        }
      } else if (producer) {
        producer.pause();
        await emitWithAck(socketRef.current, 'pause-producer', { producerId: producer.id }, 5000);
      }
      setCamOn(nextValue);
    } catch (error) {
      track.enabled = !nextValue;
      showNotice(error.message || 'Could not update your camera.', 'error');
    }
  }, [camOn, produceTrack, showNotice]);

  const toggleScreenShare = useCallback(async () => {
    if (screenSharing) {
      await stopLocalScreenShare({ notifyServer: true, showMessage: true });
      return;
    }

    if (!sendTransportRef.current) {
      showNotice('Media connection is not ready yet.', 'warning');
      return;
    }

    if (!selfPermissionsRef.current.screenAllowed) {
      try {
        await emitWithAck(socketRef.current, 'request-screen-access', {}, 5000);
        showNotice('Screen share request sent to the host.', 'info');
      } catch (error) {
        showNotice(error.message || 'Could not request screen sharing access.', 'error');
      }
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 30 } },
        audio: false
      });
      const track = displayStream.getVideoTracks()[0];
      if (!track) {
        stopStream(displayStream);
        return;
      }

      screenStreamRef.current = displayStream;
      setLocalScreenStream(displayStream);
      await produceTrack(track, 'screen');

      track.addEventListener('ended', () => {
        void stopLocalScreenShare({ notifyServer: true, showMessage: false });
      }, { once: true });

      setScreenSharing(true);
      showNotice('Screen sharing started.', 'info');
    } catch (error) {
      stopStream(screenStreamRef.current);
      screenStreamRef.current = null;
      setLocalScreenStream(null);
      if (error?.message && error.message !== 'Permission denied') {
        showNotice('Could not start screen sharing.', 'error');
      }
    }
  }, [produceTrack, screenSharing, showNotice, stopLocalScreenShare]);

  const toggleHand = useCallback(() => {
    const nextValue = !handRaised;
    setHandRaised(nextValue);
    socketRef.current?.emit('raise-hand', { raised: nextValue });
  }, [handRaised]);

  const sendMessage = useCallback(async (text, targetSocketId = '') => {
    try {
      await emitWithAck(socketRef.current, 'chat-message', { message: text, targetSocketId });
    } catch (error) {
      showNotice(error.message || 'Could not send your message.', 'error');
    }
  }, [showNotice]);

  const handlePinMessage = useCallback(async (messageId, pinned) => {
    try {
      await emitWithAck(socketRef.current, 'pin-chat-message', { messageId, pinned });
    } catch (error) {
      showNotice(error.message || 'Could not update the pinned message.', 'error');
    }
  }, [showNotice]);

  const handleShareFile = useCallback(async (file) => {
    try {
      await emitWithAck(socketRef.current, 'share-file', { file });
      showNotice(`${file.name} shared with the room.`, 'info');
    } catch (error) {
      showNotice(error.message || 'Could not share that file.', 'error');
    }
  }, [showNotice]);

  const handleCreatePoll = useCallback(async (question, options) => {
    try {
      await emitWithAck(socketRef.current, 'create-poll', { question, options });
      showNotice('Poll launched.', 'info');
      playNotificationTone();
    } catch (error) {
      showNotice(error.message || 'Could not create the poll.', 'error');
    }
  }, [playNotificationTone, showNotice]);

  const handleVotePoll = useCallback(async (pollId, optionId) => {
    try {
      await emitWithAck(socketRef.current, 'vote-poll', { pollId, optionId });
    } catch (error) {
      showNotice(error.message || 'Could not record your vote.', 'error');
    }
  }, [showNotice]);

  const handleClosePoll = useCallback(async (pollId) => {
    try {
      await emitWithAck(socketRef.current, 'close-poll', { pollId });
      showNotice('Poll closed.', 'info');
    } catch (error) {
      showNotice(error.message || 'Could not close the poll.', 'error');
    }
  }, [showNotice]);

  const handleSubmitQuestion = useCallback(async (text) => {
    try {
      await emitWithAck(socketRef.current, 'submit-question', { text });
      showNotice('Question submitted.', 'info');
    } catch (error) {
      showNotice(error.message || 'Could not submit your question.', 'error');
    }
  }, [showNotice]);

  const handleUpdateQuestion = useCallback(async (questionId, payload) => {
    try {
      await emitWithAck(socketRef.current, 'update-question', { questionId, ...payload });
    } catch (error) {
      showNotice(error.message || 'Could not update that question.', 'error');
    }
  }, [showNotice]);

  const handleWhiteboardStroke = useCallback(async (stroke) => {
    try {
      await emitWithAck(socketRef.current, 'whiteboard-stroke', { stroke }, 8000);
    } catch (error) {
      showNotice(error.message || 'Could not sync the whiteboard stroke.', 'error');
    }
  }, [showNotice]);

  const handleClearWhiteboard = useCallback(async () => {
    try {
      await emitWithAck(socketRef.current, 'clear-whiteboard', {});
      showNotice('Whiteboard cleared.', 'info');
    } catch (error) {
      showNotice(error.message || 'Could not clear the whiteboard.', 'error');
    }
  }, [showNotice]);

  const handleToggleSetting = useCallback(async (key, value) => {
    try {
      const response = await emitWithAck(socketRef.current, 'update-room-settings', {
        settings: { [key]: value }
      });
      if (response.settings) {
        setRoomSettings(normalizeRoomSettings(response.settings));
      }
    } catch (error) {
      showNotice(error.message || 'Could not update the room setting.', 'error');
    }
  }, [showNotice]);

  const handleChangeLayout = useCallback(async (layoutMode) => {
    try {
      const response = await emitWithAck(socketRef.current, 'update-room-settings', {
        settings: { layoutMode }
      });
      if (response.settings) {
        setRoomSettings(normalizeRoomSettings(response.settings));
      }
    } catch (error) {
      showNotice(error.message || 'Could not update the layout.', 'error');
    }
  }, [showNotice]);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (error) {
      showNotice(error.message || 'Fullscreen mode is not available right now.', 'warning');
    }
  }, [showNotice]);

  const exportChatHistory = useCallback(() => {
    downloadChatHistory(messages, roomCode);
    showNotice('Chat transcript downloaded.', 'info');
  }, [messages, roomCode, showNotice]);

  const stopMeetingRecording = useCallback(async ({ download = true, updateRoom = true } = {}) => {
    const current = recordingRef.current;
    if (!current.recorder) return;

    const recorder = current.recorder;
    const stream = current.stream;
    const chunks = current.chunks;
    const mimeType = current.mimeType;

    await new Promise((resolve) => {
      recorder.onstop = () => {
        if (download && chunks.length > 0) {
          const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
          downloadRecording(blob, roomCode);
        }
        resolve();
      };
      recorder.stop();
    });

    stream?.getTracks().forEach((track) => track.stop());
    recordingRef.current = { recorder: null, stream: null, chunks: [], mimeType: '' };
    localRecordingRef.current = false;
    setLocalRecordingActive(false);

    if (updateRoom && socketRef.current?.connected) {
      try {
        const response = await emitWithAck(socketRef.current, 'update-room-settings', {
          settings: { recordingActive: false }
        });
        if (response.settings) {
          setRoomSettings(normalizeRoomSettings(response.settings));
        }
      } catch {}
    }
  }, [roomCode]);

  const handleToggleRecording = useCallback(async () => {
    if (localRecordingRef.current) {
      await stopMeetingRecording({ download: true, updateRoom: true });
      showNotice('Recording stopped and downloaded.', 'info');
      return;
    }

    if (roomSettingsRef.current.recordingActive) {
      showNotice('Recording is already marked active by another moderator.', 'warning');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 24 } },
        audio: true
      });
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks = [];

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (localRecordingRef.current) {
          void stopMeetingRecording({ download: true, updateRoom: true });
        }
      }, { once: true });

      recorder.start(1000);
      recordingRef.current = { recorder, stream, chunks, mimeType };
      localRecordingRef.current = true;
      setLocalRecordingActive(true);

      const response = await emitWithAck(socketRef.current, 'update-room-settings', {
        settings: { recordingActive: true }
      });
      if (response.settings) {
        setRoomSettings(normalizeRoomSettings(response.settings));
      }
      showNotice('Recording started. Select this tab in the browser picker for best results.', 'info');
    } catch (error) {
      showNotice(error.message || 'Could not start recording.', 'error');
    }
  }, [showNotice, stopMeetingRecording]);

  const stopTranscription = useCallback(() => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) {
      recognition.onend = null;
      recognition.onerror = null;
      recognition.onresult = null;
      try {
        recognition.stop();
      } catch {}
    }
    setTranscribing(false);
  }, []);

  const handleToggleTranscription = useCallback(() => {
    if (transcribing) {
      stopTranscription();
      showNotice('Live captions stopped.', 'info');
      return;
    }

    const Recognition = getSpeechRecognitionCtor();
    if (!Recognition) {
      showNotice('Live transcription is available in Chromium-based browsers only.', 'warning');
      return;
    }

    try {
      const recognition = new Recognition();
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.lang = navigator.language || 'en-US';
      recognition.onresult = async (event) => {
        const transcript = Array.from(event.results)
          .slice(event.resultIndex)
          .filter((result) => result.isFinal)
          .map((result) => result[0]?.transcript?.trim())
          .filter(Boolean)
          .join(' ');

        if (!transcript) return;

        try {
          await emitWithAck(socketRef.current, 'caption-message', { text: transcript }, 5000);
        } catch {}
      };
      recognition.onerror = () => {
        setTranscribing(false);
      };
      recognition.onend = () => {
        if (recognitionRef.current === recognition) {
          try {
            recognition.start();
          } catch {}
        }
      };
      recognitionRef.current = recognition;
      setTranscribing(true);
      recognition.start();
      showNotice('Live captions started.', 'info');
    } catch (error) {
      showNotice(error.message || 'Could not start live captions.', 'error');
    }
  }, [showNotice, stopTranscription, transcribing]);

  useEffect(() => {
    if (roomSettings.captionsEnabled === false && transcribing) {
      stopTranscription();
    }
  }, [roomSettings.captionsEnabled, stopTranscription, transcribing]);

  const handleSetRoomLock = useCallback(async (locked) => {
    try {
      const response = await emitWithAck(socketRef.current, 'set-room-lock', { locked });
      setMeetingLocked(Boolean(response.locked));
      setMeetingData((prev) => (prev ? { ...prev, locked: Boolean(response.locked) } : prev));
      showNotice(
        response.locked
          ? 'Meeting locked. New requests are blocked.'
          : 'Meeting unlocked. New requests can be reviewed.',
        'info'
      );
    } catch (error) {
      showNotice(error.message || 'Could not update room access.', 'error');
    }
  }, [showNotice]);

  const handleMuteAll = useCallback(async () => {
    try {
      await emitWithAck(socketRef.current, 'mute-all', {});
      showNotice('All participants have been muted.', 'info');
    } catch (error) {
      showNotice(error.message || 'Could not mute everyone.', 'error');
    }
  }, [showNotice]);

  const handleParticipantAction = useCallback(async (targetSocketId, action) => {
    try {
      await emitWithAck(socketRef.current, 'moderate-participant', { targetSocketId, action });
      const actionMessages = {
        'lock-audio': 'Participant microphone blocked.',
        'unlock-audio': 'Participant microphone allowed again.',
        'lock-video': 'Participant camera blocked.',
        'unlock-video': 'Participant camera allowed again.',
        'allow-screen': 'Screen sharing approved for participant.',
        'revoke-screen': 'Screen sharing permission revoked.',
        'stop-screen-share': 'Participant screen share stopped.',
        'request-camera-on': 'Camera-on request sent to participant.',
        'promote-cohost': 'Participant promoted to co-host.',
        'demote-cohost': 'Co-host role removed.',
        remove: 'Participant removed from the meeting.'
      };
      showNotice(actionMessages[action] || 'Host action applied.', 'info');
    } catch (error) {
      showNotice(error.message || 'Could not apply host action.', 'error');
    }
  }, [showNotice]);

  const handleReviewJoinRequest = useCallback(async (targetSocketId, approve) => {
    try {
      await emitWithAck(socketRef.current, 'review-join-request', {
        targetSocketId,
        approve,
        reason: approve ? '' : 'The host declined your join request.'
      });
      showNotice(approve ? 'Participant approved.' : 'Participant denied.', 'info');
    } catch (error) {
      showNotice(error.message || 'Could not review join request.', 'error');
    }
  }, [showNotice]);

  const leaveMeeting = useCallback(async () => {
    endingMeetingRef.current = hostPrivileges;
    stopTranscription();
    await stopMeetingRecording({ download: true, updateRoom: true }).catch(() => {});

    if (hostPrivileges && socketRef.current) {
      try {
        const response = await emitWithAck(socketRef.current, 'end-meeting', {}, 8000);
        if (response.report) {
          downloadMeetingReport(response.report, roomCode);
        }
      } catch (error) {
        await meetingApi.end(roomCode, storedHostToken).catch(() => {});
        showNotice(error.message || 'Meeting ended, but the host report could not be generated.', 'warning');
      }

      clearHostSession();
    }

    clearCoHostSession();
    clearResumeSession();
    cleanupSession();
    navigate('/');
  }, [
    cleanupSession,
    clearCoHostSession,
    clearHostSession,
    clearResumeSession,
    hostPrivileges,
    navigate,
    roomCode,
    showNotice,
    stopMeetingRecording,
    stopTranscription,
    storedHostToken
  ]);

  const openChat = useCallback(() => {
    setChatOpen(true);
    setParticipantsOpen(false);
    setInfoOpen(false);
    setToolsOpen(false);
  }, []);

  const openTools = useCallback(() => {
    void requestNotificationPermission().catch(() => {});
    setToolsOpen(true);
    setChatOpen(false);
    setParticipantsOpen(false);
    setInfoOpen(false);
  }, [requestNotificationPermission]);

  const layoutMode = roomSettings.layoutMode || 'grid';
  const spotlightSocketId = roomSettings.spotlightSocketId || '';
  const recordingActive = Boolean(roomSettings.recordingActive || localRecordingActive);
  const transcriptionSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);

  const localCameraStream = localStream?.getVideoTracks().length ? localStream : null;

  const participantCards = [
    {
      key: 'local-camera',
      name: `${myName} (You)`,
      isLocal: true,
      videoStream: localCameraStream,
      micOn,
      camOn,
      handRaised,
      isHost: hostPrivileges,
      role: meetingRole,
      isSpotlighted: !spotlightSocketId || spotlightSocketId === localSocketIdRef.current,
      mirror: true
    }
  ];

  const screenCards = [];
  if (localScreenStream && screenSharing) {
    screenCards.push({
      key: 'local-screen',
      name: `${myName} Screen`,
      isLocal: true,
      videoStream: localScreenStream,
      camOn: true,
      micOn: true,
      isHost: hostPrivileges,
      role: meetingRole,
      label: 'Screen',
      fit: 'contain',
      showMicStatus: false
    });
  }

  const participantList = [
    {
      id: localSocketIdRef.current || 'local',
      name: `${myName} (You)`,
      isLocal: true,
      isHost: hostPrivileges,
      isCoHost: meetingRole === 'cohost',
      role: meetingRole,
      handRaised,
      audioMuted: !micOn,
      videoMuted: !camOn,
      screenSharing,
      screenRequested: false,
      permissions: selfPermissions,
      networkLabel: networkQuality.label
    }
  ];

  for (const [socketId, peer] of Object.entries(peers)) {
    const streams = Object.values(peer.streams || {});
    const cameraMedia = streams.find((stream) => stream.kind === 'video' && stream.source === 'camera' && !stream.paused);
    const screenMedia = streams.filter((stream) => stream.kind === 'video' && stream.source === 'screen' && !stream.paused);
    const audioMedia = streams.find((stream) => stream.kind === 'audio' && stream.source === 'audio' && !stream.paused);

    participantCards.push({
      key: socketId,
      name: peer.name,
      isLocal: false,
      videoStream: cameraMedia?.stream || null,
      audioStream: cameraMedia || screenMedia.length === 0 ? audioMedia?.stream || null : null,
      micOn: !peer.audioMuted,
      camOn: !peer.videoMuted && Boolean(cameraMedia),
      handRaised: peer.handRaised,
      isHost: peer.isHost,
      role: peer.role,
      isSpotlighted: spotlightSocketId ? spotlightSocketId === socketId : layoutMode === 'focus' && participantCards.length === 1
    });

    screenMedia.forEach((media, index) => {
      screenCards.push({
        key: `${socketId}-${media.producerId}`,
        name: `${peer.name} Screen`,
        isLocal: false,
        videoStream: media.stream,
        audioStream: !cameraMedia && index === 0 ? audioMedia?.stream || null : null,
        micOn: !peer.audioMuted,
        camOn: true,
        handRaised: peer.handRaised,
        isHost: peer.isHost,
        role: peer.role,
        label: 'Screen',
        fit: 'contain',
        showMicStatus: false
      });
    });

    participantList.push({
      id: socketId,
      name: peer.name,
      handRaised: peer.handRaised,
      isHost: peer.isHost,
      isCoHost: peer.role === 'cohost',
      role: peer.role,
      audioMuted: peer.audioMuted,
      videoMuted: peer.videoMuted,
      screenSharing: peer.screenSharing,
      screenRequested: peer.screenRequested,
      permissions: peer.permissions || defaultPermissions(peer.isHost)
    });
  }

  const hasAudioTrack = Boolean(localStream?.getAudioTracks().length);
  const hasVideoTrack = Boolean(localStream?.getVideoTracks().length);
  const totalParticipants = participantList.length;

  if (joinError) {
    return (
      <div className={styles.errorScreen}>
        <div className={styles.errorCard}>
          <span className={styles.errorGlyph}>!</span>
          <h2>Cannot join meeting</h2>
          <p>{joinError}</p>
          <button className={styles.leaveBtn} onClick={() => navigate('/')}>Go Home</button>
        </div>
      </div>
    );
  }

  if (joining) {
    return (
      <div className={styles.loadingScreen}>
        <div className={styles.loadingCard}>
          <div className={styles.loadingSpinner} />
          <h3>{joiningState.title}</h3>
          <p>{joiningState.message}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.room}>
      <div className={styles.topBar}>
        <div className={styles.topLeft}>
          <div className={styles.logo}>
            <svg width="22" height="22" viewBox="0 0 32 32" fill="none">
              <circle cx="16" cy="16" r="16" fill="url(#meeting-logo-gradient)" />
              <path d="M8 12h10a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H8V12z" fill="white" opacity="0.9" />
              <path d="M20 14l4-3v10l-4-3V14z" fill="white" opacity="0.7" />
              <defs>
                <linearGradient id="meeting-logo-gradient" x1="0" y1="0" x2="32" y2="32">
                  <stop offset="0%" stopColor="#38bdf8" />
                  <stop offset="100%" stopColor="#0284c7" />
                </linearGradient>
              </defs>
            </svg>
            <span className={styles.logoName}>MeetWave</span>
          </div>
          <div className={styles.meetingMeta}>
            <span className={styles.meetingTitle}>{meetingData?.title || 'Meeting'}</span>
            <span className={styles.duration}>{formatDuration(duration)}</span>
          </div>
        </div>

        <div className={styles.topRight}>
          <div className={styles.statusStack}>
            {meetingLocked && <div className={styles.lockBadge}>Locked</div>}
            {canModerate && !hostPrivileges && <div className={styles.coHostBadge}>Co-host</div>}
            {recordingActive && <div className={styles.recordingBadge}>Recording</div>}
            <div className={styles.networkBadge}>{networkQuality.label}</div>
            {!connected && <div className={styles.connectionBadge}>Reconnecting...</div>}
          </div>
          <div className={styles.participantCount}>
            <span className={styles.liveIndicator} />
            {totalParticipants} participant{totalParticipants !== 1 ? 's' : ''}
          </div>
          <button
            className={styles.infoBtn}
            onClick={() => {
              setInfoOpen((value) => !value);
              setChatOpen(false);
              setParticipantsOpen(false);
              setToolsOpen(false);
            }}
          >
            {roomCode}
          </button>
        </div>
      </div>

      {notice && (
        <div className={`${styles.noticeBar} ${styles[`notice${notice.tone[0].toUpperCase()}${notice.tone.slice(1)}`]}`}>
          {notice.message}
        </div>
      )}

      <div className={styles.content}>
        <div className={styles.mainStage}>
          {screenCards.length > 0 && (
            <div className={styles.screenStage}>
              {screenCards.map(({ key, ...tileProps }) => (
                <VideoTile key={key} {...tileProps} />
              ))}
            </div>
          )}

          <div className={`${styles.participantGrid} ${styles[`${layoutMode}Grid`] || ''}`}>
            {participantCards.map(({ key, ...tileProps }) => (
              <VideoTile key={key} {...tileProps} />
            ))}
          </div>
        </div>

        {(chatOpen || participantsOpen || infoOpen || toolsOpen) && (
          <div className={styles.sidePanel}>
            {chatOpen && (
              <ChatPanel
                messages={messages}
                participants={participantList}
                myName={myName}
                mySocketId={localSocketIdRef.current}
                canModerate={canModerate}
                chatEnabled={roomSettings.chatEnabled !== false}
                onSend={sendMessage}
                onPinMessage={handlePinMessage}
                onExport={exportChatHistory}
                onClose={() => setChatOpen(false)}
              />
            )}
            {participantsOpen && (
              <ParticipantPanel
                participants={participantList}
                pendingRequests={pendingRequests}
                canModerate={canModerate}
                isHost={hostPrivileges}
                roomLocked={meetingLocked}
                onToggleLock={() => handleSetRoomLock(!meetingLocked)}
                onMuteAll={handleMuteAll}
                onParticipantAction={handleParticipantAction}
                onReviewJoinRequest={handleReviewJoinRequest}
                onClose={() => setParticipantsOpen(false)}
              />
            )}
            {infoOpen && (
              <MeetingInfo
                meetingCode={roomCode}
                meetingData={meetingData}
                roomLocked={meetingLocked}
                isHost={hostPrivileges}
                participantCount={totalParticipants}
                onToggleLock={() => handleSetRoomLock(!meetingLocked)}
                onClose={() => setInfoOpen(false)}
              />
            )}
            {toolsOpen && (
              <WorkspacePanel
                isModerator={canModerate}
                settings={roomSettings}
                captions={captions}
                polls={polls}
                questions={questions}
                files={sharedFiles}
                whiteboardStrokes={whiteboardStrokes}
                networkQuality={networkQuality}
                recordingActive={recordingActive}
                transcribing={transcribing}
                transcriptionSupported={transcriptionSupported}
                layoutMode={layoutMode}
                onClose={() => setToolsOpen(false)}
                onToggleSetting={handleToggleSetting}
                onCreatePoll={handleCreatePoll}
                onVotePoll={handleVotePoll}
                onClosePoll={handleClosePoll}
                onSubmitQuestion={handleSubmitQuestion}
                onUpdateQuestion={handleUpdateQuestion}
                onShareFile={handleShareFile}
                onClearWhiteboard={handleClearWhiteboard}
                onWhiteboardStroke={handleWhiteboardStroke}
                onToggleRecording={handleToggleRecording}
                onToggleTranscription={handleToggleTranscription}
                onChangeLayout={handleChangeLayout}
                onToggleFullscreen={handleToggleFullscreen}
              />
            )}
          </div>
        )}
      </div>

      <ControlBar
        micOn={micOn}
        camOn={camOn}
        screenSharing={screenSharing}
        handRaised={handRaised}
        chatOpen={chatOpen}
        participantsOpen={participantsOpen}
        toolsOpen={toolsOpen}
        unreadCount={unreadCount}
        micAvailable={hasAudioTrack}
        camAvailable={hasVideoTrack}
        micBlocked={!selfPermissions.audioAllowed}
        camBlocked={!selfPermissions.videoAllowed}
        recordingActive={recordingActive}
        onToggleMic={toggleMic}
        onToggleCam={toggleCam}
        onToggleScreen={toggleScreenShare}
        onToggleHand={toggleHand}
        onToggleChat={chatOpen ? () => setChatOpen(false) : openChat}
        onToggleParticipants={() => {
          setParticipantsOpen((value) => !value);
          setChatOpen(false);
          setInfoOpen(false);
          setToolsOpen(false);
        }}
        onToggleTools={toolsOpen ? () => setToolsOpen(false) : openTools}
        onLeave={leaveMeeting}
        isHost={hostPrivileges}
      />
    </div>
  );
}

async function createSendTransport(socket, device, sendTransportRef) {
  const { params } = await emitWithAck(socket, 'create-transport', { direction: 'send' });
  const transport = device.createSendTransport(params);

  transport.on('connect', ({ dtlsParameters }, callback, errback) => {
    emitWithAck(socket, 'connect-transport', { transportId: transport.id, dtlsParameters })
      .then(() => callback())
      .catch((error) => errback(error));
  });

  transport.on('produce', ({ kind, rtpParameters, appData }, callback, errback) => {
    emitWithAck(socket, 'produce', { transportId: transport.id, kind, rtpParameters, appData })
      .then(({ producerId }) => callback({ id: producerId }))
      .catch((error) => errback(error));
  });

  sendTransportRef.current = transport;
  return transport;
}

async function createRecvTransport(socket, device, recvTransportRef) {
  const { params } = await emitWithAck(socket, 'create-transport', { direction: 'recv' });
  const transport = device.createRecvTransport(params);

  transport.on('connect', ({ dtlsParameters }, callback, errback) => {
    emitWithAck(socket, 'connect-transport', { transportId: transport.id, dtlsParameters })
      .then(() => callback())
      .catch((error) => errback(error));
  });

  recvTransportRef.current = transport;
  return transport;
}

function formatDuration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

async function emitWithAck(socket, event, payload, timeout = SOCKET_TIMEOUT_MS) {
  if (!socket) throw new Error('Media server is not connected.');
  return new Promise((resolve, reject) => {
    socket.timeout(timeout).emit(event, payload, (error, response) => {
      if (error) {
        reject(new Error(`${event} timed out.`));
        return;
      }
      if (response?.success === false) {
        reject(new Error(response.error || `${event} failed.`));
        return;
      }
      resolve(response || {});
    });
  });
}

async function waitForSocketConnection(socket, timeout = SOCKET_TIMEOUT_MS) {
  if (socket.connected) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out while connecting to the media server.'));
    }, timeout);
    const handleConnect = () => {
      cleanup();
      resolve();
    };
    const handleError = () => {
      cleanup();
      reject(new Error('Could not connect to the media server.'));
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off('connect', handleConnect);
      socket.off('connect_error', handleError);
    };
    socket.on('connect', handleConnect);
    socket.on('connect_error', handleError);
  });
}

function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

function inferSource(kind) {
  return kind === 'audio' ? 'audio' : 'camera';
}

function defaultPermissions(isHost = false) {
  return {
    audioAllowed: true,
    videoAllowed: true,
    screenAllowed: Boolean(isHost)
  };
}

function defaultRoomSettings() {
  return {
    chatEnabled: true,
    fileSharingEnabled: true,
    captionsEnabled: true,
    whiteboardEnabled: true,
    whiteboardWriteEnabled: false,
    pollsEnabled: true,
    questionsEnabled: true,
    notificationsEnabled: true,
    recordingActive: false,
    layoutMode: 'grid',
    spotlightSocketId: ''
  };
}

function normalizeRoomSettings(settings = {}) {
  return {
    ...defaultRoomSettings(),
    ...(settings || {})
  };
}

function createPeerState({ name = 'Unknown', isHost = false, role = '', permissions } = {}) {
  return {
    name,
    isHost,
    role: role || (isHost ? 'host' : 'participant'),
    handRaised: false,
    audioMuted: true,
    videoMuted: true,
    screenSharing: false,
    screenRequested: false,
    permissions: permissions || defaultPermissions(isHost),
    streams: {}
  };
}

function mergePeerInfo(peer, { name, isHost, role, permissions, screenRequested } = {}) {
  const resolvedRole = role || peer.role || (isHost ? 'host' : peer.isHost ? 'host' : 'participant');
  return {
    ...peer,
    name: name || peer.name,
    isHost: typeof isHost === 'boolean' ? isHost : peer.isHost,
    role: resolvedRole,
    permissions: permissions || peer.permissions,
    screenRequested: typeof screenRequested === 'boolean' ? screenRequested : peer.screenRequested
  };
}

function upsertPeerMedia(peer, producerId, mediaEntry) {
  return recomputePeerFlags({ ...peer, streams: { ...peer.streams, [producerId]: mediaEntry } });
}

function removePeerMedia(peer, producerId) {
  const nextStreams = { ...peer.streams };
  delete nextStreams[producerId];
  return recomputePeerFlags({ ...peer, streams: nextStreams });
}

function updatePeerMediaPause(peer, producerId, source, paused) {
  if (peer.streams[producerId]) {
    return recomputePeerFlags({
      ...peer,
      streams: { ...peer.streams, [producerId]: { ...peer.streams[producerId], paused } }
    });
  }
  const nextPeer = { ...peer };
  if (source === 'audio') nextPeer.audioMuted = paused;
  if (source === 'camera') nextPeer.videoMuted = paused;
  return nextPeer;
}

function recomputePeerFlags(peer) {
  const streams = Object.values(peer.streams || {});
  const activeAudio = streams.some((stream) => stream.kind === 'audio' && stream.source === 'audio' && !stream.paused);
  const activeCamera = streams.some((stream) => stream.kind === 'video' && stream.source === 'camera' && !stream.paused);
  const activeScreen = streams.some((stream) => stream.kind === 'video' && stream.source === 'screen' && !stream.paused);
  return { ...peer, audioMuted: !activeAudio, videoMuted: !activeCamera, screenSharing: activeScreen };
}

function getDefaultMediaServerUrl(port) {
  if (typeof window === 'undefined') {
    return `http://localhost:${port}`;
  }

  const protocol = window.location.protocol || 'http:';
  const hostname = window.location.hostname || 'localhost';
  return `${protocol}//${hostname}:${port}`;
}

function getClientDeviceInfo() {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') {
    return {
      userAgent: '',
      platform: '',
      language: '',
      timezone: '',
      screen: '',
      vendor: ''
    };
  }

  return {
    userAgent: navigator.userAgent || '',
    platform: navigator.platform || '',
    language: navigator.language || '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
    screen: window.screen ? `${window.screen.width}x${window.screen.height}` : '',
    vendor: navigator.vendor || ''
  };
}

function downloadMeetingReport(report, roomCode) {
  if (typeof window === 'undefined' || !report) return;

  const json = JSON.stringify(report, null, 2);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  downloadTextFile(json, `meetwave-${roomCode}-${timestamp}.json`, 'application/json');

  const csvHeaders = ['Name', 'Role', 'Requested At', 'Approved At', 'Joined At', 'Left At', 'Leave Reason', 'Platform', 'Language', 'Timezone', 'Screen', 'User Agent'];
  const csvRows = (report.participants || []).map((participant) => ([
    participant.name || '',
    participant.isHost ? 'host' : participant.permissions?.screenAllowed ? 'moderator-ready' : 'participant',
    participant.requestedAt || '',
    participant.approvedAt || '',
    participant.joinedAt || '',
    participant.leftAt || '',
    participant.leaveReason || '',
    participant.deviceInfo?.platform || '',
    participant.deviceInfo?.language || '',
    participant.deviceInfo?.timezone || '',
    participant.deviceInfo?.screen || '',
    participant.deviceInfo?.userAgent || ''
  ].map(csvEscape).join(',')));
  downloadTextFile(
    [csvHeaders.join(','), ...csvRows].join('\n'),
    `meetwave-${roomCode}-${timestamp}.csv`,
    'text/csv'
  );

  const html = buildMeetingSummaryHtml(report);
  downloadTextFile(html, `meetwave-${roomCode}-${timestamp}.html`, 'text/html');
}

function downloadTextFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  downloadBlob(blob, filename);
}

function downloadBlob(blob, filename) {
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(url);
}

function downloadChatHistory(messages, roomCode) {
  if (typeof window === 'undefined') return;
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const content = messages.map((message) => {
    const target = message.private ? ` [private${message.targetSocketId ? `:${message.targetSocketId}` : ''}]` : '';
    return `[${new Date(message.timestamp).toLocaleString()}] ${message.senderName}${target}: ${message.message}`;
  }).join('\n');
  downloadTextFile(content, `meetwave-chat-${roomCode}-${timestamp}.txt`, 'text/plain');
}

function csvEscape(value) {
  const normalized = String(value ?? '');
  return `"${normalized.replace(/"/g, '""')}"`;
}

function buildMeetingSummaryHtml(report) {
  const participants = (report.participants || []).map((participant) => `
    <tr>
      <td>${escapeHtml(participant.name || '')}</td>
      <td>${participant.isHost ? 'Host' : 'Participant'}</td>
      <td>${escapeHtml(participant.joinedAt || '')}</td>
      <td>${escapeHtml(participant.leftAt || '')}</td>
      <td>${escapeHtml(participant.leaveReason || '')}</td>
      <td>${escapeHtml(participant.deviceInfo?.platform || '')}</td>
      <td>${escapeHtml(participant.deviceInfo?.screen || '')}</td>
    </tr>
  `).join('');

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>MeetWave Summary</title>
    <style>
      body { font-family: Arial, sans-serif; padding: 24px; color: #0f172a; }
      h1, h2 { color: #0369a1; }
      table { width: 100%; border-collapse: collapse; margin-top: 16px; }
      th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: left; font-size: 13px; }
      th { background: #e0f2fe; }
      .meta { margin: 8px 0 18px; color: #475569; }
    </style>
  </head>
  <body>
    <h1>MeetWave Meeting Summary</h1>
    <div class="meta">Meeting: ${escapeHtml(report.meetingCode || '')}</div>
    <div class="meta">Ended By: ${escapeHtml(report.endedBy || '')}</div>
    <div class="meta">Ended At: ${escapeHtml(report.endedAt || '')}</div>
    <h2>Participants</h2>
    <table>
      <thead>
        <tr>
          <th>Name</th>
          <th>Role</th>
          <th>Joined</th>
          <th>Left</th>
          <th>Leave Reason</th>
          <th>Platform</th>
          <th>Screen</th>
        </tr>
      </thead>
      <tbody>${participants}</tbody>
    </table>
  </body>
</html>`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function downloadRecording(blob, roomCode) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  downloadBlob(blob, `meetwave-recording-${roomCode}-${timestamp}.webm`);
}

function getSpeechRecognitionCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function readNetworkQuality(isConnected = true) {
  if (typeof window === 'undefined') {
    return { label: 'Stable', detail: 'Local session', level: 'good' };
  }

  if (!navigator.onLine || !isConnected) {
    return { label: 'Offline', detail: 'Trying to reconnect to the meeting', level: 'poor' };
  }

  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const effectiveType = connection?.effectiveType || '4g';
  const rtt = Number(connection?.rtt || 0);
  const downlink = Number(connection?.downlink || 0);

  if (effectiveType.includes('2g') || rtt > 450 || (downlink > 0 && downlink < 1.5)) {
    return { label: 'Weak', detail: 'Video quality reduced for stability', level: 'poor' };
  }
  if (effectiveType.includes('3g') || rtt > 220 || (downlink > 0 && downlink < 4)) {
    return { label: 'Fair', detail: 'Connection is usable with light optimization', level: 'fair' };
  }
  return { label: 'Stable', detail: 'Audio and video should stay smooth', level: 'good' };
}
