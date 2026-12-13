// Minimal silent WAV (1 sample, 8kHz PCM) to hold mobile OS media/audio focus in background
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

let keepAliveAudio: HTMLAudioElement | null = null;

export function startBackgroundAudioKeepAlive(): void {
  if (typeof document === 'undefined') return;
  try {
    if (!keepAliveAudio) {
      keepAliveAudio = document.createElement('audio');
      keepAliveAudio.src = SILENT_WAV_DATA_URI;
      keepAliveAudio.loop = true;
      keepAliveAudio.volume = 0.001;
      keepAliveAudio.setAttribute('playsinline', 'true');
      keepAliveAudio.style.display = 'none';
      document.body.appendChild(keepAliveAudio);
    }
    keepAliveAudio.play().catch(() => {});
  } catch {
    // Ignore autoplay blocks until next user gesture
  }
}

export function stopBackgroundAudioKeepAlive(): void {
  if (!keepAliveAudio) return;
  try {
    keepAliveAudio.pause();
    keepAliveAudio.remove();
  } catch {}
  keepAliveAudio = null;
}

export function updateBackgroundMediaSession({
  active,
  roomName,
  micOn,
  onToggleMic,
}: {
  active: boolean;
  roomName: string;
  micOn: boolean;
  onToggleMic?: () => void;
}): void {
  if (!('mediaSession' in navigator)) return;

  if (!active) {
    try {
      navigator.mediaSession.playbackState = 'none';
      navigator.mediaSession.metadata = null;
    } catch {}
    return;
  }

  try {
    if (typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: roomName || 'കേറിവാട മക്കളെ',
        artist: micOn ? 'Voice & Speaker Active (Mic ON)' : 'Voice & Speaker Active (Mic Muted)',
        album: 'കേറിവാട മക്കളെ Watch Party',
      });
    }
    navigator.mediaSession.playbackState = 'playing';

    if (onToggleMic) {
      navigator.mediaSession.setActionHandler('play', () => onToggleMic());
      navigator.mediaSession.setActionHandler('pause', () => onToggleMic());
    }
  } catch {
    // Ignore unsupported MediaSession actions
  }
}

export async function acquireWakeLock(): Promise<WakeLockSentinel | null> {
  try {
    if ('wakeLock' in navigator && navigator.wakeLock?.request) {
      return await navigator.wakeLock.request('screen');
    }
  } catch {
    // WakeLock may be denied in battery-saver or unsupported browsers
  }
  return null;
}
