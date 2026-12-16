// Generate a real 2-second silent WAV Blob URL so mobile OSes (Android Chrome / iOS Safari)
// recognize an active >1s media playback session and keep WebRTC mic & speaker alive in background.
let silentWavUrl: string | null = null;
let keepAliveAudio: HTMLAudioElement | null = null;
let keepAliveCtx: AudioContext | null = null;
let gestureBound = false;
let shouldKeepAlive = false;
let keepAlivePauseTimer: ReturnType<typeof setTimeout> | null = null;

function getSilentWavUrl(): string {
  if (silentWavUrl) return silentWavUrl;
  const sampleRate = 8000;
  const numSamples = sampleRate * 2; // 2 seconds
  const buffer = new ArrayBuffer(44 + numSamples);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true); // 8-bit
  writeStr(36, 'data');
  view.setUint32(40, numSamples, true);

  // 0x80 is digital silence for unsigned 8-bit PCM
  new Uint8Array(buffer, 44).fill(0x80);

  const blob = new Blob([buffer], { type: 'audio/wav' });
  silentWavUrl = URL.createObjectURL(blob);
  return silentWavUrl;
}

export function unlockAudioElement(el: HTMLAudioElement | null): Promise<boolean> {
  if (!el || el.srcObject) return Promise.resolve(false);
  try {
    el.src = getSilentWavUrl();
    el.loop = false;
    el.muted = true;
    return el
      .play()
      .then(() => {
        if (!el.srcObject) {
          el.pause();
          el.removeAttribute('src');
        }
        return true;
      })
      .catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

function unlockAndPlayNow() {
  if (!shouldKeepAlive || typeof document === 'undefined') return;
  try {
    if (!keepAliveAudio) {
      keepAliveAudio = document.createElement('audio');
      keepAliveAudio.src = getSilentWavUrl();
      keepAliveAudio.loop = true;
      keepAliveAudio.volume = 0.05;
      keepAliveAudio.setAttribute('playsinline', 'true');
      keepAliveAudio.setAttribute('webkit-playsinline', 'true');
      keepAliveAudio.style.display = 'none';
      keepAliveAudio.addEventListener('pause', () => {
        if (!shouldKeepAlive || !keepAliveAudio) return;
        keepAliveAudio.play().catch(() => {});
        if (keepAlivePauseTimer) clearTimeout(keepAlivePauseTimer);
        keepAlivePauseTimer = setTimeout(() => {
          if (shouldKeepAlive && keepAliveAudio?.paused) {
            keepAliveAudio.play().catch(() => {});
          }
        }, 250);
      });
      document.body.appendChild(keepAliveAudio);
    }
    if (keepAliveAudio.paused) {
      keepAliveAudio.play().catch(() => {});
    }

    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioCtx) {
      if (!keepAliveCtx) {
        keepAliveCtx = new AudioCtx();
        keepAliveCtx.addEventListener('statechange', () => {
          if (shouldKeepAlive && keepAliveCtx && keepAliveCtx.state === 'suspended') {
            keepAliveCtx.resume().catch(() => {});
          }
        });
        const osc = keepAliveCtx.createOscillator();
        const gain = keepAliveCtx.createGain();
        gain.gain.value = 0.00001;
        osc.connect(gain);
        gain.connect(keepAliveCtx.destination);
        osc.start();
      }
      if (keepAliveCtx.state === 'suspended') {
        keepAliveCtx.resume().catch(() => {});
      }
    }
  } catch {
    // Will retry on next user gesture
  }
}

function onUserGesture() {
  if (shouldKeepAlive) {
    unlockAndPlayNow();
  }
}

function onAndroidKeepAliveResume() {
  if (shouldKeepAlive) {
    unlockAndPlayNow();
    setTimeout(() => {
      if (shouldKeepAlive) unlockAndPlayNow();
    }, 250);
  }
}

export function startBackgroundAudioKeepAlive(): void {
  shouldKeepAlive = true;
  try {
    (window as any).AndroidBackground?.setCallActive?.(true);
  } catch {}
  if (typeof window !== 'undefined' && !gestureBound) {
    gestureBound = true;
    window.addEventListener('pointerdown', onUserGesture, { passive: true });
    window.addEventListener('touchstart', onUserGesture, { passive: true });
    window.addEventListener('keydown', onUserGesture, { passive: true });
    window.addEventListener('android-keep-alive-resume', onAndroidKeepAliveResume);
    document.addEventListener('visibilitychange', onAndroidKeepAliveResume);
  }
  unlockAndPlayNow();
}

export function stopBackgroundAudioKeepAlive(): void {
  shouldKeepAlive = false;
  try {
    (window as any).AndroidBackground?.setCallActive?.(false);
  } catch {}
  if (keepAliveAudio) {
    try {
      keepAliveAudio.pause();
      keepAliveAudio.remove();
    } catch {}
    keepAliveAudio = null;
  }
  if (keepAliveCtx) {
    try {
      keepAliveCtx.close();
    } catch {}
    keepAliveCtx = null;
  }
  syncWebCallNotification({ active: false, roomName: '', micOn: false, deafened: false });
}

export async function syncWebCallNotification({
  active,
  roomName,
  roomId,
  micOn,
  deafened,
}: {
  active: boolean;
  roomName: string;
  roomId?: string;
  micOn: boolean;
  deafened: boolean;
}): Promise<void> {
  // Native APK uses CallKeepAliveService notification bar instead
  if (typeof window === 'undefined' || (window as any).AndroidBackground) return;
  if (!('serviceWorker' in navigator) || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;

  try {
    const reg = await navigator.serviceWorker.ready;
    if (!reg) return;
    const tag = 'kerivada-active-call';

    if (!active || document.visibilityState === 'visible') {
      const existing = await reg.getNotifications({ tag });
      existing.forEach((n) => n.close());
      return;
    }

    const status = deafened
      ? 'Deafened • Tap to return to server'
      : micOn
        ? 'Mic ON • Speaker Active in Background'
        : 'Mic Muted • Speaker Active in Background';

    await reg.showNotification(`Voice Connected • ${roomName || 'Watch Party'}`, {
      body: status,
      icon: '/app-logo.jpg',
      badge: '/app-logo.jpg',
      tag,
      silent: true,
      requireInteraction: true,
      data: { url: roomId ? `/room/${roomId}` : '/' },
    } as NotificationOptions);
  } catch {
    // Ignore unsupported SW notification options
  }
}

export function updateBackgroundMediaSession({
  active,
  roomName,
  micOn,
  deafened = false,
  onToggleMic,
  onLeaveCall,
}: {
  active: boolean;
  roomName: string;
  micOn: boolean;
  deafened?: boolean;
  onToggleMic?: () => void;
  onLeaveCall?: () => void;
}): void {
  try {
    const bridge = (window as any).AndroidBackground;
    if (bridge?.setCallState) {
      bridge.setCallState(active, roomName || 'Watch Party', micOn, deafened);
    } else {
      bridge?.setCallActive?.(active);
    }
  } catch {}

  if (!('mediaSession' in navigator)) return;

  if (!active) {
    try {
      navigator.mediaSession.playbackState = 'none';
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.setActionHandler('play', null);
      navigator.mediaSession.setActionHandler('pause', null);
      navigator.mediaSession.setActionHandler('stop', null);
    } catch {}
    return;
  }

  try {
    if (typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `Voice Connected • ${roomName || 'Watch Party'}`,
        artist: deafened ? 'Deafened' : micOn ? 'Mic ON • Speaker Active' : 'Mic Muted • Speaker Active',
        album: 'kerivada makkale',
        artwork: [
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/app-logo.jpg', sizes: '768x1024', type: 'image/jpeg' },
        ],
      });
    }
    navigator.mediaSession.playbackState = 'playing';

    if (onToggleMic) {
      navigator.mediaSession.setActionHandler('play', () => onToggleMic());
      navigator.mediaSession.setActionHandler('pause', () => onToggleMic());
    }
    if (onLeaveCall) {
      navigator.mediaSession.setActionHandler('stop', () => onLeaveCall());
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
