import {
  state,
  STORAGE,
  globals,
  showToast,
  clearYtLoadTimeout,
} from '../config/config.js';
import { saveJSON, loadJSON } from '../utils/utils.js';
import { refreshPlaybackUI } from '../components/playerBar.js';
import {
  updateMediaSession,
  syncLyricsWithPlayback,
  startBackgroundAudio,
  stopBackgroundAudio,
} from './youtube.js';
import { updateDynamicNowPlayingTheme } from '../utils/themeEngine.js';

export const EQ_BANDS = [
  { id: 0, freq: 60, label: '60Hz', name: 'Bass', type: 'lowshelf' },
  { id: 1, freq: 230, label: '230Hz', name: 'Low-Mid', type: 'peaking' },
  { id: 2, freq: 910, label: '910Hz', name: 'Mid', type: 'peaking' },
  { id: 3, freq: 3600, label: '3.6kHz', name: 'Presence', type: 'peaking' },
  { id: 4, freq: 14000, label: '14kHz', name: 'Treble', type: 'highshelf' },
];

export const EQ_PRESETS = {
  flat: { id: 'flat', label: 'Flat', gains: [0, 0, 0, 0, 0] },
  bass: { id: 'bass', label: 'Bass Boost', gains: [6, 4, 0, 1, 2] },
  vocal: { id: 'vocal', label: 'Vocal', gains: [-2, 0, 4, 5, 2] },
  bright: { id: 'bright', label: 'Crisp', gains: [1, 0, 1, 4, 6] },
  night: { id: 'night', label: 'Late Night', gains: [3, 2, 1, -2, -3] },
  club: { id: 'club', label: 'Electronic', gains: [5, 3, -1, 3, 5] },
};

let audioCtx = null;
let eqFilters = [];
let deckA = null;
let deckB = null;
let activeDeckIndex = 0; // 0 => deckA, 1 => deckB
const connectedDecks = new WeakSet();

let preloadedVideoId = null;
let preloadedDeckIndex = null;
let directPollTimer = null;
let directLoadTimer = null;
let directAttemptToken = 0;
let lastAndroidPositionSync = 0;
let lastSaveTime = 0;

let onEndedHandler = null;
let onFallbackToYT = null;
let onTrackStarted = null;

export function registerAudioEngineCallbacks({
  onEnded,
  onFallback,
  onStarted,
} = {}) {
  if (typeof onEnded === 'function') onEndedHandler = onEnded;
  if (typeof onFallback === 'function') onFallbackToYT = onFallback;
  if (typeof onStarted === 'function') onTrackStarted = onStarted;
}

function getStreamUrl(videoId) {
  const q = encodeURIComponent(state.audioQuality || 'high');
  return `/api/stream?id=${encodeURIComponent(videoId)}&quality=${q}`;
}

function ensureDecksCreated() {
  if (typeof document === 'undefined') return;
  if (!deckA) {
    deckA = document.createElement('audio');
    deckA.id = 'pawtify-deck-a';
    deckA.preload = 'auto';
    deckA.playsInline = true;
    deckA.crossOrigin = 'anonymous';
    deckA.style.display = 'none';
    document.body.appendChild(deckA);
  }
  if (!deckB) {
    deckB = document.createElement('audio');
    deckB.id = 'pawtify-deck-b';
    deckB.preload = 'auto';
    deckB.playsInline = true;
    deckB.crossOrigin = 'anonymous';
    deckB.style.display = 'none';
    document.body.appendChild(deckB);
  }
}

export function getActiveDeck() {
  ensureDecksCreated();
  return activeDeckIndex === 0 ? deckA : deckB;
}

function getStandbyDeck() {
  ensureDecksCreated();
  return activeDeckIndex === 0 ? deckB : deckA;
}

function ensureWebAudioGraph() {
  if (typeof window === 'undefined') return false;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return false;

  try {
    if (!audioCtx) {
      audioCtx = new Ctx();
      eqFilters = EQ_BANDS.map((band) => {
        const filter = audioCtx.createBiquadFilter();
        filter.type = band.type;
        filter.frequency.value = band.freq;
        if (band.type === 'peaking') {
          filter.Q.value = 1.1;
        }
        filter.gain.value = 0;
        return filter;
      });
      for (let i = 0; i < eqFilters.length - 1; i++) {
        eqFilters[i].connect(eqFilters[i + 1]);
      }
      eqFilters[eqFilters.length - 1].connect(audioCtx.destination);
      applyEQGains(getCurrentEQGains());
    }

    ensureDecksCreated();
    [deckA, deckB].forEach((deck) => {
      if (deck && !connectedDecks.has(deck)) {
        const source = audioCtx.createMediaElementSource(deck);
        source.connect(eqFilters[0]);
        connectedDecks.add(deck);
      }
    });

    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return true;
  } catch (err) {
    console.warn('[AudioEngine] Web Audio EQ init warning:', err?.message || err);
    return false;
  }
}

export function getCurrentEQPreset() {
  return state.eqPreset || loadJSON(STORAGE.EQ_PRESET, 'flat') || 'flat';
}

export function getCurrentEQGains() {
  const preset = getCurrentEQPreset();
  if (preset !== 'custom' && EQ_PRESETS[preset]) {
    return [...EQ_PRESETS[preset].gains];
  }
  const saved = Array.isArray(state.eqGains)
    ? state.eqGains
    : loadJSON(STORAGE.EQ_GAINS, [0, 0, 0, 0, 0]);
  if (Array.isArray(saved) && saved.length === 5) {
    return saved.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)));
  }
  return [0, 0, 0, 0, 0];
}

export function applyEQGains(gains) {
  const normalized = Array.isArray(gains) && gains.length === 5
    ? gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)))
    : [0, 0, 0, 0, 0];
  state.eqGains = normalized;
  if (eqFilters.length === 5 && audioCtx) {
    const now = audioCtx.currentTime;
    normalized.forEach((db, idx) => {
      try {
        eqFilters[idx].gain.setTargetAtTime(db, now, 0.025);
      } catch (_) {
        eqFilters[idx].gain.value = db;
      }
    });
  }
}

export function setEQPreset(presetId) {
  const preset = EQ_PRESETS[presetId];
  if (!preset) return;
  ensureWebAudioGraph();
  state.eqPreset = preset.id;
  saveJSON(STORAGE.EQ_PRESET, preset.id);
  applyEQGains(preset.gains);
  saveJSON(STORAGE.EQ_GAINS, preset.gains);
}

export function setEQBandGain(bandIndex, dbValue) {
  const idx = Number(bandIndex);
  if (idx < 0 || idx > 4) return;
  ensureWebAudioGraph();
  const gains = getCurrentEQGains();
  gains[idx] = Math.max(-12, Math.min(12, Number(dbValue) || 0));
  state.eqPreset = 'custom';
  saveJSON(STORAGE.EQ_PRESET, 'custom');
  applyEQGains(gains);
  saveJSON(STORAGE.EQ_GAINS, gains);
}

function stopDirectPoll() {
  if (directPollTimer) {
    clearInterval(directPollTimer);
    directPollTimer = null;
  }
}

function clearDirectLoadTimer() {
  if (directLoadTimer) {
    clearTimeout(directLoadTimer);
    directLoadTimer = null;
  }
}

function getNextPreloadCandidate() {
  const queue = state.queue || [];
  if (!queue.length) return null;
  if (state.repeatMode === 'one') return null;
  const curIdx = Math.max(0, state.currentSongIndex || 0);
  if (curIdx + 1 < queue.length) {
    return queue[curIdx + 1];
  }
  if (state.repeatMode === 'all' && queue.length > 1) {
    return queue[0];
  }
  return null;
}

export function preloadNextDirectTrack() {
  if (state.gaplessPreload === false) return;
  const nextSong = getNextPreloadCandidate();
  if (!nextSong || !nextSong.id || nextSong.isVideo) return;
  if (preloadedVideoId === nextSong.id) return;

  ensureDecksCreated();
  const standbyIdx = activeDeckIndex === 0 ? 1 : 0;
  const standby = standbyIdx === 0 ? deckA : deckB;
  if (!standby) return;

  preloadedVideoId = String(nextSong.id);
  preloadedDeckIndex = standbyIdx;
  try {
    standby.pause();
    standby.src = getStreamUrl(nextSong.id);
    standby.preload = 'auto';
    standby.load();
    state.preloadedSongId = nextSong.id;
  } catch (err) {
    preloadedVideoId = null;
    preloadedDeckIndex = null;
  }
}

function startDirectPoll(token) {
  stopDirectPoll();
  directPollTimer = setInterval(() => {
    if (token !== directAttemptToken || !state.usingDirectAudio) {
      stopDirectPoll();
      return;
    }
    const deck = getActiveDeck();
    if (!deck) return;

    if (!deck.paused && !deck.ended) {
      if (!state.isSeeking && Number.isFinite(deck.currentTime)) {
        state.progress = deck.currentTime;
      }
      if (Number.isFinite(deck.duration) && deck.duration > 0) {
        state.duration = deck.duration;
      }

      if (state.duration > 0) {
        const safeDuration = Math.max(1, state.duration);
        const safePosition = Math.max(0, Math.min(state.progress, safeDuration));
        const remaining = safeDuration - safePosition;

        if (remaining <= 28 && state.gaplessPreload !== false) {
          preloadNextDirectTrack();
        }

        if (
          typeof navigator !== 'undefined' &&
          'mediaSession' in navigator &&
          navigator.mediaSession &&
          'setPositionState' in navigator.mediaSession
        ) {
          try {
            navigator.mediaSession.setPositionState({
              duration: safeDuration,
              playbackRate: deck.playbackRate || 1,
              position: safePosition,
            });
          } catch (_) {}
        }

        const posNow = Date.now();
        if (
          typeof window !== 'undefined' &&
          window.AndroidBridge &&
          typeof window.AndroidBridge.onMediaSessionPositionState === 'function' &&
          posNow - lastAndroidPositionSync >= 1000
        ) {
          lastAndroidPositionSync = posNow;
          try {
            window.AndroidBridge.onMediaSessionPositionState(
              Math.round(safeDuration * 1000),
              Math.round(safePosition * 1000),
              deck.playbackRate || 1.0
            );
          } catch (_) {}
        }
      }

      const now = Date.now();
      if (state.currentSong && now - lastSaveTime > 2000) {
        saveJSON(STORAGE.CURRENT_TIME, state.progress);
        lastSaveTime = now;
      }

      refreshPlaybackUI();
      syncLyricsWithPlayback();
    }
  }, 200);
}

export function stopDirectAudio() {
  directAttemptToken++;
  clearDirectLoadTimer();
  stopDirectPoll();
  state.usingDirectAudio = false;
  if (deckA) {
    try { deckA.pause(); } catch (_) {}
  }
  if (deckB) {
    try { deckB.pause(); } catch (_) {}
  }
}

export function pauseDirectAudio() {
  const deck = getActiveDeck();
  if (deck) {
    try { deck.pause(); } catch (_) {}
  }
  stopDirectPoll();
}

export async function resumeDirectAudio() {
  ensureWebAudioGraph();
  const deck = getActiveDeck();
  if (!deck) return false;
  deck.volume = typeof state.volume === 'number' ? state.volume : 0.7;
  deck.playbackRate = state.playbackRate || 1;
  await deck.play();
  startDirectPoll(directAttemptToken);
  return true;
}

export function seekDirectAudio(seconds) {
  const deck = getActiveDeck();
  if (!deck || !Number.isFinite(seconds)) return;
  try {
    deck.currentTime = Math.max(0, seconds);
  } catch (_) {}
}

export function setDirectAudioVolume(vol) {
  const clamped = Math.max(0, Math.min(1, vol));
  if (deckA) deckA.volume = clamped;
  if (deckB) deckB.volume = clamped;
}

export function setDirectPlaybackRate(rate) {
  const r = Number(rate) || 1;
  if (deckA) deckA.playbackRate = r;
  if (deckB) deckB.playbackRate = r;
}

export async function playWithDirectAudio(song, autoplay = true) {
  if (!song || !song.id) return false;

  // Video items explicitly opened from Video search stay on YouTube IFrame engine
  if (song.isVideo) {
    stopDirectAudio();
    return false;
  }

  ensureDecksCreated();
  ensureWebAudioGraph();

  // Ensure YT Player doesn't continue playing underneath
  if (globals.ytPlayerReady && globals.ytPlayer && typeof globals.ytPlayer.pauseVideo === 'function') {
    try { globals.ytPlayer.pauseVideo(); } catch (_) {}
  }

  const token = ++directAttemptToken;
  clearDirectLoadTimer();
  stopDirectPoll();

  // Check if standby deck already preloaded this exact track cleanly (gapless!)
  const usePreloaded =
    preloadedVideoId === String(song.id) &&
    preloadedDeckIndex !== null &&
    (preloadedDeckIndex === 0 ? deckA : deckB)?.src?.includes(song.id);

  if (usePreloaded) {
    const oldDeck = getActiveDeck();
    if (oldDeck) {
      try { oldDeck.pause(); } catch (_) {}
    }
    activeDeckIndex = preloadedDeckIndex;
  } else {
    const curDeck = getActiveDeck();
    if (curDeck) {
      try { curDeck.pause(); } catch (_) {}
    }
    // Swap to clean standby deck
    activeDeckIndex = activeDeckIndex === 0 ? 1 : 0;
  }

  preloadedVideoId = null;
  preloadedDeckIndex = null;
  state.preloadedSongId = null;

  const deck = getActiveDeck();
  const standby = getStandbyDeck();
  if (standby && standby !== deck) {
    try {
      standby.pause();
      standby.removeAttribute('src');
      standby.load();
    } catch (_) {}
  }

  state.usingDirectAudio = true;
  deck.volume = typeof state.volume === 'number' ? state.volume : 0.7;
  deck.playbackRate = state.playbackRate || 1;

  if (!usePreloaded) {
    deck.src = getStreamUrl(song.id);
    deck.load();
  }

  return new Promise((resolve) => {
    let settled = false;

    const cleanupListeners = () => {
      deck.removeEventListener('canplay', handleReady);
      deck.removeEventListener('loadedmetadata', handleMeta);
      deck.removeEventListener('error', handleError);
    };

    const failAndFallback = () => {
      if (settled) return;
      settled = true;
      clearDirectLoadTimer();
      cleanupListeners();
      if (token === directAttemptToken) {
        stopDirectAudio();
        if (typeof onFallbackToYT === 'function') {
          onFallbackToYT(song, autoplay);
        }
      }
      resolve(false);
    };

    const handleMeta = () => {
      if (token !== directAttemptToken) return;
      if (Number.isFinite(deck.duration) && deck.duration > 0) {
        state.duration = deck.duration;
        refreshPlaybackUI();
      }
    };

    const handleReady = async () => {
      if (settled || token !== directAttemptToken) return;
      clearDirectLoadTimer();
      cleanupListeners();
      settled = true;
      clearYtLoadTimeout();

      if (Number.isFinite(deck.duration) && deck.duration > 0) {
        state.duration = deck.duration;
      }

      if (autoplay) {
        try {
          await deck.play();
          state.isPlaying = true;
          state.isLoading = false;
          startBackgroundAudio();
          startDirectPoll(token);
          if (typeof onTrackStarted === 'function') {
            onTrackStarted(song);
          }
          // Preload next track after brief settle if track is short, otherwise timer in poll handles <=28s
          setTimeout(() => {
            if (token === directAttemptToken && state.usingDirectAudio) {
              if (state.duration > 0 && state.duration - deck.currentTime <= 40) {
                preloadNextDirectTrack();
              }
            }
          }, 3000);
          resolve(true);
        } catch (playErr) {
          console.warn('[AudioEngine] Direct play failed:', playErr?.message || playErr);
          failAndFallback();
        }
      } else {
        state.isPlaying = false;
        state.isLoading = false;
        refreshPlaybackUI();
        resolve(true);
      }
    };

    const handleError = () => {
      console.warn('[AudioEngine] Stream load error; falling back to YouTube embed');
      failAndFallback();
    };

    deck.onended = () => {
      if (token !== directAttemptToken || !state.usingDirectAudio) return;
      stopDirectPoll();
      if (typeof onEndedHandler === 'function') {
        onEndedHandler();
      }
    };

    deck.addEventListener('loadedmetadata', handleMeta);
    deck.addEventListener('canplay', handleReady);
    deck.addEventListener('error', handleError);

    // If preloaded deck already has buffered data, start immediately!
    if (usePreloaded && deck.readyState >= 2) {
      handleReady();
      return;
    }

    // Watchdog so broken/blocked streams fall back swiftly to YT IFrame
    directLoadTimer = setTimeout(() => {
      if (!settled) {
        console.warn('[AudioEngine] Direct stream watchdog timeout; falling back to YT');
        failAndFallback();
      }
    }, 9000);
  });
}
