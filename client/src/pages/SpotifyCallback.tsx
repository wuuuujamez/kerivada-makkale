import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Music, RefreshCw } from 'lucide-react';
import { completeSpotifyOAuth } from '../utils/spotifyAuth';

export default function SpotifyCallback() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState('');

  useEffect(() => {
    const err = searchParams.get('error');
    const code = searchParams.get('code');

    if (err) {
      setError(`Spotify login cancelled or denied (${err}).`);
      return;
    }
    if (!code) {
      setError('No authorization code returned from Spotify.');
      return;
    }

    completeSpotifyOAuth(code)
      .then((returnPath) => {
        navigate(returnPath, { replace: true });
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : 'Spotify login failed.');
      });
  }, [searchParams, navigate]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#070b12] px-4 text-center text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-[#1DB954]/30 bg-[#0c1320] p-8 shadow-2xl">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1DB954]/20 text-[#1DB954]">
          {error ? <Music className="h-6 w-6" /> : <RefreshCw className="h-6 w-6 animate-spin" />}
        </div>
        <h1 className="mt-4 text-lg font-bold text-white">
          {error ? 'Spotify Connection Failed' : 'Connecting Your Spotify Account...'}
        </h1>
        <p className="mt-2 text-xs text-slate-400">
          {error || 'Saving your login and returning to your watch party room.'}
        </p>
        {error && (
          <button
            type="button"
            onClick={() => {
              const returnPath = sessionStorage.getItem('arenasync_spotify_return_path') || '/';
              navigate(returnPath, { replace: true });
            }}
            className="mt-5 rounded-xl bg-[#1DB954] px-5 py-2 text-xs font-bold text-slate-950 hover:bg-[#1ed760]"
          >
            Back to കേറിവാട മക്കളെ
          </button>
        )}
      </div>
    </div>
  );
}
