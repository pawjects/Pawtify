const STREAM_CACHE_TTL_MS = 45 * 60 * 1000; // googlevideo URLs typically last ~6h; cache safely for 45m
const MAX_CACHE_ENTRIES = 120;
const streamCache = new Map();

let innertubeStreamPromise = null;
let innertubeStreamInstance = null;

async function getStreamInnertube() {
  if (innertubeStreamInstance) return innertubeStreamInstance;
  if (!innertubeStreamPromise) {
    innertubeStreamPromise = (async () => {
      const { Innertube, Platform } = await import('youtubei.js');
      if (Platform && Platform.shim && !Platform.shim._pawtifyEvalPatched) {
        Platform.shim._pawtifyEvalPatched = true;
        Platform.shim.eval = async (data, env) => {
          const properties = [];
          if (env && env.n) properties.push(`n: exportedVars.nFunction(${JSON.stringify(env.n)})`);
          if (env && env.sig) properties.push(`sig: exportedVars.sigFunction(${JSON.stringify(env.sig)})`);
          if (properties.length === 0) return {};
          const code = `${data.output}\nreturn { ${properties.join(', ')} };`;
          return new Function(code)();
        };
      }
      const yt = await Innertube.create({ retrieve_player: true });
      innertubeStreamInstance = yt;
      return yt;
    })().catch((err) => {
      innertubeStreamPromise = null;
      console.warn('[Stream] Failed to init Innertube:', err?.message || err);
      return null;
    });
  }
  return innertubeStreamPromise;
}

function selectBestAudioFormat(formats, qualityPref = 'high') {
  if (!Array.isArray(formats) || formats.length === 0) return null;
  const audioOnly = formats.filter(
    (f) => f && f.has_audio && !f.has_video && (f.url || f.decipher)
  );
  const candidates = audioOnly.length > 0
    ? audioOnly
    : formats.filter((f) => f && f.has_audio && (f.url || f.decipher));
  if (candidates.length === 0) return null;

  // Prefer mp4/aac (universal across Safari, Chrome, Android WebView) and opus when supported
  const scoreFormat = (f) => {
    const mime = String(f.mime_type || '').toLowerCase();
    const bitrate = Number(f.bitrate || 0);
    const isMp4 = mime.includes('audio/mp4') || mime.includes('mp4a');
    const isOpus = mime.includes('opus') || mime.includes('webm');

    if (qualityPref === 'normal') {
      // Target ~96-140kbps efficient streams
      const dist = Math.abs(bitrate - 128000);
      return (isMp4 ? 50000 : isOpus ? 35000 : 0) - dist / 100;
    }
    if (qualityPref === 'very-high') {
      return bitrate + (isOpus ? 25000 : isMp4 ? 20000 : 0);
    }
    // 'high': prefer 130-160kbps Opus/AAC with universal compatibility
    return bitrate + (isMp4 ? 30000 : isOpus ? 25000 : 0);
  };

  return [...candidates].sort((a, b) => scoreFormat(b) - scoreFormat(a))[0] || null;
}

async function resolveAudioStream(videoId, quality = 'high') {
  const cacheKey = `${videoId}:${quality}`;
  const cached = streamCache.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < STREAM_CACHE_TTL_MS) {
    return cached;
  }

  const yt = await getStreamInnertube();
  if (!yt) {
    throw new Error('Streaming engine unavailable');
  }

  const clientsToTry = ['IOS', 'ANDROID_VR', 'YTMUSIC'];
  let lastErr = null;

  for (const client of clientsToTry) {
    try {
      const info = await yt.getBasicInfo(videoId, { client });
      const adaptive = info?.streaming_data?.adaptive_formats || [];
      const combined = info?.streaming_data?.formats || [];
      const chosen = selectBestAudioFormat([...adaptive, ...combined], quality);
      if (!chosen) continue;

      let url = chosen.url;
      if (!url && typeof chosen.decipher === 'function' && yt.session?.player) {
        url = await chosen.decipher(yt.session.player);
      }
      if (!url) continue;

      const mimeType = String(chosen.mime_type || 'audio/mp4').split(';')[0].trim() || 'audio/mp4';
      const bitrateKbps = chosen.bitrate ? Math.round(chosen.bitrate / 1000) : 128;
      const entry = {
        url,
        mimeType,
        bitrateKbps,
        contentLength: chosen.content_length ? Number(chosen.content_length) : null,
        client,
        createdAt: Date.now(),
      };

      if (streamCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = streamCache.keys().next().value;
        streamCache.delete(oldestKey);
      }
      streamCache.set(cacheKey, entry);
      return entry;
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error('No playable audio stream found');
}

async function streamHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Pawtify-Bitrate, X-Pawtify-Client'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const parsedUrl = req.url ? new URL(req.url, 'http://localhost') : null;
  const videoId = String(req.query?.id || parsedUrl?.searchParams.get('id') || '').trim();
  const quality = String(req.query?.quality || parsedUrl?.searchParams.get('quality') || 'high').trim();
  const mode = String(req.query?.mode || parsedUrl?.searchParams.get('mode') || '').trim();

  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return res.status(400).json({ error: 'Invalid video id' });
  }

  try {
    const resolved = await resolveAudioStream(videoId, quality);

    if (mode === 'meta') {
      return res.status(200).json({
        id: videoId,
        mimeType: resolved.mimeType,
        bitrateKbps: resolved.bitrateKbps,
        contentLength: resolved.contentLength,
        client: resolved.client,
      });
    }

    const upstreamHeaders = {
      'User-Agent':
        resolved.client === 'IOS'
          ? 'com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X)'
          : 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
    };
    if (req.headers.range) {
      upstreamHeaders.Range = req.headers.range;
    }

    const abortController = new AbortController();
    req.on('close', () => {
      try {
        abortController.abort();
      } catch (_) {}
    });

    let upstream = await fetch(resolved.url, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: upstreamHeaders,
      signal: abortController.signal,
    });

    // Retry once with fresh resolution if cached googlevideo URL expired (403/410)
    if (upstream.status === 403 || upstream.status === 410) {
      streamCache.delete(`${videoId}:${quality}`);
      const refreshed = await resolveAudioStream(videoId, quality);
      upstream = await fetch(refreshed.url, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: upstreamHeaders,
        signal: abortController.signal,
      });
    }

    if (!upstream.ok && upstream.status !== 206) {
      return res.status(502).json({ error: `Upstream audio status ${upstream.status}` });
    }

    res.status(upstream.status);
    res.setHeader(
      'Content-Type',
      upstream.headers.get('content-type') || resolved.mimeType || 'audio/mp4'
    );
    res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Pawtify-Bitrate', String(resolved.bitrateKbps || 128));
    res.setHeader('X-Pawtify-Client', String(resolved.client || 'IOS'));

    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (req.method === 'HEAD' || !upstream.body) {
      return res.end();
    }

    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.length > 0) {
        const canContinue = res.write(Buffer.from(value));
        if (!canContinue) {
          await new Promise((resolve) => res.once('drain', resolve));
        }
      }
    }
    res.end();
  } catch (err) {
    if (err?.name === 'AbortError') {
      try { res.end(); } catch (_) {}
      return;
    }
    console.warn('[Stream] Failed for', videoId, err?.message || err);
    if (!res.headersSent) {
      res.status(502).json({ error: err?.message || 'Unable to resolve stream' });
    } else {
      try { res.end(); } catch (_) {}
    }
  }
}

module.exports = streamHandler;
