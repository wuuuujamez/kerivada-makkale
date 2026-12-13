import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import {
  ArrowLeft,
  Check,
  Copy,
  Globe,
  Link2,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  Minimize2,
  MonitorUp,
  Music,
  Radio,
  Tv,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ChatMessage,
  LiveReaction,
  LocalAudioPref,
  MediaState,
  MusicAudioShareState,
  MusicBotState,
  MusicBotTrack,
  Participant,
  RoomState,
  RoomSummary,
  ScreenShareState,
  UserProfile,
} from '../types/watchParty';
import {
  AVATAR_PALETTE,
  getOrCreateUserId,
  getRecentRooms,
  getSavedAvatarColor,
  getSavedDisplayName,
  getSavedEmail,
  getSavedUserProfile,
  saveAvatarColor,
  saveDisplayName,
  saveEmail,
  saveRecentRoom,
} from '../utils/identity';
import { copyTextReliable } from '../utils/clipboard';
import { useWebRTC } from '../hooks/useWebRTC';
import VideoPlayerStage from '../components/VideoPlayerStage';
import CallDock, { VideoTilesGrid } from '../components/CallDock';
import ChatSidebar from '../components/ChatSidebar';
import ParticipantsPanel from '../components/ParticipantsPanel';
import MusicBotSpace from '../components/MusicBotSpace';
import SendEmailModal from '../components/SendEmailModal';
import ServerRail from '../components/ServerRail';
import CreateRoomModal from '../components/CreateRoomModal';
import JoinRoomModal from '../components/JoinRoomModal';
import UserDock from '../components/UserDock';
import Avatar from '../components/Avatar';
import ProfileModal from '../components/ProfileModal';

interface LocationState {
  displayName?: string;
  email?: string;
  avatarColor?: string;
  passcode?: string;
  justCreated?: boolean;
}

const DEFAULT_MEDIA: MediaState = {
  url: '',
  embedUrl: '',
  sourceType: 'none',
  isPlaying: false,
  currentTime: 0,
  playbackRate: 1,
  updatedAt: Date.now(),
};

const DEFAULT_SCREEN_SHARE: ScreenShareState = {
  active: false,
  sharerId: null,
  sharerName: null,
  sharerSocketId: null,
  startedAt: null,
};

const DEFAULT_MUSIC_BOT: MusicBotState = {
  currentTrack: null,
  queue: [],
  currentIndex: -1,
  isPlaying: false,
  position: 0,
  loadedBy: '',
  updatedAt: 0,
};

const DEFAULT_MUSIC_SHARE: MusicAudioShareState = {
  active: false,
  sharerId: null,
  sharerName: null,
  sharerSocketId: null,
};

interface WatchPartyRoomProps {
  roomIdOverride?: string;
  onMinimize?: (roomName?: string) => void;
  onRoomNameChange?: (name: string) => void;
  onLeave?: () => void;
}

export default function WatchPartyRoom({
  roomIdOverride,
  onMinimize,
  onRoomNameChange,
  onLeave,
}: WatchPartyRoomProps = {}) {
  const { roomId: paramRoomId = '' } = useParams<{ roomId: string }>();
  const roomId = roomIdOverride || paramRoomId;
  const navigate = useNavigate();
  const location = useLocation();
  const navState = (location.state as LocationState) || {};

  const selfUserId = useMemo(() => getOrCreateUserId(), []);

  // Identity / Join Gate State (if user opened an invite link directly)
  const [entered, setEntered] = useState(Boolean(navState.displayName || getSavedDisplayName()));
  const [displayName, setDisplayName] = useState(navState.displayName || getSavedDisplayName() || '');
  const [email, setEmail] = useState(navState.email || getSavedEmail() || '');
  const [avatarColor, setAvatarColor] = useState(navState.avatarColor || getSavedAvatarColor());
  const [passcode, setPasscode] = useState(navState.passcode || '');
  const [roomPreview, setRoomPreview] = useState<RoomSummary | null>(null);
  const [lookupError, setLookupError] = useState('');
  const [joinError, setJoinError] = useState('');
  const [kickedReason, setKickedReason] = useState('');

  // Live Room State
  const [socket, setSocket] = useState<Socket | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [roomMeta, setRoomMeta] = useState<Pick<
    RoomState,
    | 'id'
    | 'name'
    | 'privacy'
    | 'hasPasscode'
    | 'hostId'
    | 'allowGuestPlayback'
    | 'allowGuestScreenShare'
    | 'allowAddedMembersAsHost'
    | 'invitedEmails'
  > | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [mediaState, setMediaState] = useState<MediaState>(DEFAULT_MEDIA);
  const [screenShare, setScreenShare] = useState<ScreenShareState>(DEFAULT_SCREEN_SHARE);
  const [musicBotState, setMusicBotState] = useState<MusicBotState>(DEFAULT_MUSIC_BOT);
  const [musicAudioShare, setMusicAudioShare] = useState<MusicAudioShareState>(DEFAULT_MUSIC_SHARE);
  const [musicBotOpen, setMusicBotOpen] = useState(false);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [createServerOpen, setCreateServerOpen] = useState(false);
  const [joinServerOpen, setJoinServerOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile>(() => getSavedUserProfile());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [liveReactions, setLiveReactions] = useState<LiveReaction[]>([]);
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState(0);

  // UI State
  const [panelMode, setPanelMode] = useState<'closed' | 'chat' | 'participants'>('closed');
  const [streamStageOpen, setStreamStageOpen] = useState(false);
  const autoJoinedCallRef = useRef(false);
  const [unreadChat, setUnreadChat] = useState(0);
  const [localAudioPrefs, setLocalAudioPrefs] = useState<Record<string, LocalAudioPref>>({});
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const panelModeRef = useRef(panelMode);
  panelModeRef.current = panelMode;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3500);
  }, []);

  // Verify room exists when landing directly on /room/:roomId
  useEffect(() => {
    let active = true;
    async function checkRoom() {
      try {
        let res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`);
        if (res.status === 404) {
          const cached = getRecentRooms().find((r) => r.id.toUpperCase() === roomId.toUpperCase());
          if (cached) {
            await fetch('/api/rooms/restore', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ rooms: [cached], userId: selfUserId }),
            }).catch(() => { });
            res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`);
          }
        }
        const data = await res.json();
        if (!active) return;
        if (!res.ok) {
          setLookupError(data.error || 'Watch party room not found.');
        } else {
          setRoomPreview(data.room);
          if (
            ((data.room.hasPasscode && !navState.passcode) ||
              (data.room.requiresEmailInvite && !email.trim())) &&
            !navState.justCreated
          ) {
            setEntered(false);
          }
        }
      } catch {
        if (active) setLookupError('Could not connect to server.');
      }
    }
    checkRoom();
    return () => {
      active = false;
    };
  }, [roomId, navState.passcode, navState.justCreated]);

  // Connect Socket.IO once user has displayName and confirmed entry
  useEffect(() => {
    if (!entered || !displayName.trim() || lookupError || kickedReason) return;

    const s = io({
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
      timeout: 30000,
    });
    setSocket(s);

    function joinNow() {
      s.emit(
        'join-room',
        {
          roomId,
          userId: selfUserId,
          name: displayName.trim(),
          email: email.trim(),
          avatarColor,
          avatarUrl: userProfile.avatarUrl,
          customStatus: userProfile.customStatus,
          presence: userProfile.presence,
          passcode,
        },
        (ack: {
          ok: boolean;
          error?: string;
          requiresPasscode?: boolean;
          requiresEmailInvite?: boolean;
          roomState?: RoomState;
        }) => {
          if (!ack?.ok || !ack.roomState) {
            if (ack?.requiresPasscode || ack?.requiresEmailInvite) {
              setEntered(false);
            }
            setJoinError(ack?.error || 'Unable to join room.');
            return;
          }

          setJoinError('');
          const rs = ack.roomState;
          setServerClockOffsetMs(rs.serverTime - Date.now());
          setRoomMeta({
            id: rs.id,
            name: rs.name,
            privacy: rs.privacy,
            hasPasscode: rs.hasPasscode,
            hostId: rs.hostId,
            allowGuestPlayback: rs.allowGuestPlayback,
            allowGuestScreenShare: rs.allowGuestScreenShare,
            allowAddedMembersAsHost: rs.allowAddedMembersAsHost,
            invitedEmails: rs.invitedEmails || [],
          });
          onRoomNameChange?.(rs.name);
          setParticipants(rs.participants);
          setMediaState(rs.mediaState);
          setScreenShare(rs.screenShare);
          if (rs.musicBotState) {
            setMusicBotState(rs.musicBotState);
            if (rs.musicBotState.currentTrack) setMusicBotOpen(true);
          }
          if (rs.musicAudioShare) {
            setMusicAudioShare(rs.musicAudioShare);
          }
          setMessages(rs.messages);

          saveRecentRoom({
            id: rs.id,
            name: rs.name,
            joinedAt: Date.now(),
            role: rs.hostId === selfUserId ? 'host' : 'guest',
            privacy: rs.privacy,
            hostId: rs.hostId,
            invitedEmails: rs.invitedEmails || [],
            allowAddedMembersAsHost: rs.allowAddedMembersAsHost,
          });
        }
      );
    }

    s.on('connect', () => {
      setSocketConnected(true);
      joinNow();
    });

    s.on('disconnect', () => {
      setSocketConnected(false);
    });

    s.on('participants-updated', ({ participants: list, hostId }: { participants: Participant[]; hostId: string }) => {
      setParticipants(list);
      setRoomMeta((prev) => (prev ? { ...prev, hostId } : prev));
    });

    s.on('chat-message', (msg: ChatMessage) => {
      setMessages((prev) => [...prev.slice(-199), msg]);
      if (panelModeRef.current !== 'chat' && msg.type === 'user') {
        setUnreadChat((c) => c + 1);
      }
    });

    s.on('live-reaction', (reaction: LiveReaction) => {
      setLiveReactions((prev) => [...prev.slice(-14), reaction]);
      setTimeout(() => {
        setLiveReactions((prev) => prev.filter((r) => r.id !== reaction.id));
      }, 2400);
    });

    s.on('media-updated', ({ mediaState: nextMedia, serverTime }: { mediaState: MediaState; serverTime: number }) => {
      setServerClockOffsetMs(serverTime - Date.now());
      setMediaState(nextMedia);
    });

    s.on('playback-synced', ({ mediaState: nextMedia, serverTime }: { mediaState: MediaState; serverTime: number }) => {
      setServerClockOffsetMs(serverTime - Date.now());
      setMediaState(nextMedia);
    });

    s.on('screen-share-started', ({ screenShare: next }: { screenShare: ScreenShareState }) => {
      setScreenShare(next);
      showToast(`${next.sharerName} started screen sharing.`);
    });

    s.on('screen-share-stopped', ({ stoppedBy }: { stoppedBy?: string }) => {
      setScreenShare(DEFAULT_SCREEN_SHARE);
      if (stoppedBy) {
        showToast(`Screen sharing ended (${stoppedBy}).`);
      }
    });

    s.on('music-bot-updated', ({ musicBotState: next }: { musicBotState: MusicBotState }) => {
      setMusicBotState(next);
      if (next.currentTrack) {
        setMusicBotOpen(true);
      }
    });

    s.on('music-bot-playback-synced', ({ musicBotState: next }: { musicBotState: MusicBotState }) => {
      setMusicBotState(next);
    });

    s.on('music-audio-started', ({ musicAudioShare: next }: { musicAudioShare: MusicAudioShareState }) => {
      setMusicAudioShare(next);
      setMusicBotOpen(true);
      showToast(`${next.sharerName} is broadcasting music audio.`);
    });

    s.on('music-audio-stopped', () => {
      setMusicAudioShare(DEFAULT_MUSIC_SHARE);
    });

    s.on(
      'room-settings-updated',
      (settings: {
        name?: string;
        privacy: 'private' | 'public' | 'invited';
        allowGuestPlayback: boolean;
        allowGuestScreenShare: boolean;
        allowAddedMembersAsHost?: boolean;
        invitedEmails?: string[];
      }) => {
        setRoomMeta((prev) => (prev ? { ...prev, ...settings } : prev));
        if (settings.name) onRoomNameChange?.(settings.name);
        showToast('Room settings updated.');
      }
    );

    s.on('kicked', ({ reason }: { reason: string }) => {
      setKickedReason(reason || 'You were removed from this watch party.');
      s.disconnect();
    });

    return () => {
      s.emit('leave-room');
      s.disconnect();
      setSocket(null);
      setSocketConnected(false);
    };
  }, [entered, roomId, selfUserId, lookupError, kickedReason]);

  const selfParticipant = participants.find((p) => p.id === selfUserId);
  const isHost = Boolean(selfParticipant?.isHost || roomMeta?.hostId === selfUserId);
  const canControlPlayback = Boolean(isHost || roomMeta?.allowGuestPlayback);
  const canShareScreen = Boolean(isHost || roomMeta?.allowGuestScreenShare);

  const webrtc = useWebRTC({
    socket,
    roomId: roomMeta?.id || roomId,
    selfUserId,
    participants,
    screenShare,
    musicAudioActive: musicAudioShare.active,
    onSystemToast: showToast,
  });

  // Automatically join call on room entry with mic and camera OFF by default
  useEffect(() => {
    if (entered && socketConnected && !lookupError && !kickedReason && !autoJoinedCallRef.current) {
      autoJoinedCallRef.current = true;
      webrtc.joinCall({ startMuted: true });
    }
  }, [entered, socketConnected, lookupError, kickedReason, webrtc.joinCall]);

  function handleEnterFromGate(e: React.FormEvent) {
    e.preventDefault();
    if (!displayName.trim()) {
      setJoinError('Please enter your display name.');
      return;
    }
    saveDisplayName(displayName.trim());
    if (email.trim()) saveEmail(email.trim());
    saveAvatarColor(avatarColor);
    setJoinError('');
    setEntered(true);
  }

  async function handleAddInvitedEmails(emails: string) {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomMeta?.id || roomId)}/invite-emails`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emails }),
      });
      if (res.ok) {
        showToast('Added friend email(s) to room.');
      }
    } catch {
      showToast('Could not add email(s).');
    }
  }

  async function handleLoadUrl(url: string) {
    if (!socket) return;
    await new Promise<void>((resolve) => {
      socket.emit('set-media', { url }, (ack: { ok: boolean; error?: string }) => {
        if (!ack?.ok && ack?.error) {
          showToast(ack.error);
        }
        resolve();
      });
    });
  }

  async function handlePlayMusicTracks(
    tracks: MusicBotTrack[],
    replaceQueue = true
  ): Promise<{ ok: boolean; error?: string }> {
    if (!socket) return { ok: false, error: 'Not connected to room.' };
    return new Promise((resolve) => {
      socket.emit('music-bot-play', { tracks, replaceQueue }, (ack: { ok: boolean; error?: string }) => {
        resolve(ack || { ok: false, error: 'Unable to start Music Bot.' });
      });
    });
  }

  async function handleQueueAddMusic(tracks: MusicBotTrack[]): Promise<{ ok: boolean; error?: string }> {
    if (!socket) return { ok: false, error: 'Not connected to room.' };
    return new Promise((resolve) => {
      socket.emit('music-bot-queue-add', { tracks }, (ack: { ok: boolean; error?: string }) => {
        resolve(ack || { ok: false, error: 'Unable to add track to queue.' });
      });
    });
  }

  function handlePlaybackControl(payload: {
    action: 'play' | 'pause' | 'seek' | 'sync-heartbeat';
    currentTime: number;
    isPlaying?: boolean;
  }) {
    socket?.emit('playback-control', payload);
  }

  function handleRequestSync() {
    socket?.emit('request-sync');
    showToast('Resynchronized with host playback.');
  }

  async function handleCopyCode() {
    const code = roomMeta?.id || roomId;
    const ok = await copyTextReliable(code);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } else {
      showToast(`Room code: ${code}`);
    }
  }

  async function handleCopyInviteLink() {
    const code = roomMeta?.id || roomId;
    const link = `${window.location.origin}/room/${code}`;
    const ok = await copyTextReliable(link);
    if (ok) {
      setCopiedLink(true);
      showToast('Invitation link copied to clipboard!');
      setTimeout(() => setCopiedLink(false), 1800);
    } else {
      showToast(`Invite link: ${link}`);
    }
  }

  function handleToggleLocalMute(targetUserId: string) {
    setLocalAudioPrefs((prev) => {
      const cur = prev[targetUserId] ?? { muted: false, volume: 1 };
      return {
        ...prev,
        [targetUserId]: { ...cur, muted: !cur.muted },
      };
    });
  }

  function handleChangeLocalVolume(targetUserId: string, volume: number) {
    const clamped = Math.max(0, Math.min(1, volume));
    setLocalAudioPrefs((prev) => {
      const cur = prev[targetUserId] ?? { muted: false, volume: 1 };
      return {
        ...prev,
        [targetUserId]: {
          volume: clamped,
          muted: clamped === 0 ? true : cur.muted && clamped > 0 ? false : cur.muted,
        },
      };
    });
  }

  function handleLeaveRoom() {
    autoJoinedCallRef.current = false;
    webrtc.leaveCall();
    socket?.emit('leave-room');
    if (onLeave) {
      onLeave();
    } else {
      navigate('/');
    }
  }

  function handleMinimizeRoom() {
    if (onMinimize) {
      onMinimize(roomMeta?.name || roomId);
    } else {
      navigate('/');
    }
  }

  // Error / Kicked / Not Found screen
  if (lookupError || kickedReason) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#070b12] px-4 text-center">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0d1422] p-8 shadow-2xl">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-400">
            <WifiOff className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-white">
            {kickedReason ? 'Removed from Watch Party' : 'Room Unavailable'}
          </h1>
          <p className="mt-2 text-sm text-slate-400">{kickedReason || lookupError}</p>
          <button
            onClick={() => navigate('/')}
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  // Direct Invite Link Entry Gate (asks for Display Name / Passcode)
  if (!entered) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#070b12] px-4">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0d1422] p-6 shadow-2xl">
          <div className="flex items-center gap-3 border-b border-white/10 pb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Tv className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">
                {roomPreview?.name || `Join Room ${roomId.toUpperCase()}`}
              </h1>
              <p className="text-xs text-slate-400">
                {roomPreview
                  ? `Hosted by ${roomPreview.hostName} • ${roomPreview.participantCount} online`
                  : 'Enter your display name to join friends'}
              </p>
            </div>
          </div>

          <form onSubmit={handleEnterFromGate} className="mt-5 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Display Name
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={32}
                placeholder="Enter your name..."
                className="w-full rounded-xl border border-white/10 bg-[#070b12] px-4 py-2.5 text-sm text-white outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Avatar Color
              </label>
              <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#070b12] p-2.5">
                {AVATAR_PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAvatarColor(c)}
                    className={`h-6 w-6 rounded-full ${avatarColor === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#070b12]' : 'opacity-75'
                      }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Your Email {roomPreview?.requiresEmailInvite ? '(Required)' : '(Optional)'}
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@gmail.com"
                className="w-full rounded-xl border border-white/10 bg-[#070b12] px-4 py-2.5 text-sm text-white outline-none focus:border-emerald-500"
              />
            </div>

            {roomPreview?.hasPasscode && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Room Passcode
                </label>
                <input
                  type="password"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter passcode..."
                  className="w-full rounded-xl border border-white/10 bg-[#070b12] px-4 py-2.5 text-sm text-white outline-none focus:border-emerald-500"
                />
              </div>
            )}

            {joinError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300">
                {joinError}
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="rounded-xl border border-white/10 px-4 py-2.5 text-xs font-medium text-slate-300 hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Join Watch Party
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const onlineCount = participants.filter((p) => p.online).length;
  const hasActiveStreamOrShare = screenShare.active || mediaState.sourceType !== 'none';
  const showStreamStage = hasActiveStreamOrShare || streamStageOpen;

  return (
    <div className="flex min-h-screen bg-[#313338] text-[#f2f3f5] lg:h-screen lg:overflow-hidden">
      <div className="hidden sm:flex">
        <ServerRail
          activeRoomId={roomMeta?.id || roomId}
          onOpenCreate={() => setCreateServerOpen(true)}
          onOpenJoin={() => setJoinServerOpen(true)}
          onHomeClick={handleMinimizeRoom}
        />
      </div>

      <div className="flex min-w-0 flex-1 flex-col lg:h-screen lg:overflow-hidden">
        {/* Top Room Header */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-black/30 bg-[#2b2d31] px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={handleMinimizeRoom}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-300 transition hover:bg-[#5865f2] hover:text-white"
              title="Minimize Server to Home (stay connected)"
            >
              <Minimize2 className="h-4 w-4" />
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-bold text-white sm:text-base">
                  {roomMeta?.name || 'Loading Watch Party...'}
                </h1>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-300">
                  <Radio className="h-2.5 w-2.5 animate-pulse" />
                  Live
                </span>
                {roomMeta && (
                  <span className="hidden items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300 sm:inline-flex">
                    {roomMeta.privacy === 'private' ? <Lock className="h-2.5 w-2.5" /> : <Globe className="h-2.5 w-2.5" />}
                    {roomMeta.privacy === 'private' ? 'Private' : 'Open'}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span>
                  {onlineCount} {onlineCount === 1 ? 'participant' : 'participants'}
                </span>
                <span>•</span>
                <span className={socketConnected ? 'text-emerald-400' : 'text-amber-400'}>
                  {socketConnected ? 'Connected' : 'Reconnecting...'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyCode}
              className="font-mono-code inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#070b12] px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-emerald-500/40"
              title="Copy Room Code"
            >
              {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5 text-slate-400" />}
              {roomMeta?.id || roomId}
            </button>

            <button
              type="button"
              onClick={handleCopyInviteLink}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30 transition hover:bg-emerald-500 hover:text-slate-950"
            >
              {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
              {copiedLink ? 'Copied!' : 'Copy Invite Link'}
            </button>

            <button
              type="button"
              onClick={() => setEmailModalOpen(true)}
              title="Send email invite or streaming notification"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-emerald-500/40 hover:text-emerald-300"
            >
              <Mail className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Email</span>
            </button>

            <button
              type="button"
              onClick={() => setMusicBotOpen((o) => !o)}
              title={musicBotOpen ? 'Minimize Music Bot' : 'Open Music Bot'}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${musicBotOpen
                ? 'bg-[#1DB954] text-slate-950 shadow-lg shadow-[#1DB954]/20'
                : musicBotState.currentTrack
                  ? 'border border-[#1DB954]/40 bg-[#1DB954]/15 text-[#1DB954] hover:bg-[#1DB954]/25'
                  : 'border border-white/10 bg-white/5 text-slate-200 hover:border-[#1DB954]/40 hover:text-[#1DB954]'
                }`}
            >
              <Music className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Music Bot</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (panelMode === 'chat') {
                  setPanelMode('closed');
                } else {
                  setPanelMode('chat');
                  setUnreadChat(0);
                }
              }}
              title={panelMode === 'chat' ? 'Close chat box' : 'Open chat box'}
              className={`relative inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${panelMode === 'chat'
                ? 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/20'
                : 'border border-white/10 bg-white/5 text-slate-200 hover:border-emerald-500/40 hover:bg-white/10'
                }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Chat</span>
              {unreadChat > 0 && panelMode !== 'chat' && (
                <span className="rounded-full bg-emerald-500 px-1.5 py-0.2 text-[10px] font-bold text-slate-950">
                  {unreadChat}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setPanelMode((m) => (m === 'participants' ? 'closed' : 'participants'))}
              title={panelMode === 'participants' ? 'Close participants' : 'View participants'}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${panelMode === 'participants'
                ? 'bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-500/20'
                : 'border border-white/10 bg-white/5 text-slate-200 hover:border-cyan-500/40 hover:bg-white/10'
                }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span className="font-mono-code">{onlineCount}</span>
            </button>

            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              title="Edit your profile"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-[#5865f2]/60 hover:text-white"
            >
              <Avatar
                name={userProfile.displayName || displayName || 'Me'}
                color={userProfile.avatarColor || avatarColor}
                avatarUrl={userProfile.avatarUrl}
                size="xs"
                online
                presence={userProfile.presence}
              />
              <span className="hidden md:inline">Profile</span>
            </button>

            <button
              type="button"
              onClick={handleLeaveRoom}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 transition hover:bg-rose-500 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Leave</span>
            </button>
          </div>
        </header>

        {/* Toast Notification */}
        {toast && (
          <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full border border-emerald-500/40 bg-[#0d1626] px-4 py-2 text-xs font-semibold text-emerald-200 shadow-2xl">
            {toast}
          </div>
        )}

        {/* Main Watch Party Dashboard */}
        <div className="flex flex-1 flex-col overflow-hidden lg:flex-row">
          {/* Left/Center Stage + Video Call Grid */}
          <main className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
            <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-3">
              {showStreamStage ? (
                <div className="space-y-2">
                  {!hasActiveStreamOrShare && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setStreamStageOpen(false)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#2b2d31] px-3 py-1 text-xs font-semibold text-[#dbdee1] transition hover:bg-white/10"
                      >
                        <Minimize2 className="h-3.5 w-3.5" />
                        Minimize Stream Menu
                      </button>
                    </div>
                  )}
                  <VideoPlayerStage
                    mediaState={mediaState}
                    screenShare={screenShare}
                    localScreenStream={webrtc.localScreenStream}
                    remoteScreenStream={webrtc.remoteScreenStream}
                    canControlPlayback={canControlPlayback}
                    canShareScreen={canShareScreen}
                    isHost={isHost}
                    currentUserId={selfUserId}
                    deafened={webrtc.deafened}
                    serverClockOffsetMs={serverClockOffsetMs}
                    liveReactions={liveReactions}
                    onLoadUrl={handleLoadUrl}
                    onPlaybackControl={handlePlaybackControl}
                    onRequestSync={handleRequestSync}
                    onStartScreenShare={webrtc.startScreenShare}
                    onStopScreenShare={webrtc.stopScreenShare}
                  />
                </div>
              ) : (
                <>
                  {/* Minimized Share Screen / Watch Stream bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#2b2d31] px-4 py-2.5">
                    <div className="flex items-center gap-2 text-xs text-[#b5bac1]">
                      <Tv className="h-4 w-4 text-[#5865f2]" />
                      <span>Call Window active — open Stream or Share Screen whenever needed</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setStreamStageOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#1e1f22] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/10"
                      >
                        <Link2 className="h-3.5 w-3.5 text-emerald-400" />
                        Paste Stream Link
                      </button>
                      <button
                        type="button"
                        disabled={!canShareScreen}
                        onClick={webrtc.startScreenShare}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-500 hover:text-slate-950 disabled:opacity-40"
                      >
                        <MonitorUp className="h-3.5 w-3.5" />
                        Share Screen
                      </button>
                    </div>
                  </div>

                  {/* Primary Call Window filling the central area */}
                  <div className="flex min-h-[280px] flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#2b2d31]">
                    <VideoTilesGrid
                      participants={participants}
                      selfUserId={selfUserId}
                      inCall={webrtc.inCall}
                      deafened={webrtc.deafened}
                      compact={false}
                      wide
                      localMediaStream={webrtc.localMediaStream}
                      remoteCameraStreams={webrtc.remoteCameraStreams}
                      peerStatuses={webrtc.peerStatuses}
                      activeSpeakers={webrtc.activeSpeakers}
                      localAudioPrefs={localAudioPrefs}
                      onToggleLocalMute={handleToggleLocalMute}
                      onChangeLocalVolume={handleChangeLocalVolume}
                      onJoinCall={() => webrtc.joinCall()}
                    />
                  </div>
                </>
              )}

              <CallDock
                inCall={webrtc.inCall}
                callStatus={webrtc.callStatus}
                micOn={webrtc.micOn}
                camOn={webrtc.camOn}
                deafened={webrtc.deafened}
                noiseCancellation={webrtc.noiseCancellation}
                aiNoiseActive={webrtc.aiNoiseActive}
                isScreenSharing={Boolean(webrtc.localScreenStream)}
                canShareScreen={canShareScreen}
                permissionNotice={webrtc.permissionNotice}
                onJoinCall={() => webrtc.joinCall()}
                onLeaveCall={webrtc.leaveCall}
                onToggleMic={webrtc.toggleMic}
                onToggleCam={webrtc.toggleCam}
                onToggleDeafen={webrtc.toggleDeafen}
                onToggleNoiseCancellation={webrtc.toggleNoiseCancellation}
                onStartScreenShare={webrtc.startScreenShare}
                onStopScreenShare={webrtc.stopScreenShare}
                onSendReaction={(emoji) => socket?.emit('live-reaction', { emoji })}
              />

              <MusicBotSpace
                musicBotState={musicBotState}
                musicAudioShare={musicAudioShare}
                localMusicStream={webrtc.localMusicStream}
                remoteMusicStream={webrtc.remoteMusicStream}
                currentUserId={selfUserId}
                open={musicBotOpen}
                deafened={webrtc.deafened}
                onClose={() => setMusicBotOpen(false)}
                onPlayTracks={handlePlayMusicTracks}
                onQueueAdd={handleQueueAddMusic}
                onQueueRemove={(index) => socket?.emit('music-bot-queue-remove', { index })}
                onPlaybackControl={(payload) => {
                  setMusicBotState((prev) => {
                    const nextIdx =
                      typeof payload.trackIndex === 'number' &&
                        payload.trackIndex >= 0 &&
                        payload.trackIndex < prev.queue.length
                        ? payload.trackIndex
                        : prev.currentIndex;
                    return {
                      ...prev,
                      currentIndex: nextIdx,
                      currentTrack: prev.queue[nextIdx] || prev.currentTrack,
                      isPlaying: typeof payload.isPlaying === 'boolean' ? payload.isPlaying : prev.isPlaying,
                      position: typeof payload.position === 'number' ? payload.position : prev.position,
                      updatedAt: Date.now(),
                    };
                  });
                  socket?.emit('music-bot-playback', payload);
                }}
                onClearMusic={() => socket?.emit('music-bot-clear')}
                onStartMusicAudioShare={webrtc.startMusicAudioShare}
                onStopMusicAudioShare={webrtc.stopMusicAudioShare}
              />
            </div>
          </main>

          {/* Right Sidebar: Video Grid when stream is open, or Chat/Participants panel */}
          {(showStreamStage || panelMode !== 'closed') && (
            <aside className="flex h-[520px] w-full shrink-0 flex-col border-t border-black/30 bg-[#2b2d31] lg:h-auto lg:w-[360px] lg:border-l lg:border-t-0 xl:w-[390px]">
              {showStreamStage && (
                <VideoTilesGrid
                  participants={participants}
                  selfUserId={selfUserId}
                  inCall={webrtc.inCall}
                  deafened={webrtc.deafened}
                  compact={panelMode !== 'closed'}
                  localMediaStream={webrtc.localMediaStream}
                  remoteCameraStreams={webrtc.remoteCameraStreams}
                  peerStatuses={webrtc.peerStatuses}
                  activeSpeakers={webrtc.activeSpeakers}
                  localAudioPrefs={localAudioPrefs}
                  onToggleLocalMute={handleToggleLocalMute}
                  onChangeLocalVolume={handleChangeLocalVolume}
                  onJoinCall={() => webrtc.joinCall()}
                />
              )}

              {panelMode !== 'closed' && (
                <>
                  <div className="flex items-center gap-1 border-b border-white/10 p-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPanelMode('chat');
                        setUnreadChat(0);
                      }}
                      className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-semibold transition ${panelMode === 'chat'
                        ? 'bg-white/10 text-white shadow'
                        : 'text-slate-400 hover:text-slate-200'
                        }`}
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      Live Chat
                      {unreadChat > 0 && (
                        <span className="rounded-full bg-emerald-500 px-1.5 py-0.2 text-[10px] font-bold text-slate-950">
                          {unreadChat}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setPanelMode('participants')}
                      className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-semibold transition ${panelMode === 'participants'
                        ? 'bg-white/10 text-white shadow'
                        : 'text-slate-400 hover:text-slate-200'
                        }`}
                    >
                      <Users className="h-3.5 w-3.5" />
                      Members ({onlineCount})
                    </button>

                    <button
                      type="button"
                      onClick={() => setPanelMode('closed')}
                      className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
                      title="Close panel & expand video grid"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="min-h-0 flex-1">
                    {panelMode === 'chat' ? (
                      <ChatSidebar
                        messages={messages}
                        participants={participants}
                        selfUserId={selfUserId}
                        onSendMessage={(payload) => socket?.emit('chat-message', payload)}
                      />
                    ) : (
                      <ParticipantsPanel
                        participants={participants}
                        selfUserId={selfUserId}
                        isHost={isHost}
                        privacy={roomMeta?.privacy || 'private'}
                        allowGuestPlayback={Boolean(roomMeta?.allowGuestPlayback)}
                        allowGuestScreenShare={roomMeta?.allowGuestScreenShare ?? true}
                        allowAddedMembersAsHost={roomMeta?.allowAddedMembersAsHost ?? true}
                        invitedEmails={roomMeta?.invitedEmails || []}
                        activeSpeakers={webrtc.activeSpeakers}
                        localAudioPrefs={localAudioPrefs}
                        onToggleLocalMute={handleToggleLocalMute}
                        onChangeLocalVolume={handleChangeLocalVolume}
                        onKickParticipant={(targetUserId) => socket?.emit('kick-participant', { targetUserId })}
                        onTransferHost={(targetUserId) => socket?.emit('transfer-host', { targetUserId })}
                        onStopScreenShare={webrtc.stopScreenShare}
                        onAddInvitedEmails={handleAddInvitedEmails}
                        onOpenEmailModal={() => setEmailModalOpen(true)}
                        onUpdateSettings={(settings) => socket?.emit('update-room-settings', settings)}
                      />
                    )}
                  </div>
                </>
              )}

              <UserDock profile={userProfile} onOpenProfile={() => setProfileOpen(true)} />
            </aside>
          )}
        </div>

        <SendEmailModal
          open={emailModalOpen}
          onClose={() => setEmailModalOpen(false)}
          roomId={roomMeta?.id || roomId}
          roomName={roomMeta?.name || 'കേറിവാട മക്കളെ'}
          senderName={displayName || 'A friend'}
          invitedEmails={roomMeta?.invitedEmails || []}
          isStreamingOrSharing={Boolean(screenShare.active || mediaState.sourceType !== 'none')}
          streamTitle={
            screenShare.active
              ? `${screenShare.sharerName}'s screen`
              : mediaState.title || ''
          }
        />

        <CreateRoomModal open={createServerOpen} onClose={() => setCreateServerOpen(false)} />
        <JoinRoomModal open={joinServerOpen} onClose={() => setJoinServerOpen(false)} />
        <ProfileModal
          open={profileOpen}
          onClose={() => setProfileOpen(false)}
          onSaved={(updated) => {
            setUserProfile(updated);
            setDisplayName(updated.displayName);
            setAvatarColor(updated.avatarColor);
            if (updated.email) setEmail(updated.email);
            socket?.emit('update-profile', {
              name: updated.displayName,
              avatarColor: updated.avatarColor,
              avatarUrl: updated.avatarUrl || '',
              customStatus: updated.customStatus,
              presence: updated.presence,
            });
            showToast('Profile updated!');
          }}
        />
      </div>
    </div>
  );
}
