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
        artist: micOn ? 'Voice & Audio Active (Mic ON)' : 'Voice & Audio Active (Mic Muted)',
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
