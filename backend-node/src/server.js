const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const mediasoup = require('mediasoup');
const axios = require('axios');
const os = require('os');
const { v4: uuidv4 } = require('uuid');

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '2mb' }));

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  maxHttpBufferSize: 4_000_000,
  pingTimeout: 20_000,
  pingInterval: 10_000
});

const PORT = Number(process.env.PORT || 3001);
const LISTEN_IP = process.env.LISTEN_IP || '0.0.0.0';
const ANNOUNCED_ADDRESS = process.env.ANNOUNCED_ADDRESS || detectAnnouncedAddress();
const RTC_MIN_PORT = Number(process.env.RTC_MIN_PORT || 40000);
const RTC_MAX_PORT = Number(process.env.RTC_MAX_PORT || 49999);
const SPRING_API_URL = process.env.SPRING_API_URL || 'http://localhost:8080';
const springApi = axios.create({ baseURL: SPRING_API_URL, timeout: 5000 });

const SYSTEM_SENDER = 'System';
const NAME_FALLBACK = 'Guest';
const INLINE_CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;
const MESSAGE_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const MODERATION_ACTIONS = new Set([
  'lock-audio',
  'unlock-audio',
  'lock-video',
  'unlock-video',
  'allow-screen',
  'revoke-screen',
  'stop-screen-share',
  'request-camera-on',
  'promote-cohost',
  'demote-cohost',
  'remove'
]);
const MESSAGE_HISTORY_LIMIT = 250;
const FILE_HISTORY_LIMIT = 60;
const POLL_HISTORY_LIMIT = 40;
const QUESTION_HISTORY_LIMIT = 120;
const CAPTION_HISTORY_LIMIT = 160;
const WHITEBOARD_HISTORY_LIMIT = 400;
const MAX_FILE_BYTES = 1_500_000;
const ROOM_IDLE_GRACE_MS = Number(process.env.ROOM_IDLE_GRACE_MS || 45_000);

const mediaCodecs = [
  { kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2 },
  { kind: 'video', mimeType: 'video/VP8', clockRate: 90000, parameters: { 'x-google-start-bitrate': 1000 } },
  { kind: 'video', mimeType: 'video/VP9', clockRate: 90000, parameters: { 'profile-id': 2, 'x-google-start-bitrate': 1000 } },
  {
    kind: 'video',
    mimeType: 'video/h264',
    clockRate: 90000,
    parameters: {
      'packetization-mode': 1,
      'profile-level-id': '4d0032',
      'level-asymmetry-allowed': 1,
      'x-google-start-bitrate': 1000
    }
  }
];

let worker;
const rooms = new Map();

function createPeer(socketId, name, options = {}) {
  const role = options.role || (options.isHost ? 'host' : 'participant');
  const isHost = role === 'host';
  return {
    socketId,
    name,
    role,
    isHost,
    roleKey: sanitizeText(options.roleKey, { fallback: '', maxLength: 128 }),
    hostToken: isHost ? normalizeToken(options.hostToken) : '',
    sessionId: options.sessionId || uuidv4(),
    deviceInfo: normalizeDeviceInfo(options.deviceInfo),
    permissions: {
      audioAllowed: true,
      videoAllowed: true,
      screenAllowed: isHost
    },
    screenRequested: false,
    handRaised: false,
    transports: new Map(),
    producers: new Map(),
    consumers: new Map()
  };
}

function createPendingRequest(socketId, roomId, name, deviceInfo) {
  return {
    socketId,
    roomId,
    sessionId: uuidv4(),
    name: normalizeName(name),
    deviceInfo: normalizeDeviceInfo(deviceInfo),
    requestedAt: new Date().toISOString()
  };
}

function createAuditStore() {
  return {
    createdAt: new Date().toISOString(),
    endedAt: null,
    events: [],
    sessions: new Map()
  };
}

function createRoomSettings() {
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

function createCollaborationStore() {
  return {
    messages: [],
    files: [],
    polls: [],
    questions: [],
    captions: [],
    whiteboardStrokes: [],
    pinnedMessageIds: []
  };
}

function detectAnnouncedAddress() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, addresses] of Object.entries(interfaces)) {
    for (const addressInfo of addresses || []) {
      if (addressInfo.family !== 'IPv4' || addressInfo.internal) continue;
      candidates.push({ name, address: addressInfo.address });
    }
  }

  const physicalCandidates = candidates.filter(({ name }) => !isVirtualInterface(name));
  const preferred =
    physicalCandidates.find(({ name }) => /wi-?fi|wlan/i.test(name)) ||
    physicalCandidates.find(({ name }) => /ethernet|eth|en/i.test(name)) ||
    physicalCandidates[0] ||
    candidates[0];

  return preferred ? preferred.address : '127.0.0.1';
}

function isVirtualInterface(name) {
  return /(loopback|vmware|virtual|vbox|hyper-v|teredo|isatap|bluetooth|npcap|vethernet|wsl)/i.test(name);
}

function normalizeName(name) {
  return sanitizeText(name, { fallback: NAME_FALLBACK, maxLength: 48, allowNewlines: false });
}

function normalizeToken(token) {
  return sanitizeText(token, { fallback: '', maxLength: 128, allowNewlines: false });
}

function normalizeDeviceInfo(deviceInfo) {
  const value = typeof deviceInfo === 'object' && deviceInfo ? deviceInfo : {};
  return {
    userAgent: sanitizeText(value.userAgent, { fallback: '', maxLength: 300 }),
    platform: sanitizeText(value.platform, { fallback: '', maxLength: 80 }),
    language: sanitizeText(value.language, { fallback: '', maxLength: 40 }),
    timezone: sanitizeText(value.timezone, { fallback: '', maxLength: 80 }),
    screen: sanitizeText(value.screen, { fallback: '', maxLength: 40 }),
    vendor: sanitizeText(value.vendor, { fallback: '', maxLength: 80 })
  };
}

function sanitizeMessage(message) {
  return sanitizeText(message, { fallback: '', maxLength: 500, allowNewlines: true });
}

function sanitizeText(value, { fallback = '', maxLength = 80, allowNewlines = false } = {}) {
  if (typeof value !== 'string') return fallback;

  const controlCharPattern = allowNewlines ? MESSAGE_CONTROL_CHARS : INLINE_CONTROL_CHARS;
  let sanitized = value.replace(/\r/g, '').replace(controlCharPattern, '');

  if (allowNewlines) {
    sanitized = sanitized.split('\n').map((line) => line.trim()).join('\n').trim();
  } else {
    sanitized = sanitized.replace(/\s+/g, ' ').trim();
  }

  if (!sanitized) return fallback;
  return sanitized.slice(0, maxLength);
}

function normalizeProducerSource(kind, appData = {}) {
  if (kind === 'audio') return 'audio';
  if (appData.source === 'screen' || appData.share === true) return 'screen';
  return 'camera';
}

function getProducerSource(producer) {
  return producer?.appData?.source || (producer?.kind === 'audio' ? 'audio' : 'camera');
}

function createSystemMessage(message) {
  return {
    id: uuidv4(),
    senderName: SYSTEM_SENDER,
    senderId: 'system',
    message,
    timestamp: Date.now(),
    system: true
  };
}

function broadcastSystemMessage(roomId, message) {
  io.to(roomId).emit('system-message', createSystemMessage(message));
}

function serializePermissions(permissions) {
  return {
    audioAllowed: Boolean(permissions?.audioAllowed),
    videoAllowed: Boolean(permissions?.videoAllowed),
    screenAllowed: Boolean(permissions?.screenAllowed)
  };
}

function serializeProducer(producer) {
  return {
    producerId: producer.id,
    kind: producer.kind,
    source: getProducerSource(producer)
  };
}

function serializePeer(peer) {
  return {
    socketId: peer.socketId,
    name: peer.name,
    role: peer.role || (peer.isHost ? 'host' : 'participant'),
    isHost: peer.isHost,
    isCoHost: peer.role === 'cohost',
    permissions: serializePermissions(peer.permissions),
    handRaised: Boolean(peer.handRaised),
    screenRequested: Boolean(peer.screenRequested),
    producers: [...peer.producers.values()].map(serializeProducer)
  };
}

function serializePendingRequest(request) {
  return {
    socketId: request.socketId,
    name: request.name,
    requestedAt: request.requestedAt,
    deviceInfo: request.deviceInfo
  };
}

function ensureAuditSession(room, sessionData, isHost = false) {
  if (room.audit.sessions.has(sessionData.sessionId)) {
    return room.audit.sessions.get(sessionData.sessionId);
  }

  const session = {
    sessionId: sessionData.sessionId,
    socketId: sessionData.socketId,
    name: sessionData.name,
    isHost,
    role: sessionData.role || (isHost ? 'host' : 'participant'),
    deviceInfo: sessionData.deviceInfo,
    requestedAt: sessionData.requestedAt || new Date().toISOString(),
    approvedAt: isHost ? new Date().toISOString() : null,
    joinedAt: null,
    leftAt: null,
    leaveReason: '',
    permissions: {
      audioAllowed: true,
      videoAllowed: true,
      screenAllowed: isHost
    }
  };

  room.audit.sessions.set(session.sessionId, session);
  return session;
}

function recordAuditEvent(room, type, data = {}) {
  room.audit.events.push({
    id: uuidv4(),
    type,
    timestamp: new Date().toISOString(),
    ...data
  });
}

function markSessionJoined(room, peer) {
  const session = ensureAuditSession(room, {
    sessionId: peer.sessionId,
    socketId: peer.socketId,
    name: peer.name,
    deviceInfo: peer.deviceInfo
  }, peer.isHost);

  session.socketId = peer.socketId;
  session.name = peer.name;
  session.isHost = peer.isHost;
  session.role = peer.role;
  session.deviceInfo = peer.deviceInfo;
  session.approvedAt = session.approvedAt || new Date().toISOString();
  session.joinedAt = session.joinedAt || new Date().toISOString();
  session.leftAt = null;
  session.leaveReason = '';
  session.permissions = serializePermissions(peer.permissions);
}

function markSessionLeft(room, sessionId, reason) {
  if (!sessionId) return;
  const session = room.audit.sessions.get(sessionId);
  if (!session) return;
  if (!session.leftAt) session.leftAt = new Date().toISOString();
  if (!session.leaveReason) session.leaveReason = reason;
}

function updateAuditPermissions(room, peer) {
  const session = room.audit.sessions.get(peer.sessionId);
  if (!session) return;
  session.permissions = serializePermissions(peer.permissions);
}

function pushLimited(list, value, limit) {
  list.push(value);
  while (list.length > limit) {
    list.shift();
  }
}

function isModerator(peer) {
  return Boolean(peer) && (peer.isHost || peer.role === 'cohost');
}

function setPeerRole(room, peer, role) {
  peer.role = role;
  peer.isHost = role === 'host';
  if (role === 'host' || role === 'cohost') {
    peer.permissions.screenAllowed = true;
  }

  if (role !== 'cohost' && peer.roleKey) {
    room.moderatorKeys.delete(peer.roleKey);
    peer.roleKey = '';
  }

  updateAuditPermissions(room, peer);
}

function serializeRoomSettings(room) {
  return { ...room.settings };
}

function serializeFileShare(file) {
  return {
    id: file.id,
    senderId: file.senderId,
    senderName: file.senderName,
    name: file.name,
    mimeType: file.mimeType,
    size: file.size,
    data: file.data,
    private: Boolean(file.private),
    targetSocketId: file.targetSocketId || '',
    timestamp: file.timestamp
  };
}

function serializePoll(poll) {
  return {
    id: poll.id,
    question: poll.question,
    options: poll.options.map((option) => ({
      id: option.id,
      text: option.text,
      votes: option.votes.length,
      voterIds: option.votes
    })),
    createdBy: poll.createdBy,
    createdById: poll.createdById,
    createdAt: poll.createdAt,
    closed: Boolean(poll.closed)
  };
}

function serializeQuestion(question) {
  return {
    id: question.id,
    text: question.text,
    authorName: question.authorName,
    authorId: question.authorId,
    createdAt: question.createdAt,
    answered: Boolean(question.answered),
    pinned: Boolean(question.pinned)
  };
}

function serializeCaption(caption) {
  return {
    id: caption.id,
    speakerId: caption.speakerId,
    speakerName: caption.speakerName,
    text: caption.text,
    timestamp: caption.timestamp
  };
}

function serializeWhiteboardStroke(stroke) {
  return {
    id: stroke.id,
    color: stroke.color,
    size: stroke.size,
    points: stroke.points,
    authorName: stroke.authorName,
    authorId: stroke.authorId,
    timestamp: stroke.timestamp
  };
}

function serializeMessage(message) {
  return {
    id: message.id,
    senderName: message.senderName,
    senderId: message.senderId,
    message: message.message,
    timestamp: message.timestamp,
    system: Boolean(message.system),
    private: Boolean(message.private),
    targetSocketId: message.targetSocketId || '',
    kind: message.kind || 'text',
    pinned: Boolean(message.pinned)
  };
}

function createRoomStateSnapshot(room, requesterSocketId = '') {
  return {
    settings: serializeRoomSettings(room),
    messages: room.collaboration.messages
      .filter((message) => !message.private || message.senderId === requesterSocketId || message.targetSocketId === requesterSocketId)
      .map(serializeMessage),
    files: room.collaboration.files
      .filter((file) => !file.private || file.senderId === requesterSocketId || file.targetSocketId === requesterSocketId)
      .map(serializeFileShare),
    polls: room.collaboration.polls.map(serializePoll),
    questions: room.collaboration.questions.map(serializeQuestion),
    captions: room.collaboration.captions.map(serializeCaption),
    whiteboardStrokes: room.collaboration.whiteboardStrokes.map(serializeWhiteboardStroke)
  };
}

function createJoinResponse(room, peer) {
  const existingPeers = [];
  for (const [existingSocketId, existingPeer] of room.peers.entries()) {
    if (existingSocketId === peer.socketId) continue;
    existingPeers.push(serializePeer(existingPeer));
  }

  return {
    success: true,
    rtpCapabilities: room.router.rtpCapabilities,
    existingPeers,
    sessionId: peer.sessionId,
    isHost: peer.isHost,
    role: peer.role,
    isCoHost: peer.role === 'cohost',
    canModerate: isModerator(peer),
    locked: room.locked,
    permissions: serializePermissions(peer.permissions),
    settings: serializeRoomSettings(room),
    roomState: createRoomStateSnapshot(room, peer.socketId),
    roleKey: peer.role === 'cohost' ? peer.roleKey : '',
    pendingRequests: isModerator(peer)
      ? [...room.pendingRequests.values()].map(serializePendingRequest)
      : []
  };
}

function emitToModerators(roomId, event, payload) {
  const room = rooms.get(roomId);
  if (!room) return;
  room.peers.forEach((peer) => {
    if (isModerator(peer)) {
      io.to(peer.socketId).emit(event, payload);
    }
  });
}

function emitPendingRequests(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  emitToModerators(roomId, 'pending-requests-updated', {
    pendingRequests: [...room.pendingRequests.values()].map(serializePendingRequest)
  });
}

function emitPeerPermissions(roomId, peer, updatedBy) {
  io.to(roomId).emit('peer-permissions-updated', {
    socketId: peer.socketId,
    permissions: serializePermissions(peer.permissions),
    screenRequested: Boolean(peer.screenRequested),
    updatedBy
  });
}

async function createWorker() {
  worker = await mediasoup.createWorker({
    logLevel: 'warn',
    rtcMinPort: RTC_MIN_PORT,
    rtcMaxPort: RTC_MAX_PORT
  });

  worker.on('died', () => {
    console.error('mediasoup worker died, restarting...');
    process.exit(1);
  });

  console.log(`mediasoup worker created [pid:${worker.pid}]`);
}

async function fetchMeeting(roomId) {
  try {
    const response = await springApi.get(`/api/meetings/join/${encodeURIComponent(roomId)}`);
    return response.data;
  } catch (error) {
    const message = error.response?.data?.error || 'Meeting is not available.';
    throw new Error(message);
  }
}

async function verifyHost(roomId, token) {
  const normalizedToken = normalizeToken(token);
  if (!normalizedToken) return false;

  try {
    const response = await springApi.post(`/api/meetings/${encodeURIComponent(roomId)}/verify-host`, {
      token: normalizedToken
    });
    return Boolean(response.data?.authorized);
  } catch {
    return false;
  }
}

async function updateMeetingLock(roomId, token, locked) {
  const response = await springApi.post(`/api/meetings/${encodeURIComponent(roomId)}/lock`, {
    token: normalizeToken(token),
    locked: Boolean(locked)
  });

  return Boolean(response.data?.locked);
}

async function endMeetingInSpring(roomId, token) {
  await springApi.post(`/api/meetings/${encodeURIComponent(roomId)}/end`, {
    token: normalizeToken(token)
  });
}

async function getOrCreateRoom(roomId, options = {}) {
  if (!rooms.has(roomId)) {
    const router = await worker.createRouter({ mediaCodecs });
    rooms.set(roomId, {
      router,
      peers: new Map(),
      pendingRequests: new Map(),
      moderatorKeys: new Map(),
      cleanupTimer: null,
      locked: Boolean(options.locked),
      settings: createRoomSettings(),
      collaboration: createCollaborationStore(),
      audit: createAuditStore()
    });
    console.log(`Room created: ${roomId}`);
  }

  const room = rooms.get(roomId);
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  }
  room.locked = Boolean(options.locked ?? room.locked);
  return room;
}

function getSocketContext(socket) {
  const room = socket.roomId ? rooms.get(socket.roomId) : null;
  const peer = room ? room.peers.get(socket.id) : null;
  return { room, peer };
}

function getListenInfos() {
  const listenInfo = { ip: LISTEN_IP };
  if (ANNOUNCED_ADDRESS) {
    listenInfo.announcedAddress = ANNOUNCED_ADDRESS;
  }

  return [
    { protocol: 'udp', ...listenInfo },
    { protocol: 'tcp', ...listenInfo }
  ];
}

function closeResourceMap(resourceMap) {
  for (const resource of resourceMap.values()) {
    try {
      resource.close();
    } catch (error) {
      console.warn('Failed to close mediasoup resource:', error.message);
    }
  }

  resourceMap.clear();
}

function closePeer(peer) {
  if (!peer) return;
  closeResourceMap(peer.consumers);
  closeResourceMap(peer.producers);
  closeResourceMap(peer.transports);
}

function generateRoomReport(roomId, room, endedBy = '') {
  const sessions = [...room.audit.sessions.values()]
    .map((session) => ({
      sessionId: session.sessionId,
      socketId: session.socketId,
      name: session.name,
      isHost: session.isHost,
      role: session.role || (session.isHost ? 'host' : 'participant'),
      requestedAt: session.requestedAt,
      approvedAt: session.approvedAt,
      joinedAt: session.joinedAt,
      leftAt: session.leftAt,
      leaveReason: session.leaveReason,
      permissions: session.permissions,
      deviceInfo: session.deviceInfo
    }))
    .sort((a, b) => String(a.requestedAt || '').localeCompare(String(b.requestedAt || '')));

  return {
    meetingCode: roomId,
    createdAt: room.audit.createdAt,
    endedAt: room.audit.endedAt,
    endedBy,
    summary: {
      totalSessions: sessions.length,
      joinedSessions: sessions.filter((session) => Boolean(session.joinedAt)).length,
      deniedSessions: sessions.filter((session) => session.leaveReason === 'denied by host').length,
      currentlyConnected: room.peers.size,
      publicMessages: room.collaboration.messages.filter((message) => !message.private).length,
      sharedFiles: room.collaboration.files.filter((file) => !file.private).length,
      polls: room.collaboration.polls.length,
      questions: room.collaboration.questions.length,
      captions: room.collaboration.captions.length,
      whiteboardStrokes: room.collaboration.whiteboardStrokes.length
    },
    participants: sessions,
    events: [...room.audit.events],
    settings: serializeRoomSettings(room),
    collaboration: {
      messages: room.collaboration.messages.map(serializeMessage),
      files: room.collaboration.files.map(serializeFileShare),
      polls: room.collaboration.polls.map(serializePoll),
      questions: room.collaboration.questions.map(serializeQuestion),
      captions: room.collaboration.captions.map(serializeCaption)
    }
  };
}

function destroyRoom(roomId, room) {
  if (!room) return;
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  }
  room.pendingRequests.clear();
  room.moderatorKeys.clear();
  room.peers.forEach((peer) => closePeer(peer));
  room.peers.clear();

  try {
    room.router.close();
  } catch (error) {
    console.warn(`Failed to close router for ${roomId}:`, error.message);
  }

  rooms.delete(roomId);
  console.log(`Room removed: ${roomId}`);
}

function maybeDestroyEmptyRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  if (room.peers.size > 0 || room.pendingRequests.size > 0) {
    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
      room.cleanupTimer = null;
    }
    return;
  }
  if (!room.cleanupTimer) {
    room.cleanupTimer = setTimeout(() => {
      const activeRoom = rooms.get(roomId);
      if (!activeRoom) return;
      if (activeRoom.peers.size === 0 && activeRoom.pendingRequests.size === 0) {
        destroyRoom(roomId, activeRoom);
      } else if (activeRoom.cleanupTimer) {
        clearTimeout(activeRoom.cleanupTimer);
        activeRoom.cleanupTimer = null;
      }
    }, ROOM_IDLE_GRACE_MS);
  }
}

function removePendingRequest(roomId, socketId, reason = 'request cancelled') {
  const room = rooms.get(roomId);
  if (!room) return null;

  const request = room.pendingRequests.get(socketId);
  if (!request) return null;

  room.pendingRequests.delete(socketId);
  markSessionLeft(room, request.sessionId, reason);
  recordAuditEvent(room, 'join_request_removed', {
    sessionId: request.sessionId,
    socketId: request.socketId,
    name: request.name,
    reason
  });
  emitPendingRequests(roomId);
  maybeDestroyEmptyRoom(roomId);
  return request;
}

function removePeerFromRoom(roomId, socketId, reason = 'left meeting', options = {}) {
  const room = rooms.get(roomId);
  if (!room) return;

  const peer = room.peers.get(socketId);
  if (!peer) return;

  closePeer(peer);
  room.peers.delete(socketId);
  markSessionLeft(room, peer.sessionId, reason);
  recordAuditEvent(room, 'participant_left', {
    sessionId: peer.sessionId,
    socketId: peer.socketId,
    name: peer.name,
    reason
  });

  const peerSocket = io.sockets.sockets.get(socketId);
  if (peerSocket) {
    peerSocket.leave(roomId);
    delete peerSocket.roomId;
    delete peerSocket.peerName;
    delete peerSocket.sessionId;
  }

  io.to(roomId).emit('peer-left', { socketId: peer.socketId, name: peer.name });

  if (peer.isHost && !options.silentHostNotice && room.peers.size > 0) {
    broadcastSystemMessage(roomId, `${peer.name} left the meeting. Host controls will resume when a host joins again.`);
  }

  maybeDestroyEmptyRoom(roomId);
}

function endRoom(roomId, endedBy = '', actorSocketId = '') {
  const room = rooms.get(roomId);
  if (!room) {
    return {
      meetingCode: roomId,
      createdAt: null,
      endedAt: new Date().toISOString(),
      endedBy,
      summary: { totalSessions: 0, joinedSessions: 0, deniedSessions: 0, currentlyConnected: 0 },
      participants: [],
      events: []
    };
  }

  room.audit.endedAt = new Date().toISOString();
  recordAuditEvent(room, 'meeting_ended', { endedBy });

  for (const peer of room.peers.values()) {
    markSessionLeft(room, peer.sessionId, 'meeting ended');
  }
  for (const request of room.pendingRequests.values()) {
    markSessionLeft(room, request.sessionId, 'meeting ended');
  }

  const report = generateRoomReport(roomId, room, endedBy);
  const peerSocketIds = [...room.peers.keys()];
  const pendingSocketIds = [...room.pendingRequests.keys()];

  peerSocketIds.forEach((socketId) => {
    const peerSocket = io.sockets.sockets.get(socketId);
    if (!peerSocket) return;
    if (socketId !== actorSocketId) {
      peerSocket.emit('meeting-ended', { endedBy });
    }
    peerSocket.leave(roomId);
    delete peerSocket.roomId;
    delete peerSocket.peerName;
    delete peerSocket.sessionId;
  });

  pendingSocketIds.forEach((socketId) => {
    const pendingSocket = io.sockets.sockets.get(socketId);
    if (!pendingSocket) return;
    pendingSocket.emit('join-denied', { reason: 'The host ended the meeting.' });
    delete pendingSocket.pendingRoomId;
    delete pendingSocket.peerName;
    delete pendingSocket.sessionId;
  });

  destroyRoom(roomId, room);
  return report;
}

function findProducer(room, producerId) {
  for (const peer of room.peers.values()) {
    const producer = peer.producers.get(producerId);
    if (producer) {
      return { ownerPeer: peer, producer };
    }
  }

  return null;
}

function requireHost(socket, room, peer) {
  if (!room || !peer || !peer.isHost) {
    throw new Error('Only the host can perform this action.');
  }

  if (!normalizeToken(peer.hostToken)) {
    throw new Error('Host session is missing authorization.');
  }

  return peer;
}

function requireModerator(room, peer) {
  if (!room || !isModerator(peer)) {
    throw new Error('Only the host or a co-host can perform this action.');
  }

  return peer;
}

function consumeSocketRateLimit(socket, key, limit, intervalMs) {
  if (!socket.__rateLimits) {
    socket.__rateLimits = new Map();
  }

  const now = Date.now();
  const current = socket.__rateLimits.get(key) || [];
  const next = current.filter((timestamp) => now - timestamp < intervalMs);
  if (next.length >= limit) {
    throw new Error('Too many requests. Please slow down and try again.');
  }

  next.push(now);
  socket.__rateLimits.set(key, next);
}

function createOrUpdateAuditRequest(room, request) {
  const session = ensureAuditSession(room, request, false);
  session.socketId = request.socketId;
  session.name = request.name;
  session.role = 'participant';
  session.deviceInfo = request.deviceInfo;
  session.requestedAt = request.requestedAt;
  return session;
}

function finalizeJoin(roomId, room, socket, options = {}) {
  const peer = createPeer(socket.id, options.name, {
    isHost: options.isHost,
    role: options.role,
    hostToken: options.hostToken,
    roleKey: options.roleKey,
    sessionId: options.sessionId,
    deviceInfo: options.deviceInfo
  });

  room.peers.set(socket.id, peer);
  socket.join(roomId);
  socket.roomId = roomId;
  socket.peerName = peer.name;
  socket.sessionId = peer.sessionId;
  delete socket.pendingRoomId;

  markSessionJoined(room, peer);
  recordAuditEvent(room, 'participant_joined', {
    sessionId: peer.sessionId,
    socketId: peer.socketId,
    name: peer.name,
    isHost: peer.isHost
  });

  socket.to(roomId).emit('peer-joined', {
    socketId: peer.socketId,
    name: peer.name,
    role: peer.role,
    isHost: peer.isHost,
    permissions: serializePermissions(peer.permissions)
  });

  emitPeerPermissions(roomId, peer, peer.isHost ? peer.name : SYSTEM_SENDER);
  return createJoinResponse(room, peer);
}

async function closePeerSource(roomId, peer, source, reason = '') {
  const room = rooms.get(roomId);
  const closedIds = [];

  for (const [producerId, producer] of [...peer.producers.entries()]) {
    if (getProducerSource(producer) !== source) continue;

    try {
      producer.close();
    } catch {}

    peer.producers.delete(producerId);
    io.to(roomId).emit('producer-closed', {
      producerId,
      socketId: peer.socketId,
      source
    });
    closedIds.push(producerId);
  }

  if (room && source === 'screen' && closedIds.length > 0) {
    recordAuditEvent(room, 'screen_share_stopped', {
      sessionId: peer.sessionId,
      socketId: peer.socketId,
      name: peer.name,
      reason
    });
  }

  return closedIds;
}

async function pausePeerSource(roomId, peer, source) {
  for (const producer of peer.producers.values()) {
    if (getProducerSource(producer) !== source || producer.paused) continue;
    await producer.pause();
    io.to(roomId).emit('producer-paused', {
      socketId: peer.socketId,
      producerId: producer.id,
      kind: producer.kind,
      source
    });
  }
}

function emitRoomSettings(roomId, room, updatedBy = '') {
  io.to(roomId).emit('room-settings-updated', {
    locked: room.locked,
    settings: serializeRoomSettings(room),
    updatedBy
  });
}

function emitRoleUpdate(roomId, peer, updatedBy = '') {
  io.to(roomId).emit('peer-role-updated', {
    socketId: peer.socketId,
    role: peer.role,
    isHost: peer.isHost,
    isCoHost: peer.role === 'cohost',
    updatedBy
  });
}

function clearSocketIdentity(socket) {
  delete socket.roomId;
  delete socket.pendingRoomId;
  delete socket.peerName;
  delete socket.sessionId;
}

function asAck(callback) {
  return typeof callback === 'function' ? callback : () => {};
}

app.get('/health', (_, res) => {
  res.json({ status: 'ok', rooms: rooms.size, announcedAddress: ANNOUNCED_ADDRESS });
});

io.on('connection', (socket) => {
  console.log(`Socket connected: ${socket.id}`);

  socket.on('request-join', async ({ roomId, name, deviceInfo }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      consumeSocketRateLimit(socket, 'request-join', 6, 60_000);
      const normalizedRoomId = sanitizeText(roomId, { fallback: '', maxLength: 32 }).toUpperCase();
      if (!normalizedRoomId) {
        throw new Error('Meeting code is required.');
      }

      const meeting = await fetchMeeting(normalizedRoomId);
      const room = await getOrCreateRoom(normalizedRoomId, { locked: meeting.locked });

      if (room.locked) {
        throw new Error('Meeting is locked by the host.');
      }

      if (socket.roomId) {
        throw new Error('You have already joined this meeting.');
      }

      const request = createPendingRequest(socket.id, normalizedRoomId, name, deviceInfo);
      room.pendingRequests.set(socket.id, request);
      socket.pendingRoomId = normalizedRoomId;
      socket.peerName = request.name;
      socket.sessionId = request.sessionId;

      createOrUpdateAuditRequest(room, request);
      recordAuditEvent(room, 'join_requested', {
        sessionId: request.sessionId,
        socketId: request.socketId,
        name: request.name
      });

      emitPendingRequests(normalizedRoomId);
      emitToModerators(normalizedRoomId, 'join-request', { request: serializePendingRequest(request) });

      callback({
        success: true,
        pending: true,
        message: room.peers.size > 0
          ? 'Waiting for host approval.'
          : 'Waiting for the host to join and approve your request.'
      });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not submit join request.' });
    }
  });

  socket.on('join-room', async ({ roomId, name, hostToken, moderatorKey, deviceInfo }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const normalizedRoomId = sanitizeText(roomId, { fallback: '', maxLength: 32 }).toUpperCase();
      if (!normalizedRoomId) {
        throw new Error('Meeting code is required.');
      }

      const meeting = await fetchMeeting(normalizedRoomId);
      const room = await getOrCreateRoom(normalizedRoomId, { locked: meeting.locked });
      const isHost = await verifyHost(normalizedRoomId, hostToken);
      const normalizedRoleKey = sanitizeText(moderatorKey, { fallback: '', maxLength: 128 });
      const isCoHost = !isHost && Boolean(normalizedRoleKey) && room.moderatorKeys.has(normalizedRoleKey);

      if (!isHost && !isCoHost) {
        throw new Error('Guests must wait for host approval before joining.');
      }

      removePendingRequest(normalizedRoomId, socket.id, 'host joined directly');

      const joinResponse = finalizeJoin(normalizedRoomId, room, socket, {
        name: normalizeName(name || meeting.hostName || NAME_FALLBACK),
        isHost,
        role: isHost ? 'host' : 'cohost',
        hostToken: isHost ? hostToken : '',
        roleKey: isCoHost ? normalizedRoleKey : '',
        deviceInfo
      });

      callback(joinResponse);
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not join room.' });
    }
  });

  socket.on('resume-session', async ({ roomId, name, sessionId, hostToken, moderatorKey, deviceInfo }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const normalizedRoomId = sanitizeText(roomId, { fallback: '', maxLength: 32 }).toUpperCase();
      const normalizedSessionId = sanitizeText(sessionId, { fallback: '', maxLength: 64 });
      if (!normalizedRoomId || !normalizedSessionId) {
        throw new Error('Session could not be restored.');
      }

      const meeting = await fetchMeeting(normalizedRoomId);
      const room = await getOrCreateRoom(normalizedRoomId, { locked: meeting.locked });
      const isHost = await verifyHost(normalizedRoomId, hostToken);
      const normalizedRoleKey = sanitizeText(moderatorKey, { fallback: '', maxLength: 128 });
      const isCoHost = !isHost && Boolean(normalizedRoleKey) && room.moderatorKeys.has(normalizedRoleKey);
      const auditSession = room.audit.sessions.get(normalizedSessionId);

      if (!auditSession && !isHost && !isCoHost) {
        throw new Error('Your previous session could not be restored. Please ask the host to approve you again.');
      }

      if (auditSession?.leaveReason === 'denied by host') {
        throw new Error('The host denied this session. Please request to join again.');
      }

      const duplicatePeer = [...room.peers.values()].find((peer) => peer.sessionId === normalizedSessionId);
      if (duplicatePeer) {
        removePeerFromRoom(normalizedRoomId, duplicatePeer.socketId, 'resumed on another connection', { silentHostNotice: true });
      }

      const resolvedRole = isHost ? 'host' : isCoHost ? 'cohost' : auditSession?.role || 'participant';
      const normalizedName = normalizeName(name || auditSession?.name || meeting.hostName || NAME_FALLBACK);
      const normalizedDeviceInfo = normalizeDeviceInfo(deviceInfo || auditSession?.deviceInfo || {});

      if (auditSession) {
        auditSession.socketId = socket.id;
        auditSession.name = normalizedName;
        auditSession.role = resolvedRole;
        auditSession.isHost = resolvedRole === 'host';
        auditSession.deviceInfo = normalizedDeviceInfo;
        auditSession.approvedAt = auditSession.approvedAt || new Date().toISOString();
        auditSession.leftAt = null;
        auditSession.leaveReason = '';
      }

      const joinResponse = finalizeJoin(normalizedRoomId, room, socket, {
        name: normalizedName,
        isHost,
        role: resolvedRole,
        hostToken: isHost ? hostToken : '',
        roleKey: isCoHost ? normalizedRoleKey : '',
        sessionId: normalizedSessionId,
        deviceInfo: normalizedDeviceInfo
      });

      recordAuditEvent(room, 'participant_reconnected', {
        sessionId: normalizedSessionId,
        socketId: socket.id,
        name: normalizedName,
        role: resolvedRole
      });

      callback(joinResponse);
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not restore the previous session.' });
    }
  });

  socket.on('review-join-request', async ({ targetSocketId, approve, reason }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      const hostPeer = requireModerator(room, peer);

      const request = room.pendingRequests.get(targetSocketId);
      if (!request) {
        throw new Error('Join request was not found.');
      }

      const targetSocket = io.sockets.sockets.get(targetSocketId);
      if (!targetSocket) {
        removePendingRequest(socket.roomId, targetSocketId, 'request socket disconnected');
        throw new Error('Participant is no longer connected.');
      }

      room.pendingRequests.delete(targetSocketId);
      emitPendingRequests(socket.roomId);

      if (approve) {
        const session = createOrUpdateAuditRequest(room, request);
        session.approvedAt = new Date().toISOString();
        recordAuditEvent(room, 'join_approved', {
          sessionId: request.sessionId,
          socketId: request.socketId,
          name: request.name,
          approvedBy: hostPeer.name
        });

        const joinResponse = finalizeJoin(socket.roomId, room, targetSocket, {
          name: request.name,
          deviceInfo: request.deviceInfo,
          sessionId: request.sessionId
        });

        targetSocket.emit('join-approved', joinResponse);
        broadcastSystemMessage(socket.roomId, `${request.name} joined after host approval.`);
        callback({ success: true });
        return;
      }

      const denyReason = sanitizeText(reason, {
        fallback: 'The host denied your request to join.',
        maxLength: 120
      });
      markSessionLeft(room, request.sessionId, 'denied by host');
      recordAuditEvent(room, 'join_denied', {
        sessionId: request.sessionId,
        socketId: request.socketId,
        name: request.name,
        deniedBy: hostPeer.name,
        reason: denyReason
      });

      targetSocket.emit('join-denied', { reason: denyReason });
      clearSocketIdentity(targetSocket);
      maybeDestroyEmptyRoom(socket.roomId);
      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not review join request.' });
    }
  });

  socket.on('create-transport', async ({ direction }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before creating media transport.');
      }

      const transport = await room.router.createWebRtcTransport({
        listenInfos: getListenInfos(),
        enableUdp: true,
        enableTcp: true,
        preferUdp: true,
        initialAvailableOutgoingBitrate: 1000000
      });

      transport.appData = { direction };
      transport.on('dtlsstatechange', (state) => {
        if (state === 'closed') {
          try {
            transport.close();
          } catch {}
        }
      });
      transport.on('close', () => {
        peer.transports.delete(transport.id);
      });

      peer.transports.set(transport.id, transport);

      callback({
        success: true,
        params: {
          id: transport.id,
          iceParameters: transport.iceParameters,
          iceCandidates: transport.iceCandidates,
          dtlsParameters: transport.dtlsParameters
        }
      });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not create media transport.' });
    }
  });

  socket.on('connect-transport', async ({ transportId, dtlsParameters }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before connecting media transport.');
      }

      const transport = peer.transports.get(transportId);
      if (!transport) {
        throw new Error('Media transport was not found.');
      }

      await transport.connect({ dtlsParameters });
      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not connect media transport.' });
    }
  });

  socket.on('produce', async ({ transportId, kind, rtpParameters, appData }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before publishing media.');
      }

      const transport = peer.transports.get(transportId);
      if (!transport) {
        throw new Error('Media transport was not found.');
      }

      const source = normalizeProducerSource(kind, appData);
      if (source === 'audio' && !peer.permissions.audioAllowed) {
        throw new Error('Host permission is required to publish audio.');
      }
      if (source === 'camera' && !peer.permissions.videoAllowed) {
        throw new Error('Host permission is required to publish video.');
      }
      if (source === 'screen' && !peer.permissions.screenAllowed) {
        throw new Error('Host approval is required before sharing your screen.');
      }

      await closePeerSource(socket.roomId, peer, source, 'replaced');

      const producer = await transport.produce({
        kind,
        rtpParameters,
        appData: { ...appData, source }
      });

      producer.on('transportclose', () => {
        peer.producers.delete(producer.id);
      });
      producer.on('close', () => {
        peer.producers.delete(producer.id);
      });

      peer.producers.set(producer.id, producer);
      if (source === 'screen') {
        peer.screenRequested = false;
        emitPeerPermissions(socket.roomId, peer, peer.name);
        recordAuditEvent(room, 'screen_share_started', {
          sessionId: peer.sessionId,
          socketId: peer.socketId,
          name: peer.name
        });
      }

      socket.to(socket.roomId).emit('new-producer', {
        socketId: socket.id,
        producerId: producer.id,
        kind,
        source,
        name: peer.name,
        role: peer.role,
        isHost: peer.isHost
      });

      callback({ success: true, producerId: producer.id });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not publish media.' });
    }
  });

  socket.on('consume', async ({ producerId, rtpCapabilities, transportId }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before consuming media.');
      }

      const transport = peer.transports.get(transportId);
      if (!transport) {
        throw new Error('Receive transport was not found.');
      }

      const producerEntry = findProducer(room, producerId);
      if (!producerEntry) {
        throw new Error('Requested media stream was not found.');
      }

      const { ownerPeer, producer } = producerEntry;
      if (!room.router.canConsume({ producerId, rtpCapabilities })) {
        throw new Error('This browser cannot consume the requested media stream.');
      }

      const consumer = await transport.consume({
        producerId,
        rtpCapabilities,
        paused: false
      });

      peer.consumers.set(consumer.id, consumer);
      consumer.appData = {
        producerId,
        producerSocketId: ownerPeer.socketId,
        source: getProducerSource(producer)
      };

      consumer.on('transportclose', () => {
        peer.consumers.delete(consumer.id);
      });
      consumer.on('producerclose', () => {
        peer.consumers.delete(consumer.id);
        socket.emit('producer-closed', {
          consumerId: consumer.id,
          producerId,
          socketId: ownerPeer.socketId
        });
      });

      callback({
        success: true,
        params: {
          id: consumer.id,
          producerId,
          kind: consumer.kind,
          rtpParameters: consumer.rtpParameters,
          producerPaused: consumer.producerPaused,
          source: getProducerSource(producer)
        }
      });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not subscribe to media.' });
    }
  });

  socket.on('pause-producer', async ({ producerId }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before controlling media.');
      }

      const producer = peer.producers.get(producerId);
      if (!producer) {
        throw new Error('Media stream was not found.');
      }

      await producer.pause();
      socket.to(socket.roomId).emit('producer-paused', {
        socketId: socket.id,
        producerId,
        kind: producer.kind,
        source: getProducerSource(producer)
      });

      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not pause media stream.' });
    }
  });

  socket.on('resume-producer', async ({ producerId }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before controlling media.');
      }

      const producer = peer.producers.get(producerId);
      if (!producer) {
        throw new Error('Media stream was not found.');
      }

      const source = getProducerSource(producer);
      if (source === 'audio' && !peer.permissions.audioAllowed) {
        throw new Error('Host permission is required to enable your microphone.');
      }
      if (source === 'camera' && !peer.permissions.videoAllowed) {
        throw new Error('Host permission is required to enable your camera.');
      }
      if (source === 'screen' && !peer.permissions.screenAllowed) {
        throw new Error('Host permission is required to share your screen.');
      }

      await producer.resume();
      socket.to(socket.roomId).emit('producer-resumed', {
        socketId: socket.id,
        producerId,
        kind: producer.kind,
        source
      });

      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not resume media stream.' });
    }
  });

  socket.on('close-producer', async ({ producerId }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before controlling media.');
      }

      const producer = peer.producers.get(producerId);
      if (!producer) {
        callback({ success: true });
        return;
      }

      const source = getProducerSource(producer);
      try {
        producer.close();
      } catch {}

      peer.producers.delete(producerId);
      if (source === 'screen') {
        recordAuditEvent(room, 'screen_share_stopped', {
          sessionId: peer.sessionId,
          socketId: peer.socketId,
          name: peer.name,
          reason: 'participant stopped sharing'
        });
      }

      io.to(socket.roomId).emit('producer-closed', {
        producerId,
        socketId: socket.id,
        source
      });

      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not close media stream.' });
    }
  });

  socket.on('chat-message', ({ message, targetSocketId = '' }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before sending chat messages.');
      }
      if (!room.settings.chatEnabled && !isModerator(peer)) {
        throw new Error('Chat is currently disabled by the host.');
      }

      consumeSocketRateLimit(socket, 'chat-message', 18, 30_000);
      const normalizedMessage = sanitizeMessage(message);
      if (!normalizedMessage) {
        throw new Error('Message cannot be empty.');
      }

      const normalizedTarget = sanitizeText(targetSocketId, { fallback: '', maxLength: 64 });
      const payload = {
        id: uuidv4(),
        senderName: peer.name,
        senderId: socket.id,
        message: normalizedMessage,
        timestamp: Date.now(),
        private: Boolean(normalizedTarget),
        targetSocketId: normalizedTarget,
        kind: 'text',
        pinned: false
      };

      if (normalizedTarget) {
        const targetPeer = room.peers.get(normalizedTarget);
        if (!targetPeer) {
          throw new Error('Private message target is no longer available.');
        }

        io.to(normalizedTarget).emit('chat-message', payload);
        io.to(socket.id).emit('chat-message', payload);
      } else {
        pushLimited(room.collaboration.messages, payload, MESSAGE_HISTORY_LIMIT);
        io.to(socket.roomId).emit('chat-message', payload);
      }

      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not send chat message.' });
    }
  });

  socket.on('share-file', ({ file = {}, targetSocketId = '' }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before sharing files.');
      }
      if (!room.settings.fileSharingEnabled && !isModerator(peer)) {
        throw new Error('File sharing is disabled by the host.');
      }

      consumeSocketRateLimit(socket, 'share-file', 6, 60_000);
      const name = sanitizeText(file.name, { fallback: 'shared-file', maxLength: 80 });
      const mimeType = sanitizeText(file.mimeType, { fallback: 'application/octet-stream', maxLength: 120 });
      const data = sanitizeText(file.data, { fallback: '', maxLength: MAX_FILE_BYTES * 2 });
      const size = Number(file.size || 0);

      if (!data) {
        throw new Error('Shared file is empty.');
      }
      if (size <= 0 || size > MAX_FILE_BYTES) {
        throw new Error('File is too large. Keep it under 1.5 MB.');
      }

      const normalizedTarget = sanitizeText(targetSocketId, { fallback: '', maxLength: 64 });
      const payload = {
        id: uuidv4(),
        senderId: peer.socketId,
        senderName: peer.name,
        name,
        mimeType,
        size,
        data,
        private: Boolean(normalizedTarget),
        targetSocketId: normalizedTarget,
        timestamp: Date.now()
      };

      if (normalizedTarget) {
        const targetPeer = room.peers.get(normalizedTarget);
        if (!targetPeer) {
          throw new Error('Private file target is no longer available.');
        }

        io.to(normalizedTarget).emit('file-shared', serializeFileShare(payload));
        io.to(socket.id).emit('file-shared', serializeFileShare(payload));
      } else {
        pushLimited(room.collaboration.files, payload, FILE_HISTORY_LIMIT);
        io.to(socket.roomId).emit('file-shared', serializeFileShare(payload));
      }

      recordAuditEvent(room, 'file_shared', {
        sessionId: peer.sessionId,
        socketId: peer.socketId,
        name: peer.name,
        fileName: name,
        private: Boolean(normalizedTarget)
      });

      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not share file.' });
    }
  });

  socket.on('pin-chat-message', ({ messageId, pinned }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      const actor = requireModerator(room, peer);
      const targetMessage = room.collaboration.messages.find((message) => message.id === messageId);
      if (!targetMessage) {
        throw new Error('Message was not found.');
      }

      targetMessage.pinned = Boolean(pinned);
      if (targetMessage.pinned && !room.collaboration.pinnedMessageIds.includes(targetMessage.id)) {
        room.collaboration.pinnedMessageIds.push(targetMessage.id);
      }
      if (!targetMessage.pinned) {
        room.collaboration.pinnedMessageIds = room.collaboration.pinnedMessageIds.filter((id) => id !== targetMessage.id);
      }

      io.to(socket.roomId).emit('chat-message-pinned', {
        messageId: targetMessage.id,
        pinned: targetMessage.pinned,
        updatedBy: actor.name
      });
      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not pin that message.' });
    }
  });

  socket.on('create-poll', ({ question, options = [] }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      const actor = requireModerator(room, peer);
      if (!room.settings.pollsEnabled) {
        throw new Error('Polls are disabled by the host.');
      }

      const normalizedQuestion = sanitizeText(question, { fallback: '', maxLength: 160 });
      const normalizedOptions = Array.isArray(options)
        ? options
          .map((option) => sanitizeText(option, { fallback: '', maxLength: 80 }))
          .filter(Boolean)
          .slice(0, 6)
        : [];

      if (!normalizedQuestion || normalizedOptions.length < 2) {
        throw new Error('Add a question and at least two options.');
      }

      const poll = {
        id: uuidv4(),
        question: normalizedQuestion,
        options: normalizedOptions.map((text) => ({ id: uuidv4(), text, votes: [] })),
        createdBy: actor.name,
        createdById: actor.socketId,
        createdAt: Date.now(),
        closed: false
      };

      pushLimited(room.collaboration.polls, poll, POLL_HISTORY_LIMIT);
      io.to(socket.roomId).emit('polls-updated', { polls: room.collaboration.polls.map(serializePoll) });
      callback({ success: true, poll: serializePoll(poll) });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not create poll.' });
    }
  });

  socket.on('vote-poll', ({ pollId, optionId }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before voting.');
      }
      if (!room.settings.pollsEnabled && !isModerator(peer)) {
        throw new Error('Polls are disabled by the host.');
      }

      const poll = room.collaboration.polls.find((item) => item.id === pollId);
      if (!poll || poll.closed) {
        throw new Error('Poll is not available for voting.');
      }

      poll.options.forEach((option) => {
        option.votes = option.votes.filter((voterId) => voterId !== peer.socketId);
      });

      const option = poll.options.find((item) => item.id === optionId);
      if (!option) {
        throw new Error('Selected option was not found.');
      }

      option.votes.push(peer.socketId);
      io.to(socket.roomId).emit('polls-updated', { polls: room.collaboration.polls.map(serializePoll) });
      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not record your vote.' });
    }
  });

  socket.on('close-poll', ({ pollId }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      requireModerator(room, peer);
      const poll = room.collaboration.polls.find((item) => item.id === pollId);
      if (!poll) {
        throw new Error('Poll was not found.');
      }

      poll.closed = true;
      io.to(socket.roomId).emit('polls-updated', { polls: room.collaboration.polls.map(serializePoll) });
      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not close the poll.' });
    }
  });

  socket.on('submit-question', ({ text }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before asking questions.');
      }
      if (!room.settings.questionsEnabled && !isModerator(peer)) {
        throw new Error('Questions are disabled by the host.');
      }

      consumeSocketRateLimit(socket, 'submit-question', 10, 60_000);
      const normalizedText = sanitizeText(text, { fallback: '', maxLength: 220, allowNewlines: true });
      if (!normalizedText) {
        throw new Error('Question cannot be empty.');
      }

      const question = {
        id: uuidv4(),
        text: normalizedText,
        authorName: peer.name,
        authorId: peer.socketId,
        createdAt: Date.now(),
        answered: false,
        pinned: false
      };

      pushLimited(room.collaboration.questions, question, QUESTION_HISTORY_LIMIT);
      io.to(socket.roomId).emit('questions-updated', { questions: room.collaboration.questions.map(serializeQuestion) });
      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not submit your question.' });
    }
  });

  socket.on('update-question', ({ questionId, answered, pinned }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      requireModerator(room, peer);

      const question = room.collaboration.questions.find((item) => item.id === questionId);
      if (!question) {
        throw new Error('Question was not found.');
      }

      if (typeof answered === 'boolean') {
        question.answered = answered;
      }
      if (typeof pinned === 'boolean') {
        question.pinned = pinned;
      }

      io.to(socket.roomId).emit('questions-updated', { questions: room.collaboration.questions.map(serializeQuestion) });
      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not update the question.' });
    }
  });

  socket.on('whiteboard-stroke', ({ stroke = {} }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before using the whiteboard.');
      }
      if (!room.settings.whiteboardEnabled && !isModerator(peer)) {
        throw new Error('Whiteboard is disabled by the host.');
      }
      if (!isModerator(peer) && !room.settings.whiteboardWriteEnabled) {
        throw new Error('Only the host or co-host can draw right now.');
      }

      consumeSocketRateLimit(socket, 'whiteboard-stroke', 80, 10_000);
      const points = Array.isArray(stroke.points)
        ? stroke.points
          .map((point) => ({
            x: Number(point.x || 0),
            y: Number(point.y || 0)
          }))
          .slice(0, 200)
        : [];

      if (points.length < 2) {
        throw new Error('Whiteboard stroke needs at least two points.');
      }

      const payload = {
        id: uuidv4(),
        color: sanitizeText(stroke.color, { fallback: '#0284c7', maxLength: 20 }),
        size: Math.min(24, Math.max(1, Number(stroke.size || 3))),
        points,
        authorName: peer.name,
        authorId: peer.socketId,
        timestamp: Date.now()
      };

      pushLimited(room.collaboration.whiteboardStrokes, payload, WHITEBOARD_HISTORY_LIMIT);
      io.to(socket.roomId).emit('whiteboard-updated', { stroke: serializeWhiteboardStroke(payload) });
      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not update the whiteboard.' });
    }
  });

  socket.on('clear-whiteboard', (_, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      requireModerator(room, peer);
      room.collaboration.whiteboardStrokes = [];
      io.to(socket.roomId).emit('whiteboard-cleared', { updatedBy: peer.name });
      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not clear the whiteboard.' });
    }
  });

  socket.on('caption-message', ({ text }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before sending captions.');
      }
      if (!room.settings.captionsEnabled && !isModerator(peer)) {
        throw new Error('Captions are disabled by the host.');
      }

      consumeSocketRateLimit(socket, 'caption-message', 30, 30_000);
      const normalizedText = sanitizeText(text, { fallback: '', maxLength: 160, allowNewlines: true });
      if (!normalizedText) {
        throw new Error('Caption cannot be empty.');
      }

      const caption = {
        id: uuidv4(),
        speakerId: peer.socketId,
        speakerName: peer.name,
        text: normalizedText,
        timestamp: Date.now()
      };

      pushLimited(room.collaboration.captions, caption, CAPTION_HISTORY_LIMIT);
      io.to(socket.roomId).emit('caption-added', serializeCaption(caption));
      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not share caption text.' });
    }
  });

  socket.on('update-room-settings', ({ settings = {} }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      const actor = requireModerator(room, peer);

      const allowedKeys = [
        'chatEnabled',
        'fileSharingEnabled',
        'captionsEnabled',
        'whiteboardEnabled',
        'whiteboardWriteEnabled',
        'pollsEnabled',
        'questionsEnabled',
        'notificationsEnabled',
        'layoutMode',
        'spotlightSocketId',
        'recordingActive'
      ];

      for (const key of allowedKeys) {
        if (!(key in settings)) continue;
        if (key === 'layoutMode') {
          room.settings.layoutMode = ['grid', 'focus', 'compact'].includes(settings.layoutMode)
            ? settings.layoutMode
            : room.settings.layoutMode;
        } else if (key === 'spotlightSocketId') {
          room.settings.spotlightSocketId = sanitizeText(settings.spotlightSocketId, { fallback: '', maxLength: 64 });
        } else {
          room.settings[key] = Boolean(settings[key]);
        }
      }

      emitRoomSettings(socket.roomId, room, actor.name);
      callback({ success: true, settings: serializeRoomSettings(room) });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not update room settings.' });
    }
  });

  socket.on('raise-hand', ({ raised }) => {
    const { room, peer } = getSocketContext(socket);
    if (!room || !peer) return;

    peer.handRaised = Boolean(raised);
    socket.to(socket.roomId).emit('hand-raised', {
      socketId: socket.id,
      name: peer.name,
      raised: peer.handRaised
    });
  });

  socket.on('request-screen-access', (_, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      if (!room || !peer) {
        throw new Error('Join the meeting before requesting screen access.');
      }

      if (isModerator(peer) || peer.permissions.screenAllowed) {
        callback({ success: true, approved: true });
        return;
      }

      peer.screenRequested = true;
      emitPeerPermissions(socket.roomId, peer, peer.name);
      emitToModerators(socket.roomId, 'screen-share-request', {
        socketId: peer.socketId,
        name: peer.name
      });
      recordAuditEvent(room, 'screen_share_requested', {
        sessionId: peer.sessionId,
        socketId: peer.socketId,
        name: peer.name
      });

      callback({ success: true, approved: false, pending: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not request screen access.' });
    }
  });

  socket.on('set-room-lock', async ({ locked }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      const hostPeer = requireHost(socket, room, peer);

      const nextLocked = await updateMeetingLock(socket.roomId, hostPeer.hostToken, locked);
      room.locked = nextLocked;
      recordAuditEvent(room, 'room_lock_changed', {
        sessionId: hostPeer.sessionId,
        socketId: hostPeer.socketId,
        name: hostPeer.name,
        locked: nextLocked
      });

      emitRoomSettings(socket.roomId, room, hostPeer.name);

      callback({ success: true, locked: nextLocked });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not update meeting access.' });
    }
  });

  socket.on('mute-all', async (_, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      const hostPeer = requireModerator(room, peer);

      const muteTargets = [];
      for (const targetPeer of room.peers.values()) {
        if (targetPeer.socketId === hostPeer.socketId || targetPeer.isHost) continue;
        await pausePeerSource(socket.roomId, targetPeer, 'audio');
        io.to(targetPeer.socketId).emit('moderation-action', {
          type: 'mute-audio',
          by: hostPeer.name
        });
        muteTargets.push(targetPeer.name);
      }

      recordAuditEvent(room, 'mute_all', {
        sessionId: hostPeer.sessionId,
        socketId: hostPeer.socketId,
        name: hostPeer.name,
        targets: muteTargets
      });

      callback({ success: true });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not mute everyone.' });
    }
  });

  socket.on('moderate-participant', async ({ targetSocketId, action }, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      const hostPeer = requireModerator(room, peer);

      const targetPeer = room.peers.get(targetSocketId);
      if (!targetPeer) {
        throw new Error('Participant was not found.');
      }
      if (targetPeer.isHost) {
        throw new Error('Host controls cannot be applied to another host session.');
      }

      const normalizedAction = action === 'mute-audio'
        ? 'lock-audio'
        : action === 'disable-video'
          ? 'lock-video'
          : action;

      if (!MODERATION_ACTIONS.has(normalizedAction)) {
        throw new Error('Unknown host control action.');
      }

      if ((normalizedAction === 'promote-cohost' || normalizedAction === 'demote-cohost') && !hostPeer.isHost) {
        throw new Error('Only the host can change co-host roles.');
      }

      if (normalizedAction === 'remove') {
        io.to(targetPeer.socketId).emit('removed-by-host', { by: hostPeer.name });
        removePeerFromRoom(socket.roomId, targetSocketId, 'removed by host', { silentHostNotice: true });
        recordAuditEvent(room, 'participant_removed', {
          sessionId: targetPeer.sessionId,
          socketId: targetPeer.socketId,
          name: targetPeer.name,
          removedBy: hostPeer.name
        });
        callback({ success: true });
        return;
      }

      if (normalizedAction === 'lock-audio') {
        targetPeer.permissions.audioAllowed = false;
        await pausePeerSource(socket.roomId, targetPeer, 'audio');
      } else if (normalizedAction === 'unlock-audio') {
        targetPeer.permissions.audioAllowed = true;
      } else if (normalizedAction === 'lock-video') {
        targetPeer.permissions.videoAllowed = false;
        await pausePeerSource(socket.roomId, targetPeer, 'camera');
      } else if (normalizedAction === 'unlock-video') {
        targetPeer.permissions.videoAllowed = true;
      } else if (normalizedAction === 'allow-screen') {
        targetPeer.permissions.screenAllowed = true;
        targetPeer.screenRequested = false;
      } else if (normalizedAction === 'revoke-screen') {
        targetPeer.permissions.screenAllowed = false;
        targetPeer.screenRequested = false;
        await closePeerSource(socket.roomId, targetPeer, 'screen', 'revoked by host');
      } else if (normalizedAction === 'stop-screen-share') {
        await closePeerSource(socket.roomId, targetPeer, 'screen', 'stopped by host');
      } else if (normalizedAction === 'request-camera-on') {
        io.to(targetPeer.socketId).emit('moderation-action', {
          type: 'request-camera-on',
          by: hostPeer.name
        });
      } else if (normalizedAction === 'promote-cohost') {
        const roleKey = targetPeer.roleKey || uuidv4();
        room.moderatorKeys.set(roleKey, targetPeer.name);
        targetPeer.roleKey = roleKey;
        setPeerRole(room, targetPeer, 'cohost');
        io.to(targetPeer.socketId).emit('role-updated', {
          role: 'cohost',
          roleKey,
          updatedBy: hostPeer.name
        });
        emitRoleUpdate(socket.roomId, targetPeer, hostPeer.name);
      } else if (normalizedAction === 'demote-cohost') {
        setPeerRole(room, targetPeer, 'participant');
        io.to(targetPeer.socketId).emit('role-updated', {
          role: 'participant',
          roleKey: '',
          updatedBy: hostPeer.name
        });
        emitRoleUpdate(socket.roomId, targetPeer, hostPeer.name);
      }

      updateAuditPermissions(room, targetPeer);
      recordAuditEvent(room, 'participant_moderated', {
        sessionId: targetPeer.sessionId,
        socketId: targetPeer.socketId,
        name: targetPeer.name,
        action: normalizedAction,
        by: hostPeer.name
      });

      if (normalizedAction !== 'request-camera-on') {
        io.to(targetPeer.socketId).emit('moderation-action', {
          type: normalizedAction,
          by: hostPeer.name
        });
        emitPeerPermissions(socket.roomId, targetPeer, hostPeer.name);
      }

      callback({
        success: true,
        permissions: serializePermissions(targetPeer.permissions)
      });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not apply host control.' });
    }
  });

  socket.on('end-meeting', async (_, callback = () => {}) => {
    callback = asAck(callback);
    try {
      const { room, peer } = getSocketContext(socket);
      const hostPeer = requireHost(socket, room, peer);

      await endMeetingInSpring(socket.roomId, hostPeer.hostToken);
      const report = endRoom(socket.roomId, hostPeer.name, socket.id);
      callback({ success: true, report });
    } catch (error) {
      callback({ success: false, error: error.message || 'Could not end the meeting.' });
    }
  });

  socket.on('disconnect', () => {
    const roomId = socket.roomId;
    const pendingRoomId = socket.pendingRoomId;

    if (roomId) {
      removePeerFromRoom(roomId, socket.id, 'disconnected');
    } else if (pendingRoomId) {
      removePendingRequest(pendingRoomId, socket.id, 'request socket disconnected');
    }

    clearSocketIdentity(socket);
  });
});

(async () => {
  await createWorker();
  httpServer.listen(PORT, () => {
    console.log(`MeetWave media server running on port ${PORT}`);
    console.log(`Spring API URL: ${SPRING_API_URL}`);
    console.log(`Announced address: ${ANNOUNCED_ADDRESS}`);
  });
})();
