import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import LandingPage from './pages/LandingPage';
import { getOrCreateUserId, getRecentRooms } from './utils/identity';
import {
  isShortcutInstalled,
  requestJoinNotifications,
  showServerJoinNotification,
} from './utils/notifications';

const WatchPartyRoom = lazy(() => import('./pages/WatchPartyRoom'));
const SpotifyCallback = lazy(() => import('./pages/SpotifyCallback'));

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();

  const roomMatch = location.pathname.match(/^\/room\/([^/]+)/i);
  const urlRoomId = roomMatch ? decodeURIComponent(roomMatch[1]) : null;

  const [activeRoomId, setActiveRoomId] = useState<string | null>(urlRoomId);
  const [minimized, setMinimized] = useState(false);
  const [activeRoomName, setActiveRoomName] = useState<string>('');

  useEffect(() => {
    if (urlRoomId) {
      setActiveRoomId(urlRoomId);
      setMinimized(false);
    }
  }, [urlRoomId]);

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
          roomId === activeRoomId || myRooms.some((r) => r.id.toUpperCase() === roomId.toUpperCase());
        if (!isMyServer) return;

        showServerJoinNotification({ roomId, roomName, userName });
      }
    );

    return () => {
      notifySocket.disconnect();
    };
  }, [activeRoomId]);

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
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#313338] text-sm text-[#dbdee1]">
          Loading കേറിവാട മക്കളെ...
        </div>
      }
    >
      {/* Keep active room mounted in the background when minimized so voice & audio stay live */}
      {activeRoomId && (
        <div className={minimized && !urlRoomId ? 'hidden' : 'block'}>
          <WatchPartyRoom
            key={activeRoomId}
            roomIdOverride={activeRoomId}
            onMinimize={handleMinimizeRoom}
            onRoomNameChange={setActiveRoomName}
            onLeave={handleDisconnectRoom}
          />
        </div>
      )}

      {(!activeRoomId || minimized) && !urlRoomId && (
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
    </Suspense>
  );
}
