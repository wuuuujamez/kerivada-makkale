import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  ChevronDown,
  ExternalLink,
  Eye,
  EyeOff,
  Link2,
  Lock,
  Maximize2,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { LiveReaction, MediaState, ScreenShareState } from '../types/watchParty';
import { formatPlaybackTime } from '../utils/identity';

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const SAMPLE_STREAMS = [
  {
    label: 'Sample MP4 (Big Buck Bunny)',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
  },
  {
    label: 'Sample HLS Live (.m3u8)',
    url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
  },
  {
    label: 'Sample YouTube (Champions Highlight)',
    url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
  },
  {
    label: 'Test Blocked Site (espn.com)',
    url: 'https://www.espn.com',
  },
];

const AD_SEGMENT_PATTERNS = [
  /doubleclick\.net/i,
  /googlesyndication\.com/i,
  /googleadservices\.com/i,
  /adnxs\.com/i,
  /popads\.net/i,
  /adsterra\.com/i,
  /exoclick\.com/i,
  /propellerads\.com/i,
  /dai\.google\.com\/linear\/ad/i,
  /\/ima3/i,
];

function stripAdSegmentsFromM3u8(manifest: string): string {
  const lines = manifest.split('\n');
  const out: string[] = [];
  let skipNextUri = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (skipNextUri) {
      skipNextUri = false;
      continue;
    }
    if (AD_SEGMENT_PATTERNS.some((rx) => rx.test(line))) {
      // Remove preceding #EXTINF line if it belongs to this ad segment
      if (out.length > 0 && out[out.length - 1].startsWith('#EXTINF')) {
        out.pop();
      }
      continue;
    }
    if (line.startsWith('#EXTINF') && i + 1 < lines.length && AD_SEGMENT_PATTERNS.some((rx) => rx.test(lines[i + 1]))) {
      skipNextUri = true;
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

function createAdBlockingPlaylistLoader() {
  const BaseLoader = Hls.DefaultConfig.loader as any;
  return class AdBlockingPlaylistLoader extends BaseLoader {
    load(context: any, config: any, callbacks: any) {
      const origOnSuccess = callbacks.onSuccess;
      callbacks.onSuccess = (response: any, stats: any, ctx: any, networkDetails: any) => {
        if (typeof response?.data === 'string' && response.data.includes('#EXTM3U')) {
          response.data = stripAdSegmentsFromM3u8(response.data);
        }
        origOnSuccess(response, stats, ctx, networkDetails);
      };
      super.load(context, config, callbacks);
    }
  };
}

let ytApiPromise: Promise<void> | null = null;
function loadYouTubeApi(): Promise<void> {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    document.head.appendChild(script);
  });
  return ytApiPromise;
}

interface VolumePopoverButtonProps {
  volume: number;
  muted: boolean;
  open: boolean;
  onToggleOpen: () => void;
  onToggleMute: () => void;
  onChangeVolume: (val: number) => void;
  compact?: boolean;
}

function VolumePopoverButton({
  volume,
  muted,
  open,
  onToggleOpen,
  onToggleMute,
  onChangeVolume,
  compact = false,
}: VolumePopoverButtonProps) {
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggleOpen}
        className={
          compact
            ? 'inline-flex items-center gap-1.5 rounded-full bg-black/75 px-3 py-1 text-[11px] font-semibold text-white ring-1 ring-white/15 backdrop-blur-sm transition hover:bg-black/90'
            : 'inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white backdrop-blur-sm transition hover:bg-white/20'
        }
        title="Adjust stream volume"
      >
        {muted || volume === 0 ? (
          <VolumeX className="h-3.5 w-3.5 text-rose-400" />
        ) : (
          <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
        )}
        <span className="font-mono-code text-[11px]">{muted ? 'Muted' : `${Math.round(volume * 100)}%`}</span>
      </button>

      {open && (
        <div className="absolute right-0 top-full z-30 mt-2 flex w-48 items-center gap-2 rounded-xl border border-white/10 bg-[#0f172a]/95 p-3 shadow-2xl backdrop-blur-md">
          <button
            type="button"
            onClick={onToggleMute}
            className="rounded-lg p-1 text-slate-200 hover:bg-white/10"
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted || volume === 0 ? (
              <VolumeX className="h-4 w-4 text-rose-400" />
            ) : (
              <Volume2 className="h-4 w-4 text-emerald-400" />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => onChangeVolume(Number(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer accent-emerald-400"
            aria-label="Adjust stream volume"
          />
        </div>
      )}
    </div>
  );
}

interface VideoPlayerStageProps {
  mediaState: MediaState;
  screenShare: ScreenShareState;
  localScreenStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  canControlPlayback: boolean;
  canShareScreen: boolean;
  isHost: boolean;
  currentUserId: string;
  deafened?: boolean;
  serverClockOffsetMs: number;
  liveReactions: LiveReaction[];
  onLoadUrl: (url: string) => Promise<void>;
  onPlaybackControl: (payload: {
    action: 'play' | 'pause' | 'seek' | 'sync-heartbeat';
    currentTime: number;
    isPlaying?: boolean;
  }) => void;
  onRequestSync: () => void;
  onStartScreenShare: () => void;
  onStopScreenShare: () => void;
}

export default function VideoPlayerStage({
  mediaState,
  screenShare,
  localScreenStream,
  remoteScreenStream,
  canControlPlayback,
  canShareScreen,
  isHost,
  currentUserId,
  deafened = false,
  serverClockOffsetMs,
  liveReactions,
  onLoadUrl,
  onPlaybackControl,
  onRequestSync,
  onStartScreenShare,
  onStopScreenShare,
}: VideoPlayerStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const screenVideoRef = useRef<HTMLVideoElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const ytContainerRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<any>(null);
  const suppressSyncEmitRef = useRef(false);

  const [urlInput, setUrlInput] = useState(mediaState.url || '');
  const [loadingUrl, setLoadingUrl] = useState(false);
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [localPlaying, setLocalPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [syncBadge, setSyncBadge] = useState<{ label: string; ok: boolean }>({
    label: 'Synced',
    ok: true,
  });
  const [hideLocalScreenPreview, setHideLocalScreenPreview] = useState(false);
  const [volumePopoverOpen, setVolumePopoverOpen] = useState(false);
  const [adBlockerEnabled, setAdBlockerEnabled] = useState(true);
  const [iframeLoadError, setIframeLoadError] = useState(false);

  useEffect(() => {
    setUrlInput(mediaState.url || '');
    setIframeLoadError(false);
  }, [mediaState.url]);

  useEffect(() => {
    function handleFsChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const isLocalSharer = screenShare.active && screenShare.sharerId === currentUserId;

  // Bind screen-share MediaStream to screen video element
  useEffect(() => {
    const el = screenVideoRef.current;
    if (!el) return;
    const stream = isLocalSharer ? localScreenStream : remoteScreenStream;
    if (stream && el.srcObject !== stream) {
      el.srcObject = stream;
      el.play().catch(() => {});
    } else if (!stream) {
      el.srcObject = null;
    }
  }, [isLocalSharer, localScreenStream, remoteScreenStream, hideLocalScreenPreview, screenShare.active]);

  // Volume sync on shared screen video (uses unified overall stream volume)
  useEffect(() => {
    if (screenVideoRef.current) {
      screenVideoRef.current.volume = volume;
      screenVideoRef.current.muted = isLocalSharer || muted || deafened || volume === 0;
    }
  }, [volume, muted, deafened, isLocalSharer, screenShare.active]);

  // Compute expected playback timestamp compensated for server clock offset
  function getExpectedPlaybackTime() {
    if (!mediaState.isPlaying) return mediaState.currentTime || 0;
    const approxServerNow = Date.now() + serverClockOffsetMs;
    const elapsed = Math.max(0, (approxServerNow - mediaState.updatedAt) / 1000);
    return (mediaState.currentTime || 0) + elapsed * (mediaState.playbackRate || 1);
  }

  // Initialize Direct / HLS video element
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (mediaState.sourceType !== 'direct' && mediaState.sourceType !== 'hls') {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.removeAttribute('src');
      video.load();
      return;
    }

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (mediaState.sourceType === 'hls') {
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          ...(adBlockerEnabled ? { pLoader: createAdBlockingPlaylistLoader() as any } : {}),
        });
        hls.loadSource(mediaState.url);
        hls.attachMedia(video);
        hlsRef.current = hls;
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = mediaState.url;
      }
    } else {
      video.src = mediaState.url;
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [mediaState.url, mediaState.sourceType, adBlockerEnabled]);

  // Sync Direct / HLS video playback state when mediaState changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video || (mediaState.sourceType !== 'direct' && mediaState.sourceType !== 'hls')) return;

    const targetTime = getExpectedPlaybackTime();
    const drift = Math.abs((video.currentTime || 0) - targetTime);

    suppressSyncEmitRef.current = true;
    if (drift > 1.1 && Number.isFinite(targetTime)) {
      video.currentTime = targetTime;
      setSyncBadge({ label: `Resynced (${drift.toFixed(1)}s)`, ok: false });
      setTimeout(() => setSyncBadge({ label: 'Synced', ok: true }), 1800);
    } else {
      setSyncBadge({ label: 'Synced', ok: true });
    }

    if (mediaState.isPlaying) {
      video.play().catch(() => {
        // Browser may block unmuted autoplay until user interacts; try muted fallback
        video.muted = true;
        setMuted(true);
        video.play().catch(() => {});
      });
    } else {
      video.pause();
    }

    const t = setTimeout(() => {
      suppressSyncEmitRef.current = false;
    }, 350);
    return () => clearTimeout(t);
  }, [mediaState.isPlaying, mediaState.currentTime, mediaState.updatedAt, mediaState.url, mediaState.sourceType]);

  // Volume sync on HTML5 video, YouTube, and supported iframe embeds
  useEffect(() => {
    const effectiveMuted = muted || deafened;
    const effectiveVol = effectiveMuted ? 0 : volume;
    if (videoRef.current) {
      videoRef.current.volume = volume;
      videoRef.current.muted = effectiveMuted;
    }
    if (ytPlayerRef.current && typeof ytPlayerRef.current.setVolume === 'function') {
      ytPlayerRef.current.setVolume(Math.round(volume * 100));
      if (effectiveMuted) ytPlayerRef.current.mute();
      else ytPlayerRef.current.unMute();
    }
    if (iframeRef.current?.contentWindow) {
      const win = iframeRef.current.contentWindow;
      const pct = Math.round(effectiveVol * 100);
      try {
        win.postMessage(JSON.stringify({ method: 'setVolume', value: effectiveVol }), '*');
        win.postMessage(JSON.stringify({ event: 'command', func: effectiveMuted ? 'mute' : 'unMute', args: [] }), '*');
        win.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [pct] }), '*');
        win.postMessage({ type: 'setVolume', volume: effectiveVol, muted: effectiveMuted }, '*');
      } catch {}
    }
  }, [volume, muted, deafened]);

  // Initialize YouTube IFrame Player API
  useEffect(() => {
    if (mediaState.sourceType !== 'youtube' || !mediaState.videoId) {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {}
        ytPlayerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    loadYouTubeApi().then(() => {
      if (cancelled || !ytContainerRef.current) return;
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {}
      }

      ytPlayerRef.current = new window.YT.Player(ytContainerRef.current, {
        videoId: mediaState.videoId,
        host: adBlockerEnabled ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com',
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: mediaState.isPlaying ? 1 : 0,
          controls: canControlPlayback ? 1 : 0,
          modestbranding: 1,
          rel: 0,
          iv_load_policy: 3,
          playsinline: 1,
        },
        events: {
          onReady: (event: any) => {
            const targetTime = getExpectedPlaybackTime();
            if (targetTime > 1) {
              event.target.seekTo(targetTime, true);
            }
            if (mediaState.isPlaying) {
              event.target.playVideo();
            } else {
              event.target.pauseVideo();
            }
            setDuration(event.target.getDuration() || 0);
          },
          onStateChange: (event: any) => {
            if (!canControlPlayback || suppressSyncEmitRef.current) return;
            const YTState = window.YT?.PlayerState;
            const time = event.target.getCurrentTime?.() || 0;
            if (event.data === YTState?.PLAYING) {
              setLocalPlaying(true);
              onPlaybackControl({ action: 'play', currentTime: time, isPlaying: true });
            } else if (event.data === YTState?.PAUSED) {
              setLocalPlaying(false);
              onPlaybackControl({ action: 'pause', currentTime: time, isPlaying: false });
            }
          },
        },
      });
    });

    return () => {
      cancelled = true;
    };
  }, [mediaState.sourceType, mediaState.videoId]);

  // Sync YouTube player state when mediaState updates
  useEffect(() => {
    const player = ytPlayerRef.current;
    if (mediaState.sourceType !== 'youtube' || !player || typeof player.getCurrentTime !== 'function') {
      return;
    }
    const targetTime = getExpectedPlaybackTime();
    const current = player.getCurrentTime() || 0;
    const drift = Math.abs(current - targetTime);

    suppressSyncEmitRef.current = true;
    if (drift > 1.5) {
      player.seekTo(targetTime, true);
      setSyncBadge({ label: `Resynced (${drift.toFixed(1)}s)`, ok: false });
      setTimeout(() => setSyncBadge({ label: 'Synced', ok: true }), 1800);
    }

    const state = player.getPlayerState?.();
    const YTState = window.YT?.PlayerState;
    if (mediaState.isPlaying && state !== YTState?.PLAYING) {
      player.playVideo();
      setLocalPlaying(true);
    } else if (!mediaState.isPlaying && state === YTState?.PLAYING) {
      player.pauseVideo();
      setLocalPlaying(false);
    }

    const t = setTimeout(() => {
      suppressSyncEmitRef.current = false;
    }, 450);
    return () => clearTimeout(t);
  }, [mediaState.isPlaying, mediaState.currentTime, mediaState.updatedAt, mediaState.sourceType]);

  // Periodic host heartbeat + UI timer tick for direct/YouTube
  useEffect(() => {
    const timer = setInterval(() => {
      if (mediaState.sourceType === 'youtube' && ytPlayerRef.current?.getCurrentTime) {
        const t = ytPlayerRef.current.getCurrentTime() || 0;
        const d = ytPlayerRef.current.getDuration?.() || 0;
        setCurrentTime(t);
        if (d > 0) setDuration(d);
        const state = ytPlayerRef.current.getPlayerState?.();
        const playing = state === window.YT?.PlayerState?.PLAYING;
        setLocalPlaying(playing);
        if (canControlPlayback && playing) {
          onPlaybackControl({ action: 'sync-heartbeat', currentTime: t, isPlaying: true });
        }
      } else if ((mediaState.sourceType === 'direct' || mediaState.sourceType === 'hls') && videoRef.current) {
        const t = videoRef.current.currentTime || 0;
        setCurrentTime(t);
        if (Number.isFinite(videoRef.current.duration)) {
          setDuration(videoRef.current.duration);
        }
        const playing = !videoRef.current.paused;
        setLocalPlaying(playing);
        if (canControlPlayback && playing) {
          onPlaybackControl({ action: 'sync-heartbeat', currentTime: t, isPlaying: true });
        }
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [mediaState.sourceType, canControlPlayback]);

  async function handleSubmitUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!urlInput.trim() || !canControlPlayback) return;
    setLoadingUrl(true);
    setSamplesOpen(false);
    try {
      await onLoadUrl(urlInput.trim());
    } finally {
      setLoadingUrl(false);
    }
  }

  function toggleFullscreen() {
    const fsDoc = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => Promise<void> };
    const isCurrentlyFs = Boolean(document.fullscreenElement || fsDoc.webkitFullscreenElement);
    if (!isCurrentlyFs) {
      const target = (stageRef.current || screenVideoRef.current || videoRef.current) as
        | (HTMLElement & { webkitRequestFullscreen?: () => Promise<void> })
        | null;
      if (!target) return;
      if (target.requestFullscreen) {
        target.requestFullscreen().catch(() => {});
      } else if (target.webkitRequestFullscreen) {
        target.webkitRequestFullscreen();
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (fsDoc.webkitExitFullscreen) {
        fsDoc.webkitExitFullscreen();
      }
    }
  }

  function handlePlayPauseToggle() {
    if (!canControlPlayback) return;
    if (mediaState.sourceType === 'youtube' && ytPlayerRef.current) {
      const state = ytPlayerRef.current.getPlayerState?.();
      const t = ytPlayerRef.current.getCurrentTime?.() || 0;
      if (state === window.YT?.PlayerState?.PLAYING) {
        ytPlayerRef.current.pauseVideo();
        onPlaybackControl({ action: 'pause', currentTime: t, isPlaying: false });
      } else {
        ytPlayerRef.current.playVideo();
        onPlaybackControl({ action: 'play', currentTime: t, isPlaying: true });
      }
      return;
    }

    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
      onPlaybackControl({ action: 'play', currentTime: video.currentTime || 0, isPlaying: true });
    } else {
      video.pause();
      onPlaybackControl({ action: 'pause', currentTime: video.currentTime || 0, isPlaying: false });
    }
  }

  function handleSeek(newTime: number) {
    if (!canControlPlayback) return;
    if (mediaState.sourceType === 'youtube' && ytPlayerRef.current) {
      ytPlayerRef.current.seekTo(newTime, true);
      setCurrentTime(newTime);
      onPlaybackControl({ action: 'seek', currentTime: newTime, isPlaying: localPlaying });
      return;
    }
    if (videoRef.current) {
      videoRef.current.currentTime = newTime;
      setCurrentTime(newTime);
      onPlaybackControl({
        action: 'seek',
        currentTime: newTime,
        isPlaying: !videoRef.current.paused,
      });
    }
  }

  const twitchHost = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
  const twitchEmbedSrc =
    mediaState.sourceType === 'twitch' && mediaState.videoId
      ? mediaState.twitchKind === 'video'
        ? `https://player.twitch.tv/?video=${mediaState.videoId}&parent=${twitchHost}&autoplay=false`
        : `https://player.twitch.tv/?channel=${mediaState.videoId}&parent=${twitchHost}&autoplay=false`
      : '';

  return (
    <div className="flex flex-col gap-3">
      {/* Stream URL Input Bar */}
      <div className="relative flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-[#0c1320]/90 p-2.5">
        <form onSubmit={handleSubmitUrl} className="flex min-w-[240px] flex-1 items-center gap-2">
          <div className="relative flex flex-1 items-center">
            <Link2 className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              disabled={!canControlPlayback}
              placeholder={
                canControlPlayback
                  ? 'Paste YouTube, HLS (.m3u8), MP4, Twitch, or match stream URL...'
                  : 'Only the host can change the stream URL'
              }
              className="w-full rounded-xl border border-white/10 bg-[#070b12] py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={!canControlPlayback || loadingUrl || !urlInput.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
          >
            {loadingUrl ? 'Loading...' : 'Load'}
          </button>
        </form>

        {/* Quick Sample Streams for easy testing */}
        {canControlPlayback && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setSamplesOpen((o) => !o)}
              className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-white/10"
            >
              Samples
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            {samplesOpen && (
              <div className="absolute right-0 top-full z-30 mt-2 w-64 rounded-xl border border-white/10 bg-[#0f172a] p-1.5 shadow-2xl">
                {SAMPLE_STREAMS.map((sample) => (
                  <button
                    key={sample.url}
                    type="button"
                    onClick={() => {
                      setUrlInput(sample.url);
                      setSamplesOpen(false);
                      onLoadUrl(sample.url);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs text-slate-200 transition hover:bg-emerald-500/15 hover:text-emerald-300"
                  >
                    <span>{sample.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Ad & Popup Blocker Toggle */}
        <button
          type="button"
          onClick={() => setAdBlockerEnabled((b) => !b)}
          title={
            adBlockerEnabled
              ? 'Ad & Popup Blocker ON (blocks ad popups, redirects & HLS ad segments)'
              : 'Ad & Popup Blocker OFF'
          }
          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
            adBlockerEnabled
              ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
              : 'border border-white/10 bg-white/5 text-slate-400 hover:bg-white/10 hover:text-white'
          }`}
        >
          {adBlockerEnabled ? <ShieldCheck className="h-4 w-4" /> : <ShieldOff className="h-4 w-4" />}
          <span className="hidden sm:inline">{adBlockerEnabled ? 'Ad Block ON' : 'Ad Block OFF'}</span>
        </button>

        {/* Overall Stream Volume (hover volume icon to adjust for Link or Screen Share) */}
        <div className="group/vol relative flex items-center rounded-xl border border-white/10 bg-white/5 px-2.5 py-2 transition hover:border-emerald-500/40">
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            title={muted || deafened ? 'Unmute stream' : `Overall Stream Volume (${Math.round(volume * 100)}%)`}
            className="flex items-center gap-1.5 text-slate-200"
          >
            {muted || volume === 0 || deafened ? (
              <VolumeX className="h-4 w-4 text-rose-400" />
            ) : (
              <Volume2 className="h-4 w-4 text-emerald-400" />
            )}
          </button>
          <div className="flex w-0 items-center gap-1.5 overflow-hidden opacity-0 transition-all duration-200 group-hover/vol:ml-2 group-hover/vol:w-28 group-hover/vol:opacity-100">
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted || deafened ? 0 : volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                if (v > 0 && muted) setMuted(false);
              }}
              className="h-1.5 w-20 cursor-pointer accent-emerald-400"
              aria-label="Overall stream volume"
            />
            <span className="font-mono-code w-7 text-right text-[10px] font-semibold text-slate-200">
              {muted || deafened ? '0%' : `${Math.round(volume * 100)}%`}
            </span>
          </div>
        </div>

        {/* Screen Share CTA right on the bar */}
        {screenShare.active && (isLocalSharer || isHost) ? (
          <button
            type="button"
            onClick={onStopScreenShare}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-300 ring-1 ring-rose-500/40 transition hover:bg-rose-500 hover:text-white"
          >
            <MonitorOff className="h-4 w-4" />
            {isLocalSharer ? 'Stop Sharing' : 'Stop Guest Share'}
          </button>
        ) : (
          <button
            type="button"
            disabled={!canShareScreen}
            onClick={onStartScreenShare}
            title={canShareScreen ? 'Share screen, window, or tab' : 'Host disabled guest screen sharing'}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-500 hover:text-slate-950 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <MonitorUp className="h-4 w-4" />
            Share Screen
          </button>
        )}
      </div>

      {/* Main Viewing Stage */}
      <div
        ref={stageRef}
        className="group relative aspect-video w-full overflow-hidden rounded-2xl border border-white/10 bg-[#05080f] shadow-2xl"
      >
        {/* CASE 1: Active Screen Share */}
        {screenShare.active ? (
          <div className="relative flex h-full w-full flex-col bg-black">
            {/* Top Screen Share HUD */}
            <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/80 via-black/40 to-transparent px-4 py-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-3 py-1 text-xs font-semibold text-rose-300 ring-1 ring-rose-500/40">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-rose-400" />
                  LIVE SCREEN SHARE
                </span>
                <span className="text-xs font-medium text-slate-200">
                  {isLocalSharer ? 'You are presenting' : `Presented by ${screenShare.sharerName}`}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {isLocalSharer && (
                  <button
                    type="button"
                    onClick={() => setHideLocalScreenPreview((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white backdrop-blur-sm transition hover:bg-white/20"
                  >
                    {hideLocalScreenPreview ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    {hideLocalScreenPreview ? 'Show Preview' : 'Hide Preview'}
                  </button>
                )}

                {!isLocalSharer && (
                  <div className="group/vol flex items-center rounded-lg bg-black/60 px-2 py-1.5 backdrop-blur-md">
                    <button
                      type="button"
                      onClick={() => setMuted((m) => !m)}
                      className="rounded p-0.5 text-slate-200 hover:bg-white/10"
                      title={muted || deafened ? 'Unmute shared screen audio' : 'Hover to adjust shared screen volume'}
                    >
                      {muted || volume === 0 || deafened ? (
                        <VolumeX className="h-4 w-4 text-rose-400" />
                      ) : (
                        <Volume2 className="h-4 w-4 text-emerald-400" />
                      )}
                    </button>
                    <div className="flex w-0 items-center gap-1.5 overflow-hidden opacity-0 transition-all duration-200 group-hover/vol:ml-1.5 group-hover/vol:w-28 group-hover/vol:opacity-100">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted || deafened ? 0 : volume}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setVolume(v);
                          if (v > 0 && muted) setMuted(false);
                        }}
                        className="h-1.5 w-20 cursor-pointer accent-emerald-400"
                        aria-label="Adjust shared screen volume"
                      />
                      <span className="font-mono-code w-7 text-right text-[11px] font-semibold text-white">
                        {muted || deafened ? '0%' : `${Math.round(volume * 100)}%`}
                      </span>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold text-white backdrop-blur-sm transition hover:bg-emerald-500 hover:text-slate-950"
                  title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Shared Screen'}
                >
                  {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                  <span className="hidden sm:inline">{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
                </button>
              </div>
            </div>

            {isLocalSharer && hideLocalScreenPreview ? (
              <div className="flex h-full w-full flex-col items-center justify-center bg-[#090f1a] p-6 text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-400">
                  <MonitorUp className="h-8 w-8" />
                </div>
                <h3 className="mt-4 text-lg font-bold text-white">You are sharing your screen</h3>
                <p className="mt-1 max-w-md text-xs text-slate-400">
                  Preview is hidden to avoid mirror feedback. Friends in the room are seeing your live screen.
                </p>
                <div className="mt-5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setHideLocalScreenPreview(false)}
                    className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-semibold text-white hover:bg-white/10"
                  >
                    Show Local Preview
                  </button>
                  <button
                    type="button"
                    onClick={onStopScreenShare}
                    className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400"
                  >
                    Stop Screen Share
                  </button>
                </div>
              </div>
            ) : !isLocalSharer && !remoteScreenStream ? (
              <div className="flex h-full w-full flex-col items-center justify-center bg-[#090f1a] p-6 text-center">
                <RefreshCw className="h-8 w-8 animate-spin text-cyan-400" />
                <p className="mt-3 text-sm font-medium text-slate-200">
                  Connecting to {screenShare.sharerName}&apos;s screen stream via WebRTC...
                </p>
              </div>
            ) : (
              <>
                <video
                  ref={screenVideoRef}
                  autoPlay
                  playsInline
                  muted={isLocalSharer || muted || deafened || volume === 0}
                  onDoubleClick={toggleFullscreen}
                  className="h-full w-full cursor-pointer object-contain"
                />
                {/* Bottom-right Fullscreen Icon for Shared Screen */}
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  title={isFullscreen ? 'Exit Fullscreen' : 'Make Shared Screen Fullscreen'}
                  className="absolute bottom-3 right-3 z-20 flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-black/70 text-white shadow-lg backdrop-blur-md transition hover:scale-105 hover:border-emerald-400/60 hover:bg-emerald-500 hover:text-slate-950"
                >
                  {isFullscreen ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
                </button>
              </>
            )}
          </div>
        ) : mediaState.sourceType === 'none' ? (
          /* CASE 2: No Stream Loaded Yet */
          <div className="stadium-grid flex h-full w-full flex-col items-center justify-center p-6 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 shadow-lg shadow-emerald-500/10">
              <Sparkles className="h-7 w-7" />
            </div>
            <h3 className="font-display mt-4 text-xl font-bold text-white">Ready for Kickoff</h3>
            <p className="mt-2 max-w-md text-xs leading-relaxed text-slate-400 sm:text-sm">
              {canControlPlayback
                ? 'Paste a live stream link above (YouTube, HLS .m3u8, MP4, Twitch) or share your browser tab directly using Screen Share.'
                : 'Waiting for the host to load a stream or start sharing their screen.'}
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              {canShareScreen && (
                <button
                  type="button"
                  onClick={onStartScreenShare}
                  className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
                >
                  <MonitorUp className="h-4 w-4" />
                  Share Match Tab / Screen
                </button>
              )}
              {canControlPlayback && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput(SAMPLE_STREAMS[0].url);
                    onLoadUrl(SAMPLE_STREAMS[0].url);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-white/10"
                >
                  <Play className="h-4 w-4 text-emerald-400" />
                  Try Sample Stream
                </button>
              )}
            </div>
          </div>
        ) : mediaState.sourceType === 'blocked' ? (
          /* CASE 3: Blocked / Non-Embeddable Streaming Website */
          <div className="flex h-full w-full flex-col items-center justify-center bg-[#090e18] p-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/15 text-amber-400">
              <ShieldAlert className="h-7 w-7" />
            </div>
            <h3 className="mt-4 text-lg font-bold text-white">
              {mediaState.hostname || 'This website'} Cannot Be Embedded
            </h3>
            <p className="mt-2 max-w-lg text-xs leading-relaxed text-slate-300 sm:text-sm">
              {mediaState.reason ||
                'Many sports broadcasters block iframe embedding for security and DRM. Open the match in its own browser tab and share that tab with the room!'}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {canShareScreen && (
                <button
                  type="button"
                  onClick={onStartScreenShare}
                  className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-xs font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:bg-cyan-400 sm:text-sm"
                >
                  <MonitorUp className="h-4 w-4" />
                  Share Screen Instead
                </button>
              )}
              {mediaState.url && (
                <a
                  href={mediaState.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-white/10 sm:text-sm"
                >
                  Open Stream in New Tab
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>
        ) : mediaState.sourceType === 'youtube' ? (
          /* CASE 4: YouTube IFrame Player */
          <div className="relative h-full w-full bg-black">
            <div ref={ytContainerRef} className="h-full w-full" />
            <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex items-center justify-between px-4">
              {!canControlPlayback ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-black/75 px-3 py-1 text-[11px] font-medium text-slate-200 backdrop-blur-sm">
                  <Lock className="h-3 w-3 text-amber-400" />
                  Playback controlled by host
                </span>
              ) : (
                <span />
              )}

              <div className="pointer-events-auto flex items-center gap-2">
                <VolumePopoverButton
                  compact
                  volume={volume}
                  muted={muted}
                  open={volumePopoverOpen}
                  onToggleOpen={() => setVolumePopoverOpen((o) => !o)}
                  onToggleMute={() => setMuted((m) => !m)}
                  onChangeVolume={(v) => {
                    setVolume(v);
                    if (v > 0 && muted) setMuted(false);
                  }}
                />

                {!canControlPlayback && (
                  <button
                    type="button"
                    onClick={onRequestSync}
                    className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/40 backdrop-blur-sm hover:bg-emerald-500/30"
                  >
                    <RefreshCw className="h-3 w-3" />
                    {syncBadge.label}
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : mediaState.sourceType === 'direct' || mediaState.sourceType === 'hls' ? (
          /* CASE 5: Direct Video or HLS (.m3u8) with Custom Broadcast Controls */
          <div className="relative h-full w-full bg-black">
            <video
              ref={videoRef}
              playsInline
              onClick={canControlPlayback ? handlePlayPauseToggle : undefined}
              onPlay={() => {
                setLocalPlaying(true);
                if (canControlPlayback && !suppressSyncEmitRef.current) {
                  onPlaybackControl({
                    action: 'play',
                    currentTime: videoRef.current?.currentTime || 0,
                    isPlaying: true,
                  });
                }
              }}
              onPause={() => {
                setLocalPlaying(false);
                if (canControlPlayback && !suppressSyncEmitRef.current) {
                  onPlaybackControl({
                    action: 'pause',
                    currentTime: videoRef.current?.currentTime || 0,
                    isPlaying: false,
                  });
                }
              }}
              onTimeUpdate={() => {
                if (videoRef.current) setCurrentTime(videoRef.current.currentTime || 0);
              }}
              onLoadedMetadata={() => {
                if (videoRef.current && Number.isFinite(videoRef.current.duration)) {
                  setDuration(videoRef.current.duration);
                }
              }}
              className="h-full w-full object-contain"
            />

            {/* Top Sync HUD */}
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/70 to-transparent px-4 py-3">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold backdrop-blur-sm ${
                    syncBadge.ok
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/30'
                      : 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/30'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${syncBadge.ok ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                  {syncBadge.label}
                </span>
                {mediaState.title && (
                  <span className="hidden rounded-full bg-black/50 px-2.5 py-1 text-[11px] text-slate-300 sm:inline">
                    {mediaState.title}
                  </span>
                )}
              </div>

              {!canControlPlayback && (
                <button
                  type="button"
                  onClick={onRequestSync}
                  className="pointer-events-auto inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-[11px] font-medium text-white backdrop-blur-sm transition hover:bg-white/20"
                >
                  <RefreshCw className="h-3 w-3" />
                  Resync to Host
                </button>
              )}
            </div>

            {/* Bottom Control Bar */}
            <div className="absolute inset-x-0 bottom-0 flex flex-col gap-2 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-4 pb-3 pt-8">
              {/* Seek Slider */}
              <div className="flex items-center gap-3">
                <span className="font-mono-code w-11 text-[11px] text-slate-300">
                  {formatPlaybackTime(currentTime)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={duration || 100}
                  step={0.5}
                  value={Math.min(currentTime, duration || 100)}
                  disabled={!canControlPlayback || !duration}
                  onChange={(e) => handleSeek(Number(e.target.value))}
                  className="h-1.5 flex-1 cursor-pointer appearance-none rounded-lg bg-white/20 accent-emerald-400 disabled:cursor-default"
                />
                <span className="font-mono-code w-11 text-right text-[11px] text-slate-400">
                  {duration ? formatPlaybackTime(duration) : 'LIVE'}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!canControlPlayback}
                    onClick={handlePlayPauseToggle}
                    title={canControlPlayback ? (localPlaying ? 'Pause for everyone' : 'Play for everyone') : 'Host controls playback'}
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 text-white transition hover:bg-emerald-500 hover:text-slate-950 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {localPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  </button>

                  {!canControlPlayback && (
                    <span className="hidden items-center gap-1 text-[11px] text-slate-400 sm:inline-flex">
                      <Lock className="h-3 w-3" /> Host Sync Active
                    </span>
                  )}

                  <div className="group/vol ml-2 flex items-center rounded-lg bg-white/10 px-2 py-1">
                    <button
                      type="button"
                      onClick={() => setMuted((m) => !m)}
                      className="rounded p-0.5 text-slate-200 transition hover:bg-white/10"
                      title={muted ? 'Unmute stream' : 'Hover to adjust stream volume'}
                    >
                      {muted || volume === 0 || deafened ? (
                        <VolumeX className="h-4 w-4 text-rose-400" />
                      ) : (
                        <Volume2 className="h-4 w-4 text-emerald-400" />
                      )}
                    </button>
                    <div className="flex w-0 items-center gap-1.5 overflow-hidden opacity-0 transition-all duration-200 group-hover/vol:ml-1.5 group-hover/vol:w-28 group-hover/vol:opacity-100">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted || deafened ? 0 : volume}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setVolume(v);
                          if (v > 0 && muted) setMuted(false);
                        }}
                        className="h-1.5 w-20 cursor-pointer accent-emerald-400"
                        aria-label="Stream volume"
                      />
                      <span className="font-mono-code w-7 text-right text-[11px] text-slate-200">
                        {muted || deafened ? '0%' : `${Math.round(volume * 100)}%`}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="rounded-lg p-1.5 text-slate-200 transition hover:bg-white/10"
                  title="Fullscreen"
                >
                  {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* CASE 6: Vimeo / Twitch / Generic Embeddable Iframe */
          <div className="relative flex h-full w-full flex-col bg-black">
            <iframe
              ref={iframeRef}
              key={`${mediaState.embedUrl}-${adBlockerEnabled ? 'sb' : 'raw'}`}
              src={mediaState.sourceType === 'twitch' ? twitchEmbedSrc : mediaState.embedUrl}
              title={mediaState.title || 'Embedded Stream'}
              className="h-full w-full flex-1 border-0"
              sandbox={
                adBlockerEnabled
                  ? 'allow-scripts allow-same-origin allow-forms allow-presentation allow-encrypted-media'
                  : undefined
              }
              allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
              allowFullScreen
              onError={() => setIframeLoadError(true)}
            />
            <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-[#0b111d] px-3 py-2 text-[11px] text-slate-300">
              <div className="flex items-center gap-2 truncate">
                {adBlockerEnabled ? (
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                )}
                <span className="truncate">
                  {iframeLoadError
                    ? 'This site failed to load inside an embed.'
                    : adBlockerEnabled
                      ? 'Ad & popup blocker active (popups/redirects blocked). If a stream needs popups, toggle Ad Block OFF or use Screen Share.'
                      : 'External iframe loaded. If playback is blocked or out of sync, use Screen Share.'}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {/* Hover-Minimized Volume Adjustor for Embedded Stream */}
                <div className="group/vol flex items-center rounded-lg bg-white/10 px-2 py-1">
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    className="rounded p-0.5 text-slate-200 hover:bg-white/10"
                    title={muted || deafened ? 'Unmute stream' : 'Hover to adjust stream volume'}
                  >
                    {muted || volume === 0 || deafened ? (
                      <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                    )}
                  </button>
                  <div className="flex w-0 items-center gap-1.5 overflow-hidden opacity-0 transition-all duration-200 group-hover/vol:ml-1.5 group-hover/vol:w-24 group-hover/vol:opacity-100">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={muted || deafened ? 0 : volume}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setVolume(v);
                        if (v > 0 && muted) setMuted(false);
                      }}
                      className="h-1 w-16 cursor-pointer accent-emerald-400"
                      aria-label="Adjust embedded stream volume"
                      title="Adjust stream volume (for custom cross-origin sites, also use the player speaker icon or Share Screen)"
                    />
                    <span className="font-mono-code w-7 text-right text-[10px] font-semibold text-slate-200">
                      {muted || deafened ? '0%' : `${Math.round(volume * 100)}%`}
                    </span>
                  </div>
                </div>

                {canShareScreen && (
                  <button
                    type="button"
                    onClick={onStartScreenShare}
                    title="Share this tab with full room volume & audio control"
                    className="inline-flex items-center gap-1 rounded-lg bg-cyan-500/20 px-2.5 py-1 font-semibold text-cyan-300 transition hover:bg-cyan-500 hover:text-slate-950"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    Share Screen (Room Volume)
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="rounded-lg bg-white/10 p-1 text-white hover:bg-white/20"
                >
                  {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Floating Live Reactions Overlay */}
        <div className="pointer-events-none absolute bottom-14 right-6 z-30 flex flex-col items-end gap-1">
          {liveReactions.map((r) => (
            <div
              key={r.id}
              className="animate-float-reaction flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 text-lg shadow-lg backdrop-blur-sm"
            >
              <span>{r.emoji}</span>
              <span className="text-[11px] font-semibold text-slate-200">{r.senderName}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
