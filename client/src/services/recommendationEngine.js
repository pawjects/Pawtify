import { state } from '../config/config.js';
import { getSongById, rememberSongs } from '../core/details.js';
import { getSongRecommendations, searchSongs } from './apiMapping.js';

// In-session real-time taste signals (Spotify + radio-style live adaptation)
const sessionSignals = {
  likedArtists: new Map(),     // normalizedArtist -> boost score
  completedArtists: new Map(), // normalizedArtist -> boost score
  skippedArtists: new Map(),   // normalizedArtist -> penalty score
  skippedIds: new Set(),       // track IDs skipped early in this session
  lastUpdatedAt: 0,
};

function normalizeArtist(artist) {
  if (!artist || typeof artist !== 'string') return '';
  return artist
    .split(/,|&|feat\.|ft\.|x\s/i)[0]
    .trim()
    .toLowerCase();
}

export function recordListenSignal(song, playedSec = 0, durationSec = 0) {
  if (!song || !song.id) return;
  const artistKey = normalizeArtist(song.artist);
  if (!artistKey || artistKey === 'unknown artist') return;

  const effectiveDuration = durationSec || song.durationSec || 0;
  const ratio = effectiveDuration > 0 ? playedSec / effectiveDuration : 0;

  if (playedSec >= 35 || ratio >= 0.45) {
    const prev = sessionSignals.completedArtists.get(artistKey) || 0;
    sessionSignals.completedArtists.set(artistKey, Math.min(prev + 1.5, 10));
    // Soften any prior skip penalty if the user listened through
    if (sessionSignals.skippedArtists.has(artistKey)) {
      const nextSkip = Math.max(0, (sessionSignals.skippedArtists.get(artistKey) || 0) - 1);
      if (nextSkip <= 0) sessionSignals.skippedArtists.delete(artistKey);
      else sessionSignals.skippedArtists.set(artistKey, nextSkip);
    }
    sessionSignals.lastUpdatedAt = Date.now();
  }
}

export function recordSkipSignal(song, playedSec = 0, durationSec = 0) {
  if (!song || !song.id) return;
  const effectiveDuration = durationSec || song.durationSec || 0;
  // Early manual skip (within first 22 seconds of a standard track)
  if (playedSec > 0.5 && playedSec < 22 && (effectiveDuration === 0 || effectiveDuration > 35)) {
    sessionSignals.skippedIds.add(String(song.id));
    const artistKey = normalizeArtist(song.artist);
    if (artistKey && artistKey !== 'unknown artist') {
      const prev = sessionSignals.skippedArtists.get(artistKey) || 0;
      sessionSignals.skippedArtists.set(artistKey, Math.min(prev + 2, 10));
    }
    sessionSignals.lastUpdatedAt = Date.now();
  }
}

export function recordLikeSignal(song, isLiked = true) {
  if (!song || !song.id) return;
  const artistKey = normalizeArtist(song.artist);
  if (!artistKey || artistKey === 'unknown artist') return;

  if (isLiked) {
    const prev = sessionSignals.likedArtists.get(artistKey) || 0;
    sessionSignals.likedArtists.set(artistKey, Math.min(prev + 3, 12));
    sessionSignals.skippedIds.delete(String(song.id));
    sessionSignals.skippedArtists.delete(artistKey);
  } else {
    const prev = sessionSignals.likedArtists.get(artistKey) || 0;
    if (prev <= 2) sessionSignals.likedArtists.delete(artistKey);
    else sessionSignals.likedArtists.set(artistKey, prev - 2);
  }
  sessionSignals.lastUpdatedAt = Date.now();
}

function buildArtistAffinityMap() {
  const affinity = new Map();

  const addScore = (artist, delta) => {
    const key = normalizeArtist(artist);
    if (!key || key === 'unknown artist') return;
    affinity.set(key, (affinity.get(key) || 0) + delta);
  };

  if (state.currentSong?.artist) {
    addScore(state.currentSong.artist, 4.0);
  }

  (state.favorites || []).slice(-12).forEach((s, idx, arr) => {
    const recencyWeight = 1.5 + (idx / Math.max(1, arr.length)) * 1.5;
    addScore(s?.artist, recencyWeight);
  });

  (state.recentlyPlayed || []).slice(0, 10).forEach((id, idx) => {
    const song = getSongById(id);
    if (song?.artist) {
      addScore(song.artist, Math.max(0.6, 2.4 - idx * 0.2));
    }
  });

  sessionSignals.likedArtists.forEach((score, key) => {
    affinity.set(key, (affinity.get(key) || 0) + score);
  });
  sessionSignals.completedArtists.forEach((score, key) => {
    affinity.set(key, (affinity.get(key) || 0) + score);
  });
  sessionSignals.skippedArtists.forEach((penalty, key) => {
    affinity.set(key, (affinity.get(key) || 0) - penalty * 2.2);
  });

  return affinity;
}

/**
 * Picks up to `maxSeeds` diverse real-time seed song IDs from current playback,
 * recent history, favorites, and loaded discovery tracks.
 */
export function pickRealtimeSeedIds(primarySeed = null, maxSeeds = 3) {
  const seeds = [];
  const seenIds = new Set();
  const seenArtists = new Set();

  const tryAdd = (songOrId, allowDuplicateArtist = false) => {
    if (seeds.length >= maxSeeds) return;
    const song = typeof songOrId === 'string' ? getSongById(songOrId) : songOrId;
    const id = typeof songOrId === 'string' ? songOrId : songOrId?.id;
    if (!id) return;
    const strId = String(id);
    if (seenIds.has(strId) || sessionSignals.skippedIds.has(strId)) return;

    const artistKey = normalizeArtist(song?.artist || '');
    if (!allowDuplicateArtist && artistKey && seenArtists.has(artistKey)) return;

    seenIds.add(strId);
    if (artistKey) seenArtists.add(artistKey);
    seeds.push(strId);
  };

  if (primarySeed) tryAdd(primarySeed, true);
  if (state.currentSong) tryAdd(state.currentSong, seeds.length === 0);

  // Recent plays (newest first)
  (state.recentlyPlayed || []).slice(0, 8).forEach((id) => tryAdd(id, false));

  // Recent favorites (newest first)
  [...(state.favorites || [])].reverse().slice(0, 8).forEach((s) => tryAdd(s, false));

  // Fallback to trending/feed seeds when user has no history yet
  (state.trendingSongs || []).slice(0, 6).forEach((s) => tryAdd(s, false));
  (state.feedCategories || []).forEach((cat) => {
    if (cat?.songs?.[0]) tryAdd(cat.songs[0], false);
  });

  return seeds;
}

/**
 * Ranks and diversifies candidate tracks like Spotify/radio queues:
 * - Preserves tight musical relevance from primary Up Next sequence
 * - Boosts live taste-profile artists & deprioritizes skipped tracks/artists
 * - Enforces smooth artist spacing so the same artist doesn't clump back-to-back
 */
function rankAndDiversifyTracks(buckets, { limit = 25, excludeSet = new Set(), mode = 'queue' } = {}) {
  const affinity = buildArtistAffinityMap();
  const candidatesById = new Map();

  buckets.forEach((bucket, bucketIdx) => {
    const weight = bucket.weight ?? (bucketIdx === 0 ? 1.0 : 0.78);
    (bucket.tracks || []).forEach((track, pos) => {
      if (!track || !track.id) return;
      const id = String(track.id);
      if (excludeSet.has(id) || sessionSignals.skippedIds.has(id)) return;

      const artistKey = normalizeArtist(track.artist);
      const artistScore = artistKey ? (affinity.get(artistKey) || 0) : 0;

      // Preserve early sequence priority for queue continuity while rewarding multi-seed overlap
      const positionScore = Math.max(0.2, 12 - pos * 0.45) * weight;
      const tasteBoost = Math.max(-6, Math.min(6, artistScore * (mode === 'home' ? 0.55 : 0.35)));
      const jitter = (Math.random() - 0.5) * (mode === 'home' ? 1.4 : 0.65);

      const existing = candidatesById.get(id);
      if (existing) {
        // Multi-seed consensus boost (appears across multiple related radios)
        existing.score += 3.5 + positionScore * 0.35;
      } else {
        candidatesById.set(id, {
          track,
          artistKey,
          score: positionScore + tasteBoost + jitter,
        });
      }
    });
  });

  const pool = Array.from(candidatesById.values()).sort((a, b) => b.score - a.score);
  const result = [];
  const artistCounts = new Map();
  const maxPerArtist = mode === 'home' ? 2 : 3;

  while (pool.length > 0 && result.length < limit) {
    const prevArtist = result.length > 0 ? normalizeArtist(result[result.length - 1].artist) : '';
    const prevPrevArtist = result.length > 1 ? normalizeArtist(result[result.length - 2].artist) : '';

    let pickIdx = pool.findIndex((entry) => {
      if (!entry.artistKey) return true;
      const count = artistCounts.get(entry.artistKey) || 0;
      if (count >= maxPerArtist) return false;
      if (entry.artistKey === prevArtist || entry.artistKey === prevPrevArtist) return false;
      return true;
    });

    if (pickIdx === -1) {
      pickIdx = pool.findIndex((entry) => {
        if (!entry.artistKey) return true;
        return entry.artistKey !== prevArtist;
      });
    }
    if (pickIdx === -1) pickIdx = 0;

    const [chosen] = pool.splice(pickIdx, 1);
    result.push(chosen.track);
    if (chosen.artistKey) {
      artistCounts.set(chosen.artistKey, (artistCounts.get(chosen.artistKey) || 0) + 1);
    }
  }

  return result;
}

/**
 * Real-time blended recommendations for Queue & Home Feed.
 */
export async function getRealtimeRecommendations({
  seedSong = null,
  limit = 25,
  excludeIds = [],
  mode = 'queue',
} = {}) {
  const excludeSet = new Set(
    (Array.isArray(excludeIds) ? excludeIds : [])
      .filter(Boolean)
      .map(String)
  );
  if (seedSong?.id) excludeSet.add(String(seedSong.id));

  const maxSeeds = mode === 'home' ? 3 : 2;
  const seedIds = pickRealtimeSeedIds(seedSong, maxSeeds);
  if (!seedIds.length) return [];

  const excludeArr = Array.from(excludeSet);
  const requests = seedIds.map((seedId, idx) =>
    getSongRecommendations(
      seedId,
      idx === 0 ? Math.max(20, limit) : 14,
      excludeArr
    ).then((tracks) => ({
      weight: idx === 0 ? 1.15 : idx === 1 ? 0.72 : 0.6,
      tracks,
    }))
  );

  // For Home feed, also blend a live artist/search affinity query if we have recent favorites/history
  if (mode === 'home') {
    const affinity = buildArtistAffinityMap();
    const topArtistEntry = Array.from(affinity.entries())
      .filter(([k, v]) => k && v > 1.5)
      .sort((a, b) => b[1] - a[1])[0];
    if (topArtistEntry?.[0]) {
      requests.push(
        searchSongs(`${topArtistEntry[0]} radio mix`, 0, 12)
          .then((tracks) => ({ weight: 0.58, tracks }))
          .catch(() => ({ weight: 0.58, tracks: [] }))
      );
    }
  }

  const settled = await Promise.allSettled(requests);
  const buckets = settled
    .filter((r) => r.status === 'fulfilled' && Array.isArray(r.value?.tracks) && r.value.tracks.length > 0)
    .map((r) => r.value);

  const ranked = rankAndDiversifyTracks(buckets, { limit, excludeSet, mode });
  if (ranked.length > 0) {
    rememberSongs(ranked);
  }
  return ranked;
}

export function getRealtimeSkippedIds() {
  return Array.from(sessionSignals.skippedIds);
}
