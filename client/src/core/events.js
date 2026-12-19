import { renderCurrentRoute } from '../components/master.js';
import { navigate } from '../config/router.js';
import {
  togglePlay,
  nextTrack,
  previousTrack,
  playSomething,
  toggleFavorite,
  removeFromPlaylist,
  addToPlaylist,
  toggleRepeat,
  toggleShuffle,
  play,
  deletePlaylist,
  seekTo,
  setVolume,
  createPlaylist,
  dismissPlayer,
  toggleFollowArtist,
  toggleSavePlaylist,
  toggleSaveAlbum,
  playQueueTrack,
  startRadioForSong,
  populateAutoplayQueue,
  syncAutoplayQueueOnToggle,
} from '../components/player.js';
import {
  playSongById,
  getSongById,
  openSongDetails,
  shareCurrentSong,
  shareSpecificSong,
  sharePlaylist,
  saveRecentItem,
  dedupeSongs,
  rememberSongs,
  seedCatalog,
  saveRecentSearch,
} from './details.js';
import { state, STORAGE, showToast, globals, applyTheme } from '../config/config.js';
import { renderOverlay } from '../components/overlay.js';
import {
  renderSidebarPlaylists,
  refreshPlaybackUI,
  renderPlayerBar,
  markActiveNav,
} from '../components/playerBar.js';
import {
  renderFullscreenPlayer,
  playYTPlaylist,
  openPlayerMoreSheet,
  closePlayerMoreSheet,
  openSleepTimerMenu,
  setSleepTimer,
  togglePlaybackSpeed,
  toggleSongInfoOverlay,
} from '../components/fullscreen.js';
import { downloadCurrentSong, formatTime, openLyrics, saveJSON } from '../utils/utils.js';
import { renderLyricsPanel } from '../components/lyrics.js';
import { fetchLyricsForSong } from '../services/lyricsService.js';
import { updateWavyProgress } from '../components/wavyProgress.js';
import {
  openArtistProfile,
  renderArtistProfile,
} from '../components/artistProfile.js';
import {
  normalizeThemeMode,
  setDynamicColorEnabled,
} from '../utils/themeEngine.js';
import {
  renderQueuePanel,
  removeFromQueue,
  clearQueue,
  reorderQueue,
  shuffleQueue,
} from '../components/queuePanel.js';
import { loadTrendingSongs, loadMoodMix, HOME_MOODS } from '../services/dataLoader.js';
import { openTrackMenu, closeTrackMenu } from '../components/trackMenu.js';
import { runSearch } from '../services/search.js';
import {
  searchSongs,
  searchAlbums,
  fetchPlaylistDetails,
  fetchSearchSuggestions,
  importPlaylistFromUrl,
} from '../services/apiMapping.js';
import {
  setEQPreset,
  setEQBandGain,
  preloadNextDirectTrack,
  EQ_PRESETS,
} from '../services/audioEngine.js';
import {
  updateSearchPageUI,
  updateSearchDynamicUI,
} from '../components/components.js';
import {
  openFullscreenPlayer,
  closeFullscreenPlayer,
  openQueuePanel,
  closeQueuePanel,
  openLyricsPanel,
  closeLyricsPanel,
  closeArtistProfile,
  openModal,
  closeModal,
  handleGlobalPopState,
  isSearchModeActive,
  exitSearchMode,
  pushHistoryLayer,
  popHistoryLayer,
  dismissKeyboard,
} from './navigationHistory.js';
import {
  hapticNavTap,
  hapticSelection,
  vibrate as hapticVibrate,
} from '../utils/haptics.js';
import { appMain } from '../config/dom.js';

export function vibrate(pattern = 8) {
  hapticVibrate(pattern);
}

export function bindGlobalEvents() {
  window.addEventListener('popstate', (e) => {
    handleGlobalPopState(e);
    renderCurrentRoute();
  });
  window.addEventListener('pawtify:navigate', () => {
    renderCurrentRoute();
  });
  window.addEventListener('resize', () => markActiveNav());

  // Instantaneous tactile feedback on touch/click: subtle haptic tick + immediate tab indicator shift
  document.addEventListener(
    'pointerdown',
    (event) => {
      const routeButton = event.target.closest(
        '.nav-link, .mobile-nav-item, [data-route]'
      );
      if (routeButton && routeButton.dataset.route) {
        hapticNavTap();
        markActiveNav(routeButton.dataset.route);
        return;
      }

      const interactive = event.target.closest(
        'button, [role="button"], .song-row, .card, .home-scroll-card, .home-compact-card, .category-card, .queue-item, .list-item, .search-dropdown-item, .you-stat-card, .you-hub-tile, .library-list-item, .control-btn, .icon-btn, .fs-pill-btn, .fs-extra-btn, .fs-play-btn-accent, .fs-nav-circle-btn, .search-tab-pill, .track-menu-item, [data-action]'
      );
      if (interactive && !interactive.closest('input, textarea, select')) {
        hapticSelection();
      }
    },
    { passive: true }
  );

  // Image protection: Prevent accidental context menu & drag ghosting on media/artwork
  document.addEventListener('contextmenu', (event) => {
    if (event.target && event.target.closest('img, picture, video, canvas, .card-img-wrap, .scroll-cover-wrap, .fs-cover-wrap, .home-grid-cover-wrap')) {
      event.preventDefault();
    }
  });

  document.addEventListener('dragstart', (event) => {
    if (
      event.target &&
      (event.target.tagName === 'IMG' ||
        event.target.tagName === 'PICTURE' ||
        event.target.closest('img, picture, video, canvas, svg, a img, .card-img-wrap, .scroll-cover-wrap, .fs-cover-wrap, .home-grid-cover-wrap, .you-avatar-wrap, .you-hub-cover-wrap'))
    ) {
      event.preventDefault();
    }
  });

  document.addEventListener('click', async (event) => {
    if (event.target.id === 'panel-backdrop' || event.target.closest('#panel-backdrop')) {
      event.preventDefault();
      if (state.queuePanel) closeQueuePanel();
      if (state.lyricsPanel) closeLyricsPanel();
      if (state.artistProfile) closeArtistProfile();
      return;
    }

    const routeButton = event.target.closest('[data-route]');
    const actionNode = event.target.closest('[data-action]');

    const btn = event.target.closest(
      'button, .song-row, .card, .home-scroll-card, .category-card, .queue-item, .list-item, .search-dropdown-item'
    );
    if (btn && !routeButton) {
      hapticSelection();
    }

    if (actionNode && (!routeButton || routeButton.contains(actionNode))) {
      // Prioritize specific action
    } else if (routeButton) {
      event.preventDefault();
      dismissKeyboard();
      if (state.modal) closeModal();
      if (state.queuePanel) closeQueuePanel();
      if (state.artistProfile) closeArtistProfile();
      if (state.lyricsPanel) closeLyricsPanel();
      if (state.fullscreenPlayer) closeFullscreenPlayer();
      const targetRoute = routeButton.dataset.route;

      const currentPath = window.location.pathname.replace(/^\//, '').trim();
      const cleanTarget = targetRoute.replace(/^\//, '').trim();
      const isSameRoute =
        (cleanTarget === '' && (currentPath === '' || currentPath === '/')) ||
        cleanTarget === currentPath;

      if (isSameRoute) {
        // Tapping already-active tab smoothly scrolls to top without reload or duplicate history
        if (appMain && appMain.scrollTop > 5) {
          appMain.scrollTo({ top: 0, behavior: 'smooth' });
        }
        return;
      }

      markActiveNav(targetRoute);
      navigate(targetRoute);
      return;
    }

    if (!actionNode) return;

    const action = actionNode.dataset.action;
    const songId = actionNode.dataset.songId || actionNode.closest('[data-song-id]')?.dataset.songId || null;
    const source = actionNode.dataset.source || actionNode.closest('[data-source]')?.dataset.source || null;
    const playlistId = actionNode.dataset.playlistId || actionNode.closest('[data-playlist-id]')?.dataset.playlistId || null;

    try {
      if (action === 'clear-search-input') {
        event.preventDefault();
        state.searchQuery = '';
        saveJSON(STORAGE.SEARCH_QUERY, '');
        state.searchSuggestions = [];
        state.searchLoading = false;
        state.searchResults = { songs: [], videos: [], artists: [], playlists: [], albums: [] };
        const input = document.getElementById('search-input');
        if (input) {
          input.value = '';
          input.focus();
        }
        updateSearchPageUI();
        return;
      }
      if (action === 'use-suggestion') {
        event.preventDefault();
        const query = (actionNode.dataset.query || '').trim();
        if (query) {
          state.searchQuery = query;
          saveJSON(STORAGE.SEARCH_QUERY, query);
          saveRecentSearch(query);
          state.searchSuggestions = [];
          state.searchDropdownOpen = false;
          const input = document.getElementById('search-input');
          if (input) {
            input.value = query;
            input.blur();
          }
          updateSearchPageUI();
          runSearch(query);
        }
        return;
      }
      if (action === 'clear-search-history') {
        event.preventDefault();
        state.recentSearches = [];
        saveJSON(STORAGE.RECENT_SEARCHES, []);
        state.searchSuggestions = [];
        showToast('Recent searches cleared.');
        updateSearchPageUI();
        return;
      }
      if (action === 'search-category') {
        event.preventDefault();
        const category = actionNode.dataset.category;
        if (category) {
          state.searchQuery = category;
          saveJSON(STORAGE.SEARCH_QUERY, category);
          saveRecentSearch(category);
          state.searchSuggestions = [];
          const searchInput = document.getElementById('search-input');
          if (searchInput) {
            searchInput.value = category;
            searchInput.blur();
          }
          updateSearchPageUI();
          runSearch(category);
        }
        return;
      }
      if (action === 'play-something') {
        event.preventDefault();
        await playSomething();
        return;
      }
      if (action === 'toggle-play') {
        event.preventDefault();
        await togglePlay();
        return;
      }
      if (action === 'next-track') {
        event.preventDefault();
        await nextTrack();
        return;
      }
      if (action === 'prev-track') {
        event.preventDefault();
        previousTrack();
        return;
      }
      if (action === 'play-song' && songId) {
        event.preventDefault();
        await playSongById(songId, source, playlistId);
        return;
      }
      if (action === 'open-track-menu' && songId) {
        event.preventDefault();
        event.stopPropagation();
        openTrackMenu(songId, playlistId, actionNode);
        return;
      }
      if (action === 'toggle-favorite' && songId) {
        event.preventDefault();
        const song = getSongById(songId);
        if (song) toggleFavorite(song);
        return;
      }
      if (action === 'toggle-follow-artist') {
        event.preventDefault();
        const artistName = actionNode.dataset.artist || '';
        const imageUrl = actionNode.dataset.image || '';
        if (artistName) {
          toggleFollowArtist({ name: artistName, imageUrl });
        }
        return;
      }
      if (action === 'toggle-save-playlist') {
        event.preventDefault();
        const pid = actionNode.dataset.playlistId;
        const name = actionNode.dataset.playlistName;
        const uploader = actionNode.dataset.playlistUploader;
        const cover = actionNode.dataset.playlistCover;
        const yt = state.ytPlaylists?.[pid];
        if (pid) {
          toggleSavePlaylist({
            id: pid,
            name: name || yt?.name,
            uploaderName: uploader || yt?.uploaderName,
            coverUrl: cover || yt?.coverUrl,
            songs: yt?.songs || [],
          });
        }
        return;
      }
      if (action === 'toggle-save-album') {
        event.preventDefault();
        const aid = actionNode.dataset.albumId;
        const name = actionNode.dataset.albumName;
        const artist = actionNode.dataset.albumArtist;
        const cover = actionNode.dataset.albumCover;
        const year = actionNode.dataset.albumYear;
        if (name) {
          toggleSaveAlbum({ id: aid, name, artist, coverUrl: cover, year });
        }
        return;
      }
      if (action === 'play-favorites') {
        event.preventDefault();
        if (state.favorites && state.favorites.length > 0) {
          await play(state.favorites[0], state.favorites, true);
        }
        return;
      }
      if (action === 'open-song-details') {
        event.preventDefault();
        closePlayerMoreSheet();
        openSongDetails();
        return;
      }
      if (action === 'copy-video-id') {
        event.preventDefault();
        const id = actionNode.dataset.id;
        if (id) {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(id).then(() => {
              showToast(`Copied Video ID: ${id}`);
            }).catch(() => {
              showToast(id);
            });
          } else {
            showToast(id);
          }
        }
        return;
      }
      if (action === 'share-song') {
        event.preventDefault();
        await shareCurrentSong();
        return;
      }
      if (action === 'share-specific-song' && songId) {
        event.preventDefault();
        await shareSpecificSong(songId);
        return;
      }
      if (action === 'share-playlist' && playlistId) {
        event.preventDefault();
        await sharePlaylist(playlistId);
        return;
      }
      if (action === 'open-playlist-picker' && songId) {
        event.preventDefault();
        openModal({ type: 'playlistPicker', songId });
        return;
      }
      if (action === 'playlist-toggle-song' && songId && playlistId) {
        event.preventDefault();
        const song = getSongById(songId);
        if (!song) return;
        const playlist = state.playlists.find(
          (entry) => entry.id === playlistId
        );
        if (!playlist) return;
        if (playlist.songs.some((item) => item.id === song.id))
          removeFromPlaylist(song.id, playlistId);
        else addToPlaylist(song, playlistId);
        state.modal = { type: 'playlistPicker', songId };
        renderOverlay();
        renderSidebarPlaylists();
        return;
      }

      if (action === 'open-create-playlist') {
        event.preventDefault();
        openModal({ type: 'createPlaylist' });
        return;
      }
      if (action === 'close-modal') {
        event.preventDefault();
        closeModal();
        return;
      }
      if (action === 'open-fullscreen-player') {
        event.preventDefault();
        openFullscreenPlayer();
        return;
      }
      if (action === 'close-fullscreen-player' || action === 'close-fullscreen') {
        event.preventDefault();
        closeFullscreenPlayer();
        return;
      }
      if (action === 'open-player-more-sheet') {
        event.preventDefault();
        openPlayerMoreSheet();
        return;
      }
      if (action === 'close-player-more-sheet') {
        event.preventDefault();
        closePlayerMoreSheet();
        return;
      }
      if (action === 'open-sleep-timer-menu') {
        event.preventDefault();
        openSleepTimerMenu();
        return;
      }
      if (action === 'set-sleep-timer') {
        event.preventDefault();
        const mins = actionNode.dataset.minutes;
        setSleepTimer(mins);
        return;
      }
      if (action === 'dismiss-player' || action === 'close-mini-player') {
        event.preventDefault();
        event.stopPropagation();
        dismissPlayer();
        return;
      }
      if (action === 'toggle-video') {
        event.preventDefault();
        state.videoVisible = false;
        const container = document.getElementById('yt-player-container');
        if (container) {
          container.classList.remove('video-visible', 'visible');
        }
        return;
      }
      if (action === 'toggle-repeat') {
        event.preventDefault();
        toggleRepeat();
        renderOverlay();
        if (state.route.name === 'you' || state.route.name === 'settings') renderCurrentRoute();
        return;
      }
      if (action === 'toggle-shuffle') {
        event.preventDefault();
        toggleShuffle();
        actionNode.classList.toggle('active', !!state.shuffleMode);
        actionNode.setAttribute('aria-checked', state.shuffleMode ? 'true' : 'false');
        renderPlayerBar();
        renderFullscreenPlayer();
        renderOverlay();
        if (state.route.name === 'you' || state.route.name === 'settings') renderCurrentRoute();
        return;
      }
      if (action === 'download-song') {
        event.preventDefault();
        downloadCurrentSong();
        return;
      }
      if (action === 'open-lyrics') {
        event.preventDefault();
        if (state.lyricsPanel) {
          closeLyricsPanel();
        } else {
          openLyricsPanel();
        }
        return;
      }
      if (action === 'close-lyrics') {
        event.preventDefault();
        closeLyricsPanel();
        return;
      }
      if (action === 'seek-lyric') {
        event.preventDefault();
        const targetTime = parseFloat(actionNode.dataset.time);
        if (!isNaN(targetTime) && targetTime >= 0) {
          seekTo(targetTime);
          if (!state.isPlaying) {
            togglePlay();
          }
        }
        return;
      }
      if (action === 'retry-lyrics') {
        event.preventDefault();
        if (state.currentSong) {
          fetchLyricsForSong(state.currentSong);
        }
        return;
      }
      if (action === 'open-artist-profile') {
        event.preventDefault();
        const artistName = actionNode.dataset.artist || '';
        if (artistName) openArtistProfile(artistName);
        return;
      }
      if (action === 'open-playlist-profile') {
        event.preventDefault();
        const pid = actionNode.dataset.playlistId;
        if (pid) {
          const titleNode =
            actionNode.querySelector('.card-title') ||
            actionNode.querySelector('span');
          const name = titleNode ? titleNode.innerText.trim() : 'Playlist';
          const img = actionNode.querySelector('img')?.src || '';

          if (titleNode) {
            saveRecentItem('playlist', {
              id: pid,
              title: name,
              subtitle: 'Playlist',
              imageUrl: img,
            });
          }

          if (!state.ytPlaylists) state.ytPlaylists = {};
          if (!state.ytPlaylists[pid] || (!state.ytPlaylists[pid].songs?.length && !state.ytPlaylists[pid].isLoading)) {
            state.ytPlaylists[pid] = {
              id: pid,
              name: name,
              coverUrl: img,
              songs: [],
              isLoading: true,
              isSystem: true,
            };

            fetchPlaylistDetails(pid)
              .then((data) => {
                if (data && data.songs) {
                  rememberSongs(data.songs);
                  state.ytPlaylists[pid] = {
                    ...state.ytPlaylists[pid],
                    name: data.playlist.name || state.ytPlaylists[pid].name,
                    coverUrl: data.playlist.coverUrl || state.ytPlaylists[pid].coverUrl,
                    uploaderName: data.playlist.uploaderName || '',
                    isAlbum: data.playlist.isAlbum,
                    songs: data.songs,
                    isLoading: false,
                  };
                } else {
                  if (state.ytPlaylists[pid]) state.ytPlaylists[pid].isLoading = false;
                }
                if (state.route?.name === 'playlist' && state.route?.playlistId === pid) {
                  renderCurrentRoute();
                }
              })
              .catch(() => {
                if (state.ytPlaylists[pid]) state.ytPlaylists[pid].isLoading = false;
                showToast('Error loading playlist.');
                if (state.route?.name === 'playlist' && state.route?.playlistId === pid) {
                  renderCurrentRoute();
                }
              });
          }

          navigate('/playlist/' + pid);
        }
        return;
      }
      if (action === 'close-artist-profile') {
        event.preventDefault();
        closeArtistProfile();
        return;
      }
      if (action === 'open-queue') {
        event.preventDefault();
        openQueuePanel();
        return;
      }
      if (action === 'close-queue') {
        event.preventDefault();
        closeQueuePanel();
        return;
      }
      if (action === 'remove-from-queue') {
        event.preventDefault();
        event.stopPropagation();
        const targetQueueId = actionNode.dataset.queueId || actionNode.dataset.songId || songId;
        if (targetQueueId) {
          removeFromQueue(targetQueueId);
        }
        return;
      }
      if (action === 'queue-move-up') {
        event.preventDefault();
        event.stopPropagation();
        const qIdx = parseInt(actionNode.dataset.queueIndex, 10);
        if (!isNaN(qIdx) && qIdx > state.currentSongIndex + 1) {
          reorderQueue(qIdx, qIdx - 1);
        }
        return;
      }
      if (action === 'queue-move-down') {
        event.preventDefault();
        event.stopPropagation();
        const qIdx = parseInt(actionNode.dataset.queueIndex, 10);
        if (!isNaN(qIdx) && qIdx < state.queue.length - 1) {
          reorderQueue(qIdx, qIdx + 1);
        }
        return;
      }
      if (action === 'play-queue-track') {
        event.preventDefault();
        const qIdx = parseInt(actionNode.dataset.queueIndex, 10);
        if (!isNaN(qIdx) && state.queue && state.queue[qIdx]) {
          playQueueTrack(qIdx);
        }
        return;
      }
      if (action === 'shuffle-queue') {
        event.preventDefault();
        shuffleQueue();
        return;
      }
      if (action === 'toggle-speed') {
        event.preventDefault();
        togglePlaybackSpeed();
        return;
      }
      if (action === 'fs-volume-down') {
        event.preventDefault();
        const cur = typeof state.volume === 'number' ? state.volume : 0.7;
        const next = Math.max(0, parseFloat((cur - 0.1).toFixed(2)));
        setVolume(next);
        return;
      }
      if (action === 'fs-volume-up') {
        event.preventDefault();
        const cur = typeof state.volume === 'number' ? state.volume : 0.7;
        const next = Math.min(1, parseFloat((cur + 0.1).toFixed(2)));
        setVolume(next);
        return;
      }
      if (action === 'toggle-song-info-overlay') {
        event.preventDefault();
        toggleSongInfoOverlay();
        return;
      }
      if (action === 'start-song-radio') {
        event.preventDefault();
        closePlayerMoreSheet();
        const currentSong = state.currentSong;
        if (currentSong) {
          await startRadioForSong(currentSong);
          openQueuePanel();
        }
        return;
      }
      if (action === 'refresh-autoplay-queue') {
        event.preventDefault();
        if (state.currentSong) {
          showToast('Refreshing Up Next...');
          await populateAutoplayQueue(state.currentSong, {
            replaceExistingAutoplay: true,
            forceRefresh: true,
          });
        }
        return;
      }
      if (action === 'open-equalizer') {
        event.preventDefault();
        closePlayerMoreSheet();
        openModal({ type: 'equalizer' });
        return;
      }
      if (action === 'set-eq-preset') {
        event.preventDefault();
        const presetId = actionNode.dataset.preset || 'flat';
        setEQPreset(presetId);
        renderOverlay();
        if (state.route.name === 'settings' || state.route.name === 'you') {
          renderCurrentRoute();
        }
        showToast(`Equalizer: ${EQ_PRESETS[presetId]?.label || presetId}`);
        return;
      }
      if (action === 'toggle-gapless') {
        event.preventDefault();
        state.gaplessPreload = state.gaplessPreload === false;
        saveJSON(STORAGE.GAPLESS, state.gaplessPreload);
        if (state.gaplessPreload) {
          preloadNextDirectTrack();
        }
        renderOverlay();
        if (state.route.name === 'settings' || state.route.name === 'you') {
          renderCurrentRoute();
        }
        showToast(state.gaplessPreload ? 'Gapless preloading enabled' : 'Gapless preloading off');
        return;
      }
      if (action === 'open-import-url-modal') {
        event.preventDefault();
        state.importPlaylistError = '';
        state.importPlaylistLoading = false;
        openModal({ type: 'importUrl', url: actionNode.dataset.url || '' });
        return;
      }
      if (action === 'play-imported-search-playlist') {
        event.preventDefault();
        const imp = state.searchUrlImport;
        if (imp && imp.songs?.length) {
          state.queueContext = imp.playlist?.name || 'Imported Playlist';
          await play(imp.songs[0], imp.songs, true, { appendAutoplay: true });
        }
        return;
      }
      if (action === 'save-imported-search-playlist') {
        event.preventDefault();
        const imp = state.searchUrlImport;
        if (imp && imp.songs?.length) {
          const newId = `playlist-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
          const newPlaylist = {
            id: newId,
            name: imp.playlist?.name || 'Imported Playlist',
            uploaderName: imp.playlist?.uploaderName || 'You',
            coverUrl: imp.playlist?.coverUrl || imp.songs[0]?.coverUrl || '/assets/pawtify.png',
            songs: dedupeSongs(imp.songs.map((s) => ({ ...s, addedAt: Date.now() }))),
          };
          rememberSongs(newPlaylist.songs);
          state.playlists = [...(state.playlists || []), newPlaylist];
          saveJSON(STORAGE.PLAYLISTS, state.playlists);
          seedCatalog();
          renderSidebarPlaylists();
          showToast(`Saved "${newPlaylist.name}" (${newPlaylist.songs.length} tracks)`);
          navigate(`/playlist/${newId}`);
        }
        return;
      }
      if (action === 'set-home-mood') {
        event.preventDefault();
        const moodId = actionNode.dataset.mood || 'for-you';
        await loadMoodMix(moodId);
        return;
      }
      if (action === 'play-mood-mix') {
        event.preventDefault();
        const moodId = actionNode.dataset.mood || state.homeMood || 'focus';
        const moodMeta = HOME_MOODS.find((m) => m.id === moodId);
        const songs = await loadMoodMix(moodId);
        if (songs && songs.length > 0) {
          state.queueContext = `${moodMeta?.label || 'Mood'} Mix`;
          await play(songs[0], songs, true, { appendAutoplay: true });
        } else {
          showToast('Loading tracks for this mood mix...');
        }
        return;
      }
      if (action === 'set-home-filter') {
        event.preventDefault();
        state.homeFilter = actionNode.dataset.filter || 'all';
        renderCurrentRoute();
        return;
      }
      if (action === 'search-artist-station') {
        event.preventDefault();
        const artist = actionNode.dataset.artist;
        if (artist) {
          state.searchQuery = `${artist} Radio`;
          saveJSON(STORAGE.SEARCH_QUERY, state.searchQuery);
          saveRecentSearch(state.searchQuery);
          navigate('/search');
          runSearch(`${artist} Radio`);
        }
        return;
      }
      if (action === 'navigate-liked') {
        event.preventDefault();
        navigate('/playlist/liked');
        return;
      }
      if (action === 'download-playlist') {
        event.preventDefault();
        showToast('Downloading playlist tracks...');
        return;
      }
      if (action === 'navigate') {
        event.preventDefault();
        dismissKeyboard();
        if (state.modal) closeModal();
        if (state.queuePanel) closeQueuePanel();
        if (state.artistProfile) closeArtistProfile();
        if (state.lyricsPanel) closeLyricsPanel();
        if (state.fullscreenPlayer) closeFullscreenPlayer();
        const target = actionNode.dataset.path || actionNode.dataset.route || '/';
        markActiveNav(target);
        navigate(target);
        return;
      }
      if (action === 'go-back') {
        event.preventDefault();
        if (state.fullscreenPlayer) closeFullscreenPlayer();
        const fallback = actionNode.dataset.fallback || (state.route.name === 'settings' ? '/you' : '/');
        if (window.history.length > 1) {
          window.history.back();
        } else {
          markActiveNav(fallback);
          navigate(fallback);
        }
        return;
      }
      if (action === 'clear-queue') {
        event.preventDefault();
        clearQueue();
        return;
      }
      if (action === 'refresh-feed') {
        event.preventDefault();
        loadTrendingSongs(true);
        return;
      }
      if (action === 'open-app-info') {
        event.preventDefault();
        openModal({ type: 'appInfo' });
        return;
      }
      if (action === 'open-welcome-modal') {
        event.preventDefault();
        openModal({ type: 'welcome' });
        return;
      }
      if (action === 'show-offline-info') {
        event.preventDefault();
        showToast('PWA Service Worker active: App shell and offline cache ready');
        return;
      }
      if (action === 'clear-history') {
        event.preventDefault();
        openModal({
          type: 'confirm',
          title: 'Clear History',
          message: 'Are you sure you want to clear your listening history? This cannot be undone.',
          confirmText: 'Clear History',
          isDanger: true,
          onConfirmAction: 'execute-clear-history',
        });
        return;
      }

      if (action === 'execute-clear-history') {
        event.preventDefault();
        closeModal();
        state.recentlyPlayed = [];
        saveJSON(STORAGE.RECENT_PLAYED, []);
        renderCurrentRoute();
        renderSidebarPlaylists();
        showToast('Listening history cleared.');
        return;
      }
      if (action === 'set-search-tab') {
        event.preventDefault();
        state.searchTab = actionNode.dataset.value || 'all';
        if (state.route.name === 'search') updateSearchPageUI();
        return;
      }
      if (action === 'set-library-tab') {
        event.preventDefault();
        state.libraryTab = actionNode.dataset.value || 'recent';
        if (state.route.name === 'library') renderCurrentRoute();
        return;
      }
      if (action === 'set-you-filter') {
        event.preventDefault();
        state.youFilter = actionNode.dataset.filter || 'all';
        if (state.route.name === 'you') renderCurrentRoute();
        return;
      }
      if (action === 'clear-search-history') {
        event.preventDefault();
        state.recentSearches = [];
        saveJSON(STORAGE.RECENT_SEARCHES, []);
        if (state.route.name === 'search') renderCurrentRoute();
        return;
      }

      if (action === 'export-library') {
        event.preventDefault();
        const ok = window.confirm('Export your Pawtify playlists, liked tracks, and saved library as a JSON backup?');
        if (!ok) return;
        const data = {
          favorites: state.favorites || [],
          playlists: state.playlists || [],
          followedArtists: state.followedArtists || [],
          savedPlaylists: state.savedPlaylists || [],
          savedAlbums: state.savedAlbums || [],
        };
        const blob = new Blob([JSON.stringify(data, null, 2)], {
          type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `pawtify-library-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('Library exported successfully');
        return;
      }

      if (action === 'import-library') {
        event.preventDefault();
        let input = document.getElementById('pawtify-file-importer');
        if (!input) {
          input = document.createElement('input');
          input.id = 'pawtify-file-importer';
          input.type = 'file';
          input.accept = '.json,application/json';
          input.style.display = 'none';
          document.body.appendChild(input);
        }
        input.value = '';
        input.onchange = (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = (ev) => {
            try {
              const data = JSON.parse(ev.target.result);
              let imported = false;
              if (data.favorites && Array.isArray(data.favorites)) {
                state.favorites = dedupeSongs([
                  ...state.favorites,
                  ...data.favorites,
                ]);
                rememberSongs(state.favorites);
                saveJSON(STORAGE.FAVORITES, state.favorites);
                imported = true;
              }
              if (data.playlists && Array.isArray(data.playlists)) {
                data.playlists.forEach((importedPlaylist) => {
                  const existing = state.playlists.find(
                    (p) =>
                      p.id === importedPlaylist.id ||
                      p.name === importedPlaylist.name
                  );
                  if (existing) {
                    existing.songs = dedupeSongs([
                      ...existing.songs,
                      ...(importedPlaylist.songs || []),
                    ]);
                  } else {
                    state.playlists.push({
                      ...importedPlaylist,
                      id: importedPlaylist.id || generateId(),
                    });
                  }
                });
                saveJSON(STORAGE.PLAYLISTS, state.playlists);
                seedCatalog();
                imported = true;
              }
              if (data.followedArtists && Array.isArray(data.followedArtists)) {
                const map = new Map();
                [...(state.followedArtists || []), ...data.followedArtists].forEach((a) => {
                  const name = (typeof a === 'string' ? a : a.name || '').trim();
                  if (name && !map.has(name.toLowerCase())) {
                    map.set(name.toLowerCase(), typeof a === 'object' ? a : { name, imageUrl: '', id: `artist-${encodeURIComponent(name)}` });
                  }
                });
                state.followedArtists = Array.from(map.values());
                saveJSON(STORAGE.FOLLOWED_ARTISTS, state.followedArtists);
                imported = true;
              }
              if (data.savedPlaylists && Array.isArray(data.savedPlaylists)) {
                const map = new Map();
                [...(state.savedPlaylists || []), ...data.savedPlaylists].forEach((p) => {
                  if (p && p.id && !map.has(String(p.id))) {
                    map.set(String(p.id), p);
                  }
                });
                state.savedPlaylists = Array.from(map.values());
                saveJSON(STORAGE.SAVED_PLAYLISTS, state.savedPlaylists);
                imported = true;
              }
              if (data.savedAlbums && Array.isArray(data.savedAlbums)) {
                const map = new Map();
                [...(state.savedAlbums || []), ...data.savedAlbums].forEach((a) => {
                  const name = (a.name || a.title || '').trim().toLowerCase();
                  if (name && !map.has(name)) {
                    map.set(name, a);
                  }
                });
                state.savedAlbums = Array.from(map.values());
                saveJSON(STORAGE.SAVED_ALBUMS, state.savedAlbums);
                imported = true;
              }
              if (imported) {
                renderCurrentRoute();
                renderSidebarPlaylists();
                showToast('Library imported successfully');
              } else {
                showToast('No valid library data found');
              }
            } catch (err) {
              showToast('Failed to parse library file');
            }
          };
          reader.readAsText(file);
        };
        input.click();
        return;
      }
      if (action === 'search-mood') {
        event.preventDefault();
        const mood = actionNode.dataset.mood;
        state.searchQuery = mood; saveJSON(STORAGE.SEARCH_QUERY, mood);
        state.searchLoading = true;
        if (state.route.name === 'search') {
          renderCurrentRoute();
          const input = document.getElementById('search-input');
          if (input) input.value = mood;
          runSearch(mood);
        } else {
          state.pendingSearchQuery = mood;
          navigate('/search');
        }
        return;
      }
      if (action === 'use-recent-search') {
        event.preventDefault();
        const query = (actionNode.dataset.query || '').trim();
        if (query) {
          state.searchQuery = query;
          saveJSON(STORAGE.SEARCH_QUERY, query);
          saveRecentSearch(query);
          state.searchSuggestions = [];
          state.searchDropdownOpen = false;
          if (state.route.name !== 'search') {
            state.pendingSearchQuery = query;
            navigate('/search');
            return;
          }
          const input = document.getElementById('search-input');
          if (input) {
            input.value = query;
            input.blur();
          }
          updateSearchPageUI();
          runSearch(query);
        }
        return;
      }
      if (action === 'remove-recent-search') {
        event.preventDefault();
        const id = actionNode.dataset.id || '';
        const type = actionNode.dataset.type || 'query';
        state.recentSearches = state.recentSearches.filter((entry) => {
          if (type === 'query')
            return entry.type !== 'query' || entry.query !== id;
          return entry.type !== type || entry.id !== id;
        });
        saveJSON(STORAGE.RECENT_SEARCHES, state.recentSearches);
        if (state.route.name === 'search') updateSearchPageUI();
        return;
      }

      if (action === 'clear-recent-searches') {
        event.preventDefault();
        state.recentSearches = [];
        saveJSON(STORAGE.RECENT_SEARCHES, []);
        showToast('Recent searches cleared.');
        if (state.route.name === 'search' || state.route.name === 'you' || state.route.name === 'settings') {
          renderCurrentRoute();
        }
        return;
      }

      if (action === 'play-all-playlist' && playlistId) {
        event.preventDefault();
        if (playlistId === 'liked' || playlistId === 'favorites') {
          if (state.favorites && state.favorites.length > 0) {
            state.queueContext = 'Liked Songs';
            await play(state.favorites[0], state.favorites, true, { appendAutoplay: true });
          } else {
            showToast('No liked songs yet.');
          }
          return;
        }
        if (playlistId === 'history') {
          const historySongs = (state.recentlyPlayed || [])
            .map((id) => getSongById(id))
            .filter(Boolean);
          if (historySongs.length > 0) {
            state.queueContext = 'Listening History';
            await play(historySongs[0], historySongs, true, { appendAutoplay: true });
          } else {
            showToast('Listening history is empty.');
          }
          return;
        }

        const localPlaylist = state.playlists.find(
          (entry) => entry.id === playlistId
        );
        if (localPlaylist?.songs?.length) {
          state.queueContext = localPlaylist.name || 'Playlist';
          await play(localPlaylist.songs[0], localPlaylist.songs, true, { appendAutoplay: true });
          return;
        }

        if (state.ytPlaylists?.[playlistId]?.songs?.length) {
          const remoteSongs = state.ytPlaylists[playlistId].songs;
          state.queueContext = state.ytPlaylists[playlistId].name || 'Playlist';
          await play(remoteSongs[0], remoteSongs, true, { appendAutoplay: true });
          return;
        }

        // Fetch remote playlist and play immediately
        showToast('Loading tracks...');
        try {
          const data = await fetchPlaylistDetails(playlistId);
          if (data && data.songs && data.songs.length > 0) {
            rememberSongs(data.songs);
            state.ytPlaylists = state.ytPlaylists || {};
            state.ytPlaylists[playlistId] = {
              id: playlistId,
              name: data.playlist?.name || 'Playlist',
              coverUrl: data.playlist?.coverUrl || '',
              uploaderName: data.playlist?.uploaderName || '',
              isAlbum: data.playlist?.isAlbum,
              songs: data.songs,
              isLoading: false,
            };
            state.queueContext = state.ytPlaylists[playlistId].name;
            await play(data.songs[0], data.songs, true, { appendAutoplay: true });
          } else {
            showToast('Playlist has no playable songs.');
          }
        } catch (err) {
          console.error('Failed to play all playlist:', err);
          showToast('Could not load playlist tracks.');
        }
        return;
      }

      if (action === 'shuffle-playlist' && playlistId) {
        event.preventDefault();
        if (playlistId === 'liked' || playlistId === 'favorites') {
          if (state.favorites && state.favorites.length > 0) {
            const shuffled = [...state.favorites].sort(() => Math.random() - 0.5);
            state.queueContext = 'Liked Songs';
            await play(shuffled[0], shuffled, true, { appendAutoplay: true });
          } else {
            showToast('No liked songs to shuffle.');
          }
          return;
        }
        if (playlistId === 'history') {
          const historySongs = (state.recentlyPlayed || [])
            .map((id) => getSongById(id))
            .filter(Boolean);
          if (historySongs.length > 0) {
            const shuffled = [...historySongs].sort(() => Math.random() - 0.5);
            state.queueContext = 'Listening History';
            await play(shuffled[0], shuffled, true, { appendAutoplay: true });
          } else {
            showToast('Listening history is empty.');
          }
          return;
        }
        if (playlistId.startsWith('artist-')) {
          const artistName = playlistId.replace('artist-', '');
          state.queueContext = `${artistName} • Radio`;
          if (state.artistProfile?.songs?.length) {
            const shuffled = [...state.artistProfile.songs].sort(
              () => Math.random() - 0.5
            );
            await play(shuffled[0], shuffled, true, { appendAutoplay: true });
          } else {
            const songs = await searchSongs(artistName, 0, 20);
            if (songs.length) {
              const shuffled = [...songs].sort(() => Math.random() - 0.5);
              await play(shuffled[0], shuffled, true, { appendAutoplay: true });
            }
          }
          return;
        }

        let songsToShuffle = [];
        let shuffleContext = 'Playlist';
        const local = state.playlists.find((entry) => entry.id === playlistId);
        if (local?.songs?.length) {
          songsToShuffle = local.songs;
          shuffleContext = local.name || 'Playlist';
        } else if (state.ytPlaylists?.[playlistId]?.songs?.length) {
          songsToShuffle = state.ytPlaylists[playlistId].songs;
          shuffleContext = state.ytPlaylists[playlistId].name || 'Playlist';
        } else {
          showToast('Loading tracks...');
          try {
            const data = await fetchPlaylistDetails(playlistId);
            if (data?.songs?.length) {
              rememberSongs(data.songs);
              state.ytPlaylists = state.ytPlaylists || {};
              state.ytPlaylists[playlistId] = {
                id: playlistId,
                name: data.playlist?.name || 'Playlist',
                coverUrl: data.playlist?.coverUrl || '',
                uploaderName: data.playlist?.uploaderName || '',
                isAlbum: data.playlist?.isAlbum,
                songs: data.songs,
                isLoading: false,
              };
              songsToShuffle = data.songs;
              shuffleContext = state.ytPlaylists[playlistId].name;
            }
          } catch (err) {
            console.error('Failed to load playlist for shuffle:', err);
          }
        }

        if (songsToShuffle.length > 0) {
          const shuffled = [...songsToShuffle].sort(() => Math.random() - 0.5);
          state.queueContext = shuffleContext;
          await play(shuffled[0], shuffled, true, { appendAutoplay: true });
        } else {
          showToast('No songs to shuffle.');
        }
        return;
      }

      if (action === 'open-favorites') {
        event.preventDefault();
        navigate('/playlist/liked');
        return;
      }

      if (action === 'play-favorites') {
        event.preventDefault();
        if (state.favorites && state.favorites.length > 0) {
          await play(state.favorites[0], state.favorites, true);
        } else {
          showToast('No liked songs yet.');
        }
        return;
      }

      if (action === 'open-settings') {
        event.preventDefault();
        markActiveNav('/settings');
        navigate('/settings');
        return;
      }

      if (action === 'set-settings-tab') {
        event.preventDefault();
        const tab = actionNode.dataset.tab || 'all';
        if (state.modal && state.modal.type === 'settings') {
          state.modal.tab = tab;
          renderOverlay();
        }
        return;
      }

      if (action === 'set-theme') {
        event.preventDefault();
        const nextMode = normalizeThemeMode(actionNode.dataset.theme || actionNode.dataset.value || 'amoled');
        state.theme = nextMode;
        saveJSON(STORAGE.THEME, nextMode);
        applyTheme(nextMode);
        refreshPlaybackUI();
        renderOverlay();
        if (state.route.name === 'you' || state.route.name === 'settings' || state.route.name === 'home') {
          renderCurrentRoute();
        }
        const labels = { light: 'Light', dark: 'Dark', amoled: 'AMOLED' };
        showToast(`Theme set to ${labels[nextMode] || nextMode}`);
        return;
      }

      if (action === 'cycle-theme') {
        event.preventDefault();
        const order = ['light', 'dark', 'amoled'];
        const curIdx = order.indexOf(normalizeThemeMode(state.theme));
        const nextMode = order[(curIdx + 1) % order.length];
        state.theme = nextMode;
        saveJSON(STORAGE.THEME, nextMode);
        applyTheme(nextMode);
        refreshPlaybackUI();
        renderOverlay();
        if (state.route.name === 'you' || state.route.name === 'settings' || state.route.name === 'home') {
          renderCurrentRoute();
        }
        const labels = { light: 'Light', dark: 'Dark', amoled: 'AMOLED' };
        showToast(`Switched to ${labels[nextMode]} theme`);
        return;
      }

      if (action === 'toggle-dynamic-color') {
        event.preventDefault();
        state.dynamicColor = state.dynamicColor === false;
        saveJSON(STORAGE.DYNAMIC_COLOR, state.dynamicColor);
        actionNode.classList.toggle('active', state.dynamicColor);
        actionNode.setAttribute('aria-checked', state.dynamicColor ? 'true' : 'false');
        setDynamicColorEnabled(state.dynamicColor, state.currentSong, !!state.isPlaying);
        refreshPlaybackUI();
        renderOverlay();
        if (state.route.name === 'you' || state.route.name === 'settings') {
          renderCurrentRoute();
        }
        showToast(
          state.dynamicColor
            ? 'Dynamic artwork color enabled'
            : 'Using Expressive Emerald default palette'
        );
        return;
      }

      if (action === 'set-audio-quality') {
        event.preventDefault();
        const quality = actionNode.dataset.quality || 'high';
        state.audioQuality = quality;
        saveJSON(STORAGE.AUDIO_QUALITY, quality);
        if (state.route.name === 'you' || state.route.name === 'settings') renderCurrentRoute();
        const labels = {
          normal: 'Normal (128 kbps)',
          high: 'High (160 kbps Opus)',
          'very-high': 'Very High (256 kbps Opus)',
        };
        showToast(`Audio quality set to ${labels[quality] || quality}`);
        return;
      }

      if (action === 'toggle-autoplay') {
        event.preventDefault();
        state.autoplay = state.autoplay === false;
        saveJSON(STORAGE.AUTOPLAY, state.autoplay);
        actionNode.classList.toggle('active', state.autoplay);
        actionNode.setAttribute('aria-checked', state.autoplay ? 'true' : 'false');
        syncAutoplayQueueOnToggle();
        renderOverlay();
        if (state.route.name === 'you' || state.route.name === 'settings') renderCurrentRoute();
        showToast(
          state.autoplay
            ? 'Autoplay enabled'
            : 'Autoplay disabled'
        );
        return;
      }

      if (action === 'set-repeat') {
        event.preventDefault();
        const mode = actionNode.dataset.mode || 'none';
        state.repeatMode = mode;
        saveJSON(STORAGE.REPEAT, mode);
        renderPlayerBar();
        renderFullscreenPlayer();
        renderOverlay();
        if (state.route.name === 'you' || state.route.name === 'settings') renderCurrentRoute();
        const labels = { none: 'Off', all: 'Repeat All', one: 'Repeat 1 Track' };
        showToast(`Repeat mode: ${labels[mode] || mode}`);
        return;
      }

      if (action === 'clear-cache') {
        event.preventDefault();
        openModal({
          type: 'confirm',
          title: 'Clear Cache',
          message: 'Clear cached application data and temp storage? Your saved playlists and liked tracks will remain intact.',
          confirmText: 'Clear Cache',
          isDanger: false,
          onConfirmAction: 'execute-clear-cache',
        });
        return;
      }

      if (action === 'execute-clear-cache') {
        event.preventDefault();
        closeModal();
        if ('caches' in window) {
          try {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          } catch (err) {
            console.warn('Cache clear error:', err);
          }
        }
        showToast('App cache cleared successfully.');
        if (state.route.name === 'you' || state.route.name === 'settings') renderCurrentRoute();
        return;
      }

      if (action === 'install-pwa') {
        event.preventDefault();
        if (window.deferredPrompt) {
          window.deferredPrompt.prompt();
          window.deferredPrompt.userChoice.then(() => {
            window.deferredPrompt = null;
            renderOverlay();
            if (state.route.name === 'you' || state.route.name === 'settings') renderCurrentRoute();
          });
        } else {
          const isStandalone =
            typeof window !== 'undefined' &&
            window.matchMedia &&
            window.matchMedia('(display-mode: standalone)').matches;
          if (isStandalone) {
            showToast('Pawtify is already installed and running in app mode.');
          } else {
            showToast('Install prompt is not supported by your browser or already active.');
          }
        }
        return;
      }

      if (action === 'reset-all-data') {
        event.preventDefault();
        openModal({
          type: 'confirm',
          title: 'Reset All Data',
          message: 'Are you sure you want to reset all data? This will permanently wipe all local playlists, favorites, listening history, and personal settings.',
          confirmText: 'Reset Everything',
          isDanger: true,
          onConfirmAction: 'execute-reset-all-data',
        });
        return;
      }

      if (action === 'execute-reset-all-data') {
        event.preventDefault();
        closeModal();
        localStorage.clear();
        if (window.indexedDB) {
          try {
            window.indexedDB.deleteDatabase('pawtify_db');
          } catch (e) {}
        }
        showToast('All data has been reset.');
        setTimeout(() => {
          window.location.replace('/');
        }, 500);
        return;
      }

      if (action === 'edit-user-name') {
        event.preventDefault();
        openModal({ type: 'editName' });
        return;
      }

      if (action === 'reset-user-name') {
        event.preventDefault();
        state.userName = '';
        saveJSON(STORAGE.USER_NAME, '');
        closeModal();
        renderCurrentRoute();
        showToast('Name reset to default.');
        return;
      }

      if (action === 'delete-playlist' && playlistId) {
        event.preventDefault();
        if (playlistId === 'default' || playlistId === 'history' || playlistId === 'liked') return;
        const playlist = state.playlists.find(
          (entry) => entry.id === playlistId
        );
        if (!playlist) return;
        openModal({
          type: 'confirm',
          title: 'Delete Playlist',
          message: `Are you sure you want to delete "${playlist.name}"? This action cannot be undone.`,
          confirmText: 'Delete',
          isDanger: true,
          onConfirmAction: 'execute-delete-playlist',
          targetPlaylistId: playlistId,
        });
        return;
      }

      if (action === 'execute-delete-playlist') {
        event.preventDefault();
        const pId = state.modal?.targetPlaylistId;
        closeModal();
        if (pId) {
          deletePlaylist(pId);
          if (
            state.route.name === 'playlist' &&
            state.route.playlistId === pId
          ) {
            navigate('/library');
          } else {
            renderCurrentRoute();
          }
          renderSidebarPlaylists();
          showToast('Playlist deleted.');
        }
        return;
      }
      if (action === 'dismiss-overlay' && event.target === actionNode) {
        event.preventDefault();
        closeModal();
        return;
      }
    } catch (err) {
      console.error('Action error:', err);
    }
  });

  document.addEventListener('focusin', (event) => {
    if (event.target && event.target.id === 'search-input') {
      if (!state.searchLayerActive && state.route?.name === 'search') {
        state.searchLayerActive = true;
        pushHistoryLayer('search');
      }
      state.searchDropdownOpen = true;
      if (state.route?.name === 'search') {
        updateSearchDynamicUI();
      }
    }
  });

  document.addEventListener('click', (event) => {
    if (state.searchDropdownOpen && !event.target.closest('#search-bar-wrap')) {
      state.searchDropdownOpen = false;
      if (state.route?.name === 'search') {
        updateSearchDynamicUI();
      }
    }
  });

  document.addEventListener('keydown', (event) => {
    const target = event.target;
    if (target && target.id === 'search-input') {
      if (event.key === 'Enter') {
        event.preventDefault();
        const q = target.value.trim();
        state.searchSuggestions = [];
        state.searchDropdownOpen = false;
        if (globals.searchTimer) {
          window.clearTimeout(globals.searchTimer);
          globals.searchTimer = null;
        }
        if (globals.suggestionTimer) {
          window.clearTimeout(globals.suggestionTimer);
          globals.suggestionTimer = null;
        }
        if (q) {
          saveRecentSearch(q);
          runSearch(q);
        }
        updateSearchPageUI();
        target.blur();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        state.searchSuggestions = [];
        state.searchDropdownOpen = false;
        if (state.route?.name === 'search') {
          updateSearchDynamicUI();
        }
      }
    }
  });

  document.addEventListener('input', async (event) => {
    const target = event.target;
    if (target.id === 'search-input') {
      if (!state.searchLayerActive && state.route?.name === 'search') {
        state.searchLayerActive = true;
        pushHistoryLayer('search');
      }
      state.searchDropdownOpen = true;
      state.searchQuery = target.value;
      saveJSON(STORAGE.SEARCH_QUERY, target.value);

      if (!state.searchQuery.trim()) {
        state.searchLoading = false;
        state.searchResults = { songs: [], videos: [], artists: [], playlists: [], albums: [] };
        state.searchSuggestions = [];
        globals.searchRequestToken += 1;
        if (globals.searchTimer) {
          window.clearTimeout(globals.searchTimer);
          globals.searchTimer = null;
        }
        if (globals.suggestionTimer) {
          window.clearTimeout(globals.suggestionTimer);
          globals.suggestionTimer = null;
        }
        if (state.route.name === 'search') updateSearchPageUI();
        return;
      }

      // Fast update for clear button & dropdown state without re-rendering the route
      if (state.route.name === 'search') {
        updateSearchDynamicUI();
      }

      // Fast fetch for suggestions (150ms debounce)
      const currentQuery = state.searchQuery.trim();
      if (globals.suggestionTimer) window.clearTimeout(globals.suggestionTimer);
      globals.suggestionTimer = window.setTimeout(async () => {
        if (state.searchQuery.trim() === currentQuery) {
          const suggestions = await fetchSearchSuggestions(currentQuery);
          if (state.searchQuery.trim() === currentQuery) {
            state.searchSuggestions = suggestions;
            if (state.route.name === 'search') {
              updateSearchDynamicUI();
            }
          }
        }
      }, 150);

      // Debounced full search (350ms debounce)
      if (globals.searchTimer) window.clearTimeout(globals.searchTimer);
      globals.searchTimer = window.setTimeout(() => {
        runSearch(state.searchQuery);
      }, 350);
    }
    if (target.id === 'seekbar' || target.id === 'fs-seekbar') {
      state.isSeeking = true;
      const nextTime = Number.parseFloat(target.value);
      if (!Number.isNaN(nextTime)) {
        state.progress = nextTime;
        const maxVal = Number.parseFloat(target.max) || 1;
        const pct = maxVal > 0 ? (nextTime / maxVal) * 100 : 0;
        target.style.background = `linear-gradient(90deg, var(--md-sys-color-primary) 0%, var(--md-sys-color-primary) ${pct}%, var(--md-sys-color-surface-container-highest) ${pct}%)`;
        const currentLabel = document.getElementById('time-current');
        if (currentLabel) currentLabel.textContent = formatTime(nextTime);
        const fsCurrentLabel = document.getElementById('fs-time-current');
        if (fsCurrentLabel) fsCurrentLabel.textContent = formatTime(nextTime);
        if (target.id === 'fs-seekbar') {
          updateWavyProgress();
        }
      }
    }
    if (target.id === 'fs-volume-slider') {
      let nextVolume = Number.parseFloat(target.value);
      if (nextVolume > 1) nextVolume = nextVolume / 100;
      if (!Number.isNaN(nextVolume)) {
        setVolume(nextVolume);
        const pct = Math.round(nextVolume * 100);
        target.style.background = `linear-gradient(90deg, var(--md-sys-color-primary) 0%, var(--md-sys-color-primary) ${pct}%, var(--md-sys-color-surface-container-highest) ${pct}%)`;
      }
    } else if (target.id === 'volume-slider') {
      const nextVolume = Number.parseFloat(target.value) / 100;
      if (!Number.isNaN(nextVolume)) {
        setVolume(nextVolume);
        const pct = Math.round(nextVolume * 100);
        target.style.background = `linear-gradient(90deg, var(--md-sys-color-primary) 0%, var(--md-sys-color-primary) ${pct}%, var(--md-sys-color-surface-container-highest) ${pct}%)`;
      }
    }
    if (target.classList && target.classList.contains('eq-band-slider')) {
      const bandIdx = parseInt(target.dataset.band, 10);
      const dbVal = Number.parseFloat(target.value);
      if (!Number.isNaN(bandIdx) && !Number.isNaN(dbVal)) {
        setEQBandGain(bandIdx, dbVal);
        const lbl = document.getElementById(`eq-val-${bandIdx}`);
        if (lbl) lbl.textContent = `${dbVal > 0 ? '+' : ''}${dbVal} dB`;
      }
    }
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (target.classList && target.classList.contains('eq-band-slider')) {
      renderOverlay();
      if (state.route.name === 'settings' || state.route.name === 'you') {
        renderCurrentRoute();
      }
    } else if (target.id === 'seekbar' || target.id === 'fs-seekbar') {
      state.isSeeking = false;
      const nextTime = Number.parseFloat(target.value);
      if (!Number.isNaN(nextTime)) seekTo(nextTime);
    } else if (target.id === 'fs-volume-slider') {
      let nextVolume = Number.parseFloat(target.value);
      if (nextVolume > 1) nextVolume = nextVolume / 100;
      if (!Number.isNaN(nextVolume)) setVolume(nextVolume);
    }
  });

  const endSeeking = (event) => {
    if (state.isSeeking) {
      state.isSeeking = false;
      const target = event.target;
      if (target && (target.id === 'seekbar' || target.id === 'fs-seekbar')) {
        const nextTime = Number.parseFloat(target.value);
        if (!Number.isNaN(nextTime)) seekTo(nextTime);
      } else {
        const fsSeek = document.getElementById('fs-seekbar');
        const seek = document.getElementById('seekbar');
        const activeSeek = state.fullscreenPlayer ? fsSeek : seek;
        if (activeSeek) {
          const nextTime = Number.parseFloat(activeSeek.value);
          if (!Number.isNaN(nextTime)) seekTo(nextTime);
        }
      }
    }
  };
  document.addEventListener('pointerup', endSeeking);
  document.addEventListener('touchend', endSeeking);

  document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (form.id === 'import-url-form') {
      event.preventDefault();
      const urlInput = form.querySelector("input[name='playlistUrl']");
      const nameInput = form.querySelector("input[name='customName']");
      const url = (urlInput?.value || '').trim();
      const customName = (nameInput?.value || '').trim();
      if (!url) return;

      state.importPlaylistLoading = true;
      state.importPlaylistError = '';
      renderOverlay();

      try {
        const imported = await importPlaylistFromUrl(url);
        const tracks = imported.songs || [];
        if (!tracks.length) {
          throw new Error('No playable tracks could be matched from that URL.');
        }
        const newId = `playlist-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        const playlistName = customName || imported.playlist?.name || 'Imported Playlist';
        const newPlaylist = {
          id: newId,
          name: playlistName,
          uploaderName: imported.playlist?.uploaderName || 'You',
          coverUrl: imported.playlist?.coverUrl || tracks[0]?.coverUrl || '/assets/pawtify.png',
          songs: dedupeSongs(tracks.map((s) => ({ ...s, addedAt: Date.now() }))),
        };
        rememberSongs(newPlaylist.songs);
        state.playlists = [...(state.playlists || []), newPlaylist];
        saveJSON(STORAGE.PLAYLISTS, state.playlists);
        seedCatalog();
        state.importPlaylistLoading = false;
        state.importPlaylistError = '';
        closeModal();
        renderSidebarPlaylists();
        showToast(`Imported "${playlistName}" (${newPlaylist.songs.length} tracks)`);
        navigate(`/playlist/${newId}`);
      } catch (err) {
        state.importPlaylistLoading = false;
        state.importPlaylistError = err.message || 'Could not import this playlist URL.';
        renderOverlay();
      }
      return;
    }
    if (form.id === 'save-name-form') {
      event.preventDefault();
      const input = form.querySelector("input[name='userName']");
      const name = (input?.value || '').trim();
      state.userName = name;
      saveJSON(STORAGE.USER_NAME, name);
      saveJSON('pawtify-welcome-seen', true);
      closeModal();
      renderCurrentRoute();
      showToast(name ? `Welcome to Pawtify, ${name}!` : 'Welcome to Pawtify!');
      return;
    }
    if (form.id !== 'create-playlist-form') return;
    event.preventDefault();
    const input = form.querySelector("input[name='playlistName']");
    const name = (input?.value || '').trim();
    if (!name) return;
    createPlaylist(name);
    closeModal();
    renderCurrentRoute();
    renderSidebarPlaylists();
  });

  document.addEventListener('keydown', (event) => {
    if (event.target.id === 'search-input' && event.key === 'Enter') {
      event.preventDefault();
      event.target.blur();
      const q = state.searchQuery.trim();
      if (q) {
        saveRecentSearch(q);
        runSearch(q);
      }
    }
    if (event.key === 'Escape') {
      if (state.modal) {
        closeModal();
        return;
      }
      if (state.queuePanel) {
        closeQueuePanel();
        return;
      }
      if (state.artistProfile) {
        closeArtistProfile();
        return;
      }
      if (state.lyricsPanel) {
        closeLyricsPanel();
        return;
      }
      if (state.fullscreenPlayer) {
        closeFullscreenPlayer();
        return;
      }
      if (isSearchModeActive()) {
        exitSearchMode(true);
        return;
      }
    }
  });
}

let resizeTimer = null;
window.addEventListener('resize', () => {
  if (resizeTimer) window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (state.fullscreenPlayer) renderFullscreenPlayer(true);
  }, 200);
});
