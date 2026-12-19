const YTMusic = require('ytmusic-api');
const ytmusic = new YTMusic();

let ytMusicInitialized = false;
let ytMusicInitPromise = null;
let innertubePromise = null;
let innertubeInstance = null;

async function ensureYtMusic() {
  if (ytMusicInitialized) return;
  if (!ytMusicInitPromise) {
    ytMusicInitPromise = ytmusic
      .initialize({ gl: 'IN' })
      .then(() => {
        ytMusicInitialized = true;
      })
      .catch(() => {
        ytMusicInitPromise = null;
      });
  }
  return ytMusicInitPromise;
}

async function getInnertube() {
  if (innertubeInstance) return innertubeInstance;
  if (!innertubePromise) {
    innertubePromise = import('youtubei.js')
      .then(({ Innertube }) => Innertube.create({ retrieve_player: false }))
      .then((yt) => {
        innertubeInstance = yt;
        return yt;
      })
      .catch(() => {
        innertubePromise = null;
        return null;
      });
  }
  return innertubePromise;
}

function cleanText(val, fallback = '') {
  if (val === null || val === undefined) return fallback;
  const s = (typeof val === 'string' ? val : val.text || String(val))
    .replace(/[\t\r\n]+/g, ' ')
    .trim();
  if (!s || s === 'undefined' || s === 'null' || s.startsWith('[object')) return fallback;
  return s;
}

function formatDurationString(seconds) {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function parseImportTarget(rawInput) {
  const input = String(rawInput || '').trim();
  if (!input) return null;

  // Spotify URI syntax: spotify:playlist:ID / spotify:album:ID / spotify:track:ID
  const spotifyUriMatch = input.match(/^spotify:(playlist|album|track):([a-zA-Z0-9]+)$/i);
  if (spotifyUriMatch) {
    return {
      provider: 'spotify',
      kind: spotifyUriMatch[1].toLowerCase(),
      id: spotifyUriMatch[2],
    };
  }

  // Spotify HTTPS URLs (supports locale prefixes like /intl-en/playlist/...)
  const spotifyUrlMatch = input.match(
    /https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(playlist|album|track)\/([a-zA-Z0-9]+)/i
  );
  if (spotifyUrlMatch) {
    return {
      provider: 'spotify',
      kind: spotifyUrlMatch[1].toLowerCase(),
      id: spotifyUrlMatch[2],
    };
  }

  // YouTube Playlist / Watch URLs with list=
  try {
    const maybeUrl = input.startsWith('http') ? input : `https://${input}`;
    if (/youtube\.com|youtu\.be|music\.youtube\.com/i.test(maybeUrl)) {
      const u = new URL(maybeUrl);
      const listId = u.searchParams.get('list');
      if (listId && /^[a-zA-Z0-9_-]{8,}$/.test(listId)) {
        return {
          provider: 'youtube',
          kind: 'playlist',
          id: listId.trim(),
        };
      }
      // Single YouTube track URL (watch?v= or youtu.be/ID)
      let vid = u.searchParams.get('v');
      if (!vid && /youtu\.be/i.test(u.hostname)) {
        vid = u.pathname.replace(/^\//, '').split('/')[0];
      }
      if (!vid && /youtube\.com/i.test(u.hostname) && u.pathname.startsWith('/shorts/')) {
        vid = u.pathname.split('/')[2];
      }
      if (vid && /^[a-zA-Z0-9_-]{11}$/.test(vid)) {
        return {
          provider: 'youtube',
          kind: 'track',
          id: vid,
        };
      }
    }
  } catch (_) {}

  // Bare YouTube playlist ID (PL..., OLAK..., RD..., UU...)
  if (/^(PL|OLAK5uy_|RD|UU|FL|LP|MPREb_)[a-zA-Z0-9_-]{6,}$/.test(input)) {
    return {
      provider: 'youtube',
      kind: 'playlist',
      id: input,
    };
  }

  return null;
}

async function fetchSpotifyMetadata(kind, id) {
  const embedUrl = `https://open.spotify.com/embed/${kind}/${id}`;
  const canonicalUrl = `https://open.spotify.com/${kind}/${id}`;

  const [embedRes, oembedRes] = await Promise.all([
    fetch(embedUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      },
    }),
    fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(canonicalUrl)}`).catch(() => null),
  ]);

  if (!embedRes.ok) {
    throw new Error(`Spotify returned HTTP ${embedRes.status}`);
  }

  const html = await embedRes.text();
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!nextDataMatch) {
    throw new Error('Could not parse Spotify playlist metadata (ensure playlist is public)');
  }

  const nextData = JSON.parse(nextDataMatch[1]);
  const entity = nextData?.props?.pageProps?.state?.data?.entity || {};

  let oembedData = null;
  if (oembedRes && oembedRes.ok) {
    try {
      oembedData = await oembedRes.json();
    } catch (_) {}
  }

  const coverUrl =
    entity?.coverArt?.sources?.[0]?.url ||
    entity?.visualIdentity?.image?.[0]?.url ||
    oembedData?.thumbnail_url ||
    '';

  const playlistName = cleanText(entity?.name || entity?.title || oembedData?.title, 'Imported Spotify Playlist');
  const creator = cleanText(
    entity?.subtitle || entity?.ownerV2?.data?.name || 'Spotify',
    'Spotify'
  );

  if (kind === 'track') {
    const artistNames = Array.isArray(entity?.artists)
      ? entity.artists.map((a) => cleanText(a?.name)).filter(Boolean).join(', ')
      : cleanText(entity?.subtitle, 'Unknown Artist');
    return {
      playlist: {
        id: `sp_${id}`,
        name: playlistName,
        uploaderName: artistNames,
        coverUrl,
        provider: 'spotify',
        sourceUrl: canonicalUrl,
      },
      rawTracks: [
        {
          title: playlistName,
          artist: artistNames,
          durationSec: Math.round((entity?.duration || 0) / 1000),
          coverUrl,
        },
      ],
    };
  }

  const trackList = Array.isArray(entity?.trackList) ? entity.trackList : [];
  if (trackList.length === 0) {
    throw new Error('No tracks found in Spotify playlist (it may be private or empty)');
  }

  const rawTracks = trackList
    .filter((t) => t && t.title)
    .slice(0, 60)
    .map((t) => ({
      title: cleanText(t.title),
      artist: cleanText(t.subtitle, kind === 'album' ? creator : 'Unknown Artist'),
      durationSec: Math.round((t.duration || 0) / 1000),
      coverUrl,
    }));

  return {
    playlist: {
      id: `sp_${id}`,
      name: playlistName,
      uploaderName: creator,
      coverUrl,
      provider: 'spotify',
      sourceUrl: canonicalUrl,
      totalSourceTracks: trackList.length,
    },
    rawTracks,
  };
}

async function matchTrackOnYouTube(track) {
  const cleanTitle = track.title
    .replace(/\s*\(feat\..*?\)/gi, '')
    .replace(/\s*\[.*?\]/g, '')
    .trim();
  const primaryArtist = String(track.artist || '').split(',')[0].trim();
  const query = primaryArtist && primaryArtist !== 'Unknown Artist'
    ? `${cleanTitle} ${primaryArtist}`
    : cleanTitle;

  try {
    const results = await ytmusic.searchSongs(query);
    if (Array.isArray(results) && results.length > 0) {
      const targetTitleLower = cleanTitle.toLowerCase();
      const exactish =
        results.find((r) => (r.name || '').toLowerCase().includes(targetTitleLower)) ||
        results[0];
      if (exactish && exactish.videoId) {
        const durSec = typeof exactish.duration === 'number' ? exactish.duration : track.durationSec || 0;
        const uploader = Array.isArray(exactish.artist)
          ? exactish.artist.map((a) => cleanText(a?.name || a)).filter(Boolean).join(', ')
          : cleanText(exactish.artist?.name || exactish.artist, track.artist || 'Unknown Artist');
        const thumb =
          exactish.thumbnails?.[exactish.thumbnails.length - 1]?.url ||
          track.coverUrl ||
          `https://i.ytimg.com/vi/${exactish.videoId}/hqdefault.jpg`;

        return {
          id: exactish.videoId,
          title: cleanText(exactish.name, track.title),
          uploaderName: uploader || track.artist,
          thumbnail: thumb,
          duration: durSec,
          durationString: formatDurationString(durSec),
          resultType: 'song',
        };
      }
    }
  } catch (_) {}

  return null;
}

async function matchTracksInBatches(rawTracks, batchSize = 6) {
  const matched = [];
  const seenIds = new Set();

  for (let i = 0; i < rawTracks.length; i += batchSize) {
    const chunk = rawTracks.slice(i, i + batchSize);
    const chunkResults = await Promise.all(chunk.map(matchTrackOnYouTube));
    for (const item of chunkResults) {
      if (item && item.id && !seenIds.has(item.id)) {
        seenIds.add(item.id);
        matched.push(item);
      }
    }
  }
  return matched;
}

async function importYouTubeTarget(kind, id) {
  await ensureYtMusic();

  if (kind === 'track') {
    const song = await ytmusic.getSong(id).catch(() => null);
    if (song && song.videoId) {
      const durSec = typeof song.duration === 'number' ? song.duration : 0;
      const uploader = Array.isArray(song.artist)
        ? song.artist.map((a) => cleanText(a?.name || a)).filter(Boolean).join(', ')
        : cleanText(song.artist?.name || song.artist, 'Unknown Artist');
      const thumb =
        song.thumbnails?.[song.thumbnails.length - 1]?.url ||
        `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
      return {
        playlist: {
          id: `yt_${id}`,
          name: cleanText(song.name, 'Imported Track'),
          uploaderName: uploader,
          coverUrl: thumb,
          provider: 'youtube',
        },
        items: [
          {
            id: song.videoId,
            title: cleanText(song.name, 'Unknown Track'),
            uploaderName: uploader,
            thumbnail: thumb,
            duration: durSec,
            durationString: formatDurationString(durSec),
            resultType: 'song',
          },
        ],
        totalSourceTracks: 1,
      };
    }
    throw new Error('Could not load YouTube track details');
  }

  let name = 'Imported YouTube Playlist';
  let uploaderName = 'YouTube';
  let coverUrl = '';
  let items = [];

  if (id.startsWith('MPREb_')) {
    const album = await ytmusic.getAlbum(id).catch(() => null);
    if (album) {
      name = cleanText(album.name, name);
      uploaderName = Array.isArray(album.artist)
        ? album.artist.map((a) => cleanText(a?.name || a)).filter(Boolean).join(', ')
        : cleanText(album.artist?.name || album.artist, 'Artist');
      coverUrl = album.thumbnails?.[album.thumbnails.length - 1]?.url || '';
      items = (album.songs || [])
        .filter((s) => s && s.videoId)
        .map((s) => {
          const durSec = typeof s.duration === 'number' ? s.duration : 0;
          return {
            id: s.videoId,
            title: cleanText(s.name, 'Unknown Track'),
            uploaderName: uploaderName,
            thumbnail: s.thumbnails?.[s.thumbnails.length - 1]?.url || coverUrl || `https://i.ytimg.com/vi/${s.videoId}/hqdefault.jpg`,
            duration: durSec,
            durationString: formatDurationString(durSec),
            album: name,
            resultType: 'song',
          };
        });
    }
  } else {
    const [vids, info] = await Promise.all([
      ytmusic.getPlaylistVideos(id).catch(() => []),
      ytmusic.getPlaylist(id).catch(() => null),
    ]);
    if (info) {
      name = cleanText(info.name, name);
      uploaderName = Array.isArray(info.artist)
        ? info.artist.map((a) => cleanText(a?.name || a)).filter(Boolean).join(', ')
        : cleanText(info.artist?.name || info.artist, 'YouTube');
      coverUrl = info.thumbnails?.[info.thumbnails.length - 1]?.url || '';
    }
    if (Array.isArray(vids) && vids.length > 0) {
      items = vids
        .filter((s) => s && s.videoId)
        .map((s) => {
          const durSec = typeof s.duration === 'number' ? s.duration : 0;
          const uploader = Array.isArray(s.artist)
            ? s.artist.map((a) => cleanText(a?.name || a)).filter(Boolean).join(', ')
            : cleanText(s.artist?.name || s.artist || s.author, uploaderName);
          return {
            id: s.videoId,
            title: cleanText(s.name, 'Unknown Track'),
            uploaderName: uploader,
            thumbnail: s.thumbnails?.[s.thumbnails.length - 1]?.url || `https://i.ytimg.com/vi/${s.videoId}/hqdefault.jpg`,
            duration: durSec,
            durationString: formatDurationString(durSec),
            resultType: 'song',
          };
        });
    }
  }

  // Fallback to Innertube full YouTube playlist parser (works on regular YT playlists + LockupView v18)
  if (items.length === 0) {
    const parseDurationText = (str) => {
      if (!str || typeof str !== 'string') return 0;
      const parts = str.trim().split(':').map((n) => parseInt(n, 10));
      if (parts.some((n) => isNaN(n))) return 0;
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      return 0;
    };

    const yt = await getInnertube();
    if (yt) {
      const pl = await yt.getPlaylist(id).catch(() => null);
      if (pl) {
        name = cleanText(pl.info?.title || name, name);
        uploaderName = cleanText(pl.info?.author?.name || uploaderName, 'YouTube');
        coverUrl = pl.info?.thumbnails?.[0]?.url || coverUrl;
        const plItems = Array.isArray(pl.items) ? pl.items : (Array.isArray(pl.videos) ? pl.videos : []);
        items = plItems
          .map((v) => {
            const vid = v?.id || v?.content_id || v?.video_id;
            if (!vid) return null;
            const titleText =
              cleanText(v.metadata?.title?.text || v.metadata?.title) ||
              cleanText(v.title?.text || v.title, 'Unknown Track');
            const lockupArtistParts = Array.isArray(v.metadata?.metadata?.metadata_rows?.[0]?.metadata_parts)
              ? v.metadata.metadata.metadata_rows[0].metadata_parts
                  .map((p) => cleanText(p?.text?.text || p?.text))
                  .filter(Boolean)
                  .join(' ')
              : '';
            const authorText =
              cleanText(v.author?.name || v.author) ||
              cleanText(lockupArtistParts, uploaderName);
            const badgeText = cleanText(v.content_image?.overlays?.[0]?.badges?.[0]?.text || v.duration?.text);
            const durSec =
              typeof v.duration?.seconds === 'number'
                ? v.duration.seconds
                : parseDurationText(badgeText);
            const thumb =
              v.content_image?.image?.[0]?.url ||
              v.thumbnails?.[0]?.url ||
              `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;

            return {
              id: String(vid),
              title: titleText,
              uploaderName: authorText,
              thumbnail: thumb,
              duration: durSec,
              durationString: badgeText || formatDurationString(durSec),
              resultType: 'song',
            };
          })
          .filter(Boolean);
      }
    }
  }

  if (!coverUrl && items.length > 0) {
    coverUrl = items[0].thumbnail;
  }

  return {
    playlist: {
      id: `yt_${id}`,
      name,
      uploaderName,
      coverUrl,
      provider: 'youtube',
    },
    items,
    totalSourceTracks: items.length,
  };
}

async function importPlaylistHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const parsedUrl = req.url ? new URL(req.url, 'http://localhost') : null;
  const rawUrl = String(
    req.query?.url ||
      req.body?.url ||
      parsedUrl?.searchParams.get('url') ||
      ''
  ).trim();

  if (!rawUrl) {
    return res.status(400).json({ error: 'Please provide a YouTube or Spotify playlist URL' });
  }

  const target = parseImportTarget(rawUrl);
  if (!target) {
    return res.status(400).json({
      error: 'Unsupported URL. Paste a public YouTube or Spotify playlist, album, or track link.',
    });
  }

  try {
    if (target.provider === 'youtube') {
      const result = await importYouTubeTarget(target.kind, target.id);
      return res.status(200).json({
        playlist: result.playlist,
        items: result.items,
        matchedCount: result.items.length,
        totalSourceTracks: result.totalSourceTracks,
      });
    }

    await ensureYtMusic();
    const { playlist, rawTracks } = await fetchSpotifyMetadata(target.kind, target.id);
    const items = await matchTracksInBatches(rawTracks, 6);

    if (!playlist.coverUrl && items.length > 0) {
      playlist.coverUrl = items[0].thumbnail;
    }

    return res.status(200).json({
      playlist,
      items,
      matchedCount: items.length,
      totalSourceTracks: playlist.totalSourceTracks || rawTracks.length,
    });
  } catch (err) {
    console.warn('[ImportPlaylist] Error:', err?.message || err);
    return res.status(422).json({
      error: err?.message || 'Unable to import playlist. Make sure the link is public and valid.',
    });
  }
}

module.exports = importPlaylistHandler;
