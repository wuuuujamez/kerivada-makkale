import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  LogOut,
  Music,
  Play,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { SpotifyState } from '../types/watchParty';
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

interface SpotifySpaceProps {
  spotifyState: SpotifyState;
  open: boolean;
  deafened?: boolean;
  onClose: () => void;
  onSetSpotify: (url: string) => Promise<{ ok: boolean; error?: string }>;
}

const SAMPLE_SPOTIFY_URL = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M';

export default function SpotifySpace({
  spotifyState,
  open,
  deafened = false,
  onClose,
  onSetSpotify,
}: SpotifySpaceProps) {
  const [input, setInput] = useState(spotifyState.url || '');
  const [expanded, setExpanded] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Persistent Spotify Auth + Search state
  const [auth, setAuth] = useState<StoredSpotifyAuth | null>(() => getSavedSpotifyAuth());
  const [showSetup, setShowSetup] = useState(false);
  const [clientIdInput, setClientIdInput] = useState(() => getSavedSpotifyClientId());
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SpotifySearchTrack[]>([]);
  const [playlists, setPlaylists] = useState<SpotifySearchTrack[]>([]);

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

  const hasEmbed = Boolean(spotifyState.embedUrl);

  if (!open && !hasEmbed) {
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

  const iframeHeight =
    spotifyState.kind === 'track' || spotifyState.kind === 'episode'
      ? 152
      : expanded
        ? 352
        : 152;

  const redirectUri = getSpotifyRedirectUri();

  return (
    <div
      className={
        open
          ? 'rounded-2xl border border-[#1DB954]/30 bg-[#0c1320]/95 p-4 shadow-xl shadow-black/40'
          : 'pointer-events-none h-0 overflow-hidden opacity-0'
      }
      aria-hidden={!open}
    >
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
              {deafened && hasEmbed && (
                <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                  Deafened (pause Spotify)
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              {hasEmbed && spotifyState.loadedBy
                ? `Linked by ${spotifyState.loadedBy} • Plays for everyone in this space`
                : 'Link your Spotify (supports Google sign-in) and play any song or playlist'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {auth && (
            <button
              type="button"
              onClick={handleLogoutSpotify}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-rose-500/40 hover:text-rose-300"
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
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-white/10"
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
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-white/10"
              title={expanded ? 'Compact player' : 'Expand playlist'}
            >
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {expanded ? 'Mini' : 'Expand'}
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
            title="Minimize Spotify Space (music keeps playing)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Account Link / Persistent Login Section */}
      {!auth ? (
        <div className="mt-3 rounded-xl border border-[#1DB954]/25 bg-[#070b12]/80 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-white">
                Link Spotify with your Google Account
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                Sign in once to keep your Spotify connected, search any song, and access your playlists.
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
                className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10"
                title="Sign in on Spotify.com with Google so the player plays full tracks"
              >
                Browser Login
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>

          {showSetup && (
            <div className="mt-3 space-y-2 border-t border-white/10 pt-3 text-xs">
              <p className="text-[11px] text-slate-300">
                Enter your Spotify App Client ID (from{' '}
                <a
                  href="https://developer.spotify.com/dashboard"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#1DB954] underline"
                >
                  developer.spotify.com/dashboard
                </a>
                ) and add this Redirect URI to your app settings:
              </p>

              <div className="flex items-center gap-2">
                <code className="font-mono-code flex-1 truncate rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 text-[11px] text-emerald-300">
                  {redirectUri}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(redirectUri);
                    setCopiedRedirect(true);
                    setTimeout(() => setCopiedRedirect(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10"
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
                  className="font-mono-code flex-1 rounded-lg border border-white/10 bg-black/50 px-3 py-1.5 text-xs text-white outline-none focus:border-[#1DB954]"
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
        /* Logged-in Music Search & Personal Playlists */
        <div className="mt-3 space-y-2.5">
          <form onSubmit={handleSearch} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search any song, artist, or playlist on Spotify..."
                className="w-full rounded-xl border border-white/10 bg-[#070b12] py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 outline-none focus:border-[#1DB954] sm:text-sm"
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
            <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto rounded-xl border border-white/10 bg-[#070b12] p-2 sm:grid-cols-2">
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
                    <div className="truncate text-[10px] text-slate-400">{item.artists}</div>
                  </div>
                  <Play className="h-3.5 w-3.5 shrink-0 text-[#1DB954]" />
                </button>
              ))}
            </div>
          )}

          {playlists.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Your Playlists:
              </span>
              {playlists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => handlePlayTrackOrPlaylist(pl)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-[#1DB954]/50 hover:bg-[#1DB954]/15 hover:text-[#1DB954]"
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
          placeholder="Or paste any Spotify URL (https://open.spotify.com/track/... or playlist/...)"
          className="min-w-[220px] flex-1 rounded-xl border border-white/10 bg-[#070b12] px-3.5 py-2 text-xs text-white placeholder-slate-500 outline-none transition focus:border-[#1DB954] sm:text-sm"
        />

        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1DB954] px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-[#1ed760] disabled:opacity-45 sm:text-sm"
        >
          {loading ? 'Linking...' : 'Link & Play'}
        </button>

        {!hasEmbed && (
          <button
            type="button"
            onClick={() => {
              setInput(SAMPLE_SPOTIFY_URL);
              onSetSpotify(SAMPLE_SPOTIFY_URL);
            }}
            className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-white/10"
          >
            Sample Playlist
          </button>
        )}

        {hasEmbed && (
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500 hover:text-white"
            title="Clear Spotify embed"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        )}
      </form>

      {error && (
        <div className="mt-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Embedded Spotify Player */}
      {hasEmbed && (
        <div className="mt-3 overflow-hidden rounded-xl border border-white/10 bg-black">
          <iframe
            key={spotifyState.embedUrl}
            src={spotifyState.embedUrl}
            width="100%"
            height={iframeHeight}
            frameBorder="0"
            allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
            loading="lazy"
            title="Spotify Music Player"
            className="block w-full"
          />
        </div>
      )}
    </div>
  );
}
