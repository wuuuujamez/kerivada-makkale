import net from 'node:net';

const BLOCKED_DOMAINS = [
  { host: 'espn.com', label: 'ESPN' },
  { host: 'hotstar.com', label: 'Disney+ Hotstar' },
  { host: 'jiocinema.com', label: 'JioCinema' },
  { host: 'sonyliv.com', label: 'SonyLIV' },
  { host: 'peacocktv.com', label: 'Peacock' },
  { host: 'dazn.com', label: 'DAZN' },
  { host: 'fubo.tv', label: 'FuboTV' },
  { host: 'skysports.com', label: 'Sky Sports' },
  { host: 'netflix.com', label: 'Netflix' },
  { host: 'primevideo.com', label: 'Prime Video' },
  { host: 'hulu.com', label: 'Hulu' },
  { host: 'max.com', label: 'Max' },
  { host: 'disneyplus.com', label: 'Disney+' },
  { host: 'paramountplus.com', label: 'Paramount+' },
  { host: 'nbcsports.com', label: 'NBC Sports' },
  { host: 'foxsports.com', label: 'Fox Sports' },
  { host: 'tv.youtube.com', label: 'YouTube TV' },
  { host: 'fancode.com', label: 'FanCode' },
  { host: 'willow.tv', label: 'Willow TV' },
  { host: 'beinsports.com', label: 'beIN SPORTS' },
  { host: 'apple.com', label: 'Apple TV+' },
];

const AD_TRACKER_DOMAINS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'adnxs.com',
  'popads.net',
  'popcash.net',
  'propellerads.com',
  'exoclick.com',
  'juicyads.com',
  'adsterra.com',
  'hilltopads.net',
  'mgid.com',
  'taboola.com',
  'outbrain.com',
  'pubmatic.com',
  'openx.net',
  'rubiconproject.com',
  'clickadu.com',
  'trafficjunky.com',
  'admaven.com',
  'monetag.com',
];

const TRACKING_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'yclid',
  'mc_cid',
  'mc_eid',
  'ref_src',
  'clickid',
];

function stripTrackingParams(urlObj) {
  for (const key of TRACKING_PARAMS) {
    urlObj.searchParams.delete(key);
  }
}

function isAdDomain(hostname) {
  const lower = hostname.toLowerCase();
  return AD_TRACKER_DOMAINS.some((d) => lower === d || lower.endsWith(`.${d}`));
}

function isPrivateHostname(hostname) {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
  }
  return false;
}

export function parseYouTubeId(urlObj) {
  const host = urlObj.hostname.replace(/^www\./, '').toLowerCase();
  if (host === 'youtu.be') {
    const id = urlObj.pathname.split('/').filter(Boolean)[0];
    return id || null;
  }
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
    if (urlObj.pathname === '/watch') {
      return urlObj.searchParams.get('v');
    }
    const parts = urlObj.pathname.split('/').filter(Boolean);
    if (parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'shorts') {
      return parts[1] || null;
    }
  }
  return null;
}

export function parseVimeoId(urlObj) {
  const host = urlObj.hostname.replace(/^www\./, '').toLowerCase();
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const match = urlObj.pathname.match(/\/(?:video\/)?(\d+)/);
    return match ? match[1] : null;
  }
  return null;
}

export function parseTwitchSource(urlObj) {
  const host = urlObj.hostname.replace(/^www\./, '').toLowerCase();
  if (host === 'twitch.tv' || host === 'm.twitch.tv') {
    const parts = urlObj.pathname.split('/').filter(Boolean);
    if (parts[0] === 'videos' && parts[1]) {
      return { kind: 'video', id: parts[1] };
    }
    if (parts[0] && !['directory', 'downloads', 'jobs', 'p', 'settings'].includes(parts[0])) {
      return { kind: 'channel', id: parts[0] };
    }
  }
  return null;
}

function classifyDirectMedia(urlObj) {
  const path = urlObj.pathname.toLowerCase();
  if (path.endsWith('.m3u8')) return 'hls';
  if (path.endsWith('.mp4') || path.endsWith('.webm') || path.endsWith('.ogg') || path.endsWith('.mov')) {
    return 'direct';
  }
  return null;
}

function matchBlockedDomain(hostname) {
  const lower = hostname.toLowerCase();
  return BLOCKED_DOMAINS.find((entry) => lower === entry.host || lower.endsWith(`.${entry.host}`)) || null;
}

function checkHeadersForFrameBlock(headers) {
  const xfo = (headers.get('x-frame-options') || '').trim().toUpperCase();
  if (xfo.includes('DENY') || xfo.includes('SAMEORIGIN')) {
    return `Site sets X-Frame-Options: ${xfo}`;
  }

  const csp = headers.get('content-security-policy') || '';
  const match = csp.match(/frame-ancestors\s+([^;]+)/i);
  if (match) {
    const directive = match[1].trim().toLowerCase();
    if (!directive.includes('*') && !directive.includes('https:') && !directive.includes('http:')) {
      return `Site restricts embedding via CSP frame-ancestors (${match[1].trim()})`;
    }
  }
  return null;
}

export async function analyzeStreamUrl(rawUrl) {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return {
      embeddable: false,
      sourceType: 'blocked',
      normalizedUrl: '',
      embedUrl: '',
      reason: 'Please enter a valid streaming URL.',
    };
  }

  let normalized = trimmed;
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  let urlObj;
  try {
    urlObj = new URL(normalized);
  } catch {
    return {
      embeddable: false,
      sourceType: 'blocked',
      normalizedUrl: trimmed,
      embedUrl: '',
      reason: 'That does not look like a valid URL.',
    };
  }

  if (!['http:', 'https:'].includes(urlObj.protocol)) {
    return {
      embeddable: false,
      sourceType: 'blocked',
      normalizedUrl: trimmed,
      embedUrl: '',
      reason: 'Only http:// and https:// streaming URLs are supported.',
    };
  }

  const hostname = urlObj.hostname;
  stripTrackingParams(urlObj);

  if (isAdDomain(hostname)) {
    return {
      embeddable: false,
      sourceType: 'blocked',
      normalizedUrl: urlObj.toString(),
      embedUrl: '',
      hostname,
      title: hostname,
      reason: `Blocked by Ad Blocker: ${hostname} is a known ad/popup network.`,
    };
  }

  // 1. Direct video or HLS
  const directType = classifyDirectMedia(urlObj);
  if (directType) {
    return {
      embeddable: true,
      sourceType: directType,
      normalizedUrl: urlObj.toString(),
      embedUrl: urlObj.toString(),
      hostname,
      title: urlObj.pathname.split('/').pop() || 'Live Stream',
    };
  }

  // 2. YouTube
  const ytId = parseYouTubeId(urlObj);
  if (ytId) {
    return {
      embeddable: true,
      sourceType: 'youtube',
      normalizedUrl: urlObj.toString(),
      embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}`,
      videoId: ytId,
      hostname,
      title: `YouTube Video (${ytId})`,
    };
  }

  // 3. Vimeo
  const vimeoId = parseVimeoId(urlObj);
  if (vimeoId) {
    return {
      embeddable: true,
      sourceType: 'vimeo',
      normalizedUrl: urlObj.toString(),
      embedUrl: `https://player.vimeo.com/video/${vimeoId}`,
      videoId: vimeoId,
      hostname,
      title: `Vimeo Stream (${vimeoId})`,
    };
  }

  // 4. Twitch
  const twitch = parseTwitchSource(urlObj);
  if (twitch) {
    return {
      embeddable: true,
      sourceType: 'twitch',
      normalizedUrl: urlObj.toString(),
      embedUrl: urlObj.toString(),
      videoId: twitch.id,
      twitchKind: twitch.kind,
      hostname,
      title: twitch.kind === 'channel' ? `Twitch: ${twitch.id}` : `Twitch VOD ${twitch.id}`,
    };
  }

  // 5. Known non-embeddable sports/OTT providers
  const knownBlocked = matchBlockedDomain(hostname);
  if (knownBlocked) {
    return {
      embeddable: false,
      sourceType: 'blocked',
      normalizedUrl: urlObj.toString(),
      embedUrl: '',
      hostname,
      title: `${knownBlocked.label} Stream`,
      reason: `${knownBlocked.label} (${hostname}) prevents iframe embedding on external sites. Open the stream in a browser tab and use "Share Screen" to watch together with audio & video!`,
    };
  }

  // 6. Probe remote headers safely (skip private/local network hosts)
  if (!isPrivateHostname(hostname)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    try {
      const res = await fetch(urlObj.toString(), {
        method: 'HEAD',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; ArenaSyncProbe/1.0)',
        },
      });
      clearTimeout(timer);

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/vnd.apple.mpegurl') || contentType.includes('application/x-mpegurl')) {
        return {
          embeddable: true,
          sourceType: 'hls',
          normalizedUrl: urlObj.toString(),
          embedUrl: urlObj.toString(),
          hostname,
          title: 'HLS Live Stream',
        };
      }
      if (contentType.startsWith('video/')) {
        return {
          embeddable: true,
          sourceType: 'direct',
          normalizedUrl: urlObj.toString(),
          embedUrl: urlObj.toString(),
          hostname,
          title: 'Direct Video Stream',
        };
      }

      const blockReason = checkHeadersForFrameBlock(res.headers);
      if (blockReason) {
        return {
          embeddable: false,
          sourceType: 'blocked',
          normalizedUrl: urlObj.toString(),
          embedUrl: '',
          hostname,
          title: hostname,
          reason: `${hostname} cannot be embedded (${blockReason}). Open it in a separate tab and click "Share Screen" to broadcast it to the room.`,
        };
      }
    } catch {
      clearTimeout(timer);
      // Network timeout or blocked HEAD in restricted environments — fall through to iframe attempt with warning flag
    }
  }

  return {
    embeddable: true,
    sourceType: 'iframe',
    normalizedUrl: urlObj.toString(),
    embedUrl: urlObj.toString(),
    hostname,
    title: hostname,
  };
}
