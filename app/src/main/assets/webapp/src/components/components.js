import { escapeHTML, getOptimizedArtwork, isAppInstalled } from '../utils/utils.js';
import { state } from '../config/config.js';
import { getSongById, dedupeSongs, rememberSongs } from '../core/details.js';
import { fetchPlaylistDetails, detectSupportedMusicUrl } from '../services/apiMapping.js';
import { isArtistFollowed, isPlaylistSaved, isAlbumSaved } from './player.js';

export function renderSongRowSkeleton() {
  return `
    <div class="skeleton-song-row" aria-hidden="true">
      <div class="skeleton skeleton-cover-sm"></div>
      <div class="skeleton-text-wrap">
        <div class="skeleton skeleton-text-main" style="width: 65%;"></div>
        <div class="skeleton skeleton-text-sub" style="width: 40%;"></div>
      </div>
      <div class="skeleton skeleton-text-sub" style="width: 36px; margin-left: auto;"></div>
    </div>
  `;
}

export function renderVideoRowSkeleton() {
  return `
    <div class="video-skeleton-row" aria-hidden="true">
      <div class="skeleton video-skeleton-thumb"></div>
      <div class="skeleton-text-wrap">
        <div class="skeleton skeleton-text-main" style="width: 78%;"></div>
        <div class="skeleton skeleton-text-sub" style="width: 52%;"></div>
        <div class="skeleton skeleton-text-sub" style="width: 34%;"></div>
      </div>
    </div>
  `;
}

export function renderCardSkeleton(isRound = false) {
  return `
    <div class="skeleton-card" aria-hidden="true">
      <div class="skeleton skeleton-card-cover" style="border-radius: ${isRound ? '50%' : 'var(--radius-md)'}; margin-bottom: 12px; aspect-ratio: 1/1;"></div>
      <div class="skeleton skeleton-card-title" style="margin-left: 0; width: 80%;"></div>
      <div class="skeleton skeleton-card-meta" style="margin-left: 0; width: 50%;"></div>
    </div>
  `;
}

export function renderHomeGridSkeleton() {
  return `
    <div class="home-grid-card skeleton-card-item" aria-hidden="true" style="pointer-events:none;">
      <div class="home-grid-cover-wrap">
        <div class="skeleton" style="width:100%; height:100%;"></div>
      </div>
      <div style="flex: 1; min-width: 0; padding-right: 8px; display: flex; flex-direction: column; gap: 4px;">
        <div class="skeleton skeleton-text-main" style="width: 75%; height: 14px; border-radius: 4px; margin: 0;"></div>
        <div class="skeleton skeleton-text-sub" style="width: 45%; height: 10px; border-radius: 4px; margin: 0;"></div>
      </div>
    </div>
  `;
}

export function renderHomeScrollSkeleton() {
  return `
    <div class="home-scroll-card" style="pointer-events:none;">
      <div class="scroll-cover-wrap">
        <div class="skeleton" style="width:100%; height:100%;"></div>
      </div>
      <div class="scroll-card-meta">
        <div class="skeleton skeleton-text-main" style="width: 80%; margin: 0 0 6px 0; border-radius: 4px; height: 14px;"></div>
        <div class="skeleton skeleton-text-sub" style="width: 50%; margin: 0; border-radius: 4px; height: 12px;"></div>
      </div>
    </div>
  `;
}

export function renderHomeGridCard(song, source, playlistId = '', titleOverride = '') {
  if (!song) return '';
  const cover = getOptimizedArtwork(song.coverUrl, 240);
  const displayTitle = titleOverride || song.title;
  return `
    <article class="home-grid-card" data-action="play-song" data-song-id="${escapeHTML(song.id)}" data-source="${escapeHTML(source)}" data-playlist-id="${escapeHTML(playlistId)}" type="button" aria-label="Play ${escapeHTML(displayTitle)}">
      <div class="home-grid-cover-wrap">
        <img src="${escapeHTML(cover)}" alt="${escapeHTML(displayTitle)}" loading="lazy" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
      </div>
      <span class="home-grid-title">${escapeHTML(displayTitle)}</span>
      <button class="home-grid-play-btn" type="button" aria-label="Play" tabindex="-1">
        <span class="material-symbols-rounded">play_arrow</span>
      </button>
    </article>
  `;
}

export function renderHomeScrollCard(song, index, source, playlistId = '') {
  if (!song) return '';
  const cover = getOptimizedArtwork(song.coverUrl, 320);
  return `
    <article class="home-scroll-card" data-action="play-song" data-song-id="${escapeHTML(song.id)}" data-source="${escapeHTML(source)}" data-playlist-id="${escapeHTML(playlistId)}" type="button" aria-label="Play ${escapeHTML(song.title)} by ${escapeHTML(song.artist)}">
      <div class="scroll-cover-wrap">
        <img src="${escapeHTML(cover)}" alt="${escapeHTML(song.title)}" loading="lazy" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
        <button class="scroll-play-btn" type="button" aria-label="Play" tabindex="-1">
          <span class="material-symbols-rounded">play_arrow</span>
        </button>
      </div>
      <div class="scroll-card-meta">
        <h3 class="scroll-card-title">${escapeHTML(song.title)}</h3>
        <p class="scroll-card-artist">${escapeHTML(song.artist)}</p>
      </div>
    </article>
  `;
}

export function renderSearchResults() {
  const detectedUrl = detectSupportedMusicUrl(state.searchQuery);
  if (detectedUrl) {
    const providerLabel = detectedUrl.provider === 'spotify' ? 'Spotify' : 'YouTube';
    if (state.searchUrlImporting || state.searchLoading) {
      return `
        <div class="search-url-import-card loading">
          <div class="search-url-import-head">
            <span class="material-symbols-rounded play-loading-spinner" style="color:var(--md-sys-color-primary);">progress_activity</span>
            <div>
              <h3 class="search-url-import-title">Reading ${providerLabel} link...</h3>
              <p class="search-url-import-sub">Matching tracks with YouTube Music catalog</p>
            </div>
          </div>
        </div>
        <div class="song-table">${Array(6).fill('').map(() => renderSongRowSkeleton()).join('')}</div>
      `;
    }
    if (state.searchUrlError) {
      return `
        <div class="search-url-import-card error">
          <div class="search-url-import-head">
            <span class="material-symbols-rounded" style="color:var(--danger, #ef4444);">error</span>
            <div style="flex:1;">
              <h3 class="search-url-import-title">Could not read ${providerLabel} link</h3>
              <p class="search-url-import-sub">${escapeHTML(state.searchUrlError)}</p>
            </div>
            <button class="btn btn-soft btn-sm" data-action="open-import-url-modal" data-url="${escapeHTML(state.searchQuery.trim())}" type="button">
              <span class="material-symbols-rounded">link</span> Open Importer
            </button>
          </div>
        </div>
      `;
    }
    if (state.searchUrlImport && state.searchUrlImport.songs?.length) {
      const imp = state.searchUrlImport;
      const pl = imp.playlist || {};
      const songsList = imp.songs || [];
      return `
        <div class="search-url-import-card">
          <div class="search-url-import-banner">
            <img class="search-url-import-cover" src="${escapeHTML(getOptimizedArtwork(pl.coverUrl, 240))}" alt="${escapeHTML(pl.name || 'Playlist')}" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
            <div class="search-url-import-meta">
              <span class="search-url-provider-badge">${escapeHTML(providerLabel)} ${escapeHTML(imp.kind || 'playlist')}</span>
              <h3 class="search-url-import-title">${escapeHTML(pl.name || 'Imported Playlist')}</h3>
              <p class="search-url-import-sub">${escapeHTML(pl.uploaderName || 'Pawtify')} &bull; ${songsList.length} track${songsList.length === 1 ? '' : 's'} ready</p>
            </div>
          </div>
          <div class="search-url-import-actions">
            <button class="btn btn-primary btn-sm" data-action="play-imported-search-playlist" type="button">
              <span class="material-symbols-rounded">play_arrow</span>
              <span>Play All</span>
            </button>
            <button class="btn btn-soft btn-sm" data-action="save-imported-search-playlist" type="button">
              <span class="material-symbols-rounded">playlist_add</span>
              <span>Save to Library</span>
            </button>
          </div>
        </div>
        <div class="song-table">
          ${songsList.map((s, i) => renderSongRow(s, i + 1, 'search')).join('')}
        </div>
      `;
    }
  }

  const songs = state.searchResults?.songs || [];
  const videos = state.searchResults?.videos || [];
  const artists = state.searchResults?.artists || [];
  const playlists = state.searchResults?.playlists || [];
  const albums = state.searchResults?.albums || [];
  const currentTab = state.searchTab || 'all';

  const tabsBar = `
    <div class="search-tabs-bar" role="tablist">
      <button class="search-tab-pill ${currentTab === 'all' ? 'active' : ''}" data-action="set-search-tab" data-value="all" type="button" role="tab" aria-selected="${currentTab === 'all'}">All</button>
      <button class="search-tab-pill ${currentTab === 'songs' ? 'active' : ''}" data-action="set-search-tab" data-value="songs" type="button" role="tab" aria-selected="${currentTab === 'songs'}">Songs</button>
      <button class="search-tab-pill ${currentTab === 'videos' ? 'active' : ''}" data-action="set-search-tab" data-value="videos" type="button" role="tab" aria-selected="${currentTab === 'videos'}">Videos</button>
      <button class="search-tab-pill ${currentTab === 'artists' ? 'active' : ''}" data-action="set-search-tab" data-value="artists" type="button" role="tab" aria-selected="${currentTab === 'artists'}">Artists</button>
      <button class="search-tab-pill ${currentTab === 'playlists' ? 'active' : ''}" data-action="set-search-tab" data-value="playlists" type="button" role="tab" aria-selected="${currentTab === 'playlists'}">Playlists</button>
      <button class="search-tab-pill ${currentTab === 'albums' ? 'active' : ''}" data-action="set-search-tab" data-value="albums" type="button" role="tab" aria-selected="${currentTab === 'albums'}">Albums</button>
    </div>
  `;

  if (state.searchLoading) {
    if (currentTab === 'all') {
      return `
        ${tabsBar}
        <div class="search-all-grid">
          <div class="search-top-result-col">
            <h2 class="search-section-title">Top Result</h2>
            <div class="skeleton" style="height: 220px; border-radius: var(--radius-lg); width: 100%;"></div>
          </div>
          <div class="search-top-songs-col">
            <h2 class="search-section-title">Songs</h2>
            <div class="song-table">${Array(4).fill('').map(() => renderSongRowSkeleton()).join('')}</div>
          </div>
        </div>
        <div style="margin-top: 24px;">
          <h2 class="search-section-title">Videos</h2>
          <div class="video-results-list">${Array(4).fill('').map(() => renderVideoRowSkeleton()).join('')}</div>
        </div>
      `;
    }
    if (currentTab === 'songs') {
      return `${tabsBar}<div class="song-table">${Array(8).fill('').map(() => renderSongRowSkeleton()).join('')}</div>`;
    }
    if (currentTab === 'videos') {
      return `${tabsBar}<div class="video-results-list">${Array(8).fill('').map(() => renderVideoRowSkeleton()).join('')}</div>`;
    }
    if (currentTab === 'artists') {
      return `${tabsBar}<div class="card-grid">${Array(8).fill('').map(() => renderCardSkeleton(true)).join('')}</div>`;
    }
    return `${tabsBar}<div class="card-grid">${Array(8).fill('').map(() => renderCardSkeleton(false)).join('')}</div>`;
  }

  const noResultsHTML = `
    <div class="search-empty-state">
      <div class="search-empty-icon"><span class="material-symbols-rounded">search</span></div>
      <h2 class="search-empty-title">No results found for "${escapeHTML(state.searchQuery)}"</h2>
      <p class="search-empty-sub">Please check your spelling, try fewer keywords, or tap one of these trending suggestions:</p>
      <div class="search-empty-chips">
        <button class="btn btn-soft" data-action="use-recent-search" data-query="Prateek Kuhad" type="button">Prateek Kuhad</button>
        <button class="btn btn-soft" data-action="use-recent-search" data-query="Arijit Singh" type="button">Arijit Singh</button>
        <button class="btn btn-soft" data-action="use-recent-search" data-query="Lo-Fi Chill" type="button">Lo-Fi Chill</button>
        <button class="btn btn-soft" data-action="use-recent-search" data-query="Coldplay" type="button">Coldplay</button>
      </div>
    </div>
  `;

  if (
    !songs.length &&
    !videos.length &&
    !artists.length &&
    !playlists.length &&
    !albums.length
  ) {
    return `${tabsBar}${noResultsHTML}`;
  }

  let content = '';

  if (currentTab === 'all') {
    // Determine Top Result
    const qLower = state.searchQuery.trim().toLowerCase();
    const artistExactMatch = artists.find((a) => (a.name || '').toLowerCase() === qLower);
    const topArtist = artistExactMatch || null;
    const topSong = songs[0] || null;
    const topVideo = !topSong && videos[0] ? videos[0] : null;

    let topResultHTML = '';
    if (topArtist) {
      topResultHTML = `
        <div class="search-top-card" data-action="open-artist-profile" data-artist="${escapeHTML(topArtist.name)}" role="button" tabindex="0">
          <div class="search-top-avatar-wrap">
            <img class="search-top-avatar" src="${escapeHTML(getOptimizedArtwork(topArtist.imageUrl, 280))}" alt="${escapeHTML(topArtist.name)}" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
          </div>
          <div class="search-top-meta">
            <span class="search-top-badge">Artist</span>
            <h3 class="search-top-title">${escapeHTML(topArtist.name)}</h3>
          </div>
        </div>
      `;
    } else if (topSong) {
      topResultHTML = `
        <div class="search-top-card" data-action="play-song" data-song-id="${escapeHTML(topSong.id)}" data-source="search" role="button" tabindex="0">
          <img class="search-top-cover" src="${escapeHTML(getOptimizedArtwork(topSong.coverUrl, 320))}" alt="${escapeHTML(topSong.title)}" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
          <div class="search-top-meta">
            <span class="search-top-badge">Song</span>
            <h3 class="search-top-title">${escapeHTML(topSong.title)}</h3>
            <p class="search-top-artist">${escapeHTML(topSong.artist)}</p>
          </div>
          <button class="search-top-play-btn" data-action="play-song" data-song-id="${escapeHTML(topSong.id)}" data-source="search" type="button" aria-label="Play ${escapeHTML(topSong.title)}">
            <span class="material-symbols-rounded">play_arrow</span>
          </button>
        </div>
      `;
    } else if (topVideo) {
      topResultHTML = `
        <div class="search-top-card" data-action="play-song" data-song-id="${escapeHTML(topVideo.id)}" data-source="search-videos" role="button" tabindex="0">
          <img class="search-top-cover search-top-video-cover" src="${escapeHTML(topVideo.coverUrl)}" alt="${escapeHTML(topVideo.title)}" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
          <div class="search-top-meta">
            <span class="search-top-badge">Video</span>
            <h3 class="search-top-title">${escapeHTML(topVideo.title)}</h3>
            <p class="search-top-artist">${escapeHTML(topVideo.artist)}</p>
          </div>
          <button class="search-top-play-btn" data-action="play-song" data-song-id="${escapeHTML(topVideo.id)}" data-source="search-videos" type="button" aria-label="Play ${escapeHTML(topVideo.title)}">
            <span class="material-symbols-rounded">play_arrow</span>
          </button>
        </div>
      `;
    }

    const topSongs = songs.slice(0, 4);
    const topVideos = videos.slice(0, 4);

    content = `
      <div class="search-all-grid">
        ${
          topResultHTML
            ? `
          <div class="search-top-result-col">
            <h2 class="search-section-title">Top Result</h2>
            ${topResultHTML}
          </div>
        `
            : ''
        }
        ${
          topSongs.length
            ? `
          <div class="search-top-songs-col">
            <div class="search-section-head">
              <h2 class="search-section-title">Songs</h2>
              <button class="btn-text-see-all" data-action="set-search-tab" data-value="songs" type="button">Show all</button>
            </div>
            <div class="song-table">
              ${topSongs.map((s, i) => renderSongRow(s, i + 1, 'search')).join('')}
            </div>
          </div>
        `
            : ''
        }
      </div>

      ${
        topVideos.length
          ? `
        <section class="search-section">
          <div class="search-section-head">
            <h2 class="search-section-title">Videos</h2>
            <button class="btn-text-see-all" data-action="set-search-tab" data-value="videos" type="button">Show all</button>
          </div>
          <div class="video-results-list">
            ${topVideos.map((v, i) => renderVideoRow(v, i + 1)).join('')}
          </div>
        </section>
      `
          : ''
      }

      ${
        artists.length
          ? `
        <section class="search-section">
          <div class="search-section-head">
            <h2 class="search-section-title">Artists</h2>
            <button class="btn-text-see-all" data-action="set-search-tab" data-value="artists" type="button">Show all</button>
          </div>
          <div class="card-grid">
            ${artists.slice(0, 6).map((a, i) => renderArtistSearchCard(a, i)).join('')}
          </div>
        </section>
      `
          : ''
      }

      ${
        playlists.length
          ? `
        <section class="search-section">
          <div class="search-section-head">
            <h2 class="search-section-title">Playlists</h2>
            <button class="btn-text-see-all" data-action="set-search-tab" data-value="playlists" type="button">Show all</button>
          </div>
          <div class="card-grid">
            ${playlists.slice(0, 6).map((p, i) => renderPlaylistSearchCard(p, i)).join('')}
          </div>
        </section>
      `
          : ''
      }

      ${
        albums.length
          ? `
        <section class="search-section">
          <div class="search-section-head">
            <h2 class="search-section-title">Albums</h2>
            <button class="btn-text-see-all" data-action="set-search-tab" data-value="albums" type="button">Show all</button>
          </div>
          <div class="card-grid">
            ${albums.slice(0, 6).map((alb, i) => renderAlbumSearchCard(alb, i)).join('')}
          </div>
        </section>
      `
          : ''
      }
    `;
  } else if (currentTab === 'songs') {
    content = songs.length
      ? `<div class="song-table">${songs.map((s, i) => renderSongRow(s, i + 1, 'search')).join('')}</div>`
      : `<div class="search-empty-state"><p class="search-empty-sub">No songs found for "${escapeHTML(state.searchQuery)}".</p></div>`;
  } else if (currentTab === 'videos') {
    content = videos.length
      ? `<div class="video-results-list">${videos.map((v, i) => renderVideoRow(v, i + 1)).join('')}</div>`
      : `<div class="search-empty-state"><p class="search-empty-sub">No YouTube videos found for "${escapeHTML(state.searchQuery)}".</p></div>`;
  } else if (currentTab === 'artists') {
    content = artists.length
      ? `<div class="card-grid">${artists.map((a, i) => renderArtistSearchCard(a, i)).join('')}</div>`
      : `<div class="search-empty-state"><p class="search-empty-sub">No artists found for "${escapeHTML(state.searchQuery)}".</p></div>`;
  } else if (currentTab === 'playlists') {
    content = playlists.length
      ? `<div class="card-grid">${playlists.map((p, i) => renderPlaylistSearchCard(p, i)).join('')}</div>`
      : `<div class="search-empty-state"><p class="search-empty-sub">No playlists found for "${escapeHTML(state.searchQuery)}".</p></div>`;
  } else if (currentTab === 'albums') {
    content = albums.length
      ? `<div class="card-grid">${albums.map((alb, i) => renderAlbumSearchCard(alb, i)).join('')}</div>`
      : `<div class="search-empty-state"><p class="search-empty-sub">No albums found for "${escapeHTML(state.searchQuery)}".</p></div>`;
  }

  return `${tabsBar}${content}`;
}

export function renderSearchDynamicUI() {
  const hasQuery = state.searchQuery.trim().length > 0;
  const recentQueries = (state.recentSearches || [])
    .filter((item) => item.type === 'query')
    .slice(0, 8);
  const suggestions = state.searchSuggestions || [];

  let html = '';
  if (hasQuery) {
    html += `
      <button class="clear-search search-clear-btn" data-action="clear-search-input" type="button" aria-label="Clear Search Input" title="Clear">
        <span class="material-symbols-rounded">close</span>
      </button>
    `;
  }

  if (!state.searchDropdownOpen) {
    return html;
  }

  const qLower = state.searchQuery.trim().toLowerCase();

  // Find matching recent searches
  const matchingRecent = hasQuery
    ? recentQueries.filter((r) => r.query.toLowerCase().includes(qLower) && r.query.toLowerCase() !== qLower)
    : recentQueries;

  // Filter suggestions to not duplicate matching recent
  const filteredSuggestions = suggestions.filter(
    (s) => !matchingRecent.some((r) => r.query.toLowerCase() === s.toLowerCase())
  );

  const hasAnyDropdownContent = hasQuery
    ? (matchingRecent.length > 0 || filteredSuggestions.length > 0)
    : matchingRecent.length > 0;

  if (!hasAnyDropdownContent && !hasQuery) {
    return html;
  }

  html += `
    <div class="search-suggestions-dropdown" role="listbox" id="search-suggestions-box">
      ${!hasQuery && matchingRecent.length > 0 ? `
        <div class="search-suggestions-header">
          <span>Recent Searches</span>
          <button class="btn-clear-recent-header" data-action="clear-search-history" type="button">Clear all</button>
        </div>
      ` : ''}

      ${matchingRecent.map((item) => {
        let highlighted = escapeHTML(item.query);
        if (hasQuery && item.query.toLowerCase().includes(qLower)) {
          const start = item.query.toLowerCase().indexOf(qLower);
          const before = escapeHTML(item.query.slice(0, start));
          const match = escapeHTML(item.query.slice(start, start + qLower.length));
          const after = escapeHTML(item.query.slice(start + qLower.length));
          highlighted = `${before}<strong class="search-match-text">${match}</strong>${after}`;
        }
        return `
          <div class="search-suggestion-item recent-query-item" role="option">
            <button class="recent-query-click" data-action="use-recent-search" data-query="${escapeHTML(item.query)}" type="button">
              <span class="material-symbols-rounded search-suggestion-icon" aria-hidden="true">history</span>
              <span class="search-suggestion-text">${highlighted}</span>
              <span class="search-suggestion-badge">Recent</span>
            </button>
            <button class="recent-query-remove" data-action="remove-recent-search" data-type="query" data-id="${escapeHTML(item.query)}" type="button" title="Remove search" aria-label="Remove search">
              <span class="material-symbols-rounded">close</span>
            </button>
          </div>
        `;
      }).join('')}

      ${hasQuery ? filteredSuggestions.slice(0, 7).map((s) => {
        let highlighted = escapeHTML(s);
        const sLower = s.toLowerCase();
        if (sLower.includes(qLower)) {
          const start = sLower.indexOf(qLower);
          const before = escapeHTML(s.slice(0, start));
          const match = escapeHTML(s.slice(start, start + qLower.length));
          const after = escapeHTML(s.slice(start + qLower.length));
          highlighted = `${before}<strong class="search-match-text">${match}</strong>${after}`;
        }
        return `
          <button class="search-suggestion-item" data-action="use-suggestion" data-query="${escapeHTML(s)}" type="button" role="option">
            <span class="material-symbols-rounded search-suggestion-icon" aria-hidden="true">search</span>
            <span class="search-suggestion-text">${highlighted}</span>
            <span class="search-suggestion-badge">Search</span>
          </button>
        `;
      }).join('') : ''}
    </div>
  `;

  return html;
}

export function updateSearchDynamicUIOnly() {
  const dynamicUI = document.getElementById('search-dynamic-ui');
  if (dynamicUI) {
    dynamicUI.innerHTML = renderSearchDynamicUI();
  }
}
export const updateSearchDynamicUI = updateSearchDynamicUIOnly;

export function updateSearchPageUI() {
  updateSearchDynamicUIOnly();
  const contentArea = document.getElementById('search-content-area');
  if (contentArea) {
    const hasQuery = state.searchQuery.trim().length > 0;
    contentArea.innerHTML = hasQuery ? renderSearchResults() : renderSearchCategories();
  }
}

export function renderSearchPage() {
  const hasQuery = state.searchQuery.trim().length > 0;

  return `
    <section class="page search-page-spotify">
      <!-- Top Header: Search Title -->
      <header class="search-top-header">
        <div class="search-title-wrap" style="display: flex; align-items: center; gap: 12px;">
          <h1 class="search-title-spotify">
            <span class="material-symbols-rounded header-title-icon">search</span>
            <span>Search</span>
          </h1>
        </div>
      </header>

      <!-- Prominent Pill-Shaped Search Input Bar -->
      <div class="search-pill-container" id="search-bar-wrap">
        <span class="material-symbols-rounded search-pill-icon" aria-hidden="true">search</span>
        <input
          type="text"
          id="search-input"
          class="search-pill-input"
          placeholder="Search songs or paste YouTube / Spotify URL"
          value="${escapeHTML(state.searchQuery)}"
          autocomplete="off"
          spellcheck="false"
          aria-label="Search music, artists, playlists, albums, or paste URL"
        />
        <div id="search-dynamic-ui">
          ${renderSearchDynamicUI()}
        </div>
      </div>

      <div id="search-content-area" class="search-content-wrapper">
        ${hasQuery ? renderSearchResults() : renderSearchCategories()}
      </div>
    </section>
  `;
}

export function renderLibraryPage() {
  const activeTab = state.libraryTab || 'playlists';
  let tabContent = '';
  
  if (state.isLoading) {
    tabContent = `
      <div class="library-list-container">
        ${Array(6).fill('').map(() => `
          <div class="library-item-skeleton">
            <div class="skeleton" style="width: 64px; height: 64px; border-radius: 8px; flex-shrink: 0;"></div>
            <div style="flex: 1; display: flex; flex-direction: column; gap: 8px;">
              <div class="skeleton skeleton-text-main" style="width: 65%; height: 16px; border-radius: 4px;"></div>
              <div class="skeleton skeleton-text-sub" style="width: 40%; height: 12px; border-radius: 4px;"></div>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  } else if (activeTab === 'playlists') {
    const allPlaylists = [
      ...(state.playlists || []),
      ...(state.savedPlaylists || []).filter((sp) => !(state.playlists || []).some((p) => p.id === sp.id)),
    ];

    const favCount = (state.favorites || []).length;
    const likedCover = favCount > 0 ? getOptimizedArtwork(state.favorites[0].coverUrl, 160) : '/assets/pawtify.png';

    const likedSongsRow = `
      <article class="library-list-item" data-action="navigate" data-path="/playlist/liked" role="button" tabindex="0">
        <div class="library-item-thumb-gradient">
          <span class="material-symbols-rounded" style="font-size: 1.4rem;">favorite</span>
        </div>
        <div class="library-item-info">
          <h3 class="library-item-title">Liked Songs</h3>
          <p class="library-item-sub"><span class="material-symbols-rounded pinned-icon">push_pin</span> Playlist &bull; ${favCount} song${favCount === 1 ? '' : 's'}</p>
        </div>
      </article>
    `;

    const playlistsList = allPlaylists.map((p) => {
      const rawCover = p.coverUrl || p.songs?.[0]?.coverUrl;
      const hasCover = Boolean(rawCover && rawCover !== '/assets/pawtify.png');
      const uploader = p.uploaderName || (state.playlists.some(sp => sp.id === p.id) ? 'You' : 'Pawtify');
      const count = p.songs ? p.songs.length : (p.songCount || 0);
      return `
        <article class="library-list-item" data-action="open-playlist-profile" data-playlist-id="${escapeHTML(p.id)}" role="button" tabindex="0">
          ${
            hasCover
              ? `<img class="library-item-thumb" src="${escapeHTML(getOptimizedArtwork(rawCover, 160))}" alt="${escapeHTML(p.name)}" loading="lazy" draggable="false" onerror="this.onerror=null;this.style.display='none';this.nextElementSibling.style.display='flex';" /><div class="library-item-thumb-placeholder" style="display:none;"><span class="material-symbols-rounded">queue_music</span></div>`
              : `<div class="library-item-thumb-placeholder"><span class="material-symbols-rounded">queue_music</span></div>`
          }
          <div class="library-item-info">
            <h3 class="library-item-title">${escapeHTML(p.name)}</h3>
            <p class="library-item-sub">Playlist &bull; ${escapeHTML(uploader)}${count ? ` &bull; ${count} songs` : ''}</p>
          </div>
        </article>
      `;
    }).join('');

    tabContent = `
      <div class="library-list-container">
        ${likedSongsRow}
        ${playlistsList}
        ${allPlaylists.length === 0 ? `
          <div class="empty-state" style="padding: 32px 16px;">
            <span class="material-symbols-rounded">queue_music</span>
            <h2>No playlists yet</h2>
            <p>Create a playlist to build your collection.</p>
            <button class="btn btn-primary" data-action="open-create-playlist" type="button" style="margin-top: 14px;">
              <span class="material-symbols-rounded">add</span> New Playlist
            </button>
          </div>
        ` : ''}
      </div>
    `;
  } else if (activeTab === 'liked') {
    const favorites = state.favorites || [];
    tabContent = `
      <div class="library-list-container">
        ${favorites.length ? favorites.map((song, i) => `
          <article class="library-list-item" data-action="play-song" data-song-id="${escapeHTML(song.id)}" data-source="favorites" role="button" tabindex="0">
            <img class="library-item-thumb" src="${escapeHTML(getOptimizedArtwork(song.coverUrl, 160))}" alt="${escapeHTML(song.title)}" loading="lazy" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
            <div class="library-item-info">
              <h3 class="library-item-title">${escapeHTML(song.title)}</h3>
              <p class="library-item-sub"><span class="material-symbols-rounded" style="color:var(--green); font-size:0.75rem;">favorite</span> ${escapeHTML(song.artist)}</p>
            </div>
            <button class="icon-btn small song-menu-trigger" data-action="open-track-menu" data-song-id="${escapeHTML(song.id)}" type="button" aria-label="Options">
              <span class="material-symbols-rounded">more_vert</span>
            </button>
          </article>
        `).join('') : `
          <div class="empty-state" style="padding: 48px 16px;">
            <span class="material-symbols-rounded">favorite</span>
            <h2>No liked songs</h2>
            <p>Tap the heart icon on any playing track to save it here.</p>
          </div>
        `}
      </div>
    `;
  } else if (activeTab === 'downloads') {
    tabContent = `
      <div class="library-list-container">
        ${!isAppInstalled() ? `
        <article class="library-list-item install-pwa-row" data-action="install-pwa" role="button" tabindex="0">
          <div class="library-item-thumb-gradient m3e-tonal-icon">
            <span class="material-symbols-rounded">download</span>
          </div>
          <div class="library-item-info">
            <h3 class="library-item-title">Offline Cache &amp; PWA</h3>
            <p class="library-item-sub">Fast local media caching active</p>
          </div>
          <button class="btn btn-soft btn-sm" data-action="install-pwa" type="button">
            Install
          </button>
        </article>
        ` : ''}
        <article class="library-list-item" data-action="export-library" role="button" tabindex="0">
          <div class="library-item-thumb-gradient m3e-tonal-icon">
            <span class="material-symbols-rounded">upload</span>
          </div>
          <div class="library-item-info">
            <h3 class="library-item-title">Export Library Backup</h3>
            <p class="library-item-sub">Save all playlists and history to JSON</p>
          </div>
          <button class="btn btn-soft btn-sm" data-action="export-library" type="button">
            Export
          </button>
        </article>
      </div>
    `;
  } else if (activeTab === 'albums') {
    const albumMap = new Map();
    (state.savedAlbums || []).forEach((alb) => {
      const key = (alb.name || alb.title || '').trim().toLowerCase();
      if (key && !albumMap.has(key)) {
        albumMap.set(key, {
          id: alb.id || alb.albumId,
          name: alb.name || alb.title,
          artist: alb.artist || 'Unknown Artist',
          coverUrl: getOptimizedArtwork(alb.coverUrl || alb.imageUrl, 240),
          songCount: alb.songCount || 1,
        });
      }
    });

    [...(state.favorites || []), ...(state.playlists || []).flatMap((p) => p.songs || [])].forEach((s) => {
      if (s && s.album && s.album !== 'Single' && s.album !== 'Unknown') {
        const key = s.album.trim().toLowerCase();
        if (!albumMap.has(key)) {
          albumMap.set(key, {
            name: s.album,
            artist: s.artist,
            coverUrl: getOptimizedArtwork(s.coverUrl, 240),
            songCount: 1,
          });
        }
      }
    });
    const savedAlbums = Array.from(albumMap.values());

    tabContent = `
      <div class="library-list-container">
        ${savedAlbums.length ? savedAlbums.map((album) => {
          const isRemote = album.id && !String(album.id).startsWith('album-');
          return `
            <article class="library-list-item" ${isRemote ? `data-action="open-playlist-profile" data-playlist-id="${escapeHTML(album.id)}"` : `data-action="open-artist-profile" data-artist="${escapeHTML(album.artist)}"`} role="button" tabindex="0">
              <img class="library-item-thumb" src="${escapeHTML(album.coverUrl)}" alt="${escapeHTML(album.name)}" loading="lazy" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
              <div class="library-item-info">
                <h3 class="library-item-title">${escapeHTML(album.name)}</h3>
                <p class="library-item-sub">Album &bull; ${escapeHTML(album.artist)}</p>
              </div>
            </article>
          `;
        }).join('') : `
          <div class="empty-state" style="padding: 48px 16px;">
            <span class="material-symbols-rounded">album</span>
            <h2>No saved albums</h2>
            <p>Save albums to organize your collection here.</p>
          </div>
        `}
      </div>
    `;
  } else if (activeTab === 'artists') {
    const artistMap = new Map();
    (state.followedArtists || []).forEach((fa) => {
      const name = (typeof fa === 'string' ? fa : fa.name || '').trim();
      if (name && !artistMap.has(name.toLowerCase())) {
        artistMap.set(name.toLowerCase(), {
          name,
          imageUrl: fa.imageUrl || '',
        });
      }
    });

    const rawArtists = [
      ...(state.favorites || []).map((s) => s.artist),
      ...(state.playlists || []).flatMap((p) => (p.songs || []).map((s) => s.artist)),
      ...(state.recentlyPlayed || []).map((id) => getSongById(id)?.artist),
    ].filter(Boolean);

    rawArtists.forEach((a) => {
      const key = a.trim().toLowerCase();
      if (!artistMap.has(key)) {
        artistMap.set(key, { name: a, imageUrl: '' });
      }
    });

    const uniqueArtists = Array.from(artistMap.values());

    tabContent = `
      <div class="library-list-container">
        ${uniqueArtists.length ? uniqueArtists.map((artist) => `
          <article class="library-list-item" data-action="open-artist-profile" data-artist="${escapeHTML(artist.name)}" role="button" tabindex="0">
            <div class="library-item-thumb-round">
              ${artist.imageUrl ? `
                <img src="${escapeHTML(getOptimizedArtwork(artist.imageUrl, 160))}" alt="${escapeHTML(artist.name)}" loading="lazy" onerror="this.onerror=null;this.style.display='none';this.nextElementSibling.style.display='flex';" />
                <div class="library-item-thumb-fallback" style="display:none;"><span class="material-symbols-rounded">person</span></div>
              ` : `
                <div class="library-item-thumb-fallback"><span class="material-symbols-rounded">person</span></div>
              `}
            </div>
            <div class="library-item-info">
              <h3 class="library-item-title">${escapeHTML(artist.name)}</h3>
              <p class="library-item-sub">Artist</p>
            </div>
          </article>
        `).join('') : `
          <div class="empty-state" style="padding: 48px 16px;">
            <span class="material-symbols-rounded">person</span>
            <h2>No followed artists</h2>
            <p>Follow artists to view them here.</p>
          </div>
        `}
      </div>
    `;
  }

  return `
    <section class="page library-page-spotify">
      <!-- Spotify Library Header -->
      <header class="library-header-spotify">
        <div class="library-top-bar">
          <div class="library-user-title-wrap">
            <h1 class="library-title-spotify">
              <span class="material-symbols-rounded header-title-icon">library_music</span>
              <span>Your Library</span>
            </h1>
          </div>
          <div class="library-actions">
            <button class="library-icon-btn" data-action="open-import-url-modal" type="button" aria-label="Import playlist URL" title="Import YouTube or Spotify URL">
              <span class="material-symbols-rounded">link</span>
            </button>
            <button class="library-icon-btn" data-action="navigate" data-path="/search" type="button" aria-label="Search in library" title="Search">
              <span class="material-symbols-rounded">search</span>
            </button>
            <button class="library-icon-btn" data-action="open-create-playlist" type="button" aria-label="New playlist" title="Create Playlist">
              <span class="material-symbols-rounded">add</span>
            </button>
          </div>
        </div>

        <!-- Horizontal Filter Chips Row -->
        <div class="library-filter-chips-row">
          <button class="lib-filter-chip ${activeTab === 'playlists' ? 'active' : ''}" data-action="set-library-tab" data-value="playlists" type="button">Playlists</button>
          <button class="lib-filter-chip ${activeTab === 'liked' ? 'active' : ''}" data-action="set-library-tab" data-value="liked" type="button">Liked</button>
          <button class="lib-filter-chip ${activeTab === 'albums' ? 'active' : ''}" data-action="set-library-tab" data-value="albums" type="button">Albums</button>
          <button class="lib-filter-chip ${activeTab === 'artists' ? 'active' : ''}" data-action="set-library-tab" data-value="artists" type="button">Artists</button>
          <button class="lib-filter-chip ${activeTab === 'downloads' ? 'active' : ''}" data-action="set-library-tab" data-value="downloads" type="button">Downloads</button>
        </div>

        <!-- Sort Bar: Recents -->
        <div class="library-sort-bar">
          <button class="library-sort-btn" type="button">
            <span class="material-symbols-rounded">sort</span>
            <span>Recents</span>
          </button>
          <button class="library-view-btn" type="button" aria-label="View toggle">
            <span class="material-symbols-rounded">menu</span>
          </button>
        </div>
      </header>

      ${tabContent}
    </section>
  `;
}

export function ensureRemotePlaylistLoaded(playlistId) {
  if (!playlistId || playlistId === 'history' || playlistId === 'liked' || playlistId === 'favorites') return;
  if (state.playlists.some((p) => p.id === playlistId)) return;
  if (!state.ytPlaylists) state.ytPlaylists = {};
  if (state.ytPlaylists[playlistId] && (!state.ytPlaylists[playlistId].isLoading || state.ytPlaylists[playlistId].songs?.length)) return;

  state.ytPlaylists[playlistId] = {
    id: playlistId,
    name: 'Loading playlist...',
    coverUrl: '',
    songs: [],
    isLoading: true,
    isSystem: true,
  };

  fetchPlaylistDetails(playlistId)
    .then((data) => {
      if (data && data.songs) {
        rememberSongs(data.songs);
        state.ytPlaylists[playlistId] = {
          ...state.ytPlaylists[playlistId],
          name: data.playlist.name || 'Playlist',
          coverUrl: data.playlist.coverUrl || '',
          uploaderName: data.playlist.uploaderName || '',
          isAlbum: data.playlist.isAlbum,
          songs: data.songs,
          isLoading: false,
        };
      } else {
        if (state.ytPlaylists[playlistId]) state.ytPlaylists[playlistId].isLoading = false;
      }
      if (state.route?.name === 'playlist' && state.route?.playlistId === playlistId) {
        const appMain = document.getElementById('app-main');
        if (appMain) appMain.innerHTML = renderPlaylistPage(playlistId);
      }
    })
    .catch(() => {
      if (state.ytPlaylists[playlistId]) state.ytPlaylists[playlistId].isLoading = false;
      if (state.route?.name === 'playlist' && state.route?.playlistId === playlistId) {
        const appMain = document.getElementById('app-main');
        if (appMain) appMain.innerHTML = renderPlaylistPage(playlistId);
      }
    });
}

export function renderPlaylistPage(playlistId) {
  let playlist;
  if (playlistId === 'history') {
    const historySongs = state.recentlyPlayed
      .map((id) => getSongById(id))
      .filter(Boolean);
    playlist = {
      id: 'history',
      name: 'Listening History',
      songs: historySongs,
      isSystem: true,
      coverUrl: historySongs.length ? historySongs[0].coverUrl : '',
    };
  } else if (playlistId === 'liked' || playlistId === 'favorites') {
    playlist = {
      id: 'liked',
      name: 'Liked Songs',
      songs: state.favorites || [],
      isSystem: true,
      coverUrl: state.favorites && state.favorites.length ? state.favorites[0].coverUrl : '',
    };
  } else {
    playlist = state.playlists.find((p) => p.id === playlistId);
    if (!playlist && state.savedPlaylists) {
      playlist = state.savedPlaylists.find((p) => String(p.id) === String(playlistId));
    }
    if (!playlist && state.ytPlaylists && state.ytPlaylists[playlistId]) {
      playlist = state.ytPlaylists[playlistId];
    }
  }

  if (!playlist || playlist.isLoading) {
    if (!playlist) ensureRemotePlaylistLoaded(playlistId);
    return `
      <section class="page playlist-page-spotify">
        <header class="playlist-nav-bar">
          <button class="playlist-nav-btn" data-action="go-back" type="button" aria-label="Back">
            <span class="material-symbols-rounded">arrow_back</span>
          </button>
          <div style="flex:1;"></div>
          <button class="playlist-nav-btn" type="button" aria-label="More">
            <span class="material-symbols-rounded">more_vert</span>
          </button>
        </header>
        <div class="playlist-hero-centered">
          <div class="skeleton" style="width: 220px; height: 220px; border-radius: 12px; margin: 0 auto 20px;"></div>
          <div class="skeleton skeleton-text-main" style="width: 60%; height: 28px; margin: 0 auto 12px; border-radius: 6px;"></div>
          <div class="skeleton skeleton-text-sub" style="width: 40%; height: 16px; margin: 0 auto; border-radius: 4px;"></div>
        </div>
        <div class="song-table">${Array(8).fill('').map(() => renderSongRowSkeleton()).join('')}</div>
      </section>
    `;
  }

  const coverUrl = playlist.coverUrl || (playlist.songs && playlist.songs.length > 0 ? playlist.songs[0].coverUrl : '/assets/pawtify.png');
  const songCount = playlist.songs ? playlist.songs.length : 0;
  const isPlayingThis = state.isPlaying && state.currentPlaylistId === playlist.id;
  const isCustomLocal = (state.playlists || []).some((p) => p.id === playlist.id);
  const isSystem = playlist.id === 'history' || playlist.id === 'liked' || playlist.id === 'favorites';
  const isSavedToLibrary = (state.savedPlaylists || []).some((p) => String(p.id) === String(playlist.id));

  return `
    <section class="page playlist-page-spotify">
      <!-- Spotify Top Nav: Back Arrow & 3-Dot Kebab Menu -->
      <header class="playlist-nav-bar">
        <button class="playlist-nav-btn" data-action="go-back" type="button" aria-label="Back">
          <span class="material-symbols-rounded">arrow_back</span>
        </button>
        <div class="playlist-nav-title">${escapeHTML(playlist.name)}</div>
        <button class="playlist-nav-btn" data-action="share-playlist" data-playlist-id="${escapeHTML(playlist.id)}" type="button" aria-label="More options">
          <span class="material-symbols-rounded">more_vert</span>
        </button>
      </header>

      <!-- Centered Hero: Large Rounded Artwork & Title / Meta -->
      <div class="playlist-hero-centered">
        <div class="playlist-art-large-wrap">
          <img class="playlist-art-large" src="${escapeHTML(getOptimizedArtwork(coverUrl, 560))}" alt="${escapeHTML(playlist.name)}" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
        </div>
        <h1 class="playlist-title-large">${escapeHTML(playlist.name)}</h1>
        <div class="playlist-creator-meta" style="display: flex; align-items: center; gap: 6px; justify-content: center;">
          <span class="material-symbols-rounded playlist-creator-icon" style="font-size: 1.35rem; color: var(--green, #1db954);">account_circle</span>
          <span class="playlist-creator-name">${escapeHTML(playlist.uploaderName || 'Pawtify')}</span>
        </div>
        <p class="playlist-sub-stats">
          ${playlist.isAlbum ? 'Album' : 'Playlist'} &bull; ${songCount} song${songCount === 1 ? '' : 's'}
        </p>
      </div>

      <!-- Action Row: Circular Download, Share, Shuffle + Green Circular Play FAB (#1ed760) -->
      <div class="playlist-action-bar">
        <div class="playlist-left-actions">
          ${!isSystem && !isCustomLocal ? `
            <button class="playlist-action-circle ${isSavedToLibrary ? 'active' : ''}"
                    data-action="toggle-save-playlist"
                    data-playlist-id="${escapeHTML(playlist.id)}"
                    data-playlist-name="${escapeHTML(playlist.name)}"
                    data-playlist-uploader="${escapeHTML(playlist.uploaderName || '')}"
                    data-playlist-cover="${escapeHTML(coverUrl)}"
                    type="button"
                    aria-label="${isSavedToLibrary ? 'Remove from Library' : 'Save to Library'}"
                    title="${isSavedToLibrary ? 'Saved to Library' : 'Save to Library'}">
              <span class="material-symbols-rounded ${isSavedToLibrary ? 'filled' : ''}">${isSavedToLibrary ? 'bookmark_added' : 'bookmark_add'}</span>
            </button>
          ` : ''}
          <button class="playlist-action-circle" data-action="download-playlist" data-playlist-id="${escapeHTML(playlist.id)}" type="button" aria-label="Download playlist">
            <span class="material-symbols-rounded">download</span>
          </button>
          <button class="playlist-action-circle" data-action="share-playlist" data-playlist-id="${escapeHTML(playlist.id)}" type="button" aria-label="Share playlist">
            <span class="material-symbols-rounded">share</span>
          </button>
          <button class="playlist-action-circle" data-action="shuffle-playlist" data-playlist-id="${escapeHTML(playlist.id)}" type="button" aria-label="Shuffle playlist">
            <span class="material-symbols-rounded">shuffle</span>
          </button>
        </div>

        <button class="playlist-fab-play ${isPlayingThis ? 'is-playing' : ''}" data-action="play-all-playlist" data-playlist-id="${escapeHTML(playlist.id)}" type="button" aria-label="${isPlayingThis ? 'Pause' : 'Play'}">
          <span class="material-symbols-rounded">${isPlayingThis ? 'pause' : 'play_arrow'}</span>
        </button>
      </div>

      <!-- Track List -->
      <div class="song-table playlist-song-list">
        ${songCount ? playlist.songs.map((s, i) => renderSongRow(s, i + 1, 'playlist', playlist.id)).join('') : '<div class="empty-state">This playlist is empty. Search for songs to add them.</div>'}
      </div>
    </section>
  `;
}

export function renderSongRow(song, index, source, playlistId = '') {
  if (!song) return '';
  rememberSongs([song]);
  const active = state.currentSong?.id === song.id;
  const isFav = state.favorites.some((item) => item.id === song.id);
  const cover = getOptimizedArtwork(song.coverUrl, 120);
  return `
     <div class="song-row ${active ? 'active' : ''}" data-action="play-song" data-song-id="${escapeHTML(song.id)}" data-source="${escapeHTML(source)}" data-playlist-id="${escapeHTML(playlistId)}" type="button">
       <div class="song-index">
         ${active && state.isPlaying ? '<span class="material-symbols-rounded" style="font-size:0.75rem;">volume_up</span>' : `<span>${index}</span>`}
       </div>
       <img class="song-cover-sm" src="${escapeHTML(cover)}" alt="" draggable="false" loading="lazy" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
       <div class="song-info">
         <div class="song-title">${escapeHTML(song.title)}</div>
         <div class="song-artist" data-action="open-artist-profile" data-artist="${escapeHTML(song.artist)}">${escapeHTML(song.artist)}</div>
       </div>
       <div class="song-duration">${escapeHTML(song.duration || '0:00')}</div>
       <div class="song-actions">
         <button class="song-action-btn song-menu-trigger" data-action="open-track-menu" data-song-id="${escapeHTML(song.id)}" data-playlist-id="${escapeHTML(playlistId)}" type="button" aria-label="More options for ${escapeHTML(song.title)}" title="More options">
           <span class="material-symbols-rounded">more_vert</span>
         </button>
       </div>
     </div>
   `;
}

export function renderVideoRow(video, index) {
  if (!video) return '';
  rememberSongs([video]);
  const active = state.currentSong?.id === video.id;
  const thumb = video.coverUrl || `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`;
  const metaParts = [video.artist || 'YouTube'];
  if (video.views) {
    metaParts.push(/view/i.test(video.views) ? video.views : `${video.views} views`);
  }
  if (video.published) metaParts.push(video.published);

  return `
    <div class="video-row ${active ? 'active' : ''}" data-action="play-song" data-song-id="${escapeHTML(video.id)}" data-source="search-videos" role="button" tabindex="0">
      <div class="video-thumb-wrap">
        <img class="video-thumb" src="${escapeHTML(thumb)}" alt="${escapeHTML(video.title)}" draggable="false" loading="lazy" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
        ${
          video.duration && video.duration !== '0:00'
            ? `<span class="video-duration-badge">${escapeHTML(video.duration)}</span>`
            : ''
        }
        <div class="video-thumb-overlay">
          ${
            active && state.isPlaying
              ? `<div class="animated-equalizer" aria-label="Currently playing">
                   <span class="eq-bar eq-bar-1"></span>
                   <span class="eq-bar eq-bar-2"></span>
                   <span class="eq-bar eq-bar-3"></span>
                 </div>`
              : `<span class="material-symbols-rounded">play_arrow</span>`
          }
        </div>
      </div>
      <div class="video-meta">
        <div class="video-title">${escapeHTML(video.title)}</div>
        <div class="video-sub">
          <span class="video-channel">${escapeHTML(metaParts[0])}</span>
          ${
            metaParts.length > 1
              ? `<span class="video-extra">${escapeHTML(' • ' + metaParts.slice(1).join(' • '))}</span>`
              : ''
          }
        </div>
      </div>
      <div class="song-actions">
        <button class="song-action-btn song-menu-trigger" data-action="open-track-menu" data-song-id="${escapeHTML(video.id)}" type="button" aria-label="More options for ${escapeHTML(video.title)}" title="More options">
          <span class="material-symbols-rounded">more_vert</span>
        </button>
      </div>
    </div>
  `;
}

export function renderPlaylistCard(playlist, index) {
  if (!playlist) return '';
  const rawCover =
    playlist.songs && playlist.songs.length > 0
      ? playlist.songs[0].coverUrl
      : '/assets/pawtify.png';
  const coverUrl = getOptimizedArtwork(rawCover, 320);
  const isSaved = isPlaylistSaved(playlist.id);
  const isCustomUserPlaylist = state.playlists.some((p) => p.id === playlist.id);
  return `
    <div class="card" data-action="navigate" data-path="/playlist/${escapeHTML(playlist.id)}" tabindex="0">
      <div class="card-img-wrap">
        <img src="${escapeHTML(coverUrl)}" alt="${escapeHTML(playlist.name)}" loading="lazy" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
        <button class="card-play-btn" data-action="play-all-playlist" data-playlist-id="${escapeHTML(playlist.id)}" type="button" aria-label="Play ${escapeHTML(playlist.name)}">
          <span class="material-symbols-rounded">play_arrow</span>
        </button>
        ${
          !playlist.isSystem && !isCustomUserPlaylist
            ? `
          <button class="card-bookmark-btn ${isSaved ? 'saved' : ''}" data-action="toggle-save-playlist" data-playlist-id="${escapeHTML(playlist.id)}" data-playlist-name="${escapeHTML(playlist.name)}" data-playlist-uploader="${escapeHTML(playlist.uploaderName || '')}" data-playlist-cover="${escapeHTML(rawCover)}" type="button" aria-label="${isSaved ? 'Unsave playlist' : 'Save playlist'}" title="${isSaved ? 'Unsave Playlist' : 'Save Playlist'}">
            <span class="material-symbols-rounded ${isSaved ? 'filled' : ''}">${isSaved ? 'bookmark' : 'bookmark_border'}</span>
          </button>
        `
            : ''
        }
      </div>
      <div class="card-title">${escapeHTML(playlist.name)}</div>
      <div class="card-meta">${playlist.isSystem ? 'System Playlist' : (playlist.songs ? playlist.songs.length : 0) + ' songs'}</div>
    </div>
  `;
}

export function renderPlaylistSearchCard(playlist, index) {
  if (!playlist) return '';
  const rawCover = playlist.imageUrl || '/assets/pawtify.png';
  const coverUrl = getOptimizedArtwork(rawCover, 320);
  const isSaved = isPlaylistSaved(playlist.id);
  return `
    <div class="card" data-action="open-playlist-profile" data-playlist-id="${escapeHTML(playlist.id)}" tabindex="0" role="button" aria-label="Open playlist ${escapeHTML(playlist.name)}">
      <div class="card-img-wrap">
        <img class="card-cover" src="${escapeHTML(coverUrl)}" alt="${escapeHTML(playlist.name)}" loading="lazy" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
        <button class="card-play-btn" data-action="play-all-playlist" data-playlist-id="${escapeHTML(playlist.id)}" type="button" aria-label="Play ${escapeHTML(playlist.name)}">
          <span class="material-symbols-rounded">play_arrow</span>
        </button>
        <button class="card-bookmark-btn ${isSaved ? 'saved' : ''}" data-action="toggle-save-playlist" data-playlist-id="${escapeHTML(playlist.id)}" data-playlist-name="${escapeHTML(playlist.name)}" data-playlist-uploader="${escapeHTML(playlist.uploaderName || '')}" data-playlist-cover="${escapeHTML(rawCover)}" type="button" aria-label="${isSaved ? 'Unsave playlist' : 'Save playlist'}" title="${isSaved ? 'Unsave Playlist' : 'Save Playlist'}">
          <span class="material-symbols-rounded ${isSaved ? 'filled' : ''}">${isSaved ? 'bookmark' : 'bookmark_border'}</span>
        </button>
      </div>
      <div class="card-title">${escapeHTML(playlist.name)}</div>
      <div class="card-meta">${escapeHTML(playlist.uploaderName || 'Playlist')}</div>
    </div>
  `;
}

export function renderAlbumSearchCard(album, index) {
  if (!album) return '';
  const rawCover = album.imageUrl || '/assets/pawtify.png';
  const coverUrl = getOptimizedArtwork(rawCover, 320);
  const isSaved = isAlbumSaved({ name: album.name, artist: album.artist, id: album.id });
  return `
    <div class="card" data-action="open-playlist-profile" data-playlist-id="${escapeHTML(album.id)}" tabindex="0" role="button" aria-label="Open album ${escapeHTML(album.name)}">
      <div class="card-img-wrap">
        <img class="card-cover" src="${escapeHTML(coverUrl)}" alt="${escapeHTML(album.name)}" loading="lazy" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
        <button class="card-play-btn" data-action="play-all-playlist" data-playlist-id="${escapeHTML(album.id)}" type="button" aria-label="Play ${escapeHTML(album.name)}">
          <span class="material-symbols-rounded">play_arrow</span>
        </button>
        <button class="card-bookmark-btn ${isSaved ? 'saved' : ''}" data-action="toggle-save-album" data-album-id="${escapeHTML(album.id)}" data-album-name="${escapeHTML(album.name)}" data-album-artist="${escapeHTML(album.artist || '')}" data-album-cover="${escapeHTML(rawCover)}" data-album-year="${escapeHTML(album.year || '')}" type="button" aria-label="${isSaved ? 'Unsave album' : 'Save album'}" title="${isSaved ? 'Unsave Album' : 'Save Album'}">
          <span class="material-symbols-rounded ${isSaved ? 'filled' : ''}">${isSaved ? 'bookmark' : 'bookmark_border'}</span>
        </button>
      </div>
      <div class="card-title">${escapeHTML(album.name)}</div>
      <div class="card-meta">${escapeHTML(album.artist || 'Album')}${album.year ? ` &bull; ${escapeHTML(album.year)}` : ''}</div>
    </div>
  `;
}

export function renderArtistSearchCard(artist, index) {
  if (!artist) return '';
  const rawCover = artist.imageUrl || '/assets/pawtify.png';
  const coverUrl = getOptimizedArtwork(rawCover, 320);
  const isFollowed = isArtistFollowed(artist.name);
  return `
    <div class="card card-search-artist" data-action="open-artist-profile" data-artist="${escapeHTML(artist.name)}" tabindex="0" role="button" aria-label="View artist ${escapeHTML(artist.name)}">
      <div class="card-img-wrap" style="border-radius: 50%; overflow: hidden; margin-bottom: 12px; aspect-ratio: 1/1; position: relative;">
        <img src="${escapeHTML(coverUrl)}" alt="${escapeHTML(artist.name)}" loading="lazy" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" style="object-fit: cover; width: 100%; height: 100%;" />
      </div>
      <div class="card-title" style="text-align: center;">${escapeHTML(artist.name)}</div>
      <div class="card-meta" style="text-align: center; margin-bottom: 8px;">Artist</div>
      <div style="display: flex; justify-content: center; margin-top: auto;">
        <button class="btn-card-follow ${isFollowed ? 'following' : ''}" data-action="toggle-follow-artist" data-artist="${escapeHTML(artist.name)}" data-image="${escapeHTML(rawCover)}" type="button" aria-label="${isFollowed ? 'Following' : 'Follow'} ${escapeHTML(artist.name)}">
          <span class="material-symbols-rounded">${isFollowed ? 'check' : 'add'}</span>
          <span>${isFollowed ? 'Following' : 'Follow'}</span>
        </button>
      </div>
    </div>
  `;
}

const SEARCH_CATEGORIES_M3E = [
  { name: 'Music', icon: 'music_note', tone: 'cat-emerald' },
  { name: 'Hindi', icon: 'graphic_eq', tone: 'cat-rose' },
  { name: 'Indie', icon: 'album', tone: 'cat-teal' },
  { name: 'Lo-Fi Chill', icon: 'headphones', tone: 'cat-indigo' },
  { name: 'Punjabi', icon: 'local_fire_department', tone: 'cat-amber' },
  { name: 'New Releases', icon: 'new_releases', tone: 'cat-violet' },
  { name: 'Acoustic', icon: 'piano', tone: 'cat-sage' },
  { name: 'Charts', icon: 'trending_up', tone: 'cat-coral' },
  { name: 'Late Night', icon: 'bedtime', tone: 'cat-slate' },
  { name: 'Live Events', icon: 'stadium', tone: 'cat-cyan' },
];

export function renderSearchCategories() {
  const recentQueries = (state.recentSearches || [])
    .filter((item) => item.type === 'query')
    .slice(0, 8);

  return `
    <div class="search-categories-wrapper">
      ${recentQueries.length > 0 ? `
        <div class="search-recent-section">
          <div class="search-section-head">
            <h2 class="search-section-title">Recent searches</h2>
            <button class="btn btn-soft btn-sm" data-action="clear-search-history" type="button">
              Clear
            </button>
          </div>
          <div class="recent-search-chips-wrap">
            ${recentQueries.map(item => `
              <div class="recent-search-pill">
                <button class="recent-search-text-btn" data-action="use-recent-search" data-query="${escapeHTML(item.query)}" type="button">
                  <span class="material-symbols-rounded">history</span>
                  <span>${escapeHTML(item.query)}</span>
                </button>
                <button class="recent-search-del-btn" data-action="remove-recent-search" data-type="query" data-id="${escapeHTML(item.query)}" type="button" aria-label="Remove search" title="Remove">
                  <span class="material-symbols-rounded">close</span>
                </button>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <section class="search-browse-section">
        <h2 class="search-section-title" style="margin-bottom: 14px;">Browse all</h2>
        <div class="category-grid-spotify">
          ${SEARCH_CATEGORIES_M3E.map((cat) => `
            <div class="category-card-angled ${cat.tone}" data-action="search-category" data-category="${escapeHTML(cat.name)}" tabindex="0" role="button">
              <span class="category-card-title">${escapeHTML(cat.name)}</span>
              <span class="material-symbols-rounded category-card-glyph" aria-hidden="true">${cat.icon}</span>
            </div>
          `).join('')}
        </div>
      </section>
    </div>
  `;
}

/**
 * Real-time background polling update for search categories, discover, and recommended stations
 * Seamlessly crossfades and preserves scroll position without DOM layout jumps
 */
export function refreshSearchCardsSilently() {
  const contentArea = document.getElementById('search-content-area');
  if (!contentArea || (state.searchQuery && state.searchQuery.trim().length > 0)) return;
  const prevScroll = contentArea.scrollTop;
  contentArea.style.transition = 'opacity 0.25s ease';
  contentArea.style.opacity = '0.75';
  setTimeout(() => {
    contentArea.innerHTML = renderSearchCategories();
    contentArea.scrollTop = prevScroll;
    contentArea.style.opacity = '1';
  }, 120);
}
