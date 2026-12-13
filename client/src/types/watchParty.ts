export type SourceType =
  | 'none'
  | 'youtube'
  | 'direct'
  | 'hls'
  | 'vimeo'
  | 'twitch'
  | 'iframe'
  | 'blocked';

export type PresenceStatus = 'online' | 'idle' | 'dnd';

export interface UserProfile {
  displayName: string;
  username: string;
  bio: string;
  customStatus: string;
  presence: PresenceStatus;
  avatarColor: string;
  avatarUrl?: string;
  email: string;
}

export interface Participant {
  id: string;
  socketId: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
  customStatus?: string;
  presence?: PresenceStatus;
  isHost: boolean;
  micOn: boolean;
  camOn: boolean;
  inCall: boolean;
  isScreenSharing: boolean;
  online: boolean;
  joinedAt: number;
}

export interface MediaState {
  url: string;
  embedUrl: string;
  sourceType: SourceType;
  videoId?: string;
  twitchKind?: string;
  hostname?: string;
  title?: string;
  reason?: string;
  isPlaying: boolean;
  currentTime: number;
  computedTime?: number;
  playbackRate: number;
  updatedAt: number;
}

export interface ScreenShareState {
  active: boolean;
  sharerId: string | null;
  sharerName: string | null;
  sharerSocketId: string | null;
  startedAt: number | null;
}

export interface ChatMessage {
  id: string;
  type: 'user' | 'system';
  senderId?: string;
  senderName?: string;
  avatarColor?: string;
  avatarUrl?: string;
  isHost?: boolean;
  text: string;
  imageUrl?: string;
  timestamp: number;
}

export interface LiveReaction {
  id: string;
  emoji: string;
  senderName: string;
  senderId: string;
}

export interface SpotifyState {
  url: string;
  embedUrl: string;
  kind: string;
  spotifyId: string;
  loadedBy: string;
  isPlaying?: boolean;
  position?: number;
  updatedAt: number;
}

export interface MusicBotTrack {
  videoId: string;
  title: string;
  artist: string;
  duration?: string;
  thumbnail: string;
  source: 'youtube' | 'ytmusic' | 'spotify' | 'search';
  url: string;
  spotifyUrl?: string;
}

export interface MusicBotState {
  currentTrack: MusicBotTrack | null;
  queue: MusicBotTrack[];
  currentIndex: number;
  isPlaying: boolean;
  position: number;
  loadedBy: string;
  updatedAt: number;
}

export interface MusicAudioShareState {
  active: boolean;
  sharerId: string | null;
  sharerName: string | null;
  sharerSocketId: string | null;
}

export interface RoomState {
  id: string;
  name: string;
  privacy: 'private' | 'public' | 'invited';
  hasPasscode: boolean;
  hostId: string;
  allowGuestPlayback: boolean;
  allowGuestScreenShare: boolean;
  allowAddedMembersAsHost?: boolean;
  invitedEmails?: string[];
  participants: Participant[];
  mediaState: MediaState;
  screenShare: ScreenShareState;
  spotifyState?: SpotifyState;
  musicBotState?: MusicBotState;
  musicAudioShare?: MusicAudioShareState;
  messages: ChatMessage[];
  serverTime: number;
}

export interface RoomSummary {
  id: string;
  name: string;
  privacy: 'private' | 'public' | 'invited';
  hasPasscode: boolean;
  requiresEmailInvite?: boolean;
  allowAddedMembersAsHost?: boolean;
  invitedCount?: number;
  hostName: string;
  participantCount: number;
  participantsPreview: Array<{
    id: string;
    name: string;
    avatarColor: string;
    isHost: boolean;
  }>;
  hasVideo: boolean;
  videoTitle?: string;
  activeScreenShare: boolean;
  createdAt: number;
}

export interface LocalAudioPref {
  muted: boolean;
  volume: number;
}

export interface RecentRoomEntry {
  id: string;
  name: string;
  joinedAt: number;
  role: 'host' | 'guest';
  privacy?: 'private' | 'public' | 'invited';
  hostId?: string;
  hostName?: string;
  invitedEmails?: string[];
  allowAddedMembersAsHost?: boolean;
}
