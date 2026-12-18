import { appMain, refreshDom } from './dom.js';
import { parseRoute } from './router.js';
import { refreshPlaybackUI } from '../components/playerBar.js';
import {
  rememberSongs,
  persistPlayer,
  normalizeRecentSearches,
  dedupeSongs,
  normalizePlaylists,
  seedCatalog,
  restoreCurrentSongIndex,
} from '../core/details.js';
import { nextTrack, ensureAutoplayQueueTopUp } from '../components/player.js';
import { loadJSON, saveJSON } from '../utils/utils.js';
import { idbGet } from '../utils/idb.js';
import {
  loadYTApi,
  updateMediaSession,
  getNativeAudio,
} from '../services/youtube.js';
import { bindGlobalEvents } from '../core/events.js';
import { renderCurrentRoute } from '../components/master.js';
import {
  loadTrendingSongs,
  loadRecommendations,
} from '../services/dataLoader.js';
import {
  applyMaterialTheme,
  normalizeThemeMode,
  updateDynamicNowPlayingTheme,
} from '../utils/themeEngine.js';

export const LOGO_URL =
  '/assets/pawtify.png';

export const STORAGE = {
  THEME: 'pawtify-theme',
  DYNAMIC_COLOR: 'pawtify-dynamic-color',
  REPEAT: 'pawtify-repeat',
  SHUFFLE: 'pawtify-shuffle',
  AUTOPLAY: 'pawtify-autoplay',
  FAVORITES: 'pawtify-favorites',
  PLAYLISTS: 'pawtify-playlists',
  QUEUE: 'pawtify-queue',
  CURRENT_SONG: 'pawtify-current-song',
  CURRENT_TIME: 'pawtify-current-time',
  VOLUME: 'pawtify-volume',
  RECENT_SEARCHES: 'pawtify-recent-searches',
  SEARCH_QUERY: 'pawtify-search-query',
  RECENT_PLAYED: 'pawtify-recently-played',
  FOLLOWED_ARTISTS: 'pawtify-followed-artists',
  SAVED_PLAYLISTS: 'pawtify-saved-playlists',
  SAVED_ALBUMS: 'pawtify-saved-albums',
  USER_NAME: 'pawtify-user-name',
  AUDIO_QUALITY: 'pawtify-audio-quality',
  EQ_PRESET: 'pawtify-eq-preset',
  EQ_GAINS: 'pawtify-eq-gains',
  GAPLESS: 'pawtify-gapless',
};

export function applyTheme(mode) {
  const target = normalizeThemeMode(mode || state?.theme || loadJSON(STORAGE.THEME, 'amoled'));
  const dynamicEnabled =
    typeof state?.dynamicColor === 'boolean'
      ? state.dynamicColor
      : loadJSON(STORAGE.DYNAMIC_COLOR, true) !== false;
  if (state) {
    state.theme = target;
    state.dynamicColor = dynamicEnabled;
  }
  applyMaterialTheme(target, dynamicEnabled);
}

export const songCatalog = new Map();
// YouTube Audio Engine State

let toastTimer = null;
export function showToast(msg, duration = 3200) {
  let toast = document.getElementById('toast-container');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'toast-container';
    toast.className = 'toast';
    document.body.appendChild(toast);
  }
  const str = String(msg || '');
  const isErr = /error|fail|restrict|invalid|could not/i.test(str);
  const iconName = isErr ? 'error' : 'info';
  const iconColor = isErr ? 'var(--danger, #ef4444)' : 'var(--green, #1db954)';
  
  toast.innerHTML = `
    <span class="material-symbols-rounded" style="color:${iconColor}; flex-shrink:0; font-size:1.25rem;">${iconName}</span>
    <span class="toast-text">${str.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</span>
  `;
  toast.classList.add('show');
  
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
  }, duration);
}

export function clearYtLoadTimeout() {
  if (globals.ytLoadTimeout) {
    clearTimeout(globals.ytLoadTimeout);
    globals.ytLoadTimeout = null;
  }
}

export function startYtLoadTimeout() {
  clearYtLoadTimeout();
  state.isLoading = true;
  refreshPlaybackUI();
  globals.ytLoadTimeout = setTimeout(() => {
    console.warn('YouTube Player timed out loading video');
    handlePlaybackError('TIMEOUT');
  }, 20000);
}

export async function handlePlaybackError(errorCode) {
  clearYtLoadTimeout();
  console.warn(
    'handlePlaybackError triggered. Code:',
    errorCode,
    'Song:',
    state.currentSong?.title
  );

  if (globals.isFallingBack) return;

  const current = state.currentSong;
  if (current && !current._triedFallback) {
    current._triedFallback = true;
    globals.isFallingBack = true;
    showToast(`Finding alternative stream for "${current.title}"...`);
    try {
      const cleanTitle = (current.title || '')
        .replace(/\s*\(.*?\)\s*/g, '')
        .replace(/\s*\[.*?\]\s*/g, '')
        .trim();
      const cleanArtist = (current.artist || '').trim();
      const query = `${cleanTitle} ${cleanArtist} official`;
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      const alternatives = (data?.items || []).filter(
        (item) =>
          item.id && item.id !== current.id && item.resultType !== 'artist'
      );

      if (alternatives.length > 0) {
        const altSong = alternatives[0];
        console.info(
          `Switching to alternative playable stream: ${altSong.id} (${altSong.title})`
        );
        current.id = altSong.id;
        if (altSong.thumbnail) current.coverUrl = altSong.thumbnail;
        rememberSongs([current]);
        persistPlayer();

        if (
          globals.ytPlayerReady &&
          globals.ytPlayer &&
          typeof globals.ytPlayer.loadVideoById === 'function'
        ) {
          startYtLoadTimeout();
          globals.ytPlayer.loadVideoById(current.id);
          globals.isFallingBack = false;
          refreshPlaybackUI();
          return;
        }
      }
    } catch (err) {
      console.error('Alternative stream search failed:', err);
    }
    globals.isFallingBack = false;
  }

  state.isLoading = false;
  state.isPlaying = false;
  refreshPlaybackUI();
  showToast('Track unavailable on embed. Skipping to next song...');
  setTimeout(() => {
    if (state.queue.length > 1) {
      nextTrack();
    }
  }, 1500);
}

// Audio Engine State Removed

export const storedVol = loadJSON(STORAGE.VOLUME, 0.7);
export const initialVol =
  typeof storedVol === 'number' && !isNaN(storedVol) ? storedVol : 0.7;

export const DISCOVERY_CATEGORIES = [
  { title: 'Late Night Indie', query: 'Indian indie late night vibes The Local Train official' },
  { title: 'Acoustic Love', query: 'Anuv Jain acoustic romantic indie songs official' },
  { title: 'Soothing Hindi', query: 'Prateek Kuhad soothing Hindi mellow official' },
  { title: 'Melancholic Moods', query: 'Indian indie sad melancholic songs official' },
  { title: 'Dreamy Pop', query: 'Mitraz dreamy lo-fi pop aesthetic official' },
  { title: 'Lo-Fi Chill', query: 'Hindi lo-fi chill romantic aesthetic vibes official' },
  { title: 'Aesthetic Indie', query: 'Indian aesthetic indie pop love songs official' },
  { title: 'Late Night Drives', query: 'Hindi indie late night drive soothing official' },
  { title: 'Midnight Acoustic', query: 'Acoustic indie Hindi midnight calm official' },
  { title: 'Indie Rock Vibes', query: 'The Local Train Indian indie rock official' },
];

export const globals = {
  ytPlayer: null,
  ytPlayerReady: null,
  ytPollInterval: null,
  ytLoadTimeout: null,
  isFallingBack: null,
  pendingVideoId: null,
  pendingAutoplay: null,
  searchTimer: null,
  searchRequestToken: null,
  lyricsScrollTimeout: null,
};
export const state = {};
Object.assign(state, {
  feedCategories: [],
  userName: loadJSON(STORAGE.USER_NAME, '') || '',
  route: { name: 'home', playlistId: null },
  theme: normalizeThemeMode(loadJSON(STORAGE.THEME, 'amoled')),
  dynamicColor: loadJSON(STORAGE.DYNAMIC_COLOR, true) !== false,
  repeatMode: loadJSON(STORAGE.REPEAT, 'none'),
  shuffleMode: loadJSON(STORAGE.SHUFFLE, false),
  autoplay: true,
  audioQuality: loadJSON(STORAGE.AUDIO_QUALITY, 'high'),
  searchQuery: loadJSON(STORAGE.SEARCH_QUERY, ''),
  searchSuggestions: [],
  searchDropdownOpen: false,
  searchTab: 'all',
  libraryTab: 'playlists',
  searchLoading: false,
  searchResults: { songs: [], videos: [], artists: [], playlists: [], albums: [] },
  ytPlaylists: {},
  recentSearches: normalizeRecentSearches(
    loadJSON(STORAGE.RECENT_SEARCHES, [])
  ),
  currentSong: loadJSON(STORAGE.CURRENT_SONG, null),
  queue: dedupeSongs(loadJSON(STORAGE.QUEUE, [])),
  queueContext: '',
  radioPlaylistId: '',
  autoplayLoading: false,
  currentSongIndex: 0,
  isPlaying: false,
  isLoading: true,
  progress: 0,
  duration: 0,
  volume: Math.max(0, Math.min(1, initialVol)),
  favorites: dedupeSongs(loadJSON(STORAGE.FAVORITES, [])),
  playlists: normalizePlaylists(
    loadJSON(STORAGE.PLAYLISTS, [
      { id: 'default', name: 'My Playlist', songs: [] },
    ])
  ),
  trendingSongs: [],
  indieBandsSongs: [],
  acousticSongs: [],
  melodicIndieSongs: [],
  lofiSongs: [],
  classicalSongs: [],
  anuvSongs: [],
  prateekSongs: [],
  indieSongs: [],
  englishSongs: [],
  recommendedSongs: [],
  recentlyPlayed: loadJSON(STORAGE.RECENT_PLAYED, []),
  followedArtists: loadJSON(STORAGE.FOLLOWED_ARTISTS, []),
  savedPlaylists: loadJSON(STORAGE.SAVED_PLAYLISTS, []),
  savedAlbums: loadJSON(STORAGE.SAVED_ALBUMS, []),
  pendingSearchQuery: '',
  modal: null,
  fullscreenPlayer: false,
  lyricsPanel: false,
  lyricsData: null,
  lyricsLoading: false,
  artistProfile: null,
  queuePanel: false,
  videoVisible: false,
  usingDirectAudio: false,
  preloadedSongId: null,
  eqPreset: loadJSON(STORAGE.EQ_PRESET, 'flat') || 'flat',
  eqGains: loadJSON(STORAGE.EQ_GAINS, [0, 0, 0, 0, 0]),
  gaplessPreload: loadJSON(STORAGE.GAPLESS, true) !== false,
  homeMood: 'for-you',
  moodCategories: {},
  moodLoading: false,
  searchUrlImport: null,
  searchUrlImporting: false,
  searchUrlError: '',
  importPlaylistLoading: false,
  importPlaylistError: '',
});

export async function initApp() {
  console.info('[Pawtify Init] Starting application initialization sequence...');
  try {
    refreshDom();
  } catch (domErr) {
    console.warn('[Pawtify Init Warning: refreshDom]', domErr);
  }

  // Restore from IndexedDB
  try {
    const idbPlaylists = await idbGet(STORAGE.PLAYLISTS).catch(() => null);
    if (idbPlaylists) state.playlists = normalizePlaylists(idbPlaylists);

    const idbFavorites = await idbGet(STORAGE.FAVORITES).catch(() => null);
    if (idbFavorites) state.favorites = dedupeSongs(idbFavorites);

    const idbQueue = await idbGet(STORAGE.QUEUE).catch(() => null);
    if (idbQueue) state.queue = dedupeSongs(idbQueue);

    const idbRecent = await idbGet(STORAGE.RECENT_PLAYED).catch(() => null);
    if (idbRecent) state.recentlyPlayed = idbRecent;

    const idbFollowedArtists = await idbGet(STORAGE.FOLLOWED_ARTISTS).catch(() => null);
    if (idbFollowedArtists) state.followedArtists = idbFollowedArtists;

    const idbSavedPlaylists = await idbGet(STORAGE.SAVED_PLAYLISTS).catch(() => null);
    if (idbSavedPlaylists) state.savedPlaylists = idbSavedPlaylists;

    const idbSavedAlbums = await idbGet(STORAGE.SAVED_ALBUMS).catch(() => null);
    if (idbSavedAlbums) state.savedAlbums = idbSavedAlbums;

    const idbSong = await idbGet(STORAGE.CURRENT_SONG).catch(() => undefined);
    if (idbSong !== undefined) state.currentSong = idbSong;
    
    const idbTime = await idbGet(STORAGE.CURRENT_TIME).catch(() => undefined);
    if (idbTime !== undefined) state.progress = Number(idbTime) || 0;
  } catch (idbErr) {
    console.warn('[Pawtify Init Warning: IndexedDB restore non-fatal]', idbErr);
  }

  try {
    seedCatalog();
    restoreCurrentSongIndex();
  } catch (catalogErr) {
    console.error('[Pawtify Init Error: seedCatalog]', catalogErr);
  }

  try {
    loadYTApi();
  } catch (ytErr) {
    console.error('[Pawtify Init Error: loadYTApi]', ytErr);
  }

  try {
    document.body.classList.toggle('has-active-track', !!state.currentSong);
    applyTheme(state.theme);
    updateDynamicNowPlayingTheme(state.currentSong, !!state.isPlaying);
    if (typeof window !== 'undefined' && window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (state.theme === 'system') applyTheme('system');
      });
    }
  } catch (themeErr) {
    console.warn('[Pawtify Init Warning: applyTheme]', themeErr);
  }

  // Prevent pause() calls on the global HTMLMediaElement when document.hidden becomes true
  if (typeof window !== 'undefined') {
    try {
      window.addEventListener('visibilitychange', () => {
        const globalAudio =
          getNativeAudio() ||
          (typeof document !== 'undefined'
            ? document.getElementById('pawtify-native-audio')
            : null);
        if (!globalAudio) return;

        if (document.hidden) {
          if (!globalAudio._originalPause) {
            globalAudio._originalPause = globalAudio.pause;
          }
          globalAudio.pause = function preventedHiddenPause() {
            if (document.hidden) {
              return;
            }
            return globalAudio._originalPause.apply(this, arguments);
          };
        } else {
          if (globalAudio._originalPause) {
            globalAudio.pause = globalAudio._originalPause;
          }
        }
      });
    } catch (visErr) {
      console.warn('[Pawtify Init Warning: visibilitychange listener]', visErr);
    }
  }

  try {
    bindGlobalEvents();
  } catch (eventErr) {
    console.error('[Pawtify Init Error: bindGlobalEvents]', eventErr);
  }

  try {
    const initialRoute = parseRoute();
    if (initialRoute.name === 'song' && initialRoute.songId) {
      window.history.replaceState({ path: `/song/${encodeURIComponent(initialRoute.songId)}` }, '', `/song/${encodeURIComponent(initialRoute.songId)}`);
    } else if (initialRoute.name === 'playlist' && initialRoute.playlistId) {
      window.history.replaceState({ path: `/playlist/${encodeURIComponent(initialRoute.playlistId)}` }, '', `/playlist/${encodeURIComponent(initialRoute.playlistId)}`);
    } else if (initialRoute.name !== 'home') {
      window.history.replaceState({ path: `/${initialRoute.name}` }, '', `/${initialRoute.name}`);
    } else if (window.location.hash) {
      window.history.replaceState({ path: '/' }, '', '/');
    }

    const savedName = loadJSON(STORAGE.USER_NAME, '');
    state.userName = savedName || '';
    const welcomeSeen = loadJSON('pawtify-welcome-seen', false);
    if (!welcomeSeen && !state.userName && initialRoute.name !== 'song') {
      state.modal = { type: 'welcome' };
    }
  } catch (routeSetupErr) {
    console.error('[Pawtify Init Error: Route parse setup]', routeSetupErr);
  }

  try {
    console.info('[Pawtify Init] Executing initial renderCurrentRoute...');
    renderCurrentRoute();
    console.info('[Pawtify Init] Initial renderCurrentRoute completed successfully.');
  } catch (mountErr) {
    console.error('[Pawtify Init Fatal: renderCurrentRoute failed]', mountErr);
    const main = appMain || (typeof document !== 'undefined' ? document.getElementById('app-main') : null);
    if (main) {
      main.innerHTML = `<div class="empty-state"><h2>App Error</h2><p>Something went wrong loading Pawtify. Please refresh the page.</p></div>`;
    }
  }

  // Safely update media session in the background after UI rendering is complete
  if (state.currentSong) {
    setTimeout(() => {
      try {
        updateMediaSession(state.currentSong);
      } catch (e) {
        console.warn('Deferred mediaSession error:', e);
      }
    }, 500);
  }

  loadTrendingSongs()
    .then(() => {
      loadRecommendations();
      if (state.currentSong) {
        ensureAutoplayQueueTopUp();
      }
    })
    .catch((err) => {
      console.warn('Background loadTrendingSongs error:', err);
    });
}