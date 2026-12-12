import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import LandingPage from './pages/LandingPage';

const WatchPartyRoom = lazy(() => import('./pages/WatchPartyRoom'));
const SpotifyCallback = lazy(() => import('./pages/SpotifyCallback'));

export default function App() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#070b12] text-sm text-slate-300">
          Loading ArenaSync...
        </div>
      }
    >
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/room/:roomId" element={<WatchPartyRoom />} />
        <Route path="/join/:roomId" element={<LandingPage autoOpenJoin />} />
        <Route path="/spotify-callback" element={<SpotifyCallback />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
