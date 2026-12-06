const YTMusic = require('ytmusic-api');
const ytmusic = new YTMusic();

let isYtMusicInitialized = false;
let ytMusicInitPromise = null;

let innertubeInstance = null;
let innertubePromise = null;

async function initYtMusic() {
  if (isYtMusicInitialized) return;
  if (!ytMusicInitPromise) {
    ytMusicInitPromise = ytmusic
      .initialize({ gl: 'IN' })
      .then(() => {
        isYtMusicInitialized = true;
        console.log('YTMusic API initialized in search service');
      })
      .catch((e) => {
        ytMusicInitPromise = null;
        console.error('Failed to initialize YTMusic API:', e);
      });
  }
  return ytMusicInitPromise;
}

async function getInnertube() {
  if (innertubeInstance) return innertubeInstance;
  if (!innertubePromise) {
    innertubePromise = import('youtubei.js')
      .then(({ Innertube }) => Innertube.create({ retrieve_player: false }))
      .then((instance) => {
        innertubeInstance = instance;
        console.log('Innertube (youtubei.js) initialized in search service');
        return instance;
      })
      .catch((e) => {
        innertubePromise = null;
        console.warn('Failed to initialize Innertube:', e?.message || e);
        return null;
      });
  }
  return innertubePromise;
}

initYtMusic();
getInnertube();

function formatDurationString(seconds) {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function parseDurationToSeconds(dur) {
  if (typeof dur === 'number' && Number.isFinite(dur)) return Math.max(0, Math.round(dur));
  if (typeof dur === 'string') {
    const parts = dur.trim().split(':').map(Number);
    if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return parts[0] * 60 + parts[1];
    }
    if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
  }
  return 0;
}

function cleanText(val, fallback = '') {
  if (val === null || val === undefined) return fallback;
  const s = (typeof val === 'string' ? val : (val.text || String(val))).replace(/[\t\r\n]+/g, ' ').trim();
  if (!s || s === 'undefined' || s === 'null' || s.startsWith('[object')) return fallback;
  return s;
}

function extractBestThumb(thumbnails, fallbackVideoId = '') {
  if (Array.isArray(thumbnails) && thumbnails.length > 0) {
    // Pick highest resolution thumbnail
    const sorted = [...thumbnails].filter((t) => t && t.url).sort((a, b) => (b.width || 0) - (a.width || 0));
    if (sorted[0]?.url) return sorted[0].url;
  }
  return fallbackVideoId ? `https://i.ytimg.com/vi/${fallbackVideoId}/hqdefault.jpg` : '';
}

async function searchYouTubeVideos(query, limit = 24) {
  const seen = new Set();
  const mapped = [];

  // 1. Primary: YouTube full video search via youtubei.js (returns official MVs, live shows, podcasts, all YouTube videos)
  try {
    const yt = await getInnertube();
    if (yt) {
      const res = await yt.search(query, { type: 'video' });
      const rawVideos = Array.isArray(res?.videos) ? res.videos : [];
      for (const v of rawVideos) {
        const videoId = cleanText(v?.id);
        if (!videoId || seen.has(videoId)) continue;
        seen.add(videoId);

        const durationSec = typeof v?.duration?.seconds === 'number'
          ? v.duration.seconds
          : parseDurationToSeconds(v?.duration?.text);
        const durationStr = cleanText(v?.duration?.text) || formatDurationString(durationSec);
        const title = cleanText(v?.title?.text || v?.title, 'Unknown Video');
        const channel = cleanText(v?.author?.name, 'YouTube');
        const views = cleanText(v?.short_view_count?.text || v?.view_count?.text, '');
        const published = cleanText(v?.published?.text, '');
        const thumb =
          cleanText(v?.best_thumbnail?.url) ||
          extractBestThumb(v?.thumbnails, videoId);

        mapped.push({
          id: videoId,
          title,
          uploaderName: channel,
          thumbnail: thumb,
          duration: durationSec,
          durationString: durationStr,
          views,
          published,
          resultType: 'video',
          isVideo: true,
        });
        if (mapped.length >= limit) break;
      }
    }
  } catch (err) {
    console.warn('Innertube video search warning:', err?.message || err);
  }

  // 2. Fallback / Supplement: ytmusic.searchVideos if Innertube returned few/no results
  if (mapped.length < 6) {
    try {
      await initYtMusic();
      const ytMusicVids = await ytmusic.searchVideos(query).catch(() => []);
      for (const item of Array.isArray(ytMusicVids) ? ytMusicVids : []) {
        const videoId = cleanText(item?.videoId);
        if (!videoId || seen.has(videoId)) continue;
        seen.add(videoId);

        const durationSec = parseDurationToSeconds(item?.duration);
        const artistName = Array.isArray(item?.artist)
          ? item.artist.map((a) => cleanText(a?.name || a)).filter(Boolean).join(', ')
          : cleanText(item?.artist?.name || item?.artist, 'YouTube');

        mapped.push({
          id: videoId,
          title: cleanText(item?.name || item?.title, 'Unknown Video'),
          uploaderName: artistName || 'YouTube',
          thumbnail: extractBestThumb(item?.thumbnails, videoId),
          duration: durationSec,
          durationString: formatDurationString(durationSec),
          views: '',
          published: '',
          resultType: 'video',
          isVideo: true,
        });
        if (mapped.length >= limit) break;
      }
    } catch (err) {
      console.warn('YTMusic searchVideos fallback warning:', err?.message || err);
    }
  }

  return mapped;
}

/**
 * Fetches exact YouTube Music Up Next Radio (`RDAMVM<videoId>`) queue items
 * preserving YT Music's authentic sequence, artists, durations, and thumbnails.
 */
async function fetchExactYtMusicUpNext(videoId, excludeSet = new Set()) {
  let items = [];
  let radioPlaylistId = `RDAMVM${videoId}`;

  // 1. Primary: youtubei.js `music.getUpNext(videoId, true)` (real YT Music AutoMix / RDAMVM queue)
  try {
    const yt = await getInnertube();
    if (yt && yt.music && typeof yt.music.getUpNext === 'function') {
      const upNext = await yt.music.getUpNext(videoId, true);
      if (upNext?.playlist_id) {
        radioPlaylistId = upNext.playlist_id;
      }
      const contents = Array.isArray(upNext?.contents) ? upNext.contents : [];
      const seen = new Set([videoId, ...excludeSet]);

      for (const entry of contents) {
        const id = cleanText(entry?.video_id || entry?.id);
        if (!id || seen.has(id)) continue;
        seen.add(id);

        const title = cleanText(entry?.title?.text || entry?.title, '');
        if (!title) continue;

        let artists = '';
        if (Array.isArray(entry?.artists) && entry.artists.length > 0) {
          artists = entry.artists.map((a) => cleanText(a?.name || a)).filter(Boolean).join(', ');
        } else if (entry?.author?.name) {
          artists = cleanText(entry.author.name);
        }
        if (!artists) artists = 'Unknown Artist';

        const album = cleanText(entry?.album?.name || entry?.album?.text || '');
        const durationSec = typeof entry?.duration?.seconds === 'number'
          ? entry.duration.seconds
          : parseDurationToSeconds(entry?.duration?.text);
        const durationStr = cleanText(entry?.duration?.text) || formatDurationString(durationSec);
        const thumb = extractBestThumb(entry?.thumbnail || entry?.thumbnails, id);

        items.push({
          id,
          title,
          uploaderName: artists,
          album: album || 'Single',
          thumbnail: thumb,
          duration: durationSec,
          durationString: durationStr,
          resultType: 'song',
          isVerified: true,
          isOfficialArtist: true,
          isTopic: true,
          tags: ['ytmusic-upnext', 'radio'],
        });
      }
    }
  } catch (err) {
    console.warn('Innertube music.getUpNext warning:', err?.message || err);
  }

  // 2. Secondary: ytmusic-api `getUpNexts(videoId)` if Innertube returned empty
  if (items.length === 0) {
    try {
      await initYtMusic();
      const upNexts = await ytmusic.getUpNexts(videoId);
      const seen = new Set([videoId, ...excludeSet]);

      for (const item of Array.isArray(upNexts) ? upNexts : []) {
        const id = cleanText(item?.videoId);
        if (!id || seen.has(id)) continue;
        seen.add(id);

        const sec = parseDurationToSeconds(item?.duration);
        const uploader = typeof item.artists === 'string'
          ? cleanText(item.artists, 'Unknown Artist')
          : Array.isArray(item.artists)
          ? item.artists.map((a) => cleanText(typeof a === 'string' ? a : a?.name)).filter(Boolean).join(', ') || 'Unknown Artist'
          : cleanText(item.artist?.name || item.artist, 'Unknown Artist');
        const thumb =
          cleanText(item.thumbnail) ||
          extractBestThumb(item.thumbnails, id);

        items.push({
          id,
          title: cleanText(item.title || item.name, 'Unknown Title'),
          uploaderName: uploader,
          album: 'Single',
          thumbnail: thumb,
          duration: sec,
          durationString: cleanText(item.duration) || formatDurationString(sec),
          resultType: 'song',
          isVerified: true,
          isOfficialArtist: true,
          isTopic: true,
          tags: ['ytmusic-upnext', 'radio'],
        });
      }
    } catch (e) {
      console.warn('YTMusic getUpNexts fallback warning:', e?.message || e);
    }
  }

  return { items, radioPlaylistId };
}

async function searchHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const parsedUrl = req.url ? new URL(req.url, 'http://localhost') : null;
  const rawQuery = req.query?.q || parsedUrl?.searchParams.get('q') || '';
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  const type = req.query?.type || parsedUrl?.searchParams.get('type') || 'songs';
  const rawExclude = req.query?.exclude || parsedUrl?.searchParams.get('exclude') || '';

  if (!query) {
    return res.status(200).json({ items: [] });
  }

  await initYtMusic();

  try {
    let items = [];
    if (type === 'song' || type === 'track' || type === 'song_details') {
      if (!/^[a-zA-Z0-9_-]{11}$/.test(query)) {
        return res.status(400).json({ error: 'Invalid song ID format', item: null, items: [] });
      }
      let songObj = null;
      try {
        const item = await ytmusic.getSong(query);
        if (item && (item.videoId || item.name)) {
          const durationSec = item.duration || 0;
          const uploader = Array.isArray(item.artist)
            ? item.artist.map((a) => a.name || a).join(', ')
            : (item.artist?.name || item.artist || 'Unknown Artist');
          const thumb = item.thumbnails?.[item.thumbnails.length - 1]?.url || `https://i.ytimg.com/vi/${item.videoId || query}/hqdefault.jpg`;
          songObj = {
            id: item.videoId || query,
            title: item.name || 'Unknown Title',
            uploaderName: uploader,
            thumbnail: thumb,
            duration: durationSec,
            durationString: formatDurationString(durationSec),
            resultType: 'song',
            isVerified: true,
            isOfficialArtist: true,
            isTopic: true,
            tags: ['official release'],
          };
        }
      } catch (err) {
        try {
          const vItem = await ytmusic.getVideo(query);
          if (vItem && (vItem.videoId || vItem.name)) {
            const durationSec = vItem.duration || 0;
            const uploader = Array.isArray(vItem.artist)
              ? vItem.artist.map((a) => a.name || a).join(', ')
              : (vItem.artist?.name || vItem.artist || vItem.author || 'Unknown Artist');
            const thumb = vItem.thumbnails?.[vItem.thumbnails.length - 1]?.url || `https://i.ytimg.com/vi/${vItem.videoId || query}/hqdefault.jpg`;
            songObj = {
              id: vItem.videoId || query,
              title: vItem.name || vItem.title || 'Unknown Title',
              uploaderName: uploader,
              thumbnail: thumb,
              duration: durationSec,
              durationString: formatDurationString(durationSec),
              resultType: 'video',
              isVideo: true,
              isVerified: true,
              isOfficialArtist: true,
              isTopic: true,
              tags: ['official release'],
            };
          }
        } catch (vErr) {}
      }

      if (!songObj) {
        const searchResults = await ytmusic.searchSongs(query).catch(() => []);
        if (searchResults && searchResults.length > 0) {
          const match = searchResults.find((s) => s.videoId === query) || searchResults[0];
          const durationSec = match.duration || 0;
          const uploader = Array.isArray(match.artist)
            ? match.artist.map((a) => a.name || a).join(', ')
            : (match.artist?.name || match.artist || 'Unknown Artist');
          const thumb = match.thumbnails?.[match.thumbnails.length - 1]?.url || `https://i.ytimg.com/vi/${query}/hqdefault.jpg`;
          songObj = {
            id: match.videoId || query,
            title: match.name || 'Unknown Title',
            uploaderName: uploader,
            thumbnail: thumb,
            duration: durationSec,
            durationString: formatDurationString(durationSec),
            resultType: 'song',
            isVerified: true,
            isOfficialArtist: true,
            isTopic: true,
            tags: ['official release'],
          };
        }
      }

      if (!songObj && /^[a-zA-Z0-9_-]{6,32}$/.test(query)) {
        songObj = {
          id: query,
          title: 'Track ' + query,
          uploaderName: 'YouTube Music',
          thumbnail: `https://i.ytimg.com/vi/${query}/hqdefault.jpg`,
          duration: 0,
          durationString: '',
          resultType: 'song',
          isVerified: true,
          isOfficialArtist: false,
          isTopic: false,
          tags: ['official release'],
        };
      }

      return res.status(200).json({
        item: songObj,
        items: songObj ? [songObj] : [],
      });
    } else if (type === 'suggestions') {
      const results = await ytmusic.getSearchSuggestions(query).catch(() => []);
      const cleanSuggestions = (Array.isArray(results) ? results : [])
        .map((s) => (typeof s === 'string' ? s.trim() : (s?.query || '')))
        .filter(Boolean);
      return res.status(200).json({ items: cleanSuggestions });
    } else if (type === 'videos') {
      const videos = await searchYouTubeVideos(query, 24);
      return res.status(200).json({ items: videos });
    } else if (type === 'recommendations' || type === 'upnext' || type === 'related') {
      const excludeSet = new Set(
        typeof rawExclude === 'string'
          ? rawExclude.split(',').map((s) => s.trim()).filter(Boolean)
          : []
      );
      let radioPlaylistId = '';

      if (/^[a-zA-Z0-9_-]{11}$/.test(query)) {
        const upNextResult = await fetchExactYtMusicUpNext(query, excludeSet);
        items = upNextResult.items;
        radioPlaylistId = upNextResult.radioPlaylistId;
      }

      // Fallback only if YouTube Music Up Next returned 0 items (e.g. non-music or deleted video)
      if (items.length === 0) {
        let fallbackQuery = query;
        if (/^[a-zA-Z0-9_-]{11}$/.test(query)) {
          try {
            const songMeta = await ytmusic.getSong(query).catch(() => null);
            if (songMeta?.artist) {
              const aName = Array.isArray(songMeta.artist)
                ? songMeta.artist[0]?.name || songMeta.artist[0]
                : (songMeta.artist.name || songMeta.artist);
              if (aName) fallbackQuery = `${aName} radio`;
            }
          } catch (_) {}
        }
        const searchResults = await ytmusic.searchSongs(fallbackQuery).catch(() => []);
        items = (Array.isArray(searchResults) ? searchResults : [])
          .map((item) => {
            const durationSec = typeof item.duration === 'number' ? item.duration : 0;
            return {
              id: item.videoId,
              title: item.name || 'Unknown Title',
              uploaderName: Array.isArray(item.artist)
                ? item.artist.map((a) => a.name || a).join(', ')
                : (item.artist?.name || item.artist || 'Unknown Artist'),
              thumbnail: item.thumbnails?.[item.thumbnails.length - 1]?.url || '',
              duration: durationSec,
              durationString: formatDurationString(durationSec),
              resultType: 'song',
              isVerified: true,
              isOfficialArtist: true,
              isTopic: true,
              tags: ['recommended'],
            };
          })
          .filter((i) => i.id && i.id !== query && !excludeSet.has(i.id));
      }

      return res.status(200).json({ items, radioPlaylistId });
    } else if (type === 'playlist_videos' || type === 'playlist_details') {
      let playlistMeta = {
        id: query,
        name: 'Playlist',
        artist: 'Various Artists',
        thumbnail: '',
        songCount: 0,
        isAlbum: false,
      };
      let rawSongs = [];

      if (query.startsWith('MPREb_')) {
        try {
          const album = await ytmusic.getAlbum(query);
          if (album) {
            playlistMeta.name = album.name || 'Unknown Album';
            playlistMeta.artist = Array.isArray(album.artist)
              ? album.artist.map((a) => a.name || a).join(', ')
              : (album.artist?.name || album.artist || 'Unknown Artist');
            playlistMeta.thumbnail =
              album.thumbnails?.[album.thumbnails.length - 1]?.url || '';
            playlistMeta.songCount = album.songs?.length || 0;
            playlistMeta.isAlbum = true;
            rawSongs = (album.songs || []).map((s) => ({
              videoId: s.videoId,
              name: s.name,
              artist: s.artist || playlistMeta.artist,
              album: album.name,
              duration: s.duration,
              thumbnails: s.thumbnails || album.thumbnails,
            }));
          }
        } catch (albErr) {
          console.warn('Failed to load album via getAlbum:', albErr?.message);
        }
      } else {
        try {
          const [vids, pInfo] = await Promise.all([
            ytmusic.getPlaylistVideos(query).catch(() => []),
            ytmusic.getPlaylist(query).catch(() => null),
          ]);
          rawSongs = Array.isArray(vids) ? vids : [];
          if (pInfo) {
            playlistMeta.name = pInfo.name || playlistMeta.name;
            playlistMeta.artist = Array.isArray(pInfo.artist)
              ? pInfo.artist.map((a) => a.name || a).join(', ')
              : (pInfo.artist?.name || pInfo.artist || playlistMeta.artist);
            playlistMeta.thumbnail =
              pInfo.thumbnails?.[pInfo.thumbnails.length - 1]?.url || '';
            playlistMeta.songCount = pInfo.videoCount || rawSongs.length;
          }
        } catch (playErr) {
          console.warn('Failed to load playlist:', playErr?.message);
        }
      }

      items = rawSongs
        .map((item) => {
          const durationSec = typeof item.duration === 'number' ? item.duration : 0;
          const uploader = Array.isArray(item.artist)
            ? item.artist.map((a) => a.name || a).join(', ')
            : (item.artist?.name || item.artist || item.author || playlistMeta.artist || 'Unknown Artist');
          const thumb =
            item.thumbnails?.[item.thumbnails.length - 1]?.url ||
            (item.videoId ? `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg` : '');
          return {
            id: item.videoId,
            title: item.name || 'Unknown Track',
            uploaderName: uploader,
            thumbnail: thumb,
            duration: durationSec,
            durationString: formatDurationString(durationSec),
            album: item.album || playlistMeta.name,
            resultType: 'song',
            isVerified: true,
            isOfficialArtist: true,
            isTopic: true,
            tags: ['official release'],
          };
        })
        .filter((i) => i.id);

      if (!playlistMeta.thumbnail && items.length > 0) {
        playlistMeta.thumbnail = items[0].thumbnail;
      }
      if (!playlistMeta.songCount) {
        playlistMeta.songCount = items.length;
      }

      return res.status(200).json({ playlist: playlistMeta, items });
    } else if (type === 'playlists') {
      const results = await ytmusic.searchPlaylists(query).catch(() => []);
      items = (Array.isArray(results) ? results : [])
        .map((item) => ({
          id: item.playlistId,
          title: item.name || 'Unknown Playlist',
          uploaderName: Array.isArray(item.artist)
            ? item.artist.map((a) => a.name || a).join(', ')
            : (item.artist?.name || item.artist || item.author || 'Various Artists'),
          thumbnail: item.thumbnails?.[item.thumbnails.length - 1]?.url || '',
          resultType: 'playlist',
        }))
        .filter((i) => i.id);
    } else if (type === 'albums') {
      const results = await ytmusic.searchAlbums(query).catch(() => []);
      items = (Array.isArray(results) ? results : [])
        .map((item) => ({
          id: item.albumId,
          albumId: item.albumId,
          playlistId: item.playlistId || '',
          title: item.name || 'Unknown Album',
          uploaderName: Array.isArray(item.artist)
            ? item.artist.map((a) => a.name || a).join(', ')
            : (item.artist?.name || item.artist || 'Unknown Artist'),
          thumbnail: item.thumbnails?.[item.thumbnails.length - 1]?.url || '',
          year: item.year || '',
          resultType: 'album',
        }))
        .filter((i) => i.id);
    } else if (type === 'artists') {
      const results = await ytmusic.searchArtists(query).catch(() => []);
      items = (Array.isArray(results) ? results : [])
        .map((item) => ({
          id: item.artistId,
          title: item.name || 'Unknown Artist',
          uploaderName: item.name || 'Artist',
          thumbnail: item.thumbnails?.[item.thumbnails.length - 1]?.url || '',
          resultType: 'artist',
        }))
        .filter((i) => i.id);
    } else if (type === 'all') {
      const [songResults, videoResults, artistResults, playlistResults, albumResults] = await Promise.all([
        ytmusic.searchSongs(query).catch(() => []),
        searchYouTubeVideos(query, 20).catch(() => []),
        ytmusic.searchArtists(query).catch(() => []),
        ytmusic.searchPlaylists(query).catch(() => []),
        ytmusic.searchAlbums(query).catch(() => []),
      ]);

      const songs = (Array.isArray(songResults) ? songResults : [])
        .map((item) => {
          const durationSec = typeof item.duration === 'number' ? item.duration : 0;
          return {
            id: item.videoId,
            title: item.name || 'Unknown Title',
            uploaderName: Array.isArray(item.artist)
              ? item.artist.map((a) => a.name || a).join(', ')
              : (item.artist?.name || item.artist || 'Unknown Artist'),
            thumbnail: item.thumbnails?.[item.thumbnails.length - 1]?.url || '',
            duration: durationSec,
            durationString: formatDurationString(durationSec),
            resultType: 'song',
            isVerified: true,
            isOfficialArtist: true,
            isTopic: true,
            tags: ['official release'],
          };
        })
        .filter((i) => i.id);

      const videos = Array.isArray(videoResults) ? videoResults : [];

      const artists = (Array.isArray(artistResults) ? artistResults : [])
        .map((item) => ({
          id: item.artistId,
          title: item.name || 'Unknown Artist',
          uploaderName: item.name || 'Artist',
          thumbnail: item.thumbnails?.[item.thumbnails.length - 1]?.url || '',
          resultType: 'artist',
        }))
        .filter((i) => i.id);

      const playlists = (Array.isArray(playlistResults) ? playlistResults : [])
        .map((item) => ({
          id: item.playlistId,
          title: item.name || 'Unknown Playlist',
          uploaderName: Array.isArray(item.artist)
            ? item.artist.map((a) => a.name || a).join(', ')
            : (item.artist?.name || item.artist || item.author || 'Various Artists'),
          thumbnail: item.thumbnails?.[item.thumbnails.length - 1]?.url || '',
          resultType: 'playlist',
        }))
        .filter((i) => i.id);

      const albums = (Array.isArray(albumResults) ? albumResults : [])
        .map((item) => ({
          id: item.albumId,
          albumId: item.albumId,
          playlistId: item.playlistId || '',
          title: item.name || 'Unknown Album',
          uploaderName: Array.isArray(item.artist)
            ? item.artist.map((a) => a.name || a).join(', ')
            : (item.artist?.name || item.artist || 'Unknown Artist'),
          thumbnail: item.thumbnails?.[item.thumbnails.length - 1]?.url || '',
          year: item.year || '',
          resultType: 'album',
        }))
        .filter((i) => i.id);

      return res.status(200).json({ songs, videos, artists, playlists, albums });
    } else {
      const results = await ytmusic.searchSongs(query).catch(() => []);
      items = (Array.isArray(results) ? results : [])
        .map((item) => {
          const durationSec = typeof item.duration === 'number' ? item.duration : 0;
          return {
            id: item.videoId,
            title: item.name || 'Unknown Title',
            uploaderName: Array.isArray(item.artist)
              ? item.artist.map((a) => a.name || a).join(', ')
              : (item.artist?.name || item.artist || 'Unknown Artist'),
            thumbnail: item.thumbnails?.[item.thumbnails.length - 1]?.url || '',
            duration: durationSec,
            durationString: formatDurationString(durationSec),
            resultType: 'song',
            isVerified: true,
            isOfficialArtist: true,
            isTopic: true,
            tags: ['official release'],
          };
        })
        .filter((i) => i.id);
    }

    return res.status(200).json({ items });
  } catch (e) {
    console.error('Search error:', e);
    return res.status(500).json({ items: [] });
  }
}

module.exports = searchHandler;
