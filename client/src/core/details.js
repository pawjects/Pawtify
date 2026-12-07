import { state, showToast, STORAGE, songCatalog } from '../config/config.js';
import { renderOverlay } from '../components/overlay.js';
import { togglePlay, play } from '../components/player.js';
import { saveJSON } from '../utils/utils.js';
import { idbSet } from '../utils/idb.js';

export async function openSongDetails() {
  if (!state.currentSong) return;
  state.modal = { type: 'songDetails' };
  renderOverlay();
}

async function triggerNativeShare({ title, text, url }) {
  if (typeof window !== 'undefined' && window.AndroidBridge) {
    try {
      if (typeof window.AndroidBridge.shareContent === 'function') {
        if (window.AndroidBridge.shareContent(title || '', text || '', url || '')) {
          return true;
        }
      } else if (typeof window.AndroidBridge.share === 'function') {
        if (window.AndroidBridge.share(title || '', text || '', url || '')) {
          return true;
        }
      }
    } catch (err) {
      console.warn('Android ShareSheet bridge failed:', err);
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    await navigator.share({ title, text, url });
    return true;
  }

  return false;
}

export async function shareSpecificSong(songId) {
  const song = getSongById(songId) || (state.currentSong?.id === songId ? state.currentSong : null);
  if (!song) return;
  const shareText = `${song.title} by ${song.artist} on Pawtify`;
  const shareUrl = `${window.location.origin}/song/${encodeURIComponent(song.id)}`;
  try {
    if (await triggerNativeShare({ title: song.title, text: shareText, url: shareUrl })) {
      return;
    }
  } catch (error) {
    if (error && error.name === 'AbortError') return;
    console.warn('Native share failed:', error);
  }
  try {
    await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
    showToast('Song link copied to clipboard.');
  } catch (err) {
    showToast('Failed to copy link.');
  }
}

export async function sharePlaylist(playlistId) {
  let playlist = state.playlists.find((p) => p.id === playlistId);
  if (!playlist && state.ytPlaylists?.[playlistId]) {
    playlist = state.ytPlaylists[playlistId];
  }
  if (playlistId === 'history') {
    playlist = { name: 'Listening History', id: 'history' };
  }
  if (!playlist) return;
  const shareText = `Listen to ${playlist.name} on Pawtify`;
  const shareUrl = `${window.location.origin}/playlist/${encodeURIComponent(playlist.id)}`;
  try {
    if (await triggerNativeShare({ title: playlist.name, text: shareText, url: shareUrl })) {
      return;
    }
  } catch (error) {
    if (error && error.name === 'AbortError') return;
    console.warn('Native share failed:', error);
  }
  try {
    await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
    showToast('Playlist link copied to clipboard.');
  } catch (err) {
    showToast('Failed to copy link.');
  }
}

export async function shareCurrentSong() {
  if (!state.currentSong) return;
  const song = state.currentSong;
  const shareText = `${song.title} by ${song.artist} on Pawtify`;
  const shareUrl = `${window.location.origin}/song/${encodeURIComponent(song.id)}`;
  try {
    if (await triggerNativeShare({ title: song.title, text: shareText, url: shareUrl })) {
      return;
    }
  } catch (error) {
    if (error && error.name === 'AbortError') return;
    console.warn('Native share failed:', error);
  }
  try {
    await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
    showToast('Song link copied to clipboard.');
  } catch (err) {
    showToast('Failed to copy link.');
  }
}

export async function playSongById(songId, source, playlistId) {
  let song = getSongById(songId);
  if (!song && playlistId && state.ytPlaylists?.[playlistId]?.songs) {
    song = state.ytPlaylists[playlistId].songs.find((s) => s.id === songId);
    if (song) rememberSongs([song]);
  }
  if (!song && state.searchResults?.songs) {
    song = state.searchResults.songs.find((s) => s.id === songId);
    if (song) rememberSongs([song]);
  }
  if (!song && state.searchResults?.videos) {
    song = state.searchResults.videos.find((s) => s.id === songId);
    if (song) rememberSongs([song]);
  }
  if (!song) return;

  if (
    (source === 'search' || source === 'search-videos') &&
    state.searchQuery.trim()
  ) {
    saveRecentItem('track', {
      id: song.id,
      title: song.title,
      subtitle: song.artist,
      imageUrl: song.coverUrl,
    });
  }

  if (state.currentSong?.id === song.id) {
    await togglePlay();
    return;
  }

  const isCollectionSource =
    source === 'playlist' ||
    source === 'favorites' ||
    source === 'recent' ||
    source === 'artist';
  const isQueueSource = source === 'queue';

  const queue = resolveQueueBySource(source, playlistId, song);
  await play(song, queue, true, {
    fromQueue: isQueueSource,
    startRadio: !isCollectionSource && !isQueueSource,
    appendAutoplay: isCollectionSource,
  });
}

function tagQueueItems(items, queueSource) {
  return (Array.isArray(items) ? items : [])
    .filter((s) => s && s.id)
    .map((s) => ({
      ...s,
      _queueSource: queueSource,
    }));
}

export function resolveQueueBySource(source, playlistId, fallbackSong) {
  if (source === 'queue') {
    return state.queue;
  }

  // Collection playback (Playlists, Albums, Liked Songs, Listening History, Artist Top Tracks):
  // Load collection tracks tagged as 'playlist', and let YT Music Autoplay append after them.
  if (source === 'favorites') {
    state.queueContext = 'Liked Songs';
    return state.favorites?.length
      ? tagQueueItems(state.favorites, 'playlist')
      : tagQueueItems([fallbackSong], 'user');
  }

  if (source === 'recent') {
    state.queueContext = 'Recently Added';
    let allAddedSongs = [...state.favorites];
    state.playlists.forEach((p) => {
      if (p.songs) allAddedSongs = allAddedSongs.concat(p.songs);
    });
    allAddedSongs = allAddedSongs.filter((s) => s.addedAt);
    allAddedSongs.sort((a, b) => b.addedAt - a.addedAt);
    const uniqueAddedSongs = [];
    const seenIds = new Set();
    allAddedSongs.forEach((s) => {
      if (!seenIds.has(s.id)) {
        seenIds.add(s.id);
        uniqueAddedSongs.push(s);
      }
    });
    return uniqueAddedSongs.length
      ? tagQueueItems(uniqueAddedSongs.slice(0, 50), 'playlist')
      : tagQueueItems([fallbackSong], 'user');
  }

  if (source === 'artist') {
    state.queueContext = state.artistProfile?.name
      ? `${state.artistProfile.name} • Top Songs`
      : 'Artist Radio';
    return state.artistProfile?.songs?.length
      ? tagQueueItems(state.artistProfile.songs, 'playlist')
      : tagQueueItems([fallbackSong], 'user');
  }

  if (source === 'playlist' && playlistId) {
    if (playlistId === 'liked' || playlistId === 'favorites') {
      state.queueContext = 'Liked Songs';
      return state.favorites?.length
        ? tagQueueItems(state.favorites, 'playlist')
        : tagQueueItems([fallbackSong], 'user');
    }
    if (playlistId === 'history') {
      state.queueContext = 'Listening History';
      const historySongs = (state.recentlyPlayed || [])
        .map((id) => getSongById(id))
        .filter(Boolean);
      return historySongs.length
        ? tagQueueItems(historySongs, 'playlist')
        : tagQueueItems([fallbackSong], 'user');
    }
    const local = state.playlists.find((playlist) => playlist.id === playlistId);
    if (local?.songs?.length) {
      state.queueContext = local.name || 'Playlist';
      return tagQueueItems(local.songs, 'playlist');
    }
    const saved = (state.savedPlaylists || []).find(
      (p) => String(p.id) === String(playlistId)
    );
    if (saved?.songs?.length) {
      state.queueContext = saved.name || 'Playlist';
      return tagQueueItems(saved.songs, 'playlist');
    }
    const remote = state.ytPlaylists?.[playlistId];
    if (remote?.songs?.length) {
      state.queueContext = remote.name || (remote.isAlbum ? 'Album' : 'Playlist');
      return tagQueueItems(remote.songs, 'playlist');
    }
    state.queueContext = fallbackSong?.isVideo ? 'Video Radio' : 'Song Radio';
    return tagQueueItems([fallbackSong], 'user');
  }

  // Exact YouTube Music single-track playback (Search Songs, Search Videos, Home shelves, Recommendations):
  // Seed queue with the clicked track and immediately populate YouTube Music's Up Next radio below it.
  if (fallbackSong) {
    if (source === 'search-videos' || fallbackSong.isVideo) {
      state.queueContext = 'Video Radio';
    } else if (source === 'search') {
      state.queueContext = 'Song Radio';
    } else if (source && source.startsWith('feed-')) {
      const cat = state.feedCategories?.find((c) => c.id === source);
      state.queueContext = cat?.title ? `${cat.title} Radio` : 'Song Radio';
    } else {
      state.queueContext = 'Song Radio';
    }
    return tagQueueItems([fallbackSong], 'user');
  }

  return state.queue.length ? state.queue : [];
}

export function restoreCurrentSongIndex() {
  if (!state.currentSong) {
    state.currentSongIndex = 0;
    return;
  }
  const found = state.queue.findIndex(
    (song) => song.id === state.currentSong.id
  );
  state.currentSongIndex = found >= 0 ? found : 0;
}

export function persistPlayer() {
  saveJSON(STORAGE.CURRENT_SONG, state.currentSong);
  saveJSON(STORAGE.QUEUE, state.queue);
  saveJSON(STORAGE.CURRENT_TIME, state.progress);
  saveJSON(STORAGE.RECENT_PLAYED, state.recentlyPlayed);
  idbSet(STORAGE.RECENT_PLAYED, state.recentlyPlayed).catch(() => {});
}

export function addRecentlyPlayed(songId, songObj = null) {
  if (!songId) return;
  const song = songObj || getSongById(songId);
  if (song) rememberSongs([song]);
  const without = state.recentlyPlayed.filter((id) => id !== songId);
  state.recentlyPlayed = [songId, ...without].slice(0, 50);
  saveJSON(STORAGE.RECENT_PLAYED, state.recentlyPlayed);
  idbSet(STORAGE.RECENT_PLAYED, state.recentlyPlayed).catch(() => {});
}

export function getSongById(id) {
  return id ? songCatalog.get(String(id)) || null : null;
}

export function seedCatalog() {
  rememberSongs(state.queue);
  rememberSongs(state.favorites);
  rememberSongs(
    (state.playlists || []).flatMap((playlist) =>
      Array.isArray(playlist.songs) ? playlist.songs : []
    )
  );
  rememberSongs(
    (state.savedPlaylists || []).flatMap((playlist) =>
      Array.isArray(playlist.songs) ? playlist.songs : []
    )
  );
  const recentTracks = state.recentSearches
    .filter((i) => i.type === 'track')
    .map((t) => ({
      id: t.id,
      title: t.title,
      artist: t.subtitle,
      coverUrl: t.imageUrl,
      duration: '0:00',
      durationSec: 0,
    }));
  rememberSongs(recentTracks);
  rememberSongs(state.trendingSongs);
  rememberSongs(state.indieBandsSongs);
  rememberSongs(state.acousticSongs);
  rememberSongs(state.melodicIndieSongs);
  rememberSongs(state.lofiSongs);
  rememberSongs(state.classicalSongs);
  rememberSongs(state.recommendedSongs);
  if (state.feedCategories)
    state.feedCategories.forEach((cat) => rememberSongs(cat.songs));
  if (state.currentSong) rememberSongs([state.currentSong]);
}

export function rememberSongs(songs) {
  if (!Array.isArray(songs)) return;
  songs.forEach((song) => {
    if (song?.id) songCatalog.set(String(song.id), song);
  });
}

export function dedupeSongs(songs) {
  if (!Array.isArray(songs)) return [];
  const seenId = new Set();
  const seenKey = new Set();
  return songs.filter((song) => {
    if (!song?.id || seenId.has(song.id)) return false;
    seenId.add(song.id);
    const cleanTitle = (song.title || '')
      .toLowerCase()
      .replace(/\s*\(.*?\)\s*/g, '')
      .replace(/\s*\[.*?\]\s*/g, '')
      .replace(/\|.*$/g, '')
      .trim();
    const cleanArtist = (song.artist || '').toLowerCase().trim();
    const key = `${cleanTitle}|${cleanArtist}`;
    if (cleanTitle.length > 2 && seenKey.has(key)) return false;
    seenKey.add(key);
    return true;
  });
}

export function normalizePlaylists(playlists) {
  if (!Array.isArray(playlists) || playlists.length === 0)
    return [{ id: 'default', name: 'My Playlist', songs: [] }];
  return playlists
    .map((playlist, index) => ({
      id: String(playlist.id || `playlist-${index}`),
      name: String(playlist.name || `Playlist ${index + 1}`),
      songs: dedupeSongs(Array.isArray(playlist.songs) ? playlist.songs : []),
    }))
    .filter((playlist) => playlist.name.trim().length > 0);
}

export function saveRecentSearch(query) {
  const q = (query || '').trim();
  if (!q) return;
  const item = { type: 'query', query: q, timestamp: Date.now() };
  state.recentSearches = [
    item,
    ...state.recentSearches.filter((entry) =>
      entry.type === 'query'
        ? entry.query.toLowerCase() !== q.toLowerCase()
        : true
    ),
  ].slice(0, 15);
  saveJSON(STORAGE.RECENT_SEARCHES, state.recentSearches);
}

export function saveRecentItem(type, data) {
  const item = { type, timestamp: Date.now(), ...data };
  const isDuplicate = (entry) => {
    if (type === 'query')
      return (
        entry.type === 'query' &&
        entry.query.toLowerCase() === data.query.toLowerCase()
      );
    return entry.type === type && entry.id === data.id;
  };
  state.recentSearches = [
    item,
    ...state.recentSearches.filter((e) => !isDuplicate(e)),
  ].slice(0, 15);
  saveJSON(STORAGE.RECENT_SEARCHES, state.recentSearches);
}

export function normalizeRecentSearches(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((entry) => {
      if (entry.type) return entry;
      return {
        type: 'query',
        query: String(entry?.query || '').trim(),
        timestamp: Number(entry?.timestamp) || Date.now(),
      };
    })
    .filter((entry) =>
      entry.type === 'query' ? entry.query.length > 0 : !!entry.id
    )
    .slice(0, 15);
}
