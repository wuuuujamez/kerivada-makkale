import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  LogOut,
  Music,
  Play,
  Radio,
  Search,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MusicAudioShareState, SpotifyState } from '../types/watchParty';
import {
  clearSpotifyAuth,
  fetchUserPlaylists,
  getSavedSpotifyAuth,
  getSavedSpotifyClientId,
  getSpotifyRedirectUri,
  searchSpotifyCatalog,
  SpotifySearchTrack,
  startSpotifyOAuth,
  StoredSpotifyAuth,
} from '../utils/spotifyAuth';

declare global {
  interface Window {
    onSpotifyIframeApiReady?: (IFrameAPI: any) => void;
    SpotifyIframeApi?: any;
  }
}

let spotifyIframeApiPromise: Promise<any> | null = null;
function loadSpotifyIframeApi(): Promise<any> {
  if (window.SpotifyIframeApi) return Promise.resolve(window.SpotifyIframeApi);
  if (spotifyIframeApiPromise) return spotifyIframeApiPromise;
  spotifyIframeApiPromise = new Promise((resolve) => {
    const prev = window.onSpotifyIframeApiReady;
    window.onSpotifyIframeApiReady = (IFrameAPI: any) => {
      window.SpotifyIframeApi = IFrameAPI;
      prev?.(IFrameAPI);
      resolve(IFrameAPI);
    };
    const script = document.createElement('script');
    script.src = 'https://open.spotify.com/embed/iframe-api/v1';
    script.async = true;
    document.head.appendChild(script);
  });
  return spotifyIframeApiPromise;
}

interface SpotifySpaceProps {
  spotifyState: SpotifyState;
  musicAudioShare: MusicAudioShareState;
  localMusicStream: MediaStream | null;
  remoteMusicStream: MediaStream | null;
  currentUserId: string;
  open: boolean;
  deafened?: boolean;
  onClose: () => void;
  onSetSpotify: (url: string) => Promise<{ ok: boolean; error?: string }>;
  onSpotifyPlayback: (payload: { isPlaying: boolean; position: number }) => void;
  onStartMusicAudioShare: () => void;
  onStopMusicAudioShare: () => void;
}

const SAMPLE_SPOTIFY_URL = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M';

export default function SpotifySpace({
  spotifyState,
  musicAudioShare,
  localMusicStream,
  remoteMusicStream,
  currentUserId,
  open,
  deafened = false,
  onClose,
  onSetSpotify,
  onSpotifyPlayback,
  onStartMusicAudioShare,
  onStopMusicAudioShare,
}: SpotifySpaceProps) {
  const [input, setInput] = useState(spotifyState.url || '');
  const [expanded, setExpanded] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Volume adjustor for Spotify music (controls shared WebRTC music audio + mute/deafen)
  const [musicVolume, setMusicVolume] = useState(0.85);
  const [musicMuted, setMusicMuted] = useState(false);

  // Persistent Spotify Auth + Search state
  const [auth, setAuth] = useState<StoredSpotifyAuth | null>(() => getSavedSpotifyAuth());
  const [showSetup, setShowSetup] = useState(false);
  const [clientIdInput, setClientIdInput] = useState(() => getSavedSpotifyClientId());
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SpotifySearchTrack[]>([]);
  const [playlists, setPlaylists] = useState<SpotifySearchTrack[]>([]);

  const embedMountRef = useRef<HTMLDivElement>(null);
  const embedControllerRef = useRef<any>(null);
  const suppressPlaybackEmitRef = useRef(false);
  const lastPlaybackRef = useRef<{ isPlaying: boolean }>({
    isPlaying: false,
  });
  const onSpotifyPlaybackRef = useRef(onSpotifyPlayback);
  onSpotifyPlaybackRef.current = onSpotifyPlayback;
  const remoteMusicAudioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    setInput(spotifyState.url || '');
  }, [spotifyState.url]);

  useEffect(() => {
    if (!auth) {
      setPlaylists([]);
      return;
    }
    fetchUserPlaylists()
      .then(setPlaylists)
      .catch(() => {});
  }, [auth]);

  // Bind shared WebRTC music audio stream to <audio> element
  useEffect(() => {
    const el = remoteMusicAudioRef.current;
    if (!el) return;
    if (remoteMusicStream && musicAudioShare.sharerId !== currentUserId) {
      el.srcObject = remoteMusicStream;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [remoteMusicStream, musicAudioShare.sharerId, currentUserId]);

  // Apply volume & mute/deafen to shared music <audio>
  useEffect(() => {
    const el = remoteMusicAudioRef.current;
    if (!el) return;
    el.volume = Math.max(0, Math.min(1, musicVolume));
    el.muted = deafened || musicMuted || musicVolume === 0;
  }, [musicVolume, musicMuted, deafened]);

  // Initialize Spotify Embed IFrame API controller for room-wide play/pause/seek sync
  const hasEmbed = Boolean(spotifyState.embedUrl && spotifyState.kind && spotifyState.spotifyId);
  const spotifyUri = hasEmbed ? `spotify:${spotifyState.kind}:${spotifyState.spotifyId}` : '';

  const iframeHeight =
    spotifyState.kind === 'track' || spotifyState.kind === 'episode'
      ? 152
      : expanded
        ? 352
        : 152;

  useEffect(() => {
    if (!spotifyUri || !embedMountRef.current) {
      if (embedControllerRef.current) {
        try {
          embedControllerRef.current.destroy?.();
        } catch {}
        embedControllerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    loadSpotifyIframeApi().then((IFrameAPI) => {
      if (cancelled || !embedMountRef.current) return;

      if (embedControllerRef.current) {
        try {
          embedControllerRef.current.loadUri(spotifyUri);
          return;
        } catch {
          try {
            embedControllerRef.current.destroy?.();
          } catch {}
          embedControllerRef.current = null;
        }
      }

      IFrameAPI.createController(
        embedMountRef.current,
        {
          uri: spotifyUri,
          width: '100%',
          height: iframeHeight,
          theme: 'dark',
        },
        (controller: any) => {
          if (cancelled) {
            try {
              controller.destroy?.();
            } catch {}
            return;
          }
          embedControllerRef.current = controller;
          controller.addListener('playback_update', (e: any) => {
            if (suppressPlaybackEmitRef.current) return;
            const data = e?.data;
            if (!data) return;
            const isPlaying = !data.isPaused;
            const position = Number(data.position || 0) / 1000;
            if (isPlaying !== lastPlaybackRef.current.isPlaying) {
              lastPlaybackRef.current = { isPlaying };
              onSpotifyPlaybackRef.current({ isPlaying, position });
            }
          });
        }
      );
    });

    return () => {
      cancelled = true;
    };
  }, [spotifyUri]);

  // Pause Spotify embed only when user explicitly mutes or deafens
  useEffect(() => {
    const controller = embedControllerRef.current;
    if (!controller || !hasEmbed) return;
    if (deafened || musicMuted || musicVolume === 0) {
      suppressPlaybackEmitRef.current = true;
      lastPlaybackRef.current = { isPlaying: false };
      try {
        controller.pause?.();
      } catch {}
      const t = setTimeout(() => {
        suppressPlaybackEmitRef.current = false;
      }, 350);
      return () => clearTimeout(t);
    }
  }, [deafened, musicMuted, musicVolume, hasEmbed]);

  // Sync incoming remote Spotify play/pause state without seeking/restarting
  useEffect(() => {
    const controller = embedControllerRef.current;
    if (!controller || !hasEmbed) return;
    if (deafened || musicMuted || musicVolume === 0) return;

    const desiredPlaying = Boolean(spotifyState.isPlaying);
    if (desiredPlaying === lastPlaybackRef.current.isPlaying) {
      return;
    }

    lastPlaybackRef.current = { isPlaying: desiredPlaying };
    suppressPlaybackEmitRef.current = true;
    try {
      if (desiredPlaying) {
        controller.play?.();
      } else {
        controller.pause?.();
      }
    } catch {}
    const t = setTimeout(() => {
      suppressPlaybackEmitRef.current = false;
    }, 450);
    return () => clearTimeout(t);
  }, [spotifyState.isPlaying, spotifyState.updatedAt, hasEmbed]);

  if (!open && !hasEmbed && !musicAudioShare.active) {
    return null;
  }

  async function handleSubmitUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim()) return;
    setError('');
    setLoading(true);
    try {
      const res = await onSetSpotify(input.trim());
      if (!res.ok) {
        setError(res.error || 'Invalid Spotify link.');
      } else {
        setExpanded(true);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleClear() {
    setError('');
    setInput('');
    await onSetSpotify('');
  }

  async function handleConnectSpotify() {
    setError('');
    const id = clientIdInput.trim() || getSavedSpotifyClientId();
    if (!id) {
      setShowSetup(true);
      return;
    }
    try {
      await startSpotifyOAuth(id, window.location.pathname);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Spotify login.');
    }
  }

  function handleLogoutSpotify() {
    clearSpotifyAuth();
    setAuth(null);
    setSearchResults([]);
    setPlaylists([]);
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setError('');
    setSearching(true);
    try {
      const results = await searchSpotifyCatalog(q);
      setSearchResults(results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Spotify search failed.');
    } finally {
      setSearching(false);
    }
  }

  async function handlePlayTrackOrPlaylist(item: SpotifySearchTrack) {
    setError('');
    setInput(item.url);
    const res = await onSetSpotify(item.url);
    if (!res.ok) {
      setError(res.error || 'Could not load Spotify item.');
    } else {
      setExpanded(true);
    }
  }

  const redirectUri = getSpotifyRedirectUri();
  const isLocalMusicSharer = Boolean(localMusicStream) || (musicAudioShare.active && musicAudioShare.sharerId === currentUserId);
  const isEffectiveMuted = deafened || musicMuted || musicVolume === 0;

  return (
    <div
      className={
        open
          ? 'rounded-2xl border border-[#1DB954]/30 bg-[#2b2d31] p-4 shadow-xl'
          : 'pointer-events-none h-0 overflow-hidden opacity-0'
      }
      aria-hidden={!open}
    >
      {/* Always-mounted remote shared music audio element */}
      <audio ref={remoteMusicAudioRef} autoPlay playsInline />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#1DB954]/20 text-[#1DB954]">
            <Music className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-white">Spotify Music Space</h3>
              {auth && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1DB954]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#1DB954]">
                  {auth.user.images?.[0]?.url && (
                    <img src={auth.user.images[0].url} alt="" className="h-3.5 w-3.5 rounded-full object-cover" />
                  )}
                  {auth.user.display_name} • Saved
                </span>
              )}
              {hasEmbed && (
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-200">
                  {spotifyState.kind || 'Linked'}
                </span>
              )}
              {musicAudioShare.active && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#23a55a]/20 px-2 py-0.5 text-[10px] font-semibold text-[#23a55a]">
                  <Radio className="h-2.5 w-2.5 animate-pulse" />
                  {isLocalMusicSharer ? 'Broadcasting Audio' : `Live Audio: ${musicAudioShare.sharerName}`}
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#949ba4]">
              {hasEmbed && spotifyState.loadedBy
                ? `Linked by ${spotifyState.loadedBy} • Shared with everyone in room`
                : 'Link Spotify & share music so everyone hears it together'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Spotify Volume Adjustor */}
          <div className="flex items-center gap-1.5 rounded-lg bg-[#1e1f22] px-2.5 py-1">
            <button
              type="button"
              onClick={() => setMusicMuted((m) => !m)}
              title={isEffectiveMuted ? 'Unmute Spotify music' : 'Mute Spotify music'}
              className="rounded p-0.5 text-[#dbdee1] hover:bg-white/10"
            >
              {isEffectiveMuted ? (
                <VolumeX className="h-3.5 w-3.5 text-[#f23f43]" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 text-[#1DB954]" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={isEffectiveMuted ? 0 : musicVolume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setMusicVolume(v);
                if (v > 0 && musicMuted) setMusicMuted(false);
              }}
              className="h-1 w-20 cursor-pointer accent-[#1DB954]"
              aria-label="Spotify music volume"
              title={`Spotify Volume (${isEffectiveMuted ? '0' : Math.round(musicVolume * 100)}%)`}
            />
            <span className="font-mono-code w-8 text-right text-[10px] font-semibold text-[#dbdee1]">
              {isEffectiveMuted ? '0%' : `${Math.round(musicVolume * 100)}%`}
            </span>
          </div>

          {/* Broadcast Tab Audio so everyone hears exact music */}
          {isLocalMusicSharer ? (
            <button
              type="button"
              onClick={onStopMusicAudioShare}
              className="inline-flex items-center gap-1 rounded-lg bg-[#f23f43]/20 px-2.5 py-1.5 text-[11px] font-semibold text-[#f23f43] ring-1 ring-[#f23f43]/40 hover:bg-[#f23f43] hover:text-white"
            >
              Stop Audio Share
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartMusicAudioShare}
              title="Broadcast your Spotify browser tab audio so everyone in the room hears it live"
              className="inline-flex items-center gap-1 rounded-lg bg-[#1DB954]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[#1DB954] ring-1 ring-[#1DB954]/40 transition hover:bg-[#1DB954] hover:text-slate-950"
            >
              <Radio className="h-3 w-3" />
              Share Audio
            </button>
          )}

          {auth && (
            <button
              type="button"
              onClick={handleLogoutSpotify}
              className="inline-flex items-center gap-1 rounded-lg bg-[#1e1f22] px-2.5 py-1.5 text-[11px] font-medium text-[#b5bac1] transition hover:text-[#f23f43]"
              title="Disconnect Spotify account"
            >
              <LogOut className="h-3 w-3" />
              Disconnect
            </button>
          )}

          {hasEmbed && spotifyState.url && (
            <a
              href={spotifyState.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg bg-[#1e1f22] px-2.5 py-1.5 text-[11px] font-medium text-[#dbdee1] transition hover:bg-white/10"
              title="Open in Spotify app"
            >
              Open
              <ExternalLink className="h-3 w-3" />
            </a>
          )}

          {hasEmbed && spotifyState.kind !== 'track' && spotifyState.kind !== 'episode' && (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#1e1f22] px-2.5 py-1.5 text-[11px] font-medium text-[#dbdee1] transition hover:bg-white/10"
              title={expanded ? 'Compact player' : 'Expand playlist'}
            >
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {expanded ? 'Mini' : 'Expand'}
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#b5bac1] transition hover:bg-white/10 hover:text-white"
            title="Minimize Spotify Space (music keeps playing)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Account Link / Persistent Login Section */}
      {!auth ? (
        <div className="mt-3 rounded-xl border border-[#1DB954]/25 bg-[#1e1f22] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-white">
                Link Spotify with your Google Account
              </div>
              <div className="mt-0.5 text-[11px] text-[#949ba4]">
                Sign in once to keep your Spotify connected, search any song, and play music for everyone.
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleConnectSpotify}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1DB954] px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-[#1ed760]"
              >
                <Music className="h-3.5 w-3.5" />
                Connect Spotify (Google)
              </button>

              <a
                href="https://accounts.spotify.com/en/login"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-xl bg-[#2b2d31] px-3 py-2 text-xs font-medium text-[#dbdee1] transition hover:bg-[#383a40]"
              >
                Browser Login
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>

          {showSetup && (
            <div className="mt-3 space-y-2 border-t border-white/10 pt-3 text-xs">
              <p className="text-[11px] text-[#dbdee1]">
                Enter your Spotify App Client ID (from{' '}
                <a
                  href="https://developer.spotify.com/dashboard"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#1DB954] underline"
                >
                  developer.spotify.com/dashboard
                </a>
                ) and add this Redirect URI:
              </p>

              <div className="flex items-center gap-2">
                <code className="font-mono-code flex-1 truncate rounded-lg bg-black/50 px-2.5 py-1.5 text-[11px] text-emerald-300">
                  {redirectUri}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(redirectUri);
                    setCopiedRedirect(true);
                    setTimeout(() => setCopiedRedirect(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#2b2d31] px-2.5 py-1.5 text-[11px] text-white hover:bg-[#383a40]"
                >
                  {copiedRedirect ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  {copiedRedirect ? 'Copied' : 'Copy URI'}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={clientIdInput}
                  onChange={(e) => setClientIdInput(e.target.value)}
                  placeholder="Paste Spotify Client ID..."
                  className="font-mono-code flex-1 rounded-lg bg-black/50 px-3 py-1.5 text-xs text-white outline-none focus:ring-2 focus:ring-[#1DB954]"
                />
                <button
                  type="button"
                  onClick={handleConnectSpotify}
                  disabled={!clientIdInput.trim()}
                  className="rounded-lg bg-[#1DB954] px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#1ed760] disabled:opacity-40"
                >
                  Continue with Google / Spotify
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-2.5">
          <form onSubmit={handleSearch} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#949ba4]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search any song, artist, or playlist on Spotify..."
                className="w-full rounded-xl bg-[#1e1f22] py-2 pl-9 pr-3 text-xs text-white placeholder-[#949ba4] outline-none focus:ring-2 focus:ring-[#1DB954] sm:text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={searching || !searchQuery.trim()}
              className="rounded-xl bg-[#1DB954] px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-[#1ed760] disabled:opacity-45"
            >
              {searching ? 'Searching...' : 'Search'}
            </button>
          </form>

          {searchResults.length > 0 && (
            <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto rounded-xl bg-[#1e1f22] p-2 sm:grid-cols-2">
              {searchResults.map((item) => (
                <button
                  key={`${item.kind}-${item.id}`}
                  type="button"
                  onClick={() => handlePlayTrackOrPlaylist(item)}
                  className="flex items-center gap-2.5 rounded-lg p-1.5 text-left transition hover:bg-white/10"
                >
                  {item.albumArt ? (
                    <img src={item.albumArt} alt="" className="h-9 w-9 shrink-0 rounded object-cover" />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-white/10 text-[#1DB954]">
                      <Music className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-white">{item.name}</div>
                    <div className="truncate text-[10px] text-[#949ba4]">{item.artists}</div>
                  </div>
                  <Play className="h-3.5 w-3.5 shrink-0 text-[#1DB954]" />
                </button>
              ))}
            </div>
          )}

          {playlists.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-[#949ba4]">
                Your Playlists:
              </span>
              {playlists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => handlePlayTrackOrPlaylist(pl)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#1e1f22] px-2.5 py-1 text-[11px] font-medium text-[#dbdee1] transition hover:bg-[#1DB954]/20 hover:text-[#1DB954]"
                >
                  <Play className="h-2.5 w-2.5 fill-current" />
                  <span className="max-w-[140px] truncate">{pl.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Direct Spotify Link Form */}
      <form onSubmit={handleSubmitUrl} className="mt-3 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Paste Spotify URL (https://open.spotify.com/track/... or playlist/...)"
          className="min-w-[220px] flex-1 rounded-xl bg-[#1e1f22] px-3.5 py-2 text-xs text-white placeholder-[#949ba4] outline-none focus:ring-2 focus:ring-[#1DB954] sm:text-sm"
        />

        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1DB954] px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-[#1ed760] disabled:opacity-45 sm:text-sm"
        >
          {loading ? 'Linking...' : 'Link for Everyone'}
        </button>

        {!hasEmbed && (
          <button
            type="button"
            onClick={() => {
              setInput(SAMPLE_SPOTIFY_URL);
              onSetSpotify(SAMPLE_SPOTIFY_URL);
            }}
            className="rounded-xl bg-[#1e1f22] px-3 py-2 text-xs font-medium text-[#dbdee1] transition hover:bg-[#383a40]"
          >
            Sample Playlist
          </button>
        )}

        {hasEmbed && (
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 rounded-xl bg-[#f23f43]/15 px-3 py-2 text-xs font-semibold text-[#f23f43] transition hover:bg-[#f23f43] hover:text-white"
            title="Clear Spotify embed"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        )}
      </form>

      {error && (
        <div className="mt-2 rounded-xl bg-[#f23f43]/15 px-3 py-2 text-xs text-[#f23f43]">
          {error}
        </div>
      )}

      {/* Embedded Spotify Player (controlled via Spotify IFrame API for play/pause/seek sync) */}
      {hasEmbed && (
        <div className="mt-3 overflow-hidden rounded-xl border border-black/30 bg-black">
          <div ref={embedMountRef} style={{ height: iframeHeight }} className="w-full" />
        </div>
      )}
    </div>
  );
}
