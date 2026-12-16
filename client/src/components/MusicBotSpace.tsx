import { useEffect, useRef, useState } from 'react';
import {
  Disc3,
  ListMusic,
  Music,
  Pause,
  Play,
  Plus,
  Radio,
  Search,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MusicAudioShareState, MusicBotState, MusicBotTrack } from '../types/watchParty';
import { unlockAudioElement } from '../utils/backgroundAudio';

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<any> | null = null;
function loadYouTubeIframeApi(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT);
    };
    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }
  });
  return ytApiPromise;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

interface MusicBotSpaceProps {
  musicBotState: MusicBotState;
  musicAudioShare: MusicAudioShareState;
  localMusicStream: MediaStream | null;
  remoteMusicStream: MediaStream | null;
  currentUserId: string;
  open: boolean;
  deafened?: boolean;
  onClose: () => void;
  onPlayTracks: (tracks: MusicBotTrack[], replaceQueue?: boolean) => Promise<{ ok: boolean; error?: string }>;
  onQueueAdd: (tracks: MusicBotTrack[]) => Promise<{ ok: boolean; error?: string }>;
  onQueueRemove: (index: number) => void;
  onPlaybackControl: (payload: {
    isPlaying?: boolean;
    position?: number;
    trackIndex?: number;
    expectedTrackVideoId?: string;
  }) => void;
  onClearMusic: () => void;
  onStartMusicAudioShare: () => void;
  onStopMusicAudioShare: () => void;
}

export default function MusicBotSpace({
  musicBotState,
  musicAudioShare,
  localMusicStream,
  remoteMusicStream,
  currentUserId,
  open,
  deafened = false,
  onClose,
  onPlayTracks,
  onQueueAdd,
  onQueueRemove,
  onPlaybackControl,
  onClearMusic,
  onStartMusicAudioShare,
  onStopMusicAudioShare,
}: MusicBotSpaceProps) {
  const [queryInput, setQueryInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searchResults, setSearchResults] = useState<MusicBotTrack[]>([]);
  const [correctedQuery, setCorrectedQuery] = useState('');
  const [showQueue, setShowQueue] = useState(true);

  const [musicVolume, setMusicVolume] = useState(0.85);
  const [musicMuted, setMusicMuted] = useState(false);

  const [durationSec, setDurationSec] = useState(0);
  const [positionSec, setPositionSec] = useState(0);
  const [playerReady, setPlayerReady] = useState(false);

  const ytContainerRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<any>(null);
  const loadedVideoIdRef = useRef<string>('');
  const suppressEmitRef = useRef(false);
  const remoteMusicAudioRef = useRef<HTMLAudioElement>(null);
  const musicAudioUnlockedRef = useRef(false);
  const onPlaybackControlRef = useRef(onPlaybackControl);
  onPlaybackControlRef.current = onPlaybackControl;
  const musicBotStateRef = useRef(musicBotState);
  musicBotStateRef.current = musicBotState;

  const currentTrack = musicBotState.currentTrack;
  const isEffectiveMuted = deafened || musicMuted || musicVolume === 0;
  const isLocalMusicSharer =
    Boolean(localMusicStream) || (musicAudioShare.active && musicAudioShare.sharerId === currentUserId);

  // Pre-unlock Music Bot audio element on first tap & auto-resume in Android background
  useEffect(() => {
    const handleUnlock = () => {
      const el = remoteMusicAudioRef.current;
      if (!el || musicAudioUnlockedRef.current || el.srcObject) return;
      unlockAudioElement(el).then((ok) => {
        if (ok) musicAudioUnlockedRef.current = true;
      });
    };
    window.addEventListener('pointerdown', handleUnlock, { passive: true });
    window.addEventListener('touchstart', handleUnlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUnlock);
      window.removeEventListener('touchstart', handleUnlock);
    };
  }, []);

  // Bind shared WebRTC music audio stream to <audio> element
  useEffect(() => {
    const el = remoteMusicAudioRef.current;
    if (!el) return;
    if (remoteMusicStream && musicAudioShare.sharerId !== currentUserId) {
      el.removeAttribute('src');
      el.srcObject = remoteMusicStream;
      el.volume = Math.max(0, Math.min(1, musicVolume));
      el.muted = isEffectiveMuted;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }

    const resumeAudio = () => {
      const audioEl = remoteMusicAudioRef.current;
      if (!audioEl || !audioEl.srcObject || isEffectiveMuted) return;
      if (audioEl.paused) {
        audioEl.play().catch(() => {});
      }
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handleBackgroundEvent = () => {
      resumeAudio();
      if (timer) clearTimeout(timer);
      timer = setTimeout(resumeAudio, 250);
    };

    el.addEventListener('pause', resumeAudio);
    document.addEventListener('visibilitychange', handleBackgroundEvent);
    window.addEventListener('android-keep-alive-resume', handleBackgroundEvent);
    window.addEventListener('pointerdown', resumeAudio, { passive: true });
    return () => {
      if (timer) clearTimeout(timer);
      el.removeEventListener('pause', resumeAudio);
      document.removeEventListener('visibilitychange', handleBackgroundEvent);
      window.removeEventListener('android-keep-alive-resume', handleBackgroundEvent);
      window.removeEventListener('pointerdown', resumeAudio);
    };
  }, [remoteMusicStream, musicAudioShare.sharerId, currentUserId, musicVolume, isEffectiveMuted]);

  useEffect(() => {
    const el = remoteMusicAudioRef.current;
    if (!el) return;
    el.volume = Math.max(0, Math.min(1, musicVolume));
    el.muted = isEffectiveMuted;
    if (!isEffectiveMuted && el.srcObject && el.paused) {
      el.play().catch(() => {});
    }
  }, [musicVolume, isEffectiveMuted]);

  // Clean up YouTube player instance if panel closes with no active music so reopen mounts cleanly
  const shouldKeepPlayerContainer = open || Boolean(currentTrack) || musicAudioShare.active;
  useEffect(() => {
    if (shouldKeepPlayerContainer) return;
    if (ytPlayerRef.current) {
      try {
        ytPlayerRef.current.destroy?.();
      } catch {}
      ytPlayerRef.current = null;
    }
    loadedVideoIdRef.current = '';
    setPlayerReady(false);
  }, [shouldKeepPlayerContainer]);

  // Initialize hidden YouTube IFrame Player for full-length Music Bot playback
  useEffect(() => {
    if (!currentTrack?.videoId) {
      loadedVideoIdRef.current = '';
      setDurationSec(0);
      setPositionSec(0);
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.stopVideo?.();
        } catch {}
      }
      return;
    }

    let cancelled = false;
    loadYouTubeIframeApi().then((YT) => {
      if (cancelled || !ytContainerRef.current) return;

      if (ytPlayerRef.current && playerReady) {
        if (loadedVideoIdRef.current !== currentTrack.videoId) {
          loadedVideoIdRef.current = currentTrack.videoId;
          suppressEmitRef.current = true;
          try {
            ytPlayerRef.current.loadVideoById({
              videoId: currentTrack.videoId,
              startSeconds: musicBotStateRef.current.position || 0,
            });
            if (!musicBotStateRef.current.isPlaying) {
              ytPlayerRef.current.pauseVideo?.();
            }
          } catch {}
          setTimeout(() => {
            suppressEmitRef.current = false;
          }, 500);
        }
        return;
      }

      if (ytPlayerRef.current) return;

      loadedVideoIdRef.current = currentTrack.videoId;
      ytPlayerRef.current = new YT.Player(ytContainerRef.current, {
        height: '1',
        width: '1',
        videoId: currentTrack.videoId,
        playerVars: {
          autoplay: musicBotStateRef.current.isPlaying ? 1 : 0,
          controls: 0,
          disablekb: 1,
          fs: 0,
          modestbranding: 1,
          rel: 0,
          origin: window.location.origin,
        },
        events: {
          onReady: (e: any) => {
            if (cancelled) return;
            setPlayerReady(true);
            try {
              if (isEffectiveMuted) {
                e.target.mute();
              } else {
                e.target.unMute();
                e.target.setVolume(Math.round(musicVolume * 100));
              }
              if (musicBotStateRef.current.isPlaying) {
                e.target.playVideo();
              }
            } catch {}
          },
          onStateChange: (e: any) => {
            if (cancelled) return;
            // 0 = ENDED -> auto-advance queue
            if (e.data === 0) {
              const st = musicBotStateRef.current;
              const finishedVideoId = st.currentTrack?.videoId;
              const nextIdx = st.currentIndex + 1;
              if (nextIdx < st.queue.length) {
                onPlaybackControlRef.current({
                  trackIndex: nextIdx,
                  isPlaying: true,
                  position: 0,
                  expectedTrackVideoId: finishedVideoId,
                });
              } else {
                onPlaybackControlRef.current({
                  isPlaying: false,
                  position: 0,
                  expectedTrackVideoId: finishedVideoId,
                });
              }
            }
          },
        },
      });
    });

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.videoId, playerReady]);

  // Apply volume & mute/deafen to YouTube Music Bot player
  useEffect(() => {
    const player = ytPlayerRef.current;
    if (!player || !playerReady) return;
    try {
      if (isEffectiveMuted) {
        player.mute?.();
      } else {
        player.unMute?.();
        player.setVolume?.(Math.round(musicVolume * 100));
      }
    } catch {}
  }, [musicVolume, isEffectiveMuted, playerReady]);

  // Sync incoming play/pause/seek from room state
  useEffect(() => {
    const player = ytPlayerRef.current;
    if (!player || !playerReady || !currentTrack?.videoId) return;
    suppressEmitRef.current = true;
    try {
      const targetPos = Number(musicBotState.position || 0);
      const curPos = Number(player.getCurrentTime?.() || 0);
      if (musicBotState.isPlaying) {
        if (Math.abs(curPos - targetPos) > 2.5) {
          player.seekTo?.(targetPos, true);
        }
        player.playVideo?.();
      } else {
        player.pauseVideo?.();
      }
    } catch {}
    const t = setTimeout(() => {
      suppressEmitRef.current = false;
    }, 450);
    return () => clearTimeout(t);
  }, [
    musicBotState.isPlaying,
    musicBotState.position,
    musicBotState.updatedAt,
    currentTrack?.videoId,
    playerReady,
  ]);

  // Poll player progress bar every 800ms
  useEffect(() => {
    if (!playerReady || !currentTrack?.videoId) return;
    const timer = setInterval(() => {
      const player = ytPlayerRef.current;
      if (!player) return;
      try {
        const d = Number(player.getDuration?.() || 0);
        const c = Number(player.getCurrentTime?.() || 0);
        if (d > 0) setDurationSec(d);
        if (c >= 0) setPositionSec(c);
      } catch {}
    }, 800);
    return () => clearInterval(timer);
  }, [playerReady, currentTrack?.videoId]);

  if (!open && !currentTrack && !musicAudioShare.active) {
    return null;
  }

  async function handlePlayNow(e: React.FormEvent) {
    e.preventDefault();
    const q = queryInput.trim();
    if (!q) return;
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/music/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: q }),
      });
      const data = await res.json();
      if (!res.ok || !data.tracks?.length) {
        throw new Error(data.error || 'Could not find playable audio for that link or song.');
      }
      const playRes = await onPlayTracks(data.tracks, true);
      if (!playRes.ok) {
        setError(playRes.error || 'Failed to start Music Bot.');
      } else if (data.source === 'search' && data.tracks.length > 1) {
        setCorrectedQuery(data.correctedQuery || '');
        setSearchResults(data.tracks);
      } else {
        setCorrectedQuery('');
        setSearchResults([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to play song.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSearchOnly() {
    const q = queryInput.trim();
    if (!q) return;
    setError('');
    setLoading(true);
    try {
      const res = await fetch(`/api/music/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Search failed.');
      setCorrectedQuery(data.correctedQuery || '');
      setSearchResults(data.tracks || []);
      if (!data.tracks?.length) setError(`No songs found for "${q}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Music search failed.');
    } finally {
      setLoading(false);
    }
  }

  const queue = musicBotState.queue || [];
  const hasPrev = musicBotState.currentIndex > 0;
  const hasNext = musicBotState.currentIndex >= 0 && musicBotState.currentIndex < queue.length - 1;

  return (
    <div
      className={
        open
          ? 'rounded-2xl border border-[#1DB954]/30 bg-[#2b2d31] p-4 shadow-xl'
          : 'pointer-events-none h-0 overflow-hidden opacity-0'
      }
      aria-hidden={!open}
    >
      {/* Hidden YouTube audio player + remote WebRTC audio */}
      <div className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0">
        <div ref={ytContainerRef} />
      </div>
      <audio ref={remoteMusicAudioRef} autoPlay playsInline />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#1DB954]/20 text-[#1DB954]">
            <Disc3 className={`h-4 w-4 ${musicBotState.isPlaying ? 'animate-spin' : ''}`} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-white">Music Bot</h3>
              {currentTrack && (
                <span className="rounded-full bg-[#1DB954]/15 px-2 py-0.5 text-[10px] font-bold uppercase text-[#1DB954]">
                  {currentTrack.source === 'spotify'
                    ? 'Spotify → Full Audio'
                    : currentTrack.source === 'ytmusic'
                      ? 'YT Music'
                      : 'Full Audio'}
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
              Paste a Spotify link, YouTube Music link, or type any song name — plays full songs for everyone
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Volume Adjustor */}
          <div className="flex items-center gap-1.5 rounded-lg bg-[#1e1f22] px-2.5 py-1">
            <button
              type="button"
              onClick={() => setMusicMuted((m) => !m)}
              title={isEffectiveMuted ? 'Unmute Music Bot' : 'Mute Music Bot'}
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
              aria-label="Music Bot volume"
              title={`Music Volume (${isEffectiveMuted ? '0' : Math.round(musicVolume * 100)}%)`}
            />
            <span className="font-mono-code w-8 text-right text-[10px] font-semibold text-[#dbdee1]">
              {isEffectiveMuted ? '0%' : `${Math.round(musicVolume * 100)}%`}
            </span>
          </div>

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
              title="Broadcast your browser tab audio to everyone"
              className="inline-flex items-center gap-1 rounded-lg bg-[#1DB954]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[#1DB954] ring-1 ring-[#1DB954]/40 transition hover:bg-[#1DB954] hover:text-slate-950"
            >
              <Radio className="h-3 w-3" />
              Share Audio
            </button>
          )}

          {queue.length > 0 && (
            <button
              type="button"
              onClick={() => setShowQueue((q) => !q)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#1e1f22] px-2.5 py-1.5 text-[11px] font-medium text-[#dbdee1] hover:bg-white/10"
            >
              <ListMusic className="h-3.5 w-3.5" />
              Queue ({queue.length})
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#b5bac1] transition hover:bg-white/10 hover:text-white"
            title="Minimize Music Bot (music keeps playing)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Unified Song Name / YouTube Music / Spotify Link Input */}
      <form onSubmit={handlePlayNow} className="mt-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#949ba4]" />
          <input
            type="text"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Paste Spotify link, YouTube Music link, or type song name..."
            className="w-full rounded-xl bg-[#1e1f22] py-2 pl-9 pr-3 text-xs text-white placeholder-[#949ba4] outline-none focus:ring-2 focus:ring-[#1DB954] sm:text-sm"
          />
        </div>

        <button
          type="submit"
          disabled={loading || !queryInput.trim()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1DB954] px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-[#1ed760] disabled:opacity-45 sm:text-sm"
        >
          <Play className="h-3.5 w-3.5 fill-current" />
          {loading ? 'Loading...' : 'Play'}
        </button>

        <button
          type="button"
          onClick={handleSearchOnly}
          disabled={loading || !queryInput.trim()}
          className="inline-flex items-center gap-1 rounded-xl bg-[#1e1f22] px-3 py-2 text-xs font-semibold text-[#dbdee1] transition hover:bg-[#383a40] disabled:opacity-45"
        >
          <Search className="h-3.5 w-3.5" />
          Search
        </button>

        {currentTrack && (
          <button
            type="button"
            onClick={onClearMusic}
            className="inline-flex items-center gap-1 rounded-xl bg-[#f23f43]/15 px-3 py-2 text-xs font-semibold text-[#f23f43] transition hover:bg-[#f23f43] hover:text-white"
            title="Stop & clear Music Bot"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Stop
          </button>
        )}
      </form>

      {error && (
        <div className="mt-2 rounded-xl bg-[#f23f43]/15 px-3 py-2 text-xs text-[#f23f43]">
          {error}
        </div>
      )}

      {/* Search Results & Similar Songs */}
      {searchResults.length > 0 && (
        <div className="mt-3 rounded-xl bg-[#1e1f22] p-2.5">
          <div className="mb-2 flex items-center justify-between px-1 text-[11px] text-[#949ba4]">
            <span>
              {correctedQuery
                ? `Showing matching & similar songs for "${correctedQuery}"`
                : 'Matching & Similar Songs'}
            </span>
            <span>{searchResults.length} found</span>
          </div>
          <div className="grid max-h-52 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
          {searchResults.map((track) => (
            <div
              key={track.videoId}
              className="flex items-center gap-2 rounded-lg p-1.5 transition hover:bg-white/5"
            >
              <img
                src={track.thumbnail}
                alt=""
                className="h-10 w-10 shrink-0 rounded object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold text-white">{track.title}</div>
                <div className="truncate text-[10px] text-[#949ba4]">
                  {track.artist} {track.duration ? `• ${track.duration}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onPlayTracks([track], true)}
                className="rounded-lg bg-[#1DB954] p-1.5 text-slate-950 hover:bg-[#1ed760]"
                title="Play now for everyone"
              >
                <Play className="h-3 w-3 fill-current" />
              </button>
              <button
                type="button"
                onClick={() => onQueueAdd([track])}
                className="rounded-lg bg-[#2b2d31] p-1.5 text-[#dbdee1] hover:bg-white/15"
                title="Add to queue"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          ))}
          </div>
        </div>
      )}

      {/* Now Playing Card */}
      {currentTrack && (
        <div className="mt-3 rounded-xl border border-[#1DB954]/25 bg-[#1e1f22] p-3.5">
          <div className="flex flex-wrap items-center gap-3">
            {currentTrack.thumbnail ? (
              <img
                src={currentTrack.thumbnail}
                alt={currentTrack.title}
                className="h-14 w-14 shrink-0 rounded-lg object-cover shadow"
              />
            ) : (
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-[#1DB954]/15 text-[#1DB954]">
                <Music className="h-6 w-6" />
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold text-white">{currentTrack.title}</div>
              <div className="truncate text-xs text-[#b5bac1]">{currentTrack.artist}</div>
              {musicBotState.loadedBy && (
                <div className="mt-0.5 text-[10px] text-[#949ba4]">
                  Queued by {musicBotState.loadedBy}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!hasPrev}
                onClick={() =>
                  onPlaybackControl({
                    trackIndex: musicBotState.currentIndex - 1,
                    isPlaying: true,
                    position: 0,
                  })
                }
                className="rounded-lg bg-[#2b2d31] p-2 text-[#dbdee1] transition hover:bg-white/10 disabled:opacity-35"
                title="Previous song"
              >
                <SkipBack className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() =>
                  onPlaybackControl({
                    isPlaying: !musicBotState.isPlaying,
                    position: positionSec,
                  })
                }
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1DB954] text-slate-950 transition hover:bg-[#1ed760]"
                title={musicBotState.isPlaying ? 'Pause' : 'Play'}
              >
                {musicBotState.isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="h-4 w-4 translate-x-0.5 fill-current" />
                )}
              </button>

              <button
                type="button"
                disabled={!hasNext}
                onClick={() =>
                  onPlaybackControl({
                    trackIndex: musicBotState.currentIndex + 1,
                    isPlaying: true,
                    position: 0,
                  })
                }
                className="rounded-lg bg-[#2b2d31] p-2 text-[#dbdee1] transition hover:bg-white/10 disabled:opacity-35"
                title="Next song"
              >
                <SkipForward className="h-4 w-4" />
              </button>
            </div>
          </div>

          {durationSec > 0 && (
            <div className="mt-3 flex items-center gap-2 text-[10px] text-[#949ba4]">
              <span className="font-mono-code w-9 text-right">{formatTime(positionSec)}</span>
              <input
                type="range"
                min={0}
                max={Math.floor(durationSec)}
                value={Math.min(Math.floor(durationSec), Math.floor(positionSec))}
                onChange={(e) => {
                  const pos = Number(e.target.value);
                  setPositionSec(pos);
                  onPlaybackControl({ position: pos, isPlaying: musicBotState.isPlaying });
                }}
                className="h-1 flex-1 cursor-pointer accent-[#1DB954]"
                aria-label="Seek Music Bot track"
              />
              <span className="font-mono-code w-9">{formatTime(durationSec)}</span>
            </div>
          )}
        </div>
      )}

      {/* Queue */}
      {showQueue && queue.length > 1 && (
        <div className="mt-2.5 max-h-36 space-y-1 overflow-y-auto rounded-xl bg-[#1e1f22] p-2">
          {queue.map((item, idx) => {
            const isCurrent = idx === musicBotState.currentIndex;
            return (
              <div
                key={`${item.videoId}-${idx}`}
                className={`flex items-center gap-2 rounded-lg px-2 py-1 text-xs ${
                  isCurrent ? 'bg-[#1DB954]/15 text-[#1DB954]' : 'text-[#dbdee1] hover:bg-white/5'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onPlaybackControl({ trackIndex: idx, isPlaying: true, position: 0 })
                  }
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <span className="font-mono-code w-4 text-[10px] opacity-70">{idx + 1}.</span>
                  <span className="truncate font-medium">{item.title}</span>
                  <span className="truncate text-[10px] opacity-60">{item.artist}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onQueueRemove(idx)}
                  className="rounded p-1 text-[#949ba4] hover:bg-white/10 hover:text-[#f23f43]"
                  title="Remove from queue"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
