import {
  rememberSongs,
  dedupeSongs,
  addRecentlyPlayed,
  persistPlayer,
  seedCatalog,
} from '../core/details.js';
import {
  state,
  STORAGE,
  startYtLoadTimeout,
  handlePlaybackError,
  showToast,
  globals,
} from '../config/config.js';
import { saveJSON } from '../utils/utils.js';
import { idbSet } from '../utils/idb.js';
import {
  updateMediaSession,
  loadYTApi,
  startBackgroundAudio,
  stopBackgroundAudio,
  getNativeAudio,
  startYTPoll,
} from '../services/youtube.js';
import { loadRecommendations } from '../services/dataLoader.js';
import { renderCurrentRoute } from './master.js';
import { updateDynamicLinkPreview } from '../config/router.js';
import {
  refreshPlaybackUI,
  renderPlayerBar,
  renderMiniPlayer,
  renderSidebarPlaylists,
} from './playerBar.js';
import {
  getNextSong,
} from '../services/apiMapping.js';
import {
  getRealtimeRecommendations,
  recordListenSignal,
  recordSkipSignal,
  recordLikeSignal,
  getRealtimeSkippedIds,
} from '../services/recommendationEngine.js';
import { renderFullscreenPlayer } from './fullscreen.js';
import { updateWavyProgress } from './wavyProgress.js';
import { renderQueuePanel } from './queuePanel.js';
import { updateDynamicNowPlayingTheme } from '../utils/themeEngine.js';
import { fetchLyricsForSong } from '../services/lyricsService.js';
import {
  playWithDirectAudio,
  pauseDirectAudio,
  resumeDirectAudio,
  seekDirectAudio,
  setDirectAudioVolume,
  stopDirectAudio,
  registerAudioEngineCallbacks,
} from '../services/audioEngine.js';

let autoplayRequestToken = 0;
let audioCallbacksRegistered = false;

function fallbackToYouTubePlayer(song, autoplay = true) {
  if (!song || !song.id) return;
  state.usingDirectAudio = false;
  if (autoplay) startYtLoadTimeout();
  if (
    globals.ytPlayerReady &&
    globals.ytPlayer &&
    typeof globals.ytPlayer.loadVideoById === 'function'
  ) {
    try {
      if (autoplay) globals.ytPlayer.loadVideoById(song.id);
      else globals.ytPlayer.cueVideoById(song.id);
    } catch (e) {
      console.warn('loadVideoById error:', e);
      handlePlaybackError(e);
    }
  } else {
    globals.pendingVideoId = song.id;
    globals.pendingAutoplay = autoplay;
    loadYTApi();
  }
}

function ensureAudioCallbacksRegistered() {
  if (audioCallbacksRegistered) return;
  audioCallbacksRegistered = true;
  registerAudioEngineCallbacks({
    onEnded: () => {
      if (state.sleepAtEndOfTrack) {
        state.sleepAtEndOfTrack = false;
        state.sleepTimer = false;
        state.sleepTimerMinutes = null;
        pause();
        showToast('Sleep timer ended playback');
        return;
      }
      if (state.repeatMode === 'one' && state.currentSong) {
        seekDirectAudio(0);
        state.progress = 0;
        resumeDirectAudio().catch(() => {
          play(state.currentSong, state.queue, true, { fromQueue: true });
        });
      } else if (state.autoplay !== false) {
        nextTrack();
      } else {
        pause();
      }
    },
    onFallback: (song, autoplay) => {
      fallbackToYouTubePlayer(song, autoplay);
    },
    onStarted: (song) => {
      try {
        updateMediaSession(song);
      } catch (_) {}
      try {
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'playing';
        }
      } catch (_) {}
      if (typeof window !== 'undefined' && window.AndroidBridge) {
        try { window.AndroidBridge.updatePlaybackState(true); } catch (_) {}
      }
      updateDynamicNowPlayingTheme(song, true);
      refreshPlaybackUI();
      if (state.fullscreenPlayer) renderFullscreenPlayer();
    },
  });
}

ensureAudioCallbacksRegistered();

function makeQueueId(idx = 0) {
  return `qid_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 8)}`;
}

function dedupeQueueById(items) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || !item.id) continue;
    const key = String(item.id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...item,
      _queueId: item._queueId || makeQueueId(i),
      _queueSource: item._queueSource || 'user',
    });
  }
  return out;
}

export function findAutoplayBoundaryIndex() {
  const queue = state.queue || [];
  const start = Math.max(0, (state.currentSongIndex || 0) + 1);
  for (let i = start; i < queue.length; i++) {
    if (queue[i]?._queueSource === 'autoplay') {
      return i;
    }
  }
  return queue.length;
}

export async function populateAutoplayQueue(
  seedSong,
  { replaceExistingAutoplay = true, forceRefresh = false } = {}
) {
  const token = ++autoplayRequestToken;

  if (state.autoplay === false) {
    state.autoplayLoading = false;
    if (replaceExistingAutoplay && Array.isArray(state.queue)) {
      const curIdx = Math.max(0, state.currentSongIndex || 0);
      state.queue = state.queue.filter(
        (item, idx) => idx <= curIdx || item?._queueSource !== 'autoplay'
      );
      saveJSON(STORAGE.QUEUE, state.queue);
      idbSet(STORAGE.QUEUE, state.queue).catch(() => {});
    }
    renderQueuePanel();
    return [];
  }

  const targetSeed =
    seedSong ||
    (state.queue?.length ? state.queue[state.queue.length - 1] : null) ||
    state.currentSong;

  if (!targetSeed?.id) {
    state.autoplayLoading = false;
    renderQueuePanel();
    return [];
  }

  if (replaceExistingAutoplay && Array.isArray(state.queue)) {
    const curIdx = Math.max(0, state.currentSongIndex || 0);
    state.queue = state.queue.filter(
      (item, idx) => idx <= curIdx || item?._queueSource !== 'autoplay'
    );
  }

  state.autoplayLoading = true;
  renderQueuePanel();

  try {
    const excludeIds = new Set(
      [
        ...(state.queue || []).map((s) => s?.id),
        ...getRealtimeSkippedIds(),
      ]
        .filter(Boolean)
        .map(String)
    );
    excludeIds.add(String(targetSeed.id));
    if (forceRefresh || !replaceExistingAutoplay) {
      (state.recentlyPlayed || []).slice(0, 15).forEach((id) => {
        if (id) excludeIds.add(String(id));
      });
    }

    const radioTracks = await getRealtimeRecommendations({
      seedSong: targetSeed,
      limit: 25,
      excludeIds: Array.from(excludeIds),
      mode: 'queue',
    });

    if (token !== autoplayRequestToken) return [];
    state.autoplayLoading = false;

    if (state.autoplay === false) {
      renderQueuePanel();
      return [];
    }

    if (radioTracks.length > 0) {
      rememberSongs(radioTracks);
      if (!state.recommendedSongs || state.recommendedSongs.length === 0) {
        state.recommendedSongs = radioTracks;
      }

      const curIdx = Math.max(0, state.currentSongIndex || 0);
      const currentQueue = Array.isArray(state.queue) ? state.queue : [];
      const baseQueue = replaceExistingAutoplay
        ? currentQueue.filter(
            (item, idx) => idx <= curIdx || item?._queueSource !== 'autoplay'
          )
        : currentQueue;

      const existingIds = new Set(
        baseQueue.map((s) => String(s?.id || '')).filter(Boolean)
      );
      const taggedRadio = radioTracks
        .filter((s) => s && s.id && !existingIds.has(String(s.id)))
        .map((s, idx) => ({
          ...s,
          _queueSource: 'autoplay',
          _queueId: makeQueueId(idx),
        }));

      state.queue = [...baseQueue, ...taggedRadio];
      saveJSON(STORAGE.QUEUE, state.queue);
      idbSet(STORAGE.QUEUE, state.queue).catch(() => {});
    }

    renderQueuePanel();
    return radioTracks;
  } catch (err) {
    if (token === autoplayRequestToken) {
      state.autoplayLoading = false;
      renderQueuePanel();
    }
    return [];
  }
}

export function ensureAutoplayQueueTopUp() {
  if (state.autoplay === false || state.autoplayLoading || !state.currentSong) {
    return;
  }
  const queue = state.queue || [];
  const curIdx = Math.max(0, state.currentSongIndex || 0);
  const remaining = queue.length - 1 - curIdx;
  if (remaining < 8) {
    const seed = queue[queue.length - 1] || state.currentSong;
    populateAutoplayQueue(seed, { replaceExistingAutoplay: false });
  }
}

export function syncAutoplayQueueOnToggle() {
  if (state.autoplay === false) {
    autoplayRequestToken++;
    state.autoplayLoading = false;
    const curIdx = Math.max(0, state.currentSongIndex || 0);
    state.queue = (state.queue || []).filter(
      (item, idx) => idx <= curIdx || item?._queueSource !== 'autoplay'
    );
    saveJSON(STORAGE.QUEUE, state.queue);
    idbSet(STORAGE.QUEUE, state.queue).catch(() => {});
    renderQueuePanel();
  } else if (state.currentSong) {
    const seed =
      state.queue?.length > 0
        ? state.queue[state.queue.length - 1]
        : state.currentSong;
    populateAutoplayQueue(seed, { replaceExistingAutoplay: true });
  }
}

export async function startRadioForSong(song) {
  if (!song || !song.id) return;
  rememberSongs([song]);
  state.autoplay = true;
  saveJSON(STORAGE.AUTOPLAY, true);
  state.queueContext = song.isVideo ? 'Video Radio' : 'Song Radio';

  if (state.currentSong?.id === song.id) {
    state.queue = [
      {
        ...song,
        _queueSource: 'user',
        _queueId: makeQueueId(0),
      },
    ];
    state.currentSongIndex = 0;
    saveJSON(STORAGE.QUEUE, state.queue);
    idbSet(STORAGE.QUEUE, state.queue).catch(() => {});
    showToast(`Started radio for "${song.title}"`);
    await populateAutoplayQueue(song, {
      replaceExistingAutoplay: true,
      forceRefresh: true,
    });
    return;
  }

  showToast(`Started radio for "${song.title}"`);
  await play(
    song,
    [{ ...song, _queueSource: 'user', _queueId: makeQueueId(0) }],
    true,
    { startRadio: true }
  );
}

export async function play(song, queue = null, autoplay = true, options = {}) {
  if (!song) return;
  if (state.currentSong && state.currentSong.id !== song.id) {
    recordListenSignal(state.currentSong, state.progress, state.duration);
  }
  let playableSong = song;
  rememberSongs([playableSong]);
  state.currentSong = playableSong;
  updateDynamicLinkPreview(playableSong);
  fetchLyricsForSong(playableSong);

  const isFromQueue = Boolean(options?.fromQueue);
  const shouldStartRadio =
    Boolean(options?.startRadio) ||
    (!isFromQueue && (!queue || queue.length <= 1));
  const shouldAppendAutoplay = Boolean(options?.appendAutoplay);

  if (queue?.length) {
    const defaultSource = queue.length > 1 ? 'playlist' : 'user';
    const prepared = queue.map((item) =>
      item?._queueSource ? item : { ...item, _queueSource: defaultSource }
    );
    state.queue = dedupeQueueById(prepared);
    const index = state.queue.findIndex((item) => item.id === playableSong.id);
    if (index >= 0) {
      state.currentSongIndex = index;
    } else {
      state.queue.unshift({
        ...playableSong,
        _queueSource: 'user',
        _queueId: makeQueueId(0),
      });
      state.currentSongIndex = 0;
    }
  } else {
    const index = state.queue.findIndex((item) => item.id === playableSong.id);
    if (index >= 0) {
      state.currentSongIndex = index;
    } else {
      state.queue = dedupeQueueById([
        { ...playableSong, _queueSource: 'user', _queueId: makeQueueId(0) },
        ...state.queue,
      ]);
      state.currentSongIndex = 0;
    }
  }

  if (!state.queueContext) {
    state.queueContext = playableSong.isVideo ? 'Video Radio' : 'Song Radio';
  }

  state.progress = 0;
  state.duration = playableSong.durationSec || 0;
  state.isPlaying = autoplay;
  saveJSON(STORAGE.CURRENT_TIME, 0);
  if (autoplay) startBackgroundAudio();
  try {
    updateMediaSession(playableSong);
  } catch (e) {}
  try {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = autoplay ? 'playing' : 'paused';
    }
  } catch (e) {}
  ensureAudioCallbacksRegistered();
  if (autoplay) startYtLoadTimeout();
  if (autoplay && !playableSong.isVideo) {
    // Non-blocking launch: direct audio stream plays first, auto-falls back to YT embed if needed
    playWithDirectAudio(playableSong, true);
  } else {
    stopDirectAudio();
    fallbackToYouTubePlayer(playableSong, autoplay);
  }
  addRecentlyPlayed(playableSong.id, playableSong);
  persistPlayer();
  updateDynamicNowPlayingTheme(playableSong, autoplay);
  renderQueuePanel();
  refreshPlaybackUI();
  renderCurrentRoute();

  // Real-time blended queue & Home recommendations without blocking playback/UI
  if (shouldStartRadio) {
    populateAutoplayQueue(playableSong, { replaceExistingAutoplay: true });
    loadRecommendations();
  } else if (shouldAppendAutoplay) {
    const tailSeed =
      state.queue[state.queue.length - 1] || playableSong;
    populateAutoplayQueue(tailSeed, { replaceExistingAutoplay: true });
    loadRecommendations();
  } else if (isFromQueue) {
    ensureAutoplayQueueTopUp();
    loadRecommendations();
  } else {
    ensureAutoplayQueueTopUp();
    loadRecommendations();
  }
}

export function pause() {
  stopBackgroundAudio();
  updateDynamicNowPlayingTheme(state.currentSong, false);
  if (state.usingDirectAudio) {
    pauseDirectAudio();
  }
  if (globals.ytPlayerReady && globals.ytPlayer) {
    try {
      if (typeof globals.ytPlayer.pauseVideo === 'function')
        globals.ytPlayer.pauseVideo();
      const iframe =
        typeof globals.ytPlayer.getIframe === 'function'
          ? globals.ytPlayer.getIframe()
          : null;
      if (iframe && iframe.contentWindow)
        iframe.contentWindow.postMessage(
          JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }),
          '*'
        );
    } catch (e) {}
  }
  state.isPlaying = false;
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = 'paused';
    } catch (e) {}
  }
  if (typeof window !== 'undefined' && window.AndroidBridge) {
    try {
      window.AndroidBridge.updatePlaybackState(false);
    } catch (e) {}
  }
  persistPlayer();
  refreshPlaybackUI();
}

export async function togglePlay() {
  if (!state.currentSong) {
    await playSomething();
    return;
  }
  if (state.isPlaying) pause();
  else {
    ensureAudioCallbacksRegistered();
    startBackgroundAudio();
    if (state.usingDirectAudio) {
      try {
        await resumeDirectAudio();
        state.isPlaying = true;
        state.isLoading = false;
      } catch (err) {
        await playWithDirectAudio(state.currentSong, true);
      }
    } else if (!state.currentSong.isVideo) {
      startYtLoadTimeout();
      playWithDirectAudio(state.currentSong, true);
      state.isPlaying = true;
    } else {
      startYtLoadTimeout();
      if (globals.ytPlayerReady && globals.ytPlayer) {
        try {
          const pState =
            typeof globals.ytPlayer.getPlayerState === 'function'
              ? globals.ytPlayer.getPlayerState()
              : -1;
          if (pState === -1 || pState === 5) {
            if (typeof globals.ytPlayer.loadVideoById === 'function') {
              globals.ytPlayer.loadVideoById(state.currentSong.id);
            }
          } else if (typeof globals.ytPlayer.playVideo === 'function') {
            globals.ytPlayer.playVideo();
          }
          const iframe =
            typeof globals.ytPlayer.getIframe === 'function'
              ? globals.ytPlayer.getIframe()
              : null;
          if (iframe && iframe.contentWindow)
            iframe.contentWindow.postMessage(
              JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
              '*'
            );
        } catch (e) {
          console.warn('playVideo error:', e);
        }
      } else {
        globals.pendingVideoId = state.currentSong.id;
        globals.pendingAutoplay = true;
        loadYTApi();
      }
      state.isPlaying = true;
      startYTPoll();
    }
    updateDynamicNowPlayingTheme(state.currentSong, true);
    try {
      updateMediaSession(state.currentSong);
    } catch (e) {}
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'playing';
      } catch (e) {}
    }
    if (typeof window !== 'undefined' && window.AndroidBridge) {
      try {
        window.AndroidBridge.updatePlaybackState(true);
      } catch (e) {}
    }
  }
  persistPlayer();
  refreshPlaybackUI();
}

export async function playSomething() {
  if (state.queue && state.queue.length > 0) {
    const idx =
      typeof state.currentSongIndex === 'number' &&
      state.currentSongIndex >= 0 &&
      state.currentSongIndex < state.queue.length
        ? state.currentSongIndex
        : 0;
    await play(state.queue[idx], state.queue, true);
    return;
  }
  if (state.favorites && state.favorites.length > 0) {
    await play(state.favorites[0], state.favorites, true);
    return;
  }
  if (state.trendingSongs && state.trendingSongs.length > 0) {
    await play(state.trendingSongs[0], state.trendingSongs, true);
    return;
  }
  if (state.feedCategories && state.feedCategories.length > 0) {
    for (const cat of state.feedCategories) {
      if (cat.songs && cat.songs.length > 0) {
        await play(cat.songs[0], cat.songs, true);
        return;
      }
    }
  }
  if (state.playlists && state.playlists.length > 0) {
    for (const pl of state.playlists) {
      if (pl.songs && pl.songs.length > 0) {
        await play(pl.songs[0], pl.songs, true);
        return;
      }
    }
  }
  try {
    const res = await fetch('/api/search?q=indie+acoustic+official');
    if (res.ok) {
      const data = await res.json();
      if (data && data.items && data.items.length > 0) {
        const { isValidMusicContent, prioritizeMusic, mapServerSong } =
          await import('../services/youtube.js');
        const songs = data.items
          .filter(isValidMusicContent)
          .sort(prioritizeMusic)
          .map(mapServerSong)
          .filter(Boolean);
        if (songs.length > 0) {
          rememberSongs(songs);
          await play(songs[0], songs, true);
          return;
        }
      }
    }
  } catch (err) {
    console.warn('playSomething error:', err);
  }
  showToast('No tracks available to play.');
}

export async function nextTrack() {
  if (!state.currentSong) {
    await playSomething();
    return;
  }
  const skippedSong = state.currentSong;
  const skippedAt = state.progress || 0;
  const skippedDur = state.duration || skippedSong.durationSec || 0;
  const wasEarlySkip = skippedAt > 0.5 && skippedAt < 22 && (skippedDur === 0 || skippedDur > 35);
  if (wasEarlySkip) {
    recordSkipSignal(skippedSong, skippedAt, skippedDur);
  } else {
    recordListenSignal(skippedSong, skippedAt, skippedDur);
  }

  if (state.shuffleMode && state.queue.length > 1) {
    const remaining = state.queue.filter(
      (_, i) => i !== state.currentSongIndex
    );
    const next = remaining[Math.floor(Math.random() * remaining.length)];
    const nextIndex = state.queue.findIndex((s) => s.id === next.id);
    if (nextIndex >= 0) {
      state.currentSongIndex = nextIndex;
      await play(state.queue[nextIndex], state.queue, true, { fromQueue: true });
      return;
    }
  }

  const nextIndex = state.currentSongIndex + 1;
  if (nextIndex < state.queue.length) {
    await play(state.queue[nextIndex], state.queue, true, { fromQueue: true });
    if (wasEarlySkip && state.autoplay !== false) {
      // Adapt upcoming autoplay suggestions away from early-skipped vibe in real time
      populateAutoplayQueue(state.currentSong, {
        replaceExistingAutoplay: true,
        forceRefresh: true,
      });
    }
    return;
  }
  if (state.repeatMode === 'all' && state.queue.length > 1) {
    await play(state.queue[0], state.queue, true, { fromQueue: true });
    return;
  }
  if (state.autoplay === false) {
    pause();
    showToast('End of queue');
    return;
  }

  // Real-time continuation batch when reaching the end of the queue
  const excludeIds = Array.from(
    new Set([
      ...(state.queue || []).map((s) => s?.id).filter(Boolean),
      ...(state.recentlyPlayed || []).slice(0, 20),
      ...getRealtimeSkippedIds(),
    ])
  );
  const continuation = await getRealtimeRecommendations({
    seedSong: state.currentSong,
    limit: 20,
    excludeIds,
    mode: 'queue',
  });
  if (continuation.length > 0) {
    rememberSongs(continuation);
    const tagged = continuation.map((s, idx) => ({
      ...s,
      _queueSource: 'autoplay',
      _queueId: makeQueueId(idx),
    }));
    const startIdx = state.queue.length;
    state.queue = [...state.queue, ...tagged];
    saveJSON(STORAGE.QUEUE, state.queue);
    idbSet(STORAGE.QUEUE, state.queue).catch(() => {});
    state.currentSongIndex = startIdx;
    await play(state.queue[startIdx], state.queue, true, { fromQueue: true });
    return;
  }

  const nextSong = await getNextSong(state.currentSong.id, excludeIds);
  if (!nextSong) {
    refreshPlaybackUI();
    return;
  }
  const taggedNext = {
    ...nextSong,
    _queueSource: 'autoplay',
    _queueId: makeQueueId(0),
  };
  state.queue = dedupeQueueById([...state.queue, taggedNext]);
  await play(taggedNext, state.queue, true, { fromQueue: true });
}

export function previousTrack() {
  if (!state.currentSong) return;
  if (state.progress > 3) {
    seekTo(0);
    return;
  }
  if (!state.queue.length) return;
  const prevIndex =
    (state.currentSongIndex - 1 + state.queue.length) % state.queue.length;
  const song = state.queue[prevIndex];
  play(song, state.queue, state.isPlaying, { fromQueue: true });
}

export function seekTo(seconds) {
  if (!Number.isFinite(seconds)) return;
  if (state.usingDirectAudio) {
    seekDirectAudio(seconds);
  } else if (globals.ytPlayerReady && globals.ytPlayer && globals.ytPlayer.getIframe) {
    try {
      globals.ytPlayer.seekTo(seconds, true);
      const iframe = globals.ytPlayer.getIframe();
      if (iframe && iframe.contentWindow)
        iframe.contentWindow.postMessage(
          JSON.stringify({
            event: 'command',
            func: 'seekTo',
            args: [seconds, true],
          }),
          '*'
        );
    } catch (e) {}
  }
  state.progress = Math.max(0, seconds);
  saveJSON(STORAGE.CURRENT_TIME, state.progress);
  refreshPlaybackUI();
  if (state.fullscreenPlayer) {
    updateWavyProgress();
  }
}

export function setVolume(value) {
  const clamped = Math.max(0, Math.min(1, value));
  state.volume = clamped;
  setDirectAudioVolume(clamped);
  if (globals.ytPlayerReady && globals.ytPlayer)
    globals.ytPlayer.setVolume(clamped * 100);
  const nativeAudio = getNativeAudio();
  if (nativeAudio) nativeAudio.volume = clamped;
  saveJSON(STORAGE.VOLUME, clamped);
  refreshPlaybackUI();
}

export function toggleFavorite(song) {
  const exists = state.favorites.some((item) => item.id === song.id);
  if (exists) {
    state.favorites = state.favorites.filter((item) => item.id !== song.id);
    recordLikeSignal(song, false);
    showToast('Removed from favorites');
  } else {
    const songWithTimestamp = { ...song, addedAt: Date.now() };
    state.favorites = dedupeSongs([...state.favorites, songWithTimestamp]);
    rememberSongs([songWithTimestamp]);
    recordLikeSignal(song, true);
    showToast('Added to favorites');
    // Refresh recommendations in real time to reflect newly liked track
    loadRecommendations();
    if (state.currentSong && state.autoplay !== false) {
      ensureAutoplayQueueTopUp();
    }
  }
  saveJSON(STORAGE.FAVORITES, state.favorites);
  idbSet(STORAGE.FAVORITES, state.favorites).catch(() => {});
  renderCurrentRoute();
  renderPlayerBar();
  renderMiniPlayer();
  renderFullscreenPlayer();
}

export function addToQueue(song) {
  if (!song || !song.id) return;
  rememberSongs([song]);
  const curIdx = Math.max(0, state.currentSongIndex || 0);
  const queue = [...(state.queue || [])];

  // Remove any upcoming duplicate after currentSongIndex so it moves cleanly into the user queue
  for (let i = queue.length - 1; i > curIdx; i--) {
    if (queue[i]?.id === song.id) {
      queue.splice(i, 1);
    }
  }

  // Exact YT Music behavior: insert at the end of user/playlist tracks, right BEFORE Autoplay radio
  let insertAt = queue.length;
  for (let i = curIdx + 1; i < queue.length; i++) {
    if (queue[i]?._queueSource === 'autoplay') {
      insertAt = i;
      break;
    }
  }

  const queuedSong = {
    ...song,
    _queueSource: 'user',
    _queueId: makeQueueId(insertAt),
  };
  queue.splice(insertAt, 0, queuedSong);
  state.queue = queue;
  saveJSON(STORAGE.QUEUE, state.queue);
  idbSet(STORAGE.QUEUE, state.queue).catch(() => {});
  showToast(`Added "${song.title}" to queue`);
  renderQueuePanel();
}

export function playNext(song) {
  if (!song || !song.id) return;
  rememberSongs([song]);
  let curIdx = Math.max(0, state.currentSongIndex || 0);
  const queue = [...(state.queue || [])];

  // Remove any duplicate of this song that isn't currently playing (adjusting curIdx if earlier)
  for (let i = queue.length - 1; i >= 0; i--) {
    if (i !== curIdx && queue[i]?.id === song.id) {
      queue.splice(i, 1);
      if (i < curIdx) curIdx--;
    }
  }

  state.currentSongIndex = Math.max(0, Math.min(curIdx, queue.length - 1));
  const insertAt = queue.length > 0 ? state.currentSongIndex + 1 : 0;
  const nextSongItem = {
    ...song,
    _queueSource: 'user',
    _queueId: makeQueueId(insertAt),
  };
  queue.splice(insertAt, 0, nextSongItem);
  state.queue = queue;
  saveJSON(STORAGE.QUEUE, state.queue);
  idbSet(STORAGE.QUEUE, state.queue).catch(() => {});
  showToast(`"${song.title}" will play next`);
  renderQueuePanel();
}

export function toggleRepeat() {
  const modes = ['none', 'all', 'one'];
  const currentIdx = modes.indexOf(state.repeatMode);
  state.repeatMode = modes[(currentIdx + 1) % modes.length];
  saveJSON(STORAGE.REPEAT, state.repeatMode);
  refreshPlaybackUI();
  let msg = 'Repeat off';
  if (state.repeatMode === 'all') msg = 'Repeat all';
  if (state.repeatMode === 'one') msg = 'Repeat one';
  showToast(msg);
}

export function toggleShuffle() {
  state.shuffleMode = !state.shuffleMode;
  saveJSON(STORAGE.SHUFFLE, state.shuffleMode);
  if (state.shuffleMode && state.queue.length > 1) {
    const current = state.queue[state.currentSongIndex];
    const rest = state.queue.filter((s, i) => i !== state.currentSongIndex);
    const shuffled = rest.sort(() => Math.random() - 0.5);
    state.queue = [current, ...shuffled];
    state.currentSongIndex = 0;
    saveJSON(STORAGE.QUEUE, state.queue);
  }
  refreshPlaybackUI();
  showToast(state.shuffleMode ? 'Shuffle on' : 'Shuffle off');
}

export function addToPlaylist(song, playlistId) {
  let playlistName = '';
  state.playlists = state.playlists.map((playlist) => {
    if (playlist.id !== playlistId) return playlist;
    playlistName = playlist.name;
    if (playlist.songs.some((item) => item.id === song.id)) {
      showToast(`Already in ${playlist.name}`);
      return playlist;
    }
    const songWithTimestamp = { ...song, addedAt: Date.now() };
    showToast(`Added to ${playlist.name}`);
    return {
      ...playlist,
      songs: dedupeSongs([...playlist.songs, songWithTimestamp]),
    };
  });
  saveJSON(STORAGE.PLAYLISTS, state.playlists);
  seedCatalog();
}

export function removeFromPlaylist(songId, playlistId) {
  state.playlists = state.playlists.map((playlist) => {
    if (playlist.id !== playlistId) return playlist;
    return {
      ...playlist,
      songs: playlist.songs.filter((song) => song.id !== songId),
    };
  });
  saveJSON(STORAGE.PLAYLISTS, state.playlists);
}

export function createPlaylist(name) {
  const playlist = {
    id: `playlist-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    songs: [],
  };
  state.playlists = [...state.playlists, playlist];
  saveJSON(STORAGE.PLAYLISTS, state.playlists);
  renderCurrentRoute();
  renderSidebarPlaylists();
}

export function deletePlaylist(playlistId) {
  state.playlists = state.playlists.filter(
    (playlist) => playlist.id !== playlistId
  );
  if (!state.playlists.length)
    state.playlists = [{ id: 'default', name: 'My Playlist', songs: [] }];
  saveJSON(STORAGE.PLAYLISTS, state.playlists);
  renderSidebarPlaylists();
}

export function dismissPlayer() {
  pause();
  state.currentSong = null;
  state.progress = 0;
  state.duration = 0;
  saveJSON(STORAGE.CURRENT_TIME, 0);
  updateDynamicNowPlayingTheme(null, false);
  try {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'none';
      navigator.mediaSession.metadata = null;
    }
  } catch (e) {}
  stopDirectAudio();
  stopBackgroundAudio();
  if (globals.ytPlayerReady && globals.ytPlayer && typeof globals.ytPlayer.stopVideo === 'function') {
    try {
      globals.ytPlayer.stopVideo();
    } catch (e) {}
  }
  document.body.classList.remove('has-active-track');
  renderPlayerBar(true);
  renderMiniPlayer(true);
  persistPlayer();
}

export function isArtistFollowed(artistName) {
  if (!artistName) return false;
  const target = String(artistName).trim().toLowerCase();
  return (state.followedArtists || []).some(
    (a) => (a.name || a).toLowerCase() === target
  );
}

export function toggleFollowArtist(artistData) {
  const name = (typeof artistData === 'string' ? artistData : artistData?.name || '').trim();
  if (!name) return false;
  const target = name.toLowerCase();
  const current = state.followedArtists || [];
  const exists = current.some((a) => (a.name || a).toLowerCase() === target);

  if (exists) {
    state.followedArtists = current.filter(
      (a) => (a.name || a).toLowerCase() !== target
    );
    showToast(`Unfollowed ${name}`);
  } else {
    const artistObj = typeof artistData === 'object' && artistData !== null
      ? {
          name,
          imageUrl: artistData.imageUrl || '',
          id: artistData.id || `artist-${encodeURIComponent(name)}`,
          followedAt: Date.now(),
        }
      : {
          name,
          imageUrl: '',
          id: `artist-${encodeURIComponent(name)}`,
          followedAt: Date.now(),
        };
    state.followedArtists = [artistObj, ...current];
    showToast(`Following ${name}`);
  }
  saveJSON(STORAGE.FOLLOWED_ARTISTS, state.followedArtists);
  idbSet(STORAGE.FOLLOWED_ARTISTS, state.followedArtists).catch(() => {});
  renderCurrentRoute();
  renderSidebarPlaylists();
  return !exists;
}

export function isPlaylistSaved(playlistId) {
  if (!playlistId) return false;
  const pId = String(playlistId);
  return (state.savedPlaylists || []).some((p) => String(p.id) === pId);
}

export function toggleSavePlaylist(playlistData) {
  if (!playlistData || !playlistData.id) return false;
  const pId = String(playlistData.id);
  const current = state.savedPlaylists || [];
  const exists = current.some((p) => String(p.id) === pId);

  if (exists) {
    state.savedPlaylists = current.filter((p) => String(p.id) !== pId);
    showToast(`Removed "${playlistData.name || 'Playlist'}" from library`);
  } else {
    const item = {
      id: pId,
      name: playlistData.name || 'Saved Playlist',
      uploaderName: playlistData.uploaderName || playlistData.author || '',
      coverUrl: playlistData.coverUrl || playlistData.imageUrl || '',
      imageUrl: playlistData.imageUrl || playlistData.coverUrl || '',
      songs: Array.isArray(playlistData.songs) ? playlistData.songs : [],
      savedAt: Date.now(),
      isAlbum: !!playlistData.isAlbum,
    };
    state.savedPlaylists = [item, ...current];
    if (item.songs.length) rememberSongs(item.songs);
    showToast(`Saved "${item.name}" to library`);
  }
  saveJSON(STORAGE.SAVED_PLAYLISTS, state.savedPlaylists);
  idbSet(STORAGE.SAVED_PLAYLISTS, state.savedPlaylists).catch(() => {});
  renderCurrentRoute();
  renderSidebarPlaylists();
  return !exists;
}

export function isAlbumSaved(albumKeyOrObj) {
  if (!albumKeyOrObj) return false;
  const albumName = (typeof albumKeyOrObj === 'string' ? albumKeyOrObj : albumKeyOrObj.name || albumKeyOrObj.title || '').trim().toLowerCase();
  const artistName = (typeof albumKeyOrObj === 'object' && albumKeyOrObj.artist ? albumKeyOrObj.artist : '').trim().toLowerCase();
  return (state.savedAlbums || []).some((a) => {
    const aName = (a.name || a.title || '').trim().toLowerCase();
    if (artistName && a.artist) {
      return aName === albumName && a.artist.trim().toLowerCase() === artistName;
    }
    return aName === albumName;
  });
}

export function toggleSaveAlbum(albumData) {
  if (!albumData) return false;
  const name = (albumData.name || albumData.title || '').trim();
  if (!name) return false;
  const artist = (albumData.artist || '').trim();
  const current = state.savedAlbums || [];
  const exists = isAlbumSaved({ name, artist });

  if (exists) {
    state.savedAlbums = current.filter((a) => {
      const aName = (a.name || a.title || '').trim().toLowerCase();
      if (artist && a.artist) {
        return !(aName === name.toLowerCase() && a.artist.trim().toLowerCase() === artist.toLowerCase());
      }
      return aName !== name.toLowerCase();
    });
    showToast(`Removed album "${name}" from library`);
  } else {
    const item = {
      id: String(albumData.id || albumData.albumId || `album-${encodeURIComponent(name)}`),
      name,
      artist: artist || 'Unknown Artist',
      coverUrl: albumData.coverUrl || albumData.imageUrl || '',
      imageUrl: albumData.imageUrl || albumData.coverUrl || '',
      year: albumData.year ? String(albumData.year) : '',
      songCount: albumData.songCount || (albumData.songs ? albumData.songs.length : 1),
      savedAt: Date.now(),
    };
    state.savedAlbums = [item, ...current];
    showToast(`Saved album "${name}" to library`);
  }
  saveJSON(STORAGE.SAVED_ALBUMS, state.savedAlbums);
  idbSet(STORAGE.SAVED_ALBUMS, state.savedAlbums).catch(() => {});
  renderCurrentRoute();
  return !exists;
}

export async function playQueueTrack(index) {
  if (!state.queue || index < 0 || index >= state.queue.length) return;
  const song = state.queue[index];
  if (!song) return;

  state.currentSongIndex = index;
  const playableSong = song;
  rememberSongs([playableSong]);
  state.currentSong = playableSong;
  fetchLyricsForSong(playableSong);

  state.progress = 0;
  state.duration = playableSong.durationSec || 0;
  state.isPlaying = true;
  saveJSON(STORAGE.CURRENT_TIME, 0);
  startBackgroundAudio();

  try {
    updateMediaSession(playableSong);
  } catch (e) {}
  try {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'playing';
    }
  } catch (e) {}

  ensureAudioCallbacksRegistered();
  startYtLoadTimeout();
  if (!playableSong.isVideo) {
    playWithDirectAudio(playableSong, true);
  } else {
    stopDirectAudio();
    fallbackToYouTubePlayer(playableSong, true);
  }

  addRecentlyPlayed(playableSong.id, playableSong);
  persistPlayer();
  updateDynamicNowPlayingTheme(playableSong, true);
  renderQueuePanel();
  refreshPlaybackUI();
  renderCurrentRoute();
  ensureAutoplayQueueTopUp();
  loadRecommendations();
}

