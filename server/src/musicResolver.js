const YT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
};

const SPOTIFY_KINDS = new Set(['track', 'playlist', 'album', 'artist', 'episode', 'show']);

export function parseSpotifyInput(rawUrl) {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;

  const uriMatch = trimmed.match(/^spotify:(track|playlist|album|artist|episode|show):([a-zA-Z0-9]+)$/);
  if (uriMatch) {
    const [, kind, id] = uriMatch;
    return {
      url: `https://open.spotify.com/${kind}/${id}`,
      embedUrl: `https://open.spotify.com/embed/${kind}/${id}?utm_source=generator&theme=0`,
      kind,
      spotifyId: id,
    };
  }

  let normalized = trimmed;
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  try {
    const u = new URL(normalized);
    if (!u.hostname.toLowerCase().endsWith('spotify.com')) {
      return null;
    }
    const parts = u.pathname.split('/').filter(Boolean);
    const filtered = parts.filter((p) => p !== 'embed' && !p.startsWith('intl-'));
    const kind = filtered[0]?.toLowerCase();
    const id = filtered[1];
    if (!kind || !id || !SPOTIFY_KINDS.has(kind)) {
      return null;
    }
    return {
      url: `https://open.spotify.com/${kind}/${id}`,
      embedUrl: `https://open.spotify.com/embed/${kind}/${id}?utm_source=generator&theme=0`,
      kind,
      spotifyId: id,
    };
  } catch {
    return null;
  }
}

export function parseYouTubeInput(rawUrl) {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;

  let normalized = trimmed;
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  try {
    const u = new URL(normalized);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const isYt =
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtu.be';
    if (!isYt) return null;

    let videoId = '';
    const listId = u.searchParams.get('list') || '';
    if (host === 'youtu.be') {
      videoId = u.pathname.split('/').filter(Boolean)[0] || '';
    } else if (u.pathname.startsWith('/shorts/')) {
      videoId = u.pathname.split('/')[2] || '';
    } else {
      videoId = u.searchParams.get('v') || '';
    }

    if (!videoId && !listId) return null;
    return {
      videoId,
      playlistId: listId,
      isYouTubeMusic: host === 'music.youtube.com',
      url: videoId
        ? `https://www.youtube.com/watch?v=${videoId}`
        : `https://www.youtube.com/playlist?list=${listId}`,
    };
  } catch {
    return null;
  }
}

function collectVideoRenderers(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectVideoRenderers(item, out);
    return out;
  }
  if (node.videoRenderer && node.videoRenderer.videoId) {
    out.push(node.videoRenderer);
    return out;
  }
  for (const key of Object.keys(node)) {
    collectVideoRenderers(node[key], out);
  }
  return out;
}

function readYtText(obj) {
  if (!obj) return '';
  if (typeof obj.simpleText === 'string') return obj.simpleText;
  if (Array.isArray(obj.runs)) return obj.runs.map((r) => r.text || '').join('');
  return '';
}

export async function searchYouTubeMusic(query, limit = 8) {
  const q = (query || '').trim();
  if (!q) return [];

  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
  const res = await fetch(searchUrl, { headers: YT_HEADERS });
  if (!res.ok) {
    throw new Error(`YouTube search failed (${res.status})`);
  }
  const html = await res.text();
  const marker = 'var ytInitialData = ';
  const startIdx = html.indexOf(marker);
  if (startIdx === -1) return [];

  const jsonStart = startIdx + marker.length;
  const endIdx = html.indexOf(';</script>', jsonStart);
  if (endIdx === -1) return [];

  const rawJson = html.slice(jsonStart, endIdx);
  const data = JSON.parse(rawJson);
  const renderers = collectVideoRenderers(data);

  const seen = new Set();
  const tracks = [];
  for (const v of renderers) {
    if (!v.videoId || seen.has(v.videoId)) continue;
    seen.add(v.videoId);
    const title = readYtText(v.title) || 'Untitled Track';
    const artist = readYtText(v.ownerText) || readYtText(v.longBylineText) || 'YouTube Music';
    const duration = readYtText(v.lengthText) || '';
    const thumbs = v.thumbnail?.thumbnails || [];
    const thumbnail = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;
    tracks.push({
      videoId: v.videoId,
      title,
      artist,
      duration,
      thumbnail,
      source: 'youtube',
      url: `https://www.youtube.com/watch?v=${v.videoId}`,
    });
    if (tracks.length >= limit) break;
  }
  return tracks;
}

async function fetchYouTubeOembed(url) {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`
    );
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function extractSpotifyQueries(spotifyInfo) {
  const queries = [];
  let collectionTitle = '';

  // 1. Try public Spotify Embed HTML for trackList (works for playlists, albums, tracks without API keys)
  try {
    const embedRes = await fetch(spotifyInfo.embedUrl, { headers: YT_HEADERS });
    if (embedRes.ok) {
      const html = await embedRes.text();
      const nextDataMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
      if (nextDataMatch?.[1]) {
        const nextData = JSON.parse(nextDataMatch[1]);
        const entity = nextData?.props?.pageProps?.state?.data?.entity;
        if (entity?.name) collectionTitle = entity.name;
        const trackList = entity?.trackList;
        if (Array.isArray(trackList) && trackList.length > 0) {
          for (const item of trackList.slice(0, 12)) {
            const title = item?.title || '';
            const subtitle = item?.subtitle || '';
            if (title) {
              queries.push({
                searchQuery: `${title} ${subtitle} audio`.trim(),
                displayTitle: title,
                displayArtist: subtitle || 'Spotify',
              });
            }
          }
        } else if (entity?.name) {
          const artists = Array.isArray(entity.artists)
            ? entity.artists.map((a) => a.name).filter(Boolean).join(', ')
            : '';
          queries.push({
            searchQuery: `${entity.name} ${artists} audio`.trim(),
            displayTitle: entity.name,
            displayArtist: artists || 'Spotify',
          });
        }
      }
    }
  } catch {
    // Fallback to oEmbed below
  }

  // 2. Fallback to Spotify public oEmbed endpoint
  if (queries.length === 0) {
    try {
      const oembedRes = await fetch(
        `https://open.spotify.com/oembed?url=${encodeURIComponent(spotifyInfo.url)}`
      );
      if (oembedRes.ok) {
        const oembed = await oembedRes.json();
        if (oembed?.title) {
          collectionTitle = oembed.title;
          queries.push({
            searchQuery: `${oembed.title} audio`,
            displayTitle: oembed.title,
            displayArtist: 'Spotify',
          });
        }
      }
    } catch {
      // Ignore
    }
  }

  return { collectionTitle, queries };
}

export async function resolveMusicInput(rawInput) {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    throw new Error('Please enter a song name, YouTube Music link, or Spotify link.');
  }

  // 1. YouTube / YouTube Music link
  const yt = parseYouTubeInput(trimmed);
  if (yt) {
    if (yt.videoId) {
      const meta = await fetchYouTubeOembed(yt.url);
      return {
        source: yt.isYouTubeMusic ? 'ytmusic' : 'youtube',
        tracks: [
          {
            videoId: yt.videoId,
            title: meta?.title || 'YouTube Track',
            artist: meta?.author_name || (yt.isYouTubeMusic ? 'YouTube Music' : 'YouTube'),
            duration: '',
            thumbnail: meta?.thumbnail_url || `https://i.ytimg.com/vi/${yt.videoId}/hqdefault.jpg`,
            source: yt.isYouTubeMusic ? 'ytmusic' : 'youtube',
            url: yt.url,
          },
        ],
      };
    }
    if (yt.playlistId) {
      const results = await searchYouTubeMusic(yt.playlistId, 8);
      if (results.length > 0) {
        return { source: 'youtube', tracks: results };
      }
    }
  }

  // 2. Spotify link -> resolve track(s) and match playable full audio on YouTube
  const sp = parseSpotifyInput(trimmed);
  if (sp) {
    const { queries } = await extractSpotifyQueries(sp);
    if (queries.length === 0) {
      throw new Error('Could not read tracks from that Spotify link.');
    }

    const resolvedTracks = [];
    // Resolve up to 8 tracks in parallel batches
    const slice = queries.slice(0, 8);
    const settled = await Promise.all(
      slice.map(async (q) => {
        try {
          const matches = await searchYouTubeMusic(q.searchQuery, 1);
          if (matches[0]) {
            return {
              ...matches[0],
              title: q.displayTitle || matches[0].title,
              artist: q.displayArtist || matches[0].artist,
              source: 'spotify',
              spotifyUrl: sp.url,
            };
          }
        } catch {
          return null;
        }
        return null;
      })
    );

    for (const t of settled) {
      if (t) resolvedTracks.push(t);
    }

    if (resolvedTracks.length === 0) {
      throw new Error('Could not find playable audio for that Spotify link.');
    }
    return { source: 'spotify', tracks: resolvedTracks };
  }

  // 3. Plain song name / search query
  const searchResults = await searchYouTubeMusic(`${trimmed} audio`, 8);
  if (searchResults.length === 0) {
    throw new Error(`No songs found for "${trimmed}".`);
  }
  return { source: 'search', tracks: searchResults };
}
