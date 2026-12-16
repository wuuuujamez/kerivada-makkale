import { Component, ErrorInfo, ReactNode, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import LandingPage from './pages/LandingPage';
import WatchPartyRoom from './pages/WatchPartyRoom';
import SpotifyCallback from './pages/SpotifyCallback';
import { getOrCreateUserId, getRecentRooms } from './utils/identity';
import {
  isShortcutInstalled,
  requestJoinNotifications,
  showServerJoinNotification,
} from './utils/notifications';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('AppErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-[#1e1f22] px-6 text-center text-white">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#2b2d31] p-6 shadow-2xl">
            <h2 className="text-lg font-bold">Something went wrong</h2>
            <p className="mt-2 text-xs text-[#b5bac1]">{this.state.message}</p>
            <div className="mt-5 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-xl bg-[#5865f2] px-4 py-2 text-xs font-bold text-white"
              >
                Reload App
              </button>
              <button
                type="button"
                onClick={() => {
                  window.location.href = '/';
                }}
                className="rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white"
              >
                Go Home
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();

  const roomMatch = location.pathname.match(/^\/room\/([^/]+)/i);
  const urlRoomId = roomMatch ? decodeURIComponent(roomMatch[1]).toUpperCase() : null;

  const [activeRoomId, setActiveRoomId] = useState<string | null>(urlRoomId);
  const [minimized, setMinimized] = useState(false);
  const [activeRoomName, setActiveRoomName] = useState<string>('');

  useEffect(() => {
    if (urlRoomId) {
      setActiveRoomId(urlRoomId);
      setMinimized(false);
    }
  }, [urlRoomId]);

  const effectiveRoomId = urlRoomId || activeRoomId;

  // Request notifications automatically when opened from installed Mobile/PC shortcut,
  // and notify device whenever someone joins one of the user's servers
  useEffect(() => {
    if (isShortcutInstalled() && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      requestJoinNotifications();
    }

    const selfId = getOrCreateUserId();
    const notifySocket = io({
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelayMax: 10000,
    });

    notifySocket.on(
      'server-member-joined',
      ({
        roomId,
        roomName,
        userId,
        userName,
      }: {
        roomId: string;
        roomName: string;
        userId: string;
        userName: string;
      }) => {
        if (!userId || userId === selfId) return;
        const myRooms = getRecentRooms();
        const isMyServer =
          roomId === effectiveRoomId ||
          myRooms.some((r) => r.id.toUpperCase() === roomId.toUpperCase());
        if (!isMyServer) return;

        showServerJoinNotification({ roomId, roomName, userName });
      }
    );

    return () => {
      notifySocket.disconnect();
    };
  }, [effectiveRoomId]);

  function handleMinimizeRoom(name?: string) {
    if (name) setActiveRoomName(name);
    setMinimized(true);
    navigate('/');
  }

  function handleRestoreRoom() {
    if (!activeRoomId) return;
    setMinimized(false);
    navigate(`/room/${activeRoomId}`);
  }

  function handleDisconnectRoom() {
    setActiveRoomId(null);
    setActiveRoomName('');
    setMinimized(false);
    if (urlRoomId) {
      navigate('/');
    }
  }

  const minimizedRoomInfo =
    activeRoomId && minimized
      ? { id: activeRoomId, name: activeRoomName || activeRoomId }
      : null;

  return (
    <AppErrorBoundary>
      {/* Keep active room mounted in the background when minimized so voice & audio stay live */}
      {effectiveRoomId && (
        <div className={minimized && !urlRoomId ? 'hidden' : 'block'}>
          <WatchPartyRoom
            key={effectiveRoomId}
            roomIdOverride={effectiveRoomId}
            onMinimize={handleMinimizeRoom}
            onRoomNameChange={setActiveRoomName}
            onLeave={handleDisconnectRoom}
          />
        </div>
      )}

      {(!effectiveRoomId || minimized) && !urlRoomId && (
        <Routes>
          <Route
            path="/"
            element={
              <LandingPage
                minimizedRoom={minimizedRoomInfo}
                onRestoreRoom={handleRestoreRoom}
                onDisconnectRoom={handleDisconnectRoom}
              />
            }
          />
          <Route path="/join/:roomId" element={<LandingPage autoOpenJoin />} />
          <Route path="/spotify-callback" element={<SpotifyCallback />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      )}
    </AppErrorBoundary>
  );
}
