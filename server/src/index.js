import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';
import { RoomManager, pickAvatarColor } from './roomManager.js';
import { analyzeStreamUrl } from './urlChecker.js';
import { normalizeEmailList, sendRoomEmail } from './emailService.js';
import { resolveMusicInput, searchSongsWithFuzzy } from './musicResolver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3001;

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  maxHttpBufferSize: 5e6,
  pingInterval: 25000,
  pingTimeout: 60000,
  perMessageDeflate: true,
});

const roomManager = new RoomManager();

const SPOTIFY_KINDS = new Set(['track', 'playlist', 'album', 'artist', 'episode', 'show']);

function parseSpotifyInput(rawUrl) {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;

  // Support spotify:track:<id> URIs
  const uriMatch = trimmed.match(/^spotify:(track|playlist|album|artist|episode|show):([a-zA-Z0-9]+)$/);
  if (uriMatch) {
    const [, kind, id] = uriMatch;
    return {
      url: `https://open.spotify.com/${kind}/${id}`,
      embedUrl: `https://open.spotify.com/embed/${kind}/${id}?utm_source=generator&theme=0`,
      kind,
      spotifyId: id,
    };
  }

  let normalized = trimmed;
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  try {
    const u = new URL(normalized);
    if (!u.hostname.toLowerCase().endsWith('spotify.com')) {
      return null;
    }
    const parts = u.pathname.split('/').filter(Boolean);
    // Strip optional regional prefix like intl-en or embed
    const filtered = parts.filter((p) => p !== 'embed' && !p.startsWith('intl-'));
    const kind = filtered[0]?.toLowerCase();
    const id = filtered[1];
    if (!kind || !id || !SPOTIFY_KINDS.has(kind)) {
      return null;
    }
    return {
      url: `https://open.spotify.com/${kind}/${id}`,
      embedUrl: `https://open.spotify.com/embed/${kind}/${id}?utm_source=generator&theme=0`,
      kind,
      spotifyId: id,
    };
  } catch {
    return null;
  }
}

// --- REST Endpoints ---

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, serverTime: Date.now() });
});

app.get('/api/rooms/public', (_req, res) => {
  res.json({ rooms: roomManager.listPublicRooms() });
});

app.get('/api/rooms/my', (req, res) => {
  const userId = String(req.query.userId || '');
  const email = String(req.query.email || '');
  const rooms = roomManager.listRoomsForUser({ userId, email }).map((summary) => {
    const full = roomManager.getRoom(summary.id);
    return {
      ...summary,
      invitedEmails: full ? Array.from(full.invitedEmails) : [],
    };
  });
  res.json({ rooms });
});

app.post('/api/rooms', (req, res) => {
  const { name, privacy, passcode, hostId, hostName, invitedEmails, allowAddedMembersAsHost } = req.body || {};
  if (!hostId) {
    return res.status(400).json({ error: 'hostId is required' });
  }
  const cleanEmails = normalizeEmailList(invitedEmails);
  const room = roomManager.createRoom({
    name,
    privacy,
    passcode,
    hostId,
    hostName,
    invitedEmails: cleanEmails,
    allowAddedMembersAsHost: allowAddedMembersAsHost !== false,
  });
  res.status(201).json({
    room: roomManager.serializeRoomSummary(room),
  });
});

app.post('/api/rooms/restore', (req, res) => {
  const { rooms, userId } = req.body || {};
  if (!Array.isArray(rooms)) {
    return res.status(400).json({ error: 'rooms array is required.' });
  }
  const restored = [];
  for (const item of rooms.slice(0, 40)) {
    const normalizedItem =
      item && !item.hostId && item.role === 'host' && userId
        ? { ...item, hostId: String(userId) }
        : item;
    const r = roomManager.restoreRoom(normalizedItem);
    if (r) {
      restored.push({
        ...roomManager.serializeRoomSummary(r),
        invitedEmails: Array.from(r.invitedEmails),
      });
    }
  }
  res.json({ ok: true, rooms: restored });
});

app.get('/api/music/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ tracks: [], correctedQuery: '' });
  try {
    const result = await searchSongsWithFuzzy(q, 8);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Music search failed.' });
  }
});

app.post('/api/music/resolve', async (req, res) => {
  const input = String(req.body?.input || '').trim();
  if (!input) {
    return res.status(400).json({ error: 'Please enter a song name, YouTube Music link, or Spotify link.' });
  }
  try {
    const result = await resolveMusicInput(input);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not resolve music.' });
  }
});

app.post('/api/rooms/:roomId/invite-emails', (req, res) => {
  const room = roomManager.getRoom(req.params.roomId);
  if (!room) {
    return res.status(404).json({ error: 'Room not found.' });
  }
  const newEmails = normalizeEmailList(req.body?.emails);
  for (const email of newEmails) {
    room.invitedEmails.add(email);
  }
  roomManager.scheduleSave();
  const list = Array.from(room.invitedEmails);
  io.to(room.id).emit('room-settings-updated', {
    privacy: room.privacy,
    allowGuestPlayback: room.allowGuestPlayback,
    allowGuestScreenShare: room.allowGuestScreenShare,
    allowAddedMembersAsHost: room.allowAddedMembersAsHost,
    invitedEmails: list,
  });
  res.json({ ok: true, invitedEmails: list });
});

app.post('/api/rooms/:roomId/send-email', async (req, res) => {
  const room = roomManager.getRoom(req.params.roomId);
  if (!room) {
    return res.status(404).json({ error: 'Room not found.' });
  }
  const { recipients, subject, message, roomUrl, senderName } = req.body || {};
  const targetList =
    Array.isArray(recipients) && recipients.length > 0
      ? recipients
      : typeof recipients === 'string' && recipients.trim()
        ? recipients
        : Array.from(room.invitedEmails);

  try {
    const result = await sendRoomEmail({
      recipients: targetList,
      subject,
      message,
      roomName: room.name,
      roomUrl,
      senderName,
    });

    // Also add emailed recipients to invitedEmails so they can open/host the room
    for (const email of result.sentTo) {
      room.invitedEmails.add(email);
    }
    io.to(room.id).emit('room-settings-updated', {
      privacy: room.privacy,
      allowGuestPlayback: room.allowGuestPlayback,
      allowGuestScreenShare: room.allowGuestScreenShare,
      allowAddedMembersAsHost: room.allowAddedMembersAsHost,
      invitedEmails: Array.from(room.invitedEmails),
    });

    const sysMsg = roomManager.addMessage(room, {
      type: 'system',
      text: `${senderName || 'Someone'} prepared/sent an email invite to ${result.sentTo.length} ${result.sentTo.length === 1 ? 'person' : 'people'}.`,
    });
    io.to(room.id).emit('chat-message', sysMsg);

    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to send email.' });
  }
});

app.patch('/api/rooms/:roomId', (req, res) => {
  const room = roomManager.getRoom(req.params.roomId);
  if (!room) {
    return res.status(404).json({ error: 'Server not found.' });
  }
  const { userId, email, name, privacy, invitedEmails, allowAddedMembersAsHost } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const isAuthorized =
    room.hostId === userId ||
    (room.allowAddedMembersAsHost && cleanEmail && room.invitedEmails.has(cleanEmail)) ||
    room.participants.get(userId)?.isHost;

  if (!isAuthorized) {
    return res.status(403).json({ error: 'Only the server host or added co-hosts can edit this server.' });
  }

  if (typeof name === 'string' && name.trim()) {
    room.name = name.trim().slice(0, 60);
  }
  if (privacy === 'public' || privacy === 'private' || privacy === 'invited') {
    room.privacy = privacy;
  }
  if (typeof allowAddedMembersAsHost === 'boolean') {
    room.allowAddedMembersAsHost = allowAddedMembersAsHost;
  }
  if (invitedEmails !== undefined) {
    room.invitedEmails = new Set(normalizeEmailList(invitedEmails));
  }
  roomManager.scheduleSave();

  const updated = {
    name: room.name,
    privacy: room.privacy,
    allowGuestPlayback: room.allowGuestPlayback,
    allowGuestScreenShare: room.allowGuestScreenShare,
    allowAddedMembersAsHost: room.allowAddedMembersAsHost,
    invitedEmails: Array.from(room.invitedEmails),
  };
  io.to(room.id).emit('room-settings-updated', updated);

  res.json({
    ok: true,
    room: {
      ...roomManager.serializeRoomSummary(room),
      invitedEmails: updated.invitedEmails,
    },
  });
});

app.delete('/api/rooms/:roomId', (req, res) => {
  const room = roomManager.getRoom(req.params.roomId);
  if (!room) {
    return res.status(404).json({ error: 'Room not found.' });
  }
  const userId = String(req.query.userId || req.body?.userId || '');
  const cleanEmail = String(req.query.email || req.body?.email || '').trim().toLowerCase();
  const isCreator = Boolean(!room.hostId || room.hostId === userId);
  const isAuthorizedCoHost = Boolean(
    cleanEmail && room.invitedEmails.has(cleanEmail) && room.allowAddedMembersAsHost
  );
  if (!isCreator && !isAuthorizedCoHost) {
    return res.status(403).json({ error: 'Only the server creator or added co-hosts can delete this server.' });
  }
  roomManager.deleteRoom(room.id);
  res.json({ ok: true });
});

app.get('/api/rooms/:roomId', (req, res) => {
  const room = roomManager.getRoom(req.params.roomId);
  if (!room) {
    return res.status(404).json({ error: 'Watch party room not found. Check the room code or create a new one.' });
  }
  res.json({ room: roomManager.serializeRoomSummary(room) });
});

app.post('/api/rooms/:roomId/verify-passcode', (req, res) => {
  const room = roomManager.getRoom(req.params.roomId);
  if (!room) {
    return res.status(404).json({ error: 'Room not found' });
  }
  if (!room.passcode) {
    return res.json({ valid: true });
  }
  const { passcode } = req.body || {};
  if ((passcode || '').trim() === room.passcode) {
    return res.json({ valid: true });
  }
  return res.status(403).json({ valid: false, error: 'Incorrect room passcode.' });
});

app.get('/api/check-embed', async (req, res) => {
  const rawUrl = String(req.query.url || '');
  const analysis = await analyzeStreamUrl(rawUrl);
  res.json(analysis);
});

// Serve built client in production if dist exists
const clientDist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
      return next();
    }
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// --- Socket.IO Signaling & Watch Party Sync ---

io.on('connection', (socket) => {
  let activeRoomId = null;
  let activeUserId = null;

  socket.on('join-room', ({ roomId, userId, name, avatarColor, avatarUrl, customStatus, presence, passcode, email }, ack) => {
    const room = roomManager.getRoom(roomId);
    if (!room) {
      return ack?.({ ok: false, error: 'Room not found. It may have expired or the code is incorrect.' });
    }

    if (!userId || !name || !name.trim()) {
      return ack?.({ ok: false, error: 'Display name is required to join.' });
    }

    if (room.kickedUsers.has(userId)) {
      return ack?.({ ok: false, error: 'You were removed from this watch party by the host.' });
    }

    const cleanEmail = (email || '').trim().toLowerCase();
    const isAddedMember = Boolean(cleanEmail && room.invitedEmails.has(cleanEmail));
    const isCreatorHost = room.hostId === userId;

    if (room.privacy === 'invited' && room.invitedEmails.size > 0 && !isCreatorHost && !isAddedMember) {
      return ack?.({
        ok: false,
        error: 'This room is open only to added members. Enter the email address you were added with.',
        requiresEmailInvite: true,
      });
    }

    if (room.passcode && !isCreatorHost && !isAddedMember && (passcode || '').trim() !== room.passcode) {
      return ack?.({ ok: false, error: 'Invalid room passcode.', requiresPasscode: true });
    }

    const isRoomHost = isCreatorHost || (isAddedMember && room.allowAddedMembersAsHost);

    roomManager.cancelDisconnectTimer(room.id, userId);

    activeRoomId = room.id;
    activeUserId = userId;
    socket.join(room.id);

    const cleanName = name.trim().slice(0, 32);
    const existing = room.participants.get(userId);
    const isReconnecting = Boolean(existing);

    const validAvatarUrl =
      typeof avatarUrl === 'string' && avatarUrl.startsWith('data:image/') && avatarUrl.length < 400_000
        ? avatarUrl
        : existing?.avatarUrl || '';

    const participant = {
      id: userId,
      socketId: socket.id,
      name: cleanName,
      avatarColor: avatarColor || existing?.avatarColor || pickAvatarColor(userId + cleanName),
      avatarUrl: validAvatarUrl,
      customStatus: typeof customStatus === 'string' ? customStatus.trim().slice(0, 60) : existing?.customStatus || '',
      presence: presence === 'idle' || presence === 'dnd' ? presence : 'online',
      isHost: isRoomHost,
      micOn: existing ? existing.micOn : false,
      camOn: existing ? existing.camOn : false,
      inCall: existing ? existing.inCall : false,
      isScreenSharing: false,
      online: true,
      joinedAt: existing?.joinedAt || Date.now(),
      lastSeenAt: Date.now(),
    };

    room.participants.set(userId, participant);
    room.memberIds.add(userId);
    let emailAdded = false;
    if (cleanEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) && !room.invitedEmails.has(cleanEmail)) {
      room.invitedEmails.add(cleanEmail);
      emailAdded = true;
    }
    room.lastActivityAt = Date.now();
    if (isCreatorHost) {
      room.hostName = cleanName;
    }
    roomManager.scheduleSave();

    // Send full state to joining socket
    ack?.({
      ok: true,
      roomState: roomManager.serializeFullRoomState(room),
      self: roomManager.serializeParticipant(participant),
    });

    if (emailAdded) {
      io.to(room.id).emit('room-settings-updated', {
        allowGuestPlayback: room.allowGuestPlayback,
        allowGuestScreenShare: room.allowGuestScreenShare,
        allowAddedMembersAsHost: room.allowAddedMembersAsHost,
        invitedEmails: Array.from(room.invitedEmails),
        name: room.name,
        privacy: room.privacy,
      });
    }

    if (!isReconnecting) {
      const sysMsg = roomManager.addMessage(room, {
        type: 'system',
        text: `${cleanName} joined the watch party.`,
      });
      socket.to(room.id).emit('chat-message', sysMsg);

      io.emit('server-member-joined', {
        roomId: room.id,
        roomName: room.name,
        userId,
        userName: cleanName,
        timestamp: Date.now(),
      });
    }

    io.to(room.id).emit('participants-updated', {
      participants: Array.from(room.participants.values()).map((p) => roomManager.serializeParticipant(p)),
      hostId: room.hostId,
    });
  });

  socket.on('chat-message', ({ text, imageUrl }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const sender = room.participants.get(activeUserId);
    if (!sender) return;

    const cleanText = (text || '').trim().slice(0, 1000);
    const validImage =
      typeof imageUrl === 'string' &&
      imageUrl.startsWith('data:image/') &&
      imageUrl.length < 3_500_000
        ? imageUrl
        : undefined;

    if (!cleanText && !validImage) return;

    const msg = roomManager.addMessage(room, {
      type: 'user',
      senderId: sender.id,
      senderName: sender.name,
      avatarColor: sender.avatarColor,
      avatarUrl: sender.avatarUrl || '',
      isHost: sender.isHost,
      text: cleanText,
      ...(validImage ? { imageUrl: validImage } : {}),
    });

    io.to(room.id).emit('chat-message', msg);
  });

  socket.on('update-profile', ({ name, avatarColor, avatarUrl, customStatus, presence }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const participant = room.participants.get(activeUserId);
    if (!participant) return;

    if (typeof name === 'string' && name.trim()) {
      participant.name = name.trim().slice(0, 32);
      if (room.hostId === activeUserId) {
        room.hostName = participant.name;
      }
    }
    if (typeof avatarColor === 'string' && avatarColor) {
      participant.avatarColor = avatarColor;
    }
    if (typeof avatarUrl === 'string') {
      participant.avatarUrl =
        avatarUrl.startsWith('data:image/') && avatarUrl.length < 400_000 ? avatarUrl : '';
    }
    if (typeof customStatus === 'string') {
      participant.customStatus = customStatus.trim().slice(0, 60);
    }
    if (presence === 'online' || presence === 'idle' || presence === 'dnd') {
      participant.presence = presence;
    }

    io.to(room.id).emit('participants-updated', {
      participants: Array.from(room.participants.values()).map((p) => roomManager.serializeParticipant(p)),
      hostId: room.hostId,
    });
  });

  socket.on('live-reaction', ({ emoji }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const sender = room.participants.get(activeUserId);
    if (!sender || !emoji) return;

    io.to(room.id).emit('live-reaction', {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      emoji: String(emoji).slice(0, 8),
      senderName: sender.name,
      senderId: sender.id,
    });
  });

  socket.on('set-media', async ({ url }, ack) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const actor = room.participants.get(activeUserId);
    if (!actor) return;

    if (!actor.isHost && !room.allowGuestPlayback) {
      return ack?.({ ok: false, error: 'Only the host can change the stream URL.' });
    }

    const analysis = await analyzeStreamUrl(url);
    const now = Date.now();
    room.mediaState = {
      url: analysis.normalizedUrl,
      embedUrl: analysis.embedUrl || '',
      sourceType: analysis.sourceType,
      videoId: analysis.videoId || '',
      twitchKind: analysis.twitchKind || '',
      hostname: analysis.hostname || '',
      title: analysis.title || analysis.hostname || 'Stream',
      reason: analysis.reason || '',
      isPlaying: analysis.embeddable && (analysis.sourceType === 'direct' || analysis.sourceType === 'hls' || analysis.sourceType === 'youtube'),
      currentTime: 0,
      playbackRate: 1,
      updatedAt: now,
    };
    room.lastActivityAt = now;

    io.to(room.id).emit('media-updated', {
      mediaState: {
        ...room.mediaState,
        computedTime: 0,
      },
      changedBy: actor.name,
      serverTime: now,
    });

    const sysMsg = roomManager.addMessage(room, {
      type: 'system',
      text: analysis.embeddable
        ? `${actor.name} loaded stream: ${room.mediaState.title}`
        : `${actor.name} tried to load ${analysis.hostname || 'a stream'}, which blocks embedding.`,
    });
    io.to(room.id).emit('chat-message', sysMsg);

    ack?.({ ok: true, analysis });
  });

  socket.on('set-spotify', ({ url }, ack) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const actor = room.participants.get(activeUserId);
    if (!actor) return;

    const trimmed = (url || '').trim();
    const now = Date.now();

    if (!trimmed) {
      room.spotifyState = {
        url: '',
        embedUrl: '',
        kind: '',
        spotifyId: '',
        loadedBy: '',
        updatedAt: now,
      };
      io.to(room.id).emit('spotify-updated', { spotifyState: room.spotifyState });
      return ack?.({ ok: true, spotifyState: room.spotifyState });
    }

    const parsed = parseSpotifyInput(trimmed);
    if (!parsed) {
      return ack?.({
        ok: false,
        error: 'Please paste a valid Spotify track, playlist, album, artist, or podcast link.',
      });
    }

    room.spotifyState = {
      ...parsed,
      loadedBy: actor.name,
      isPlaying: false,
      position: 0,
      updatedAt: now,
    };
    room.lastActivityAt = now;
    roomManager.scheduleSave();

    io.to(room.id).emit('spotify-updated', { spotifyState: room.spotifyState });

    const sysMsg = roomManager.addMessage(room, {
      type: 'system',
      text: `${actor.name} linked a Spotify ${parsed.kind} in the Music Space.`,
    });
    io.to(room.id).emit('chat-message', sysMsg);

    ack?.({ ok: true, spotifyState: room.spotifyState });
  });

  socket.on('spotify-playback', ({ isPlaying, position }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room || !room.spotifyState?.embedUrl) return;

    const now = Date.now();
    if (typeof isPlaying === 'boolean') room.spotifyState.isPlaying = isPlaying;
    if (Number.isFinite(position) && position >= 0) room.spotifyState.position = position;
    room.spotifyState.updatedAt = now;

    socket.to(room.id).emit('spotify-playback-synced', {
      spotifyState: { ...room.spotifyState },
    });
  });

  // Universal Music Bot (Song name, YouTube Music, Spotify -> full synced playback)
  socket.on('music-bot-play', ({ tracks, replaceQueue = true, startIndex = 0 }, ack) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const actor = room.participants.get(activeUserId);
    if (!actor) return;

    const cleanTracks = Array.isArray(tracks) ? tracks.filter((t) => t?.videoId) : [];
    if (cleanTracks.length === 0) {
      return ack?.({ ok: false, error: 'No playable track provided.' });
    }

    const now = Date.now();
    const existingQueue = Array.isArray(room.musicBotState?.queue) ? room.musicBotState.queue : [];
    const nextQueue = replaceQueue ? cleanTracks.slice(0, 30) : [...existingQueue, ...cleanTracks].slice(0, 30);
    const idx = Math.max(0, Math.min(nextQueue.length - 1, Number(startIndex) || 0));
    const currentTrack = nextQueue[idx] || null;

    room.musicBotState = {
      currentTrack,
      queue: nextQueue,
      currentIndex: idx,
      isPlaying: true,
      position: 0,
      loadedBy: actor.name,
      updatedAt: now,
    };
    room.lastActivityAt = now;
    roomManager.scheduleSave();

    io.to(room.id).emit('music-bot-updated', { musicBotState: room.musicBotState });

    if (currentTrack) {
      const sysMsg = roomManager.addMessage(room, {
        type: 'system',
        text: `🎵 ${actor.name} played "${currentTrack.title}" in Music Bot.`,
      });
      io.to(room.id).emit('chat-message', sysMsg);
    }

    ack?.({ ok: true, musicBotState: room.musicBotState });
  });

  socket.on('music-bot-queue-add', ({ tracks }, ack) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const actor = room.participants.get(activeUserId);
    if (!actor) return;

    const cleanTracks = Array.isArray(tracks) ? tracks.filter((t) => t?.videoId) : [];
    if (cleanTracks.length === 0) return ack?.({ ok: false, error: 'No track provided.' });

    const now = Date.now();
    const prev = room.musicBotState || { currentTrack: null, queue: [], currentIndex: -1, isPlaying: false, position: 0 };
    const nextQueue = [...(prev.queue || []), ...cleanTracks].slice(0, 30);
    const shouldAutoPlay = !prev.currentTrack;
    const nextIndex = shouldAutoPlay ? 0 : prev.currentIndex;

    room.musicBotState = {
      currentTrack: shouldAutoPlay ? nextQueue[0] : prev.currentTrack,
      queue: nextQueue,
      currentIndex: nextIndex,
      isPlaying: shouldAutoPlay ? true : prev.isPlaying,
      position: shouldAutoPlay ? 0 : prev.position,
      loadedBy: actor.name,
      updatedAt: now,
    };
    room.lastActivityAt = now;
    roomManager.scheduleSave();
    io.to(room.id).emit('music-bot-updated', { musicBotState: room.musicBotState });
    ack?.({ ok: true, musicBotState: room.musicBotState });
  });

  socket.on('music-bot-playback', ({ isPlaying, position, trackIndex }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room || !room.musicBotState) return;

    const now = Date.now();
    const state = room.musicBotState;
    let trackChanged = false;

    if (typeof trackIndex === 'number' && Number.isInteger(trackIndex)) {
      if (trackIndex >= 0 && trackIndex < state.queue.length) {
        state.currentIndex = trackIndex;
        state.currentTrack = state.queue[trackIndex];
        state.position = 0;
        state.isPlaying = true;
        trackChanged = true;
      }
    }

    if (typeof isPlaying === 'boolean') state.isPlaying = isPlaying;
    if (Number.isFinite(position) && position >= 0) state.position = position;
    state.updatedAt = now;
    roomManager.scheduleSave();

    if (trackChanged) {
      io.to(room.id).emit('music-bot-updated', { musicBotState: { ...state } });
    } else {
      io.to(room.id).emit('music-bot-playback-synced', { musicBotState: { ...state } });
    }
  });

  socket.on('music-bot-queue-remove', ({ index }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room || !room.musicBotState) return;
    const state = room.musicBotState;
    if (index < 0 || index >= state.queue.length) return;

    state.queue.splice(index, 1);
    if (state.queue.length === 0) {
      state.currentTrack = null;
      state.currentIndex = -1;
      state.isPlaying = false;
      state.position = 0;
    } else if (index === state.currentIndex) {
      state.currentIndex = Math.min(index, state.queue.length - 1);
      state.currentTrack = state.queue[state.currentIndex];
      state.position = 0;
    } else if (index < state.currentIndex) {
      state.currentIndex -= 1;
    }
    state.updatedAt = Date.now();
    roomManager.scheduleSave();
    io.to(room.id).emit('music-bot-updated', { musicBotState: { ...state } });
  });

  socket.on('music-bot-clear', () => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    room.musicBotState = {
      currentTrack: null,
      queue: [],
      currentIndex: -1,
      isPlaying: false,
      position: 0,
      loadedBy: '',
      updatedAt: Date.now(),
    };
    roomManager.scheduleSave();
    io.to(room.id).emit('music-bot-updated', { musicBotState: room.musicBotState });
  });

  socket.on('music-audio-start', (_payload, ack) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const actor = room.participants.get(activeUserId);
    if (!actor) return;

    if (room.musicAudioShare?.active && room.musicAudioShare.sharerId && room.musicAudioShare.sharerId !== actor.id) {
      const prev = room.participants.get(room.musicAudioShare.sharerId);
      if (prev) {
        io.to(prev.socketId).emit('force-stop-music-audio');
      }
    }

    room.musicAudioShare = {
      active: true,
      sharerId: actor.id,
      sharerName: actor.name,
      sharerSocketId: socket.id,
    };
    io.to(room.id).emit('music-audio-started', { musicAudioShare: { ...room.musicAudioShare } });

    const sysMsg = roomManager.addMessage(room, {
      type: 'system',
      text: `${actor.name} is broadcasting Spotify / music audio to the room.`,
    });
    io.to(room.id).emit('chat-message', sysMsg);
    ack?.({ ok: true });
  });

  socket.on('music-audio-stop', () => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room || !room.musicAudioShare?.active) return;
    const actor = room.participants.get(activeUserId);
    if (!actor) return;
    if (room.musicAudioShare.sharerId !== actor.id && !actor.isHost) return;

    const prevId = room.musicAudioShare.sharerId;
    if (prevId && prevId !== actor.id) {
      const prev = room.participants.get(prevId);
      if (prev) io.to(prev.socketId).emit('force-stop-music-audio');
    }

    room.musicAudioShare = { active: false, sharerId: null, sharerName: null, sharerSocketId: null };
    io.to(room.id).emit('music-audio-stopped');
  });

  socket.on('playback-control', ({ action, currentTime, isPlaying, playbackRate }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const actor = room.participants.get(activeUserId);
    if (!actor) return;
    if (!actor.isHost && !room.allowGuestPlayback) return;

    const now = Date.now();
    const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : roomManager.getComputedTime(room.mediaState);

    if (action === 'play') {
      room.mediaState.isPlaying = true;
      room.mediaState.currentTime = safeTime;
      room.mediaState.updatedAt = now;
    } else if (action === 'pause') {
      room.mediaState.isPlaying = false;
      room.mediaState.currentTime = safeTime;
      room.mediaState.updatedAt = now;
    } else if (action === 'seek') {
      room.mediaState.currentTime = safeTime;
      room.mediaState.updatedAt = now;
      if (typeof isPlaying === 'boolean') {
        room.mediaState.isPlaying = isPlaying;
      }
    } else if (action === 'rate' && Number.isFinite(playbackRate)) {
      room.mediaState.currentTime = safeTime;
      room.mediaState.playbackRate = playbackRate;
      room.mediaState.updatedAt = now;
    } else if (action === 'sync-heartbeat') {
      room.mediaState.currentTime = safeTime;
      if (typeof isPlaying === 'boolean') {
        room.mediaState.isPlaying = isPlaying;
      }
      room.mediaState.updatedAt = now;
    }

    room.lastActivityAt = now;

    socket.to(room.id).emit('playback-synced', {
      action,
      mediaState: {
        ...room.mediaState,
        computedTime: roomManager.getComputedTime(room.mediaState),
      },
      actorName: actor.name,
      serverTime: now,
    });
  });

  socket.on('request-sync', (ack) => {
    if (!activeRoomId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const now = Date.now();
    const payload = {
      mediaState: {
        ...room.mediaState,
        computedTime: roomManager.getComputedTime(room.mediaState),
      },
      serverTime: now,
    };
    ack?.(payload);
    socket.emit('playback-synced', {
      action: 'manual-sync',
      ...payload,
    });
  });

  socket.on('update-room-settings', ({ name, privacy, allowGuestPlayback, allowGuestScreenShare, allowAddedMembersAsHost, invitedEmails }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const actor = room.participants.get(activeUserId);
    if (!actor?.isHost && room.hostId !== activeUserId) return;

    if (typeof name === 'string' && name.trim()) {
      room.name = name.trim().slice(0, 60);
    }
    if (privacy === 'public' || privacy === 'private' || privacy === 'invited') {
      room.privacy = privacy;
    }
    if (typeof allowGuestPlayback === 'boolean') {
      room.allowGuestPlayback = allowGuestPlayback;
    }
    if (typeof allowGuestScreenShare === 'boolean') {
      room.allowGuestScreenShare = allowGuestScreenShare;
    }
    if (typeof allowAddedMembersAsHost === 'boolean') {
      room.allowAddedMembersAsHost = allowAddedMembersAsHost;
    }
    if (Array.isArray(invitedEmails)) {
      room.invitedEmails = new Set(normalizeEmailList(invitedEmails));
    }
    roomManager.scheduleSave();

    io.to(room.id).emit('room-settings-updated', {
      name: room.name,
      privacy: room.privacy,
      allowGuestPlayback: room.allowGuestPlayback,
      allowGuestScreenShare: room.allowGuestScreenShare,
      allowAddedMembersAsHost: room.allowAddedMembersAsHost,
      invitedEmails: Array.from(room.invitedEmails),
    });
  });

  socket.on('kick-participant', ({ targetUserId }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room || room.hostId !== activeUserId) return;
    if (targetUserId === activeUserId) return;

    const target = room.participants.get(targetUserId);
    if (!target) return;

    room.kickedUsers.add(targetUserId);
    room.participants.delete(targetUserId);

    if (room.screenShare.active && room.screenShare.sharerId === targetUserId) {
      room.screenShare = { active: false, sharerId: null, sharerName: null, sharerSocketId: null, startedAt: null };
      io.to(room.id).emit('screen-share-stopped', { stoppedBy: 'Host' });
    }

    io.to(target.socketId).emit('kicked', { reason: 'You were removed from the room by the host.' });
    const targetSocket = io.sockets.sockets.get(target.socketId);
    if (targetSocket) {
      targetSocket.leave(room.id);
    }

    io.to(room.id).emit('peer-left-call', { socketId: target.socketId, userId: target.id });
    io.to(room.id).emit('participants-updated', {
      participants: Array.from(room.participants.values()).map((p) => roomManager.serializeParticipant(p)),
      hostId: room.hostId,
    });

    const sysMsg = roomManager.addMessage(room, {
      type: 'system',
      text: `${target.name} was removed by the host.`,
    });
    io.to(room.id).emit('chat-message', sysMsg);
  });

  socket.on('transfer-host', ({ targetUserId }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room || room.hostId !== activeUserId) return;

    const oldHost = room.participants.get(activeUserId);
    const newHost = room.participants.get(targetUserId);
    if (!oldHost || !newHost) return;

    oldHost.isHost = false;
    newHost.isHost = true;
    room.hostId = newHost.id;
    room.hostName = newHost.name;

    io.to(room.id).emit('participants-updated', {
      participants: Array.from(room.participants.values()).map((p) => roomManager.serializeParticipant(p)),
      hostId: room.hostId,
    });

    const sysMsg = roomManager.addMessage(room, {
      type: 'system',
      text: `${newHost.name} is now the room host.`,
    });
    io.to(room.id).emit('chat-message', sysMsg);
  });

  // --- WebRTC Call & Screen Share Signaling ---

  socket.on('call-join', ({ micOn, camOn }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const participant = room.participants.get(activeUserId);
    if (!participant) return;

    participant.inCall = true;
    participant.micOn = Boolean(micOn);
    participant.camOn = Boolean(camOn);

    // Notify existing call peers (and active screen sharer) so they connect with this new peer
    socket.to(room.id).emit('peer-joined-call', {
      socketId: socket.id,
      userId: participant.id,
      name: participant.name,
      micOn: participant.micOn,
      camOn: participant.camOn,
    });

    io.to(room.id).emit('participants-updated', {
      participants: Array.from(room.participants.values()).map((p) => roomManager.serializeParticipant(p)),
      hostId: room.hostId,
    });
  });

  socket.on('call-leave', () => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const participant = room.participants.get(activeUserId);
    if (!participant) return;

    participant.inCall = false;
    participant.micOn = false;
    participant.camOn = false;

    socket.to(room.id).emit('peer-left-call', {
      socketId: socket.id,
      userId: participant.id,
    });

    io.to(room.id).emit('participants-updated', {
      participants: Array.from(room.participants.values()).map((p) => roomManager.serializeParticipant(p)),
      hostId: room.hostId,
    });
  });

  socket.on('media-status', ({ micOn, camOn }) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const participant = room.participants.get(activeUserId);
    if (!participant) return;

    if (typeof micOn === 'boolean') participant.micOn = micOn;
    if (typeof camOn === 'boolean') participant.camOn = camOn;

    io.to(room.id).emit('participants-updated', {
      participants: Array.from(room.participants.values()).map((p) => roomManager.serializeParticipant(p)),
      hostId: room.hostId,
    });
  });

  socket.on('screen-share-start', (_payload, ack) => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const actor = room.participants.get(activeUserId);
    if (!actor) return;

    if (!actor.isHost && !room.allowGuestScreenShare) {
      return ack?.({ ok: false, error: 'Host has disabled guest screen sharing.' });
    }

    // If someone else is currently sharing, stop them cleanly
    if (room.screenShare.active && room.screenShare.sharerId && room.screenShare.sharerId !== actor.id) {
      const prevSharer = room.participants.get(room.screenShare.sharerId);
      if (prevSharer) {
        prevSharer.isScreenSharing = false;
        io.to(prevSharer.socketId).emit('force-stop-screen-share', {
          reason: `${actor.name} started sharing their screen.`,
        });
      }
    }

    actor.isScreenSharing = true;
    room.screenShare = {
      active: true,
      sharerId: actor.id,
      sharerName: actor.name,
      sharerSocketId: socket.id,
      startedAt: Date.now(),
    };

    io.to(room.id).emit('screen-share-started', {
      screenShare: { ...room.screenShare },
    });
    io.to(room.id).emit('participants-updated', {
      participants: Array.from(room.participants.values()).map((p) => roomManager.serializeParticipant(p)),
      hostId: room.hostId,
    });

    const sysMsg = roomManager.addMessage(room, {
      type: 'system',
      text: `${actor.name} started sharing their screen.`,
    });
    io.to(room.id).emit('chat-message', sysMsg);

    ack?.({ ok: true });
  });

  socket.on('screen-share-stop', () => {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const actor = room.participants.get(activeUserId);
    if (!actor) return;

    if (!room.screenShare.active) return;
    const isSharer = room.screenShare.sharerId === actor.id;
    if (!isSharer && !actor.isHost) return;

    const prevSharerId = room.screenShare.sharerId;
    const prevSharer = prevSharerId ? room.participants.get(prevSharerId) : null;
    if (prevSharer) {
      prevSharer.isScreenSharing = false;
      if (!isSharer) {
        io.to(prevSharer.socketId).emit('force-stop-screen-share', {
          reason: 'The host stopped your screen share.',
        });
      }
    }

    room.screenShare = {
      active: false,
      sharerId: null,
      sharerName: null,
      sharerSocketId: null,
      startedAt: null,
    };

    io.to(room.id).emit('screen-share-stopped', {
      stoppedBy: actor.name,
    });
    io.to(room.id).emit('participants-updated', {
      participants: Array.from(room.participants.values()).map((p) => roomManager.serializeParticipant(p)),
      hostId: room.hostId,
    });

    const sysMsg = roomManager.addMessage(room, {
      type: 'system',
      text: isSharer
        ? `${actor.name} stopped sharing their screen.`
        : `Host ${actor.name} ended the screen share.`,
    });
    io.to(room.id).emit('chat-message', sysMsg);
  });

  // Direct WebRTC signaling relay (supports camera/mic & screen-share streams)
  socket.on('webrtc-offer', ({ targetSocketId, offer, streamMeta }) => {
    if (!targetSocketId || !offer) return;
    io.to(targetSocketId).emit('webrtc-offer', {
      fromSocketId: socket.id,
      fromUserId: activeUserId,
      offer,
      streamMeta: streamMeta || {},
    });
  });

  socket.on('webrtc-answer', ({ targetSocketId, answer, streamMeta }) => {
    if (!targetSocketId || !answer) return;
    io.to(targetSocketId).emit('webrtc-answer', {
      fromSocketId: socket.id,
      fromUserId: activeUserId,
      answer,
      streamMeta: streamMeta || {},
    });
  });

  socket.on('webrtc-ice-candidate', ({ targetSocketId, candidate }) => {
    if (!targetSocketId || !candidate) return;
    io.to(targetSocketId).emit('webrtc-ice-candidate', {
      fromSocketId: socket.id,
      fromUserId: activeUserId,
      candidate,
    });
  });

  function handleDeparture(immediate = false) {
    if (!activeRoomId || !activeUserId) return;
    const room = roomManager.getRoom(activeRoomId);
    if (!room) return;
    const participant = room.participants.get(activeUserId);
    if (!participant || participant.socketId !== socket.id) return;

    const departedRoomId = room.id;
    const departedUserId = activeUserId;
    const departedName = participant.name;

    // Immediately stop active screen share if this user was sharing
    if (room.screenShare.active && room.screenShare.sharerId === departedUserId) {
      participant.isScreenSharing = false;
      room.screenShare = {
        active: false,
        sharerId: null,
        sharerName: null,
        sharerSocketId: null,
        startedAt: null,
      };
      io.to(departedRoomId).emit('screen-share-stopped', { stoppedBy: departedName });
    }

    if (participant.inCall) {
      participant.inCall = false;
      participant.micOn = false;
      participant.camOn = false;
      socket.to(departedRoomId).emit('peer-left-call', {
        socketId: socket.id,
        userId: departedUserId,
      });
    }

    socket.leave(departedRoomId);

    if (immediate) {
      roomManager.cancelDisconnectTimer(departedRoomId, departedUserId);
      room.participants.delete(departedUserId);
      if (participant.isHost) {
        const nextOnline = Array.from(room.participants.values()).find((p) => p.online);
        if (nextOnline) {
          nextOnline.isHost = true;
          room.hostId = nextOnline.id;
          room.hostName = nextOnline.name;
          const hostMsg = roomManager.addMessage(room, {
            type: 'system',
            text: `${nextOnline.name} is now the room host.`,
          });
          io.to(departedRoomId).emit('chat-message', hostMsg);
        }
      }
      const sysMsg = roomManager.addMessage(room, {
        type: 'system',
        text: `${departedName} left the watch party.`,
      });
      io.to(departedRoomId).emit('chat-message', sysMsg);
      io.to(departedRoomId).emit('participants-updated', {
        participants: Array.from(room.participants.values()).map((p) => roomManager.serializeParticipant(p)),
        hostId: room.hostId,
      });
    } else {
      participant.online = false;
      io.to(departedRoomId).emit('participants-updated', {
        participants: Array.from(room.participants.values()).map((p) => roomManager.serializeParticipant(p)),
        hostId: room.hostId,
      });

      roomManager.scheduleDisconnectCleanup(departedRoomId, departedUserId, (removed, newHost) => {
        const currentRoom = roomManager.getRoom(departedRoomId);
        if (!currentRoom) return;
        const leaveMsg = roomManager.addMessage(currentRoom, {
          type: 'system',
          text: `${removed.name} disconnected.`,
        });
        io.to(departedRoomId).emit('chat-message', leaveMsg);
        if (newHost) {
          const hostMsg = roomManager.addMessage(currentRoom, {
            type: 'system',
            text: `${newHost.name} is now the room host.`,
          });
          io.to(departedRoomId).emit('chat-message', hostMsg);
        }
        io.to(departedRoomId).emit('participants-updated', {
          participants: Array.from(currentRoom.participants.values()).map((p) =>
            roomManager.serializeParticipant(p)
          ),
          hostId: currentRoom.hostId,
        });
      });
    }

    activeRoomId = null;
    activeUserId = null;
  }

  socket.on('leave-room', () => handleDeparture(true));
  socket.on('disconnect', () => handleDeparture(false));
});

server.listen(PORT, () => {
  console.log(`ArenaSync Watch Party server running on http://localhost:${PORT}`);
});

export default app;
