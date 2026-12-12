const SPOTIFY_AUTH_KEY = 'arenasync_spotify_auth';
const SPOTIFY_CLIENT_ID_KEY = 'arenasync_spotify_client_id';
const SPOTIFY_VERIFIER_KEY = 'arenasync_spotify_pkce_verifier';
const SPOTIFY_RETURN_PATH_KEY = 'arenasync_spotify_return_path';

export interface SpotifyUserProfile {
  id: string;
  display_name: string;
  email?: string;
  product?: string;
  images?: Array<{ url: string }>;
}

export const SPOTIFY_SCOPES =
  'streaming user-read-private user-read-email user-read-playback-state user-modify-playback-state playlist-read-private playlist-read-collaborative';

export interface StoredSpotifyAuth {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  clientId: string;
  scopes?: string;
  user: SpotifyUserProfile;
}

export function hasStreamingScope(auth: StoredSpotifyAuth | null): boolean {
  if (!auth?.scopes) return false;
  return auth.scopes.split(/\s+/).includes('streaming');
}

export interface SpotifySearchTrack {
  id: string;
  name: string;
  artists: string;
  albumArt: string;
  url: string;
  kind: 'track' | 'playlist' | 'album';
}

export function getSpotifyRedirectUri(): string {
  return `${window.location.origin}/spotify-callback`;
}

export function getSavedSpotifyClientId(): string {
  return (
    import.meta.env.VITE_SPOTIFY_CLIENT_ID ||
    localStorage.getItem(SPOTIFY_CLIENT_ID_KEY) ||
    ''
  );
}

export function saveSpotifyClientId(clientId: string): void {
  if (clientId.trim()) {
    localStorage.setItem(SPOTIFY_CLIENT_ID_KEY, clientId.trim());
  }
}

export function getSavedSpotifyAuth(): StoredSpotifyAuth | null {
  try {
    const raw = localStorage.getItem(SPOTIFY_AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSpotifyAuth;
    if (!parsed?.accessToken || !parsed?.user?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSpotifyAuth(): void {
  localStorage.removeItem(SPOTIFY_AUTH_KEY);
}

function base64UrlEncode(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateRandomString(length: number): string {
  const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const values = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  for (let i = 0; i < length; i++) {
    out += charset[values[i] % charset.length];
  }
  return out;
}

export async function startSpotifyOAuth(
  clientId: string,
  returnPath: string,
  loginHint?: string
): Promise<void> {
  const cleanId = clientId.trim();
  if (!cleanId) {
    throw new Error('Spotify Client ID is required.');
  }
  saveSpotifyClientId(cleanId);

  const verifier = generateRandomString(64);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64UrlEncode(digest);

  sessionStorage.setItem(SPOTIFY_VERIFIER_KEY, verifier);
  sessionStorage.setItem(SPOTIFY_RETURN_PATH_KEY, returnPath || '/');
  sessionStorage.setItem('arenasync_spotify_reopen', '1');

  const params = new URLSearchParams({
    client_id: cleanId,
    response_type: 'code',
    redirect_uri: getSpotifyRedirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: SPOTIFY_SCOPES,
    show_dialog: 'true',
  });
  if (loginHint?.trim()) {
    params.set('login_hint', loginHint.trim());
  }

  window.location.href = `https://accounts.spotify.com/authorize?${params.toString()}`;
}

async function readResponseSafely(res: Response): Promise<{ json: any; text: string }> {
  const text = await res.text();
  try {
    return { json: JSON.parse(text), text };
  } catch {
    return { json: null, text };
  }
}

export async function completeSpotifyOAuth(code: string): Promise<string> {
  const verifier = sessionStorage.getItem(SPOTIFY_VERIFIER_KEY);
  const clientId = getSavedSpotifyClientId();
  const returnPath = sessionStorage.getItem(SPOTIFY_RETURN_PATH_KEY) || '/';

  if (!verifier || !clientId) {
    throw new Error('Missing Spotify PKCE session. Please try linking again.');
  }

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: getSpotifyRedirectUri(),
    code_verifier: verifier,
  });

  const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const { json: tokenData, text: tokenText } = await readResponseSafely(tokenRes);
  if (!tokenRes.ok || !tokenData?.access_token) {
    throw new Error(
      tokenData?.error_description || tokenData?.error || tokenText || 'Spotify login failed.'
    );
  }

  const meRes = await fetch('https://api.spotify.com/v1/me', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const { json: meJson, text: meText } = await readResponseSafely(meRes);
  if (!meRes.ok || !meJson?.id) {
    const detail = meJson?.error?.message || meText.trim() || `HTTP ${meRes.status}`;
    throw new Error(
      `Spotify API rejected this account (${detail}). Make sure the Spotify Developer App owner has an active Spotify Premium subscription and this email is added under "Users and Access" in developer.spotify.com/dashboard.`
    );
  }
  const user = meJson as SpotifyUserProfile;

  const stored: StoredSpotifyAuth = {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresAt: Date.now() + (Number(tokenData.expires_in) || 3600) * 1000 - 60_000,
    clientId,
    scopes: tokenData.scope || SPOTIFY_SCOPES,
    user,
  };
  localStorage.setItem(SPOTIFY_AUTH_KEY, JSON.stringify(stored));
  sessionStorage.removeItem(SPOTIFY_VERIFIER_KEY);
  sessionStorage.removeItem(SPOTIFY_RETURN_PATH_KEY);

  return returnPath;
}

export async function getValidSpotifyToken(): Promise<string | null> {
  const auth = getSavedSpotifyAuth();
  if (!auth) return null;
  if (Date.now() < auth.expiresAt) {
    return auth.accessToken;
  }
  if (!auth.refreshToken) {
    return auth.accessToken;
  }

  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: auth.refreshToken,
      client_id: auth.clientId,
    });
    const res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = await res.json();
    if (!res.ok || !data.access_token) {
      return null;
    }
    const updated: StoredSpotifyAuth = {
      ...auth,
      accessToken: data.access_token,
      refreshToken: data.refresh_token || auth.refreshToken,
      expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000 - 60_000,
    };
    localStorage.setItem(SPOTIFY_AUTH_KEY, JSON.stringify(updated));
    return updated.accessToken;
  } catch {
    return null;
  }
}

export async function searchSpotifyCatalog(query: string): Promise<SpotifySearchTrack[]> {
  const token = await getValidSpotifyToken();
  if (!token) throw new Error('Spotify session expired. Please reconnect.');

  const res = await fetch(
    `https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=track,playlist&limit=8`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) throw new Error('Spotify search failed.');
  const data = await res.json();

  const tracks: SpotifySearchTrack[] = (data.tracks?.items || []).map((t: any) => ({
    id: t.id,
    name: t.name,
    artists: (t.artists || []).map((a: any) => a.name).join(', '),
    albumArt: t.album?.images?.[2]?.url || t.album?.images?.[0]?.url || '',
    url: t.external_urls?.spotify || `https://open.spotify.com/track/${t.id}`,
    kind: 'track' as const,
  }));

  const playlists: SpotifySearchTrack[] = (data.playlists?.items || [])
    .filter(Boolean)
    .slice(0, 4)
    .map((p: any) => ({
      id: p.id,
      name: p.name,
      artists: `Playlist • ${p.owner?.display_name || 'Spotify'}`,
      albumArt: p.images?.[0]?.url || '',
      url: p.external_urls?.spotify || `https://open.spotify.com/playlist/${p.id}`,
      kind: 'playlist' as const,
    }));

  return [...tracks, ...playlists];
}

export async function fetchUserPlaylists(): Promise<SpotifySearchTrack[]> {
  const token = await getValidSpotifyToken();
  if (!token) return [];
  const res = await fetch('https://api.spotify.com/v1/me/playlists?limit=8', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.items || []).filter(Boolean).map((p: any) => ({
    id: p.id,
    name: p.name,
    artists: `Your Playlist • ${p.tracks?.total ?? 0} tracks`,
    albumArt: p.images?.[0]?.url || '',
    url: p.external_urls?.spotify || `https://open.spotify.com/playlist/${p.id}`,
    kind: 'playlist' as const,
  }));
}

export async function playSpotifyUriOnDevice(
  deviceId: string,
  uri: string,
  kind?: string
): Promise<{ ok: boolean; error?: string }> {
  const token = await getValidSpotifyToken();
  if (!token) return { ok: false, error: 'Spotify session expired. Please reconnect.' };

  const body =
    kind === 'track' || kind === 'episode'
      ? { uris: [uri] }
      : { context_uri: uri };

  const res = await fetch(
    `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );

  if (res.status === 204 || res.ok) {
    return { ok: true };
  }

  let message = 'Unable to start full playback on this Spotify device.';
  try {
    const err = await res.json();
    if (err?.error?.message) message = err.error.message;
  } catch {}
  return { ok: false, error: message };
}
