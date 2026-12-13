const YT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+471; SOCS=CAI',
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

function collectNodes(node, out = { videos: [], corrections: [] }) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectNodes(item, out);
    return out;
  }
  if (node.videoRenderer && node.videoRenderer.videoId) {
    out.videos.push(node.videoRenderer);
    return out;
  }
  if (node.didYouMeanRenderer?.correctedQuery) {
    out.corrections.push(readYtText(node.didYouMeanRenderer.correctedQuery));
  }
  if (node.showingResultsForRenderer?.correctedQuery) {
    out.corrections.push(readYtText(node.showingResultsForRenderer.correctedQuery));
  }
  for (const key of Object.keys(node)) {
    collectNodes(node[key], out);
  }
  return out;
}

function readYtText(obj) {
  if (!obj) return '';
  if (typeof obj.simpleText === 'string') return obj.simpleText;
  if (Array.isArray(obj.runs)) return obj.runs.map((r) => r.text || '').join('');
  return '';
}

async function searchYouTubeHtml(query, limit = 8) {
  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  const res = await fetch(searchUrl, { headers: YT_HEADERS });
  if (!res.ok) return { tracks: [], correctedQuery: '' };

  const html = await res.text();
  const match = html.match(/var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
  if (!match?.[1]) return { tracks: [], correctedQuery: '' };

  let data;
  try {
    data = JSON.parse(match[1]);
  } catch {
    return { tracks: [], correctedQuery: '' };
  }

  const { videos, corrections } = collectNodes(data);
  const seen = new Set();
  const tracks = [];
  for (const v of videos) {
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
  return { tracks, correctedQuery: corrections.find(Boolean) || '' };
}

async function searchInvidiousFallback(query, limit = 8) {
  const instances = [
    'https://inv.nadeko.net',
    'https://invidious.nerdvpn.de',
    'https://yewtu.be',
  ];
  for (const base of instances) {
    try {
      const res = await fetch(
        `${base}/api/v1/search?q=${encodeURIComponent(query)}&type=video`,
        { signal: AbortSignal.timeout(4500) }
      );
      if (!res.ok) continue;
      const items = await res.json();
      if (!Array.isArray(items) || items.length === 0) continue;
      return items.slice(0, limit).map((v) => ({
        videoId: v.videoId,
        title: v.title || 'Untitled Track',
        artist: v.author || 'YouTube Music',
        duration: v.lengthSeconds
          ? `${Math.floor(v.lengthSeconds / 60)}:${String(v.lengthSeconds % 60).padStart(2, '0')}`
          : '',
        thumbnail:
          v.videoThumbnails?.[0]?.url || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
        source: 'youtube',
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
      }));
    } catch {
      // Try next instance
    }
  }
  return [];
}

async function fetchFuzzySongSuggestions(query, limit = 6) {
  const suggestions = [];
  // 1. iTunes Search API (excellent fuzzy / typo matching for songs)
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=${limit}`,
      { signal: AbortSignal.timeout(4000) }
    );
    if (res.ok) {
      const data = await res.json();
      for (const item of data.results || []) {
        if (item.trackName && item.artistName) {
          suggestions.push({
            title: item.trackName,
            artist: item.artistName,
            thumbnail: item.artworkUrl100 || '',
          });
        }
      }
    }
  } catch {
    // Ignore
  }

  // 2. Deezer Search API fallback for fuzzy / regional songs
  if (suggestions.length === 0) {
    try {
      const res = await fetch(
        `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=${limit}`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (res.ok) {
        const data = await res.json();
        for (const item of data.data || []) {
          if (item.title && item.artist?.name) {
            suggestions.push({
              title: item.title,
              artist: item.artist.name,
              thumbnail: item.album?.cover_medium || '',
            });
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  return suggestions;
}

export async function searchYouTubeMusic(query, limit = 8) {
  const q = (query || '').trim();
  if (!q) return [];

  const htmlRes = await searchYouTubeHtml(q, limit);
  if (htmlRes.tracks.length > 0) {
    return htmlRes.tracks;
  }

  const invRes = await searchInvidiousFallback(q, limit);
  if (invRes.length > 0) {
    return invRes;
  }

  return [];
}

export async function searchSongsWithFuzzy(query, limit = 8) {
  const q = (query || '').trim();
  if (!q) return { tracks: [], correctedQuery: '' };

  // Run YouTube HTML search + fuzzy catalog lookup in parallel
  const [ytRes, fuzzy] = await Promise.all([
    searchYouTubeHtml(`${q} song`, limit),
    fetchFuzzySongSuggestions(q, 5),
  ]);

  let tracks = ytRes.tracks;
  let correctedQuery = ytRes.correctedQuery || '';

  // If YouTube HTML returned nothing, try Invidious fallback
  if (tracks.length === 0) {
    tracks = await searchInvidiousFallback(`${q} audio`, limit);
  }

  // If still empty OR fuzzy catalog found a clear title when query might be misspelled, resolve top fuzzy matches
  if (tracks.length === 0 && fuzzy.length > 0) {
    correctedQuery = `${fuzzy[0].title} - ${fuzzy[0].artist}`;
    const resolved = await Promise.all(
      fuzzy.slice(0, 5).map(async (f) => {
        const list = await searchYouTubeMusic(`${f.title} ${f.artist} audio`, 1);
        if (list[0]) {
          return {
            ...list[0],
            title: f.title,
            artist: f.artist,
            thumbnail: f.thumbnail || list[0].thumbnail,
          };
        }
        return null;
      })
    );
    tracks = resolved.filter(Boolean);
  } else if (fuzzy.length > 0 && tracks.length > 0) {
    // Merge fuzzy-matched similar songs if not already in YouTube results
    const existingIds = new Set(tracks.map((t) => t.videoId));
    if (!correctedQuery && fuzzy[0]) {
      const topNorm = `${fuzzy[0].title} ${fuzzy[0].artist}`.toLowerCase();
      if (!topNorm.includes(q.toLowerCase())) {
        correctedQuery = `${fuzzy[0].title} - ${fuzzy[0].artist}`;
      }
    }
    const extraResolved = await Promise.all(
      fuzzy.slice(0, 3).map(async (f) => {
        const list = await searchYouTubeMusic(`${f.title} ${f.artist} audio`, 1);
        if (list[0] && !existingIds.has(list[0].videoId)) {
          existingIds.add(list[0].videoId);
          return {
            ...list[0],
            title: f.title,
            artist: f.artist,
            thumbnail: f.thumbnail || list[0].thumbnail,
          };
        }
        return null;
      })
    );
    for (const ex of extraResolved) {
      if (ex && tracks.length < limit) tracks.push(ex);
    }
  }

  return { tracks, correctedQuery };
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
        correctedQuery: '',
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
        return { source: 'youtube', correctedQuery: '', tracks: results };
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
    return { source: 'spotify', correctedQuery: '', tracks: resolvedTracks };
  }

  // 3. Plain song name / fuzzy misspelled search query -> returns matching + similar songs
  const { tracks, correctedQuery } = await searchSongsWithFuzzy(trimmed, 8);
  if (tracks.length === 0) {
    throw new Error(`No songs found for "${trimmed}". Try another spelling or paste a link.`);
  }
  return { source: 'search', correctedQuery, tracks };
}
