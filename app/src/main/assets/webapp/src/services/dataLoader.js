import { DISCOVERY_CATEGORIES, state, STORAGE } from '../config/config.js';
import { getSongById, dedupeSongs, rememberSongs } from '../core/details.js';
import { renderCurrentRoute } from '../components/master.js';
import { refreshSearchCardsSilently } from '../components/components.js';
import {
  isValidMusicContent,
  prioritizeMusic,
  mapServerSong,
} from './youtube.js';
import { saveJSON, getOptimizedArtwork } from '../utils/utils.js';
import { getRealtimeRecommendations } from './recommendationEngine.js';

export function getDiscoveryCategories() {
  const categories = [...DISCOVERY_CATEGORIES];
  const custom = [];

  const topArtists = new Set();
  const topSearches = state.recentSearches || [];
  if (state.recentlyPlayed && state.recentlyPlayed.length) {
    const historySongs = state.recentlyPlayed.map(getSongById).filter(Boolean);
    historySongs.forEach((s) => topArtists.add(s.artist));
  }
  if (state.favorites && state.favorites.length) {
    state.favorites.forEach((s) => topArtists.add(s.artist));
  }
  const artistsList = Array.from(topArtists);
  if (artistsList.length > 0) {
    const randomArtist =
      artistsList[Math.floor(Math.random() * artistsList.length)];
    custom.push({
      title: `Because you listened to ${randomArtist}`,
      query: `${randomArtist} official release`,
    });
  }
  if (artistsList.length > 1) {
    let randomArtist2 =
      artistsList[Math.floor(Math.random() * artistsList.length)];
    while (
      randomArtist2 ===
        custom[0].title.replace('Because you listened to ', '') &&
      artistsList.length > 1
    ) {
      randomArtist2 =
        artistsList[Math.floor(Math.random() * artistsList.length)];
    }
    custom.push({
      title: `More like ${randomArtist2}`,
      query: `${randomArtist2} playlist`,
    });
  }

  // Shuffle custom and base categories separately
  const selectedCustom = custom.sort(() => 0.5 - Math.random()).slice(0, 2);
  const selectedBase = categories
    .sort(() => 0.5 - Math.random())
    .slice(0, 6 - selectedCustom.length);
  return [...selectedCustom, ...selectedBase].sort(() => 0.5 - Math.random());
}

export async function loadTrendingSongs(forceRefresh = false) {
  try {
    if (state.isLoading === false) state.isLoading = true;
    if (forceRefresh) {
      renderCurrentRoute(); // show loader
    }

    const parseSafe = (res) => {
      if (!res || !res.items) return [];
      return res.items
        .filter(isValidMusicContent)
        .sort(prioritizeMusic)
        .map(mapServerSong)
        .filter((s) => s && s.id);
    };

    const selectedCategories = getDiscoveryCategories();

    const results = await Promise.allSettled(
      selectedCategories.map((cat) =>
        fetch(`/api/search?q=${encodeURIComponent(cat.query)}`)
      )
    );

    const feed = await Promise.all(
      results.map(async (res, idx) => {
        try {
          if (res.status === 'fulfilled') {
            const data = await res.value.json();
            const songs = parseSafe(data);
            return {
              title: selectedCategories[idx].title,
              id: `feed-${idx}`,
              songs: dedupeSongs(songs),
            };
          }
        } catch (e) {
          console.warn('Failed to parse feed category JSON', e);
        }
        return {
          title: selectedCategories[idx].title,
          id: `feed-${idx}`,
          songs: [],
        };
      })
    );

    state.feedCategories = feed.filter((cat) => cat.songs.length > 0 && typeof cat.title === 'string' && !cat.title.includes('[object'));

    const all = dedupeSongs(state.feedCategories.flatMap((c) => c.songs));
    rememberSongs(all);
    // update pool for loadRecommendations
    state.trendingSongs = all; // fallback for loadRecommendations
    if (!state.currentSong && all.length && !state.queue.length) {
      state.queue = dedupeSongs(all);
      saveJSON(STORAGE.QUEUE, state.queue);
    }
  } catch (error) {
    console.error('Error loading feed:', error);
  } finally {
    state.isLoading = false;
    renderCurrentRoute();
  }
}

let isSilentlyRefreshing = false;

/**
 * Real-Time Async Feed Refresh
 * Fetches fresh feed, discover, and recommendation data in the background
 * without setting isLoading: true or causing any screen blanking.
 */
export async function refreshFeedSilently() {
  if (isSilentlyRefreshing || (typeof document !== 'undefined' && document.hidden)) {
    return;
  }
  isSilentlyRefreshing = true;

  try {
    const parseSafe = (res) => {
      if (!res || !res.items) return [];
      return res.items
        .filter(isValidMusicContent)
        .sort(prioritizeMusic)
        .map(mapServerSong)
        .filter((s) => s && s.id);
    };

    const selectedCategories = getDiscoveryCategories();
    const results = await Promise.allSettled(
      selectedCategories.map((cat) =>
        fetch(`/api/search?q=${encodeURIComponent(cat.query)}`)
      )
    );

    const feed = await Promise.all(
      results.map(async (res, idx) => {
        try {
          if (res.status === 'fulfilled') {
            const data = await res.value.json();
            const songs = parseSafe(data);
            return {
              title: selectedCategories[idx].title,
              id: `feed-${idx}`,
              songs: dedupeSongs(songs),
            };
          }
        } catch (e) {
          console.warn('Silent refresh parse error:', e);
        }
        return {
          title: selectedCategories[idx].title,
          id: `feed-${idx}`,
          songs: [],
        };
      })
    );

    const validFeed = feed.filter((cat) => cat.songs.length > 0 && typeof cat.title === 'string' && !cat.title.includes('[object'));
    if (validFeed.length > 0) {
      state.feedCategories = validFeed;
      const all = dedupeSongs(state.feedCategories.flatMap((c) => c.songs));
      rememberSongs(all);
      state.trendingSongs = all;
      if (state.route?.name === 'home') {
        const main = document.getElementById('app-main');
        const prevScroll = main ? main.scrollTop : 0;
        const page = main?.querySelector('.home-page-spotify');
        if (page) {
          page.style.transition = 'opacity 0.22s ease';
          page.style.opacity = '0.85';
        }
        renderCurrentRoute();
        if (main && prevScroll > 0) main.scrollTop = prevScroll;
      }
    }

    await loadRecommendations();
  } catch (err) {
    console.warn('[Real-Time Refresh Error]', err);
  } finally {
    isSilentlyRefreshing = false;
  }
}

let feedPollingTimer = null;

/**
 * Initializes continuous background polling (every 35s) for the Feed and Search recommendations
 */
export function startFeedPolling() {
  if (feedPollingTimer || typeof window === 'undefined') return;
  feedPollingTimer = setInterval(() => {
    if (!document.hidden) {
      if (state.route?.name === 'home') {
        refreshFeedSilently();
      } else if (state.route?.name === 'search' && (!state.searchQuery || !state.searchQuery.trim())) {
        refreshSearchCardsSilently();
      }
    }
  }, 35000);
}

let recommendationRequestToken = 0;

export async function loadRecommendations() {
  const token = ++recommendationRequestToken;
  try {
    const recs = await getRealtimeRecommendations({
      seedSong: state.currentSong || null,
      limit: 20,
      excludeIds: state.currentSong?.id ? [state.currentSong.id] : [],
      mode: 'home',
    });
    if (token !== recommendationRequestToken) return;
    if (Array.isArray(recs) && recs.length > 0) {
      state.recommendedSongs = recs;
      rememberSongs(state.recommendedSongs);
      if (state.route?.name === 'home') {
        const main = document.getElementById('app-main');
        const prevScroll = main ? main.scrollTop : 0;
        renderCurrentRoute();
        if (main && prevScroll > 0) main.scrollTop = prevScroll;
      }
    }
  } catch (error) {
    if (token === recommendationRequestToken && !state.recommendedSongs?.length) {
      state.recommendedSongs = [];
    }
  }
}

export async function fetchSongById(songId) {
  if (!songId) return null;
  const cached = getSongById(songId);
  if (cached) return cached;

  try {
    const res = await fetch(
      `/api/search?type=song&q=${encodeURIComponent(songId)}`
    );
    if (res.ok) {
      const data = await res.json();
      if (data.item) {
        const song = mapServerSong(data.item);
        if (song) {
          rememberSongs([song]);
          return song;
        }
      }
    }
  } catch (e) {
    console.warn('Server song lookup error:', e);
  }

  // Fallback: YouTube oEmbed
  try {
    const oembedRes = await fetch(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(songId)}&format=json`
    );
    if (oembedRes.ok) {
      const oembed = await oembedRes.json();
      const song = {
        id: songId,
        title: oembed.title || 'YouTube Music Track',
        artist: oembed.author_name || 'YouTube Music',
        album: 'Single',
        coverUrl:
          getOptimizedArtwork(oembed.thumbnail_url ||
          `https://i.ytimg.com/vi/${songId}/hqdefault.jpg`, 540),
        audioUrl: songId,
        durationSec: 0,
        duration: '',
        releaseDate: '',
        genre: 'Music',
      };
      rememberSongs([song]);
      return song;
    }
  } catch (e) {
    console.warn('oEmbed fallback error:', e);
  }

  // Default fallback object for a valid songId
  const fallback = {
    id: songId,
    title: 'Track ' + songId,
    artist: 'Pawtify Stream',
    album: 'Single',
    coverUrl: getOptimizedArtwork(`https://i.ytimg.com/vi/${songId}/hqdefault.jpg`, 540),
    audioUrl: songId,
    durationSec: 0,
    duration: '',
    releaseDate: '',
    genre: 'Music',
  };
  rememberSongs([fallback]);
  return fallback;
}

export const HOME_MOODS = [
  { id: 'for-you', label: 'For You', icon: 'auto_awesome', queries: [] },
  {
    id: 'focus',
    label: 'Focus',
    icon: 'center_focus_strong',
    queries: ['instrumental study lo-fi ambient beats official', 'calm piano focus music official'],
  },
  {
    id: 'chill',
    label: 'Chill',
    icon: 'spa',
    queries: ['chill indie acoustic vibes official', 'hindi lo-fi chill aesthetic songs official'],
  },
  {
    id: 'workout',
    label: 'Workout',
    icon: 'fitness_center',
    queries: ['upbeat workout pop hip hop hits official', 'high energy gym workout hits official'],
  },
  {
    id: 'late-night',
    label: 'Late Night',
    icon: 'bedtime',
    queries: ['late night indie drive soothing official', 'midnight slow r&b chill official'],
  },
  {
    id: 'party',
    label: 'Party',
    icon: 'celebration',
    queries: ['upbeat dance pop party hits official', 'electronic club dance mix official'],
  },
  {
    id: 'acoustic',
    label: 'Acoustic',
    icon: 'music_note',
    queries: ['unplugged acoustic romantic indie official', 'anuv jain prateek kuhad acoustic official'],
  },
];

let moodRequestToken = 0;

export async function loadMoodMix(moodId) {
  const target = HOME_MOODS.find((m) => m.id === moodId) || HOME_MOODS[0];
  state.homeMood = target.id;
  if (target.id === 'for-you') {
    state.moodLoading = false;
    if (state.route?.name === 'home') renderCurrentRoute();
    return [];
  }

  const cached = state.moodCategories?.[target.id];
  if (Array.isArray(cached) && cached.length > 0) {
    state.moodLoading = false;
    if (state.route?.name === 'home') renderCurrentRoute();
    return cached;
  }

  const token = ++moodRequestToken;
  state.moodLoading = true;
  if (state.route?.name === 'home') renderCurrentRoute();

  try {
    const responses = await Promise.allSettled(
      target.queries.map((q) => fetch(`/api/search?q=${encodeURIComponent(q)}`))
    );
    const collected = [];
    for (const r of responses) {
      if (r.status === 'fulfilled' && r.value.ok) {
        const data = await r.value.json().catch(() => null);
        if (data?.items) {
          const parsed = data.items
            .filter(isValidMusicContent)
            .sort(prioritizeMusic)
            .map(mapServerSong)
            .filter((s) => s && s.id);
          collected.push(...parsed);
        }
      }
    }

    if (token !== moodRequestToken) return [];
    const deduped = dedupeSongs(collected).slice(0, 20);
    state.moodCategories = state.moodCategories || {};
    state.moodCategories[target.id] = deduped;
    if (deduped.length) rememberSongs(deduped);
    state.moodLoading = false;
    if (state.route?.name === 'home') renderCurrentRoute();
    return deduped;
  } catch (err) {
    if (token === moodRequestToken) {
      state.moodLoading = false;
      if (state.route?.name === 'home') renderCurrentRoute();
    }
    return [];
  }
}

