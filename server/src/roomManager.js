import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(__dirname, '../data');
const ROOMS_FILE = path.join(DATA_DIR, 'rooms.json');

const ROOM_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const AVATAR_COLORS = [
  '#10b981',
  '#3b82f6',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
  '#f97316',
  '#14b8a6',
];

function generateRoomCode() {
  let code = '';
  const bytes = crypto.randomBytes(8);
  for (let i = 0; i < 8; i++) {
    code += ROOM_CHARSET[bytes[i] % ROOM_CHARSET.length];
  }
  return `${code.slice(0, 4)}-${code.slice(4, 8)}`;
}

export function pickAvatarColor(seed = '') {
  if (!seed) {
    return AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  }
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export class RoomManager {
  constructor() {
    this.rooms = new Map();
    this.disconnectTimers = new Map();
    this.saveTimer = null;
    this.loadFromDisk();
  }

  loadFromDisk() {
    try {
      if (!fs.existsSync(ROOMS_FILE)) return;
      const raw = fs.readFileSync(ROOMS_FILE, 'utf8');
      if (!raw) return;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) return;

      for (const item of list) {
        if (!item?.id) continue;
        const room = {
          ...item,
          participants: new Map(),
          kickedUsers: new Set(Array.isArray(item.kickedUsers) ? item.kickedUsers : []),
          invitedEmails: new Set(Array.isArray(item.invitedEmails) ? item.invitedEmails : []),
          memberIds: new Set(Array.isArray(item.memberIds) ? item.memberIds : []),
          musicBotState: item.musicBotState || {
            currentTrack: null,
            queue: [],
            currentIndex: -1,
            isPlaying: false,
            position: 0,
            loadedBy: '',
            updatedAt: Date.now(),
          },
          screenShare: {
            active: false,
            sharerId: null,
            sharerName: null,
            sharerSocketId: null,
            startedAt: null,
          },
          messages: Array.isArray(item.messages) ? item.messages.slice(-150) : [],
        };
        this.rooms.set(room.id, room);
      }
    } catch {
      // Ignore corrupt/empty disk state
    }
  }

  scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveToDisk();
    }, 300);
  }

  saveToDisk() {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const serializable = Array.from(this.rooms.values()).map((room) => ({
        id: room.id,
        name: room.name,
        privacy: room.privacy,
        passcode: room.passcode,
        hostId: room.hostId,
        hostName: room.hostName,
        createdAt: room.createdAt,
        lastActivityAt: room.lastActivityAt,
        allowGuestPlayback: room.allowGuestPlayback,
        allowGuestScreenShare: room.allowGuestScreenShare,
        allowAddedMembersAsHost: room.allowAddedMembersAsHost,
        invitedEmails: Array.from(room.invitedEmails),
        memberIds: Array.from(room.memberIds),
        kickedUsers: Array.from(room.kickedUsers),
        mediaState: room.mediaState,
        spotifyState: room.spotifyState,
        musicBotState: room.musicBotState,
        messages: room.messages.slice(-150),
      }));
      fs.writeFileSync(ROOMS_FILE, JSON.stringify(serializable, null, 2), 'utf8');
    } catch {
      // Ignore disk write failures on read-only filesystems
    }
  }

  normalizeRoomId(rawId) {
    return (rawId || '').trim().toUpperCase();
  }

  createRoom({
    name,
    privacy = 'private',
    passcode = '',
    hostId,
    hostName,
    invitedEmails = [],
    allowAddedMembersAsHost = true,
  }) {
    let id = generateRoomCode();
    while (this.rooms.has(id)) {
      id = generateRoomCode();
    }

    const cleanName = (name || '').trim() || 'Matchday Room';
    const cleanPasscode = (passcode || '').trim();
    const cleanEmails = new Set(
      (Array.isArray(invitedEmails) ? invitedEmails : [])
        .map((e) => String(e || '').trim().toLowerCase())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
    );
    const normalizedPrivacy =
      privacy === 'public' ? 'public' : privacy === 'invited' ? 'invited' : 'private';
    const now = Date.now();

    const room = {
      id,
      name: cleanName.slice(0, 60),
      privacy: normalizedPrivacy,
      passcode: cleanPasscode || null,
      hostId,
      hostName: (hostName || 'Host').trim().slice(0, 32),
      createdAt: now,
      lastActivityAt: now,
      allowGuestPlayback: false,
      allowGuestScreenShare: true,
      allowAddedMembersAsHost: Boolean(allowAddedMembersAsHost),
      invitedEmails: cleanEmails,
      memberIds: new Set(hostId ? [hostId] : []),
      participants: new Map(),
      kickedUsers: new Set(),
      mediaState: {
        url: '',
        embedUrl: '',
        sourceType: 'none',
        videoId: '',
        twitchKind: '',
        hostname: '',
        title: '',
        reason: '',
        isPlaying: false,
        currentTime: 0,
        playbackRate: 1,
        updatedAt: now,
      },
      screenShare: {
        active: false,
        sharerId: null,
        sharerName: null,
        sharerSocketId: null,
        startedAt: null,
      },
      spotifyState: {
        url: '',
        embedUrl: '',
        kind: '',
        spotifyId: '',
        loadedBy: '',
        isPlaying: false,
        position: 0,
        updatedAt: now,
      },
      musicBotState: {
        currentTrack: null,
        queue: [],
        currentIndex: -1,
        isPlaying: false,
        position: 0,
        loadedBy: '',
        updatedAt: now,
      },
      musicAudioShare: {
        active: false,
        sharerId: null,
        sharerName: null,
        sharerSocketId: null,
      },
      messages: [
        {
          id: crypto.randomUUID(),
          type: 'system',
          text: `Room "${cleanName.slice(0, 60)}" created. This room stays open like a server—share the link anytime!`,
          timestamp: now,
        },
      ],
    };

    this.rooms.set(id, room);
    this.scheduleSave();
    return room;
  }

  getRoom(rawId) {
    return this.rooms.get(this.normalizeRoomId(rawId)) || null;
  }

  restoreRoom(item) {
    const id = this.normalizeRoomId(item?.id);
    if (!id) return null;
    if (this.rooms.has(id)) {
      const existing = this.rooms.get(id);
      if (Array.isArray(item.invitedEmails)) {
        for (const em of item.invitedEmails) {
          const clean = String(em || '').trim().toLowerCase();
          if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
            existing.invitedEmails.add(clean);
          }
        }
      }
      if (item.hostId) existing.memberIds.add(item.hostId);
      this.scheduleSave();
      return existing;
    }

    const now = Date.now();
    const cleanName = (item.name || '').trim() || 'Matchday Room';
    const cleanEmails = new Set(
      (Array.isArray(item.invitedEmails) ? item.invitedEmails : [])
        .map((e) => String(e || '').trim().toLowerCase())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
    );
    const normalizedPrivacy =
      item.privacy === 'public' ? 'public' : item.privacy === 'invited' ? 'invited' : 'private';

    const room = {
      id,
      name: cleanName.slice(0, 60),
      privacy: normalizedPrivacy,
      passcode: null,
      hostId: item.hostId || '',
      hostName: (item.hostName || 'Host').trim().slice(0, 32),
      createdAt: Number(item.createdAt) || now,
      lastActivityAt: now,
      allowGuestPlayback: false,
      allowGuestScreenShare: true,
      allowAddedMembersAsHost: item.allowAddedMembersAsHost !== false,
      invitedEmails: cleanEmails,
      memberIds: new Set(item.hostId ? [item.hostId] : []),
      participants: new Map(),
      kickedUsers: new Set(),
      mediaState: {
        url: '',
        embedUrl: '',
        sourceType: 'none',
        videoId: '',
        twitchKind: '',
        hostname: '',
        title: '',
        reason: '',
        isPlaying: false,
        currentTime: 0,
        playbackRate: 1,
        updatedAt: now,
      },
      screenShare: {
        active: false,
        sharerId: null,
        sharerName: null,
        sharerSocketId: null,
        startedAt: null,
      },
      spotifyState: {
        url: '',
        embedUrl: '',
        kind: '',
        spotifyId: '',
        loadedBy: '',
        isPlaying: false,
        position: 0,
        updatedAt: now,
      },
      musicBotState: {
        currentTrack: null,
        queue: [],
        currentIndex: -1,
        isPlaying: false,
        position: 0,
        loadedBy: '',
        updatedAt: now,
      },
      musicAudioShare: {
        active: false,
        sharerId: null,
        sharerName: null,
        sharerSocketId: null,
      },
      messages: [
        {
          id: crypto.randomUUID(),
          type: 'system',
          text: `Server "${cleanName.slice(0, 60)}" restored and ready.`,
          timestamp: now,
        },
      ],
    };

    this.rooms.set(id, room);
    this.scheduleSave();
    return room;
  }

  deleteRoom(rawId) {
    const id = this.normalizeRoomId(rawId);
    const deleted = this.rooms.delete(id);
    if (deleted) this.scheduleSave();
    return deleted;
  }

  getComputedTime(mediaState) {
    if (!mediaState || mediaState.sourceType === 'none' || mediaState.sourceType === 'blocked') {
      return 0;
    }
    if (!mediaState.isPlaying) {
      return mediaState.currentTime || 0;
    }
    const elapsedSec = Math.max(0, (Date.now() - mediaState.updatedAt) / 1000);
    return (mediaState.currentTime || 0) + elapsedSec * (mediaState.playbackRate || 1);
  }

  serializeParticipant(p) {
    return {
      id: p.id,
      socketId: p.socketId,
      name: p.name,
      avatarColor: p.avatarColor,
      avatarUrl: p.avatarUrl || '',
      customStatus: p.customStatus || '',
      presence: p.presence || 'online',
      isHost: p.isHost,
      micOn: p.micOn,
      camOn: p.camOn,
      inCall: p.inCall,
      isScreenSharing: p.isScreenSharing,
      online: p.online,
      joinedAt: p.joinedAt,
    };
  }

  serializeRoomSummary(room) {
    const participants = Array.from(room.participants.values());
    const onlineParticipants = participants.filter((p) => p.online);
    return {
      id: room.id,
      name: room.name,
      privacy: room.privacy,
      hasPasscode: Boolean(room.passcode),
      requiresEmailInvite: false,
      allowAddedMembersAsHost: room.allowAddedMembersAsHost,
      invitedCount: room.invitedEmails.size,
      hostId: room.hostId,
      hostName: room.hostName,
      participantCount: onlineParticipants.length,
      participantsPreview: onlineParticipants.slice(0, 6).map((p) => ({
        id: p.id,
        name: p.name,
        avatarColor: p.avatarColor,
        isHost: p.isHost,
      })),
      hasVideo: room.mediaState.sourceType !== 'none' && room.mediaState.sourceType !== 'blocked',
      videoTitle: room.mediaState.title || '',
      activeScreenShare: room.screenShare.active,
      createdAt: room.createdAt,
    };
  }

  serializeFullRoomState(room) {
    const now = Date.now();
    return {
      id: room.id,
      name: room.name,
      privacy: room.privacy,
      hasPasscode: Boolean(room.passcode),
      hostId: room.hostId,
      allowGuestPlayback: room.allowGuestPlayback,
      allowGuestScreenShare: room.allowGuestScreenShare,
      allowAddedMembersAsHost: room.allowAddedMembersAsHost,
      invitedEmails: Array.from(room.invitedEmails),
      participants: Array.from(room.participants.values()).map((p) => this.serializeParticipant(p)),
      mediaState: {
        ...room.mediaState,
        computedTime: this.getComputedTime(room.mediaState),
      },
      screenShare: { ...room.screenShare },
      spotifyState: { ...room.spotifyState },
      musicBotState: {
        ...(room.musicBotState || {
          currentTrack: null,
          queue: [],
          currentIndex: -1,
          isPlaying: false,
          position: 0,
          loadedBy: '',
          updatedAt: now,
        }),
      },
      musicAudioShare: { ...room.musicAudioShare },
      messages: room.messages.slice(-150),
      serverTime: now,
    };
  }

  listPublicRooms() {
    const list = [];
    for (const room of this.rooms.values()) {
      if (room.privacy === 'public') {
        list.push(this.serializeRoomSummary(room));
      }
    }
    return list.sort((a, b) => b.participantCount - a.participantCount || b.createdAt - a.createdAt);
  }

  listRoomsForUser({ userId = '', email = '' }) {
    const cleanEmail = email.trim().toLowerCase();
    const list = [];
    for (const room of this.rooms.values()) {
      const isCreator = Boolean(userId && room.hostId === userId);
      const isMember = Boolean(userId && room.memberIds?.has(userId));
      const isInvited = Boolean(cleanEmail && room.invitedEmails.has(cleanEmail));
      if (isCreator || isMember || isInvited) {
        list.push(this.serializeRoomSummary(room));
      }
    }
    return list.sort((a, b) => b.participantCount - a.participantCount || b.createdAt - a.createdAt);
  }

  addMessage(room, msg) {
    const entry = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      ...msg,
    };
    room.messages.push(entry);
    if (room.messages.length > 200) {
      room.messages = room.messages.slice(-200);
    }
    room.lastActivityAt = Date.now();
    this.scheduleSave();
    return entry;
  }

  cancelDisconnectTimer(roomId, userId) {
    const key = `${roomId}:${userId}`;
    const timer = this.disconnectTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.disconnectTimers.delete(key);
    }
  }

  scheduleDisconnectCleanup(roomId, userId, onRemoved) {
    const key = `${roomId}:${userId}`;
    this.cancelDisconnectTimer(roomId, userId);
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(key);
      const room = this.getRoom(roomId);
      if (!room) return;
      const participant = room.participants.get(userId);
      if (participant && !participant.online) {
        room.participants.delete(userId);
        // Reassign active session host if original host left and someone else is online
        if (participant.isHost) {
          const nextOnline = Array.from(room.participants.values()).find((p) => p.online);
          if (nextOnline) {
            nextOnline.isHost = true;
            room.hostId = nextOnline.id;
            room.hostName = nextOnline.name;
            onRemoved(participant, nextOnline);
            return;
          }
        }
        onRemoved(participant, null);
      }
    }, 30000);
    this.disconnectTimers.set(key, timer);
  }
}
