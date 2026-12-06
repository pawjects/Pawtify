import { state } from '../config/config.js';
import {
  renderHomeScrollCard,
  renderHomeScrollSkeleton,
} from './components.js';
import { escapeHTML } from '../utils/utils.js';
import { getSongById } from '../core/details.js';

export function getGreeting() {
  const hour = new Date().getHours();
  let text = 'Good evening';
  if (hour >= 5 && hour < 12) text = 'Good morning';
  else if (hour >= 12 && hour < 18) text = 'Good afternoon';

  const name = state.userName || 'Music Lover';
  return `${text}, ${name}`;
}

function getThemeIcon(mode) {
  if (mode === 'light') return 'light_mode';
  if (mode === 'dark') return 'dark_mode';
  return 'contrast';
}

function getThemeLabel(mode) {
  if (mode === 'light') return 'Light';
  if (mode === 'dark') return 'Dark';
  return 'AMOLED';
}

export function renderHomePage() {
  const greeting = getGreeting();
  const rec = Array.isArray(state.recommendedSongs)
    ? state.recommendedSongs.slice(0, 10)
    : [];
  const categories = state.feedCategories || [];
  const heavySong = state.recentlyPlayed?.[0] ? getSongById(state.recentlyPlayed[0]) : null;
  const themeMode = state.theme || 'amoled';

  const topFourCards = [
    {
      id: 'card-liked-songs',
      title: 'Liked Songs',
      subtitle: `${(state.favorites || []).length} saved`,
      icon: 'favorite',
      toneClass: 'tone-primary',
      route: '/playlist/liked',
    },
    {
      id: 'card-heavy-rotation',
      title: 'Heavy Rotation',
      subtitle: heavySong ? heavySong.title : 'Recently played',
      icon: 'history',
      toneClass: 'tone-secondary',
      route: '/playlist/history',
      songId: heavySong?.id || null,
    },
    {
      id: 'card-discover-weekly',
      title: 'Discover Mix',
      subtitle: 'Fresh picks',
      icon: 'explore',
      toneClass: 'tone-tertiary',
      action: 'search-category',
      category: 'Discover',
    },
    {
      id: 'card-top-mixes',
      title: 'Your Library',
      subtitle: `${(state.playlists || []).length} playlists`,
      icon: 'library_music',
      toneClass: 'tone-surface',
      action: 'navigate',
      path: '/library',
    },
  ];

  const compactGridHTML = topFourCards
    .map((item) => {
      return `
        <article class="home-compact-card home-square-card ${item.toneClass}"
                 ${item.route ? `data-route="${escapeHTML(item.route)}"` : ''}
                 ${item.path ? `data-action="navigate" data-path="${escapeHTML(item.path)}"` : ''}
                 ${item.action ? `data-action="${escapeHTML(item.action)}" data-category="${escapeHTML(item.category || '')}"` : ''}
                 ${item.songId ? `data-action="play-song" data-song-id="${escapeHTML(item.songId)}" data-source="home-compact"` : ''}
                 role="button"
                 tabindex="0"
                 aria-label="Open ${escapeHTML(item.title)}">
          <div class="home-compact-icon-wrap">
            <span class="material-symbols-rounded home-compact-icon">${item.icon}</span>
          </div>
          <div class="home-compact-meta">
            <span class="home-compact-title">${escapeHTML(item.title)}</span>
            <span class="home-compact-sub">${escapeHTML(item.subtitle)}</span>
          </div>
        </article>
      `;
    })
    .join('');

  let sectionsHTML = '';

  if (rec.length) {
    sectionsHTML += `
      <section class="home-section">
        <div class="home-section-head">
          <h2 class="home-section-title">Made for You</h2>
        </div>
        <div class="home-scroll">
          ${rec.map((s, i) => renderHomeScrollCard(s, i, 'recommended')).join('')}
        </div>
      </section>
    `;
  }

  categories.forEach((cat) => {
    if (cat.songs && cat.songs.length && cat.title && typeof cat.title === 'string' && !cat.title.includes('[object')) {
      sectionsHTML += `
        <section class="home-section">
          <div class="home-section-head">
            <h2 class="home-section-title">${escapeHTML(cat.title)}</h2>
          </div>
          <div class="home-scroll">
            ${cat.songs.map((s, i) => renderHomeScrollCard(s, i, cat.id)).join('')}
          </div>
        </section>
      `;
    }
  });

  if (!rec.length && !categories.length) {
    sectionsHTML += `
      <section class="home-section">
        <div class="home-section-head">
          <h2 class="home-section-title">Trending Now</h2>
        </div>
        <div class="home-scroll">
          ${Array(5).fill('').map(() => renderHomeScrollSkeleton()).join('')}
        </div>
      </section>
    `;
  }

  return `
    <section class="page home-page-spotify">
      <header class="home-top-bar">
        <div class="home-welcome-wrap">
          <button class="home-user-avatar-btn" data-route="/you" type="button" aria-label="Your Profile" title="Profile">
            <span class="material-symbols-rounded">account_circle</span>
          </button>
          <div class="home-welcome-text">
            <span class="home-greeting-kicker">Pawtify</span>
            <h1 class="home-greeting-title">${escapeHTML(greeting)}</h1>
          </div>
        </div>
        <div class="home-header-actions">
          <button class="icon-btn m3e-theme-cycle-btn" data-action="cycle-theme" type="button" aria-label="Switch theme (current: ${getThemeLabel(themeMode)})" title="Theme: ${getThemeLabel(themeMode)}">
            <span class="material-symbols-rounded">${getThemeIcon(themeMode)}</span>
          </button>
          <button class="icon-btn" data-action="open-settings" type="button" aria-label="Settings" title="Settings">
            <span class="material-symbols-rounded">settings</span>
          </button>
        </div>
      </header>

      <div class="home-compact-grid">
        ${compactGridHTML}
      </div>

      ${sectionsHTML}
    </section>
  `;
}
