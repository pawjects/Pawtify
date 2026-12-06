import { state, globals } from '../config/config.js';
import { playerBar, miniPlayer, sidebarPlaylists } from '../config/dom.js';
import { escapeHTML, formatTime, getOptimizedArtwork } from '../utils/utils.js';
import { getSongById } from '../core/details.js';
import { renderFullscreenPlayer } from './fullscreen.js';
import { renderQueuePanel } from './queuePanel.js';
import { updateWavyProgress } from './wavyProgress.js';
import { startYTPoll, getExactAudioQuality } from '../services/youtube.js';

export function renderPlayerBar(force = false) {
  if (!playerBar) return;
  if (!state.currentSong) {
    playerBar.innerHTML = `
       <div class="player-bar-left">
         <div class="song-cover-sm" style="background:var(--elevated);"></div>
         <div class="player-bar-info"><div class="player-bar-title" style="color:var(--muted);">Not Playing</div></div>
       </div>
       <div class="player-bar-center"></div>
       <div class="player-bar-right"></div>
     `;
    delete playerBar.dataset.renderedTrackId;
    return;
  }

  const song = state.currentSong;
  if (!force && playerBar.dataset.renderedTrackId === String(song.id) && playerBar.querySelector('.player-bar-title')) {
    return;
  }
  playerBar.dataset.renderedTrackId = String(song.id);

  const isFav = state.favorites.some((item) => item.id === song.id);
  playerBar.innerHTML = `
     <div class="player-bar-left">
       <img class="player-bar-cover" src="${escapeHTML(getOptimizedArtwork(song.coverUrl, 160))}" alt="" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
       <div class="player-bar-info">
         <div class="player-bar-title">${escapeHTML(song.title)}</div>
         <div class="player-bar-artist" data-action="open-artist-profile" data-artist="${escapeHTML(song.artist)}">${escapeHTML(song.artist)}</div>
       </div>
       <button class="player-bar-like ${isFav ? 'active' : ''}" data-action="toggle-favorite" data-song-id="${escapeHTML(song.id)}" type="button" aria-label="Favorite">
         <span class="material-symbols-rounded ${isFav ? 'filled' : ''}">favorite</span>
       </button>
     </div>

     <div class="player-bar-center">
       <div class="player-controls">
         <button class="control-btn ${state.shuffleMode ? 'shuffle-active' : ''}" data-action="toggle-shuffle" type="button" aria-label="Shuffle"><span class="material-symbols-rounded">shuffle</span></button>
         <button class="control-btn" data-action="prev-track" type="button" aria-label="Previous"><span class="material-symbols-rounded">skip_previous</span></button>
         <button class="control-btn main ${state.isPlaying ? 'is-playing' : ''}" data-action="toggle-play" type="button" aria-label="Play/Pause">
           ${state.isPlaying ? '<span class="material-symbols-rounded">pause</span>' : '<span class="material-symbols-rounded">play_arrow</span>'}
         </button>
         <button class="control-btn" data-action="next-track" type="button" aria-label="Next"><span class="material-symbols-rounded">skip_next</span></button>
         <button class="control-btn ${state.repeatMode !== 'none' ? 'repeat-active' : ''}" data-action="toggle-repeat" type="button" aria-label="Repeat">
           <span class="material-symbols-rounded">${state.repeatMode === 'one' ? 'repeat_one' : 'repeat'}</span>
         </button>
       </div>
       <div class="progress-row">
         <span class="time-label" id="time-current">${formatTime(state.progress)}</span>
         <input id="seekbar" class="seekbar" type="range" min="0" max="${Math.max(1, Math.floor(state.duration || song.durationSec || 1))}" value="${Math.floor(state.progress || 0)}" aria-label="Seek track" />
         <span class="time-label" id="time-total">${formatTime(state.duration || song.durationSec || 0)}</span>
       </div>
     </div>

     <div class="player-bar-right">
       <button class="control-btn ${state.videoVisible ? 'active' : ''}" data-action="toggle-video" type="button" aria-label="Toggle Video Mode" title="Watch Video"><span class="material-symbols-rounded">tv</span></button>
       <button class="control-btn" data-action="open-queue" type="button" aria-label="Queue" title="Up next"><span class="material-symbols-rounded">queue_music</span></button>
       <button class="control-btn" data-action="open-playlist-picker" data-song-id="${escapeHTML(song.id)}" type="button" aria-label="Add to playlist" title="Add to playlist"><span class="material-symbols-rounded">playlist_add</span></button>
       <button class="control-btn" data-action="open-song-details" type="button" aria-label="Details" title="Track details"><span class="material-symbols-rounded">info</span></button>
       <span class="material-symbols-rounded player-volume-icon">volume_up</span>
       <input id="volume-slider" class="volume-slider" type="range" min="0" max="100" value="${Math.round(state.volume * 100)}" aria-label="Volume" />
     </div>
   `;
}

export function renderMiniPlayer(force = false) {
  if (!miniPlayer) return;
  document.body.classList.toggle('has-active-track', !!state.currentSong);
  if (!state.currentSong) {
    miniPlayer.innerHTML = '';
    miniPlayer.classList.add('hidden');
    delete miniPlayer.dataset.renderedTrackId;
    return;
  }

  miniPlayer.classList.remove('hidden');
  const song = state.currentSong;
  if (!force && miniPlayer.dataset.renderedTrackId === String(song.id) && miniPlayer.querySelector('.mini-player-title')) {
    return;
  }
  miniPlayer.dataset.renderedTrackId = String(song.id);

  const isFav = state.favorites.some((item) => item.id === song.id);
  const progressPercent =
    state.duration > 0 ? (state.progress / state.duration) * 100 : 0;

  miniPlayer.innerHTML = `
     <div class="mini-player-inner">
       <div class="mini-player-main" data-action="open-fullscreen-player" role="button" aria-label="Open now playing">
         <img class="mini-player-cover" src="${escapeHTML(getOptimizedArtwork(song.coverUrl, 160))}" alt="" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
         <div class="mini-player-info">
           <div class="mini-player-title">${escapeHTML(song.title)}</div>
           <div class="mini-player-artist">${escapeHTML(song.artist)}</div>
         </div>
       </div>
       <div class="mini-player-btns">
         <button class="mini-player-btn mini-player-play-btn ${state.isPlaying ? 'is-playing' : ''}" data-action="toggle-play" type="button" aria-label="${state.isPlaying ? 'Pause' : 'Play'}">
           ${state.isPlaying ? '<span class="material-symbols-rounded">pause</span>' : '<span class="material-symbols-rounded">play_arrow</span>'}
         </button>
         <button class="mini-player-btn mini-player-dismiss-btn" data-action="dismiss-player" type="button" aria-label="Close player">
           <span class="material-symbols-rounded">close</span>
         </button>
       </div>
     </div>
     <div class="mini-progress" role="progressbar" aria-valuenow="${Math.round(progressPercent)}" aria-valuemin="0" aria-valuemax="100">
       <div class="mini-progress-fill" style="width: ${progressPercent}%;"></div>
     </div>
   `;
}

export function renderSidebarPlaylists() {
  if (!sidebarPlaylists) return;
  const historyCover = getSongById(state.recentlyPlayed[0])?.coverUrl || '';
  const isHistoryActive =
    state.route.name === 'playlist' && state.route.playlistId === 'history';
  const historyItem = `
     <button class="sidebar-playlist-item ${isHistoryActive ? 'active' : ''}" data-route="/playlist/history" type="button">
       ${
         historyCover
           ? `<img class="sidebar-playlist-thumb" src="${escapeHTML(getOptimizedArtwork(historyCover, 80))}" alt="" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />`
           : `<div class="sidebar-playlist-thumb empty"><span class="material-symbols-rounded">history</span></div>`
       }
       <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">Listening History</span>
     </button>
   `;

  const allPlaylists = [
    ...(state.playlists || []),
    ...(state.savedPlaylists || []).filter((sp) => !(state.playlists || []).some((p) => p.id === sp.id)),
  ];

  const playlistElements = allPlaylists
    .map((playlist) => {
      const isActive =
        state.route.name === 'playlist' &&
        state.route.playlistId === playlist.id;
      const cover = playlist.coverUrl || playlist.songs?.[0]?.coverUrl || '';
      return `
       <button class="sidebar-playlist-item ${isActive ? 'active' : ''}" data-route="/playlist/${encodeURIComponent(playlist.id)}" type="button">
         ${
           cover
             ? `<img class="sidebar-playlist-thumb" src="${escapeHTML(getOptimizedArtwork(cover, 80))}" alt="" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />`
             : `<div class="sidebar-playlist-thumb empty"><span class="material-symbols-rounded">music_note</span></div>`
         }
         <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHTML(playlist.name)}</span>
       </button>
     `;
    })
    .join('');

  sidebarPlaylists.innerHTML = historyItem + playlistElements;
}

let isInitialNav = true;

export function markActiveNav(targetRoute = null, skipTransition = false) {
  let routeName = state.route?.name || 'home';
  if (targetRoute) {
    if (targetRoute === '/' || targetRoute === '') routeName = 'home';
    else if (targetRoute.startsWith('/search')) routeName = 'search';
    else if (
      targetRoute.startsWith('/library') ||
      targetRoute.startsWith('/playlist') ||
      targetRoute.startsWith('/album') ||
      targetRoute.startsWith('/artist')
    ) {
      routeName = 'library';
    } else if (targetRoute.startsWith('/you') || targetRoute.startsWith('/settings')) {
      routeName = 'you';
    }
  }

  // Desktop active index (4 items: Home 0, Search 1, Library 2, You 3)
  let desktopActiveIndex = 0;
  if (routeName === 'home') desktopActiveIndex = 0;
  else if (routeName === 'search') desktopActiveIndex = 1;
  else if (
    routeName === 'library' ||
    routeName === 'playlist' ||
    routeName === 'album' ||
    routeName === 'artist'
  ) {
    desktopActiveIndex = 2;
  } else if (routeName === 'you' || routeName === 'settings') {
    desktopActiveIndex = 3;
  }

  // Mobile active index (4 tabs: Home 0, Search 1, Library 2, You 3)
  const mobileActiveIndex = desktopActiveIndex;

  const shouldSkip = skipTransition || isInitialNav;
  if (isInitialNav) {
    isInitialNav = false;
  }

  // 1. Mobile Bottom Nav Indicator (Floating 3-tab layout)
  const mobileNav = document.querySelector('.mobile-nav');
  if (mobileNav) {
    let indicator = mobileNav.querySelector('.mobile-nav-indicator');
    if (!indicator) {
      indicator = document.createElement('div');
      indicator.className = 'mobile-nav-indicator';
      indicator.id = 'mobile-nav-indicator';
      mobileNav.prepend(indicator);
    }
    if (shouldSkip) {
      indicator.style.transition = 'none';
    }
    mobileNav.style.setProperty('--active-tab-index', String(mobileActiveIndex));
    if (shouldSkip) {
      void indicator.offsetWidth;
      indicator.style.transition = '';
    }
  }

  // 2. Desktop Sidebar Nav Indicator
  const sidebarNav = document.querySelector('.sidebar-nav');
  if (sidebarNav) {
    let sidebarIndicator = sidebarNav.querySelector('.sidebar-nav-indicator');
    if (!sidebarIndicator) {
      sidebarIndicator = document.createElement('div');
      sidebarIndicator.className = 'sidebar-nav-indicator';
      sidebarIndicator.id = 'sidebar-nav-indicator';
      sidebarNav.prepend(sidebarIndicator);
    }
    if (shouldSkip) {
      sidebarIndicator.style.transition = 'none';
    }
    sidebarNav.style.setProperty('--active-tab-index', String(desktopActiveIndex));
    if (shouldSkip) {
      void sidebarIndicator.offsetWidth;
      sidebarIndicator.style.transition = '';
    }
  }

  // 3. Update active classes on nav links (Desktop)
  document.querySelectorAll('.nav-link').forEach((btn) => {
    const route = btn.dataset.route;
    const active =
      (route === '/' && routeName === 'home') ||
      (route === '/search' && routeName === 'search') ||
      (route === '/library' &&
        (routeName === 'library' ||
          routeName === 'playlist' ||
          routeName === 'album' ||
          routeName === 'artist')) ||
      (route === '/you' &&
        (routeName === 'you' || routeName === 'settings'));
    btn.classList.toggle('active', !!active);
  });

  // 4. Update active classes on mobile nav items (4 Tabs: Home, Search, Library, You)
  document.querySelectorAll('.mobile-nav-item').forEach((btn) => {
    const route = btn.dataset.route;
    const active =
      (route === '/' && routeName === 'home') ||
      (route === '/search' && routeName === 'search') ||
      (route === '/library' &&
        (routeName === 'library' ||
          routeName === 'playlist' ||
          routeName === 'album' ||
          routeName === 'artist')) ||
      (route === '/you' &&
        (routeName === 'you' || routeName === 'settings'));
    btn.classList.toggle('active', !!active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    if (active) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });
}

export function refreshPlaybackUI() {
  const isSeeking = !!state.isSeeking;

  if (!isSeeking) {
    const seek = document.getElementById('seekbar');
    if (seek) {
      const maxVal = Math.max(
        1,
        Math.floor(state.duration || state.currentSong?.durationSec || 1)
      );
      seek.max = String(maxVal);
      seek.value = String(Math.floor(state.progress || 0));
      const pct =
        maxVal > 0 ? (Math.floor(state.progress || 0) / maxVal) * 100 : 0;
      seek.style.background = `linear-gradient(90deg, var(--md-sys-color-primary) 0%, var(--md-sys-color-primary) ${pct}%, var(--md-sys-color-surface-container-highest) ${pct}%)`;
    }
    const fsSeek = document.getElementById('fs-seekbar');
    if (fsSeek) {
      const fsMax = Math.max(
        1,
        Math.floor(state.duration || state.currentSong?.durationSec || 1)
      );
      fsSeek.max = String(fsMax);
      fsSeek.value = String(Math.floor(state.progress || 0));
      const fsPct =
        fsMax > 0 ? (Math.floor(state.progress || 0) / fsMax) * 100 : 0;
      fsSeek.style.background = `linear-gradient(90deg, var(--md-sys-color-primary) 0%, var(--md-sys-color-primary) ${fsPct}%, var(--md-sys-color-surface-container-highest) ${fsPct}%)`;
    }

    const currentLabel = document.getElementById('time-current');
    if (currentLabel) currentLabel.textContent = formatTime(state.progress);
    const fsCurrentLabel = document.getElementById('fs-time-current');
    if (fsCurrentLabel) fsCurrentLabel.textContent = formatTime(state.progress);
  }
  
  const miniFill = document.querySelector('.mini-progress-fill');
  if (miniFill) {
    const maxVal = Math.max(1, Math.floor(state.duration || state.currentSong?.durationSec || 1));
    const pct = maxVal > 0 ? (Math.floor(state.progress || 0) / maxVal) * 100 : 0;
    miniFill.style.width = `${pct}%`;
  }

  const totalLabel = document.getElementById('time-total');
  const durSec = state.duration || state.currentSong?.durationSec || 0;
  if (totalLabel) totalLabel.textContent = formatTime(durSec);
  const fsTotalLabel = document.getElementById('fs-time-total');
  if (fsTotalLabel) fsTotalLabel.textContent = formatTime(durSec);

  const playToggles = document.querySelectorAll('[data-action="toggle-play"]');
  playToggles.forEach((playToggle) => {
    if (playToggle) {
      playToggle.classList.toggle('is-playing', Boolean(state.isPlaying && !state.isLoading));
      if (state.isLoading) {
        playToggle.innerHTML = '<span class="material-symbols-rounded play-loading-spinner" aria-label="Buffering audio">progress_activity</span>';
      } else {
        playToggle.innerHTML = state.isPlaying
          ? '<span class="material-symbols-rounded">pause</span>'
          : '<span class="material-symbols-rounded">play_arrow</span>';
      }
    }
  });

  const fsCoverWrap = document.getElementById('fs-cover-area');
  if (fsCoverWrap) {
    fsCoverWrap.classList.toggle('is-playing', Boolean(state.isPlaying));
  }

  const volumeSlider = document.getElementById('volume-slider');
  if (volumeSlider && document.activeElement !== volumeSlider) {
    volumeSlider.value = String(Math.round(state.volume * 100));
    const volPct = Math.round(state.volume * 100);
    volumeSlider.style.background = `linear-gradient(90deg, var(--md-sys-color-primary) 0%, var(--md-sys-color-primary) ${volPct}%, var(--md-sys-color-surface-container-highest) ${volPct}%)`;
  }
  const fsVol = document.getElementById('fs-volume-slider');
  if (fsVol && document.activeElement !== fsVol) {
    const vol = typeof state.volume === 'number' ? Math.max(0, Math.min(1, state.volume)) : 0.7;
    fsVol.value = String(vol);
    const volPct = Math.round(vol * 100);
    fsVol.style.background = `linear-gradient(90deg, var(--md-sys-color-primary) 0%, var(--md-sys-color-primary) ${volPct}%, var(--md-sys-color-surface-container-highest) ${volPct}%)`;
  }

  // Ensure active-track and playing classes are kept in sync on document body
  document.body.classList.toggle('has-active-track', !!state.currentSong);
  document.body.classList.toggle('is-playing', Boolean(state.isPlaying));

  // Sync repeat & shuffle icons across controls
  const repeatIconName = state.repeatMode === 'one' ? 'repeat_one' : 'repeat';
  document.querySelectorAll('[data-action="toggle-repeat"]').forEach((btn) => {
    btn.classList.toggle('repeat-active', state.repeatMode !== 'none');
    btn.classList.toggle('active', state.repeatMode !== 'none');
    const icon = btn.querySelector('.material-symbols-rounded, i');
    if (icon) {
      icon.className = 'material-symbols-rounded';
      icon.textContent = repeatIconName;
    }
  });

  document.querySelectorAll('[data-action="toggle-shuffle"]').forEach((btn) => {
    btn.classList.toggle('shuffle-active', !!state.shuffleMode);
    btn.classList.toggle('active', !!state.shuffleMode);
  });

  // Sync favorites
  const isFav = state.favorites.some((item) => item.id === state.currentSong?.id);
  document.querySelectorAll('[data-action="toggle-favorite"]').forEach((btn) => {
    btn.classList.toggle('active', isFav);
    const icon = btn.querySelector('.material-symbols-rounded, i');
    if (icon) {
      icon.className = `material-symbols-rounded ${isFav ? 'filled' : ''}`;
      icon.textContent = 'favorite';
    }
  });

  // Ensure playback poll interval is running if actively playing
  if (state.isPlaying && !globals.ytPollInterval && globals.ytPlayerReady) {
    startYTPoll();
  }

  // Sync exact verified audio quality label
  const quality = getExactAudioQuality();
  const qualityBadges = document.querySelectorAll('.player-quality-badge, #player-quality-label, #fs-quality-label, #modal-quality-label');
  qualityBadges.forEach((badge) => {
    if (badge.textContent !== quality) {
      badge.textContent = quality;
    }
  });

  // Re-render components only if their rendered track ID differs from current state
  renderPlayerBar(false);
  renderMiniPlayer(false);
  if (state.fullscreenPlayer) {
    renderFullscreenPlayer(false);
    updateWavyProgress();
  }
}
