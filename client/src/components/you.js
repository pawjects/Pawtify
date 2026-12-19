import { state } from '../config/config.js';
import {
  escapeHTML,
  isAppInstalled,
} from '../utils/utils.js';
import { EQ_PRESETS, getCurrentEQPreset } from '../services/audioEngine.js';

function getThemeLabel(mode) {
  if (mode === 'light') return 'Light';
  if (mode === 'dark') return 'Dark';
  return 'AMOLED';
}

/**
 * Material 3 Expressive You / Personal Profile & Hub Page
 */
export function renderYouPage() {
  const playlistsCount =
    (state.playlists ? state.playlists.length : 0) +
    (state.savedPlaylists ? state.savedPlaylists.length : 0);
  const favoritesCount = state.favorites ? state.favorites.length : 0;
  const historyCount = state.recentlyPlayed ? state.recentlyPlayed.length : 0;
  const themeMode = state.theme || 'amoled';

  const utilityItems = `
    ${!isAppInstalled() ? `
    <article class="library-list-item install-pwa-row" data-action="install-pwa" role="button" tabindex="0">
      <div class="library-item-thumb-gradient m3e-tonal-icon">
        <span class="material-symbols-rounded">download</span>
      </div>
      <div class="library-item-info">
        <h3 class="library-item-title">Offline Cache &amp; PWA</h3>
        <p class="library-item-sub">Native app installation and cached resources</p>
      </div>
      <button class="btn btn-soft btn-sm" data-action="install-pwa" type="button">
        Install
      </button>
    </article>
    ` : ''}
    <article class="library-list-item" data-action="open-settings" role="button" tabindex="0">
      <div class="library-item-thumb-gradient m3e-tonal-icon">
        <span class="material-symbols-rounded">tune</span>
      </div>
      <div class="library-item-info">
        <h3 class="library-item-title">Settings &amp; Appearance</h3>
        <p class="library-item-sub">${getThemeLabel(themeMode)} theme, dynamic artwork color &amp; audio</p>
      </div>
      <button class="icon-btn small" data-action="open-settings" type="button" aria-label="Open Settings">
        <span class="material-symbols-rounded">chevron_right</span>
      </button>
    </article>
    <article class="library-list-item" data-action="export-library" role="button" tabindex="0">
      <div class="library-item-thumb-gradient m3e-tonal-icon">
        <span class="material-symbols-rounded">upload</span>
      </div>
      <div class="library-item-info">
        <h3 class="library-item-title">Export Library Backup</h3>
        <p class="library-item-sub">Save all playlists and history to JSON file</p>
      </div>
      <button class="btn btn-soft btn-sm" data-action="export-library" type="button">
        Export
      </button>
    </article>
    <article class="library-list-item" data-action="import-library" role="button" tabindex="0">
      <div class="library-item-thumb-gradient m3e-tonal-icon">
        <span class="material-symbols-rounded">download</span>
      </div>
      <div class="library-item-info">
        <h3 class="library-item-title">Import Library Backup</h3>
        <p class="library-item-sub">Restore playlists and history from JSON</p>
      </div>
      <button class="btn btn-soft btn-sm" data-action="import-library" type="button">
        Import
      </button>
    </article>
  `;

  return `
    <section class="page you-page-spotify">
      <header class="you-profile-section">
        <div class="you-profile-card">
          <div class="you-profile-top-row">
            <button class="you-avatar-btn" data-action="edit-user-name" type="button" aria-label="Profile Avatar" title="Edit Profile Name">
              <div class="you-avatar-circle">
                <span class="material-symbols-rounded you-avatar-icon">person</span>
                <span class="you-avatar-badge-edit"><span class="material-symbols-rounded">edit</span></span>
              </div>
            </button>
            <div class="you-profile-info">
              <span class="you-profile-kicker">Listener Profile</span>
              <div class="you-profile-name-row">
                <h1 class="you-profile-name">${escapeHTML(state.userName || 'Music Lover')}</h1>
                <span class="you-badge-member">
                  <span class="material-symbols-rounded">workspace_premium</span>
                  <span>Pawtify</span>
                </span>
              </div>
            </div>
            <div class="you-profile-actions">
              <button class="icon-btn" data-action="open-settings" type="button" aria-label="Settings" title="Settings">
                <span class="material-symbols-rounded">settings</span>
              </button>
            </div>
          </div>

          <div class="you-stats-grid you-stats-grid-3x1">
            <div class="you-stat-card" data-action="navigate" data-path="/playlist/liked" role="button" tabindex="0">
              <span class="you-stat-num">${favoritesCount}</span>
              <span class="you-stat-label">Liked Songs</span>
            </div>
            <div class="you-stat-card" data-action="navigate" data-path="/library" role="button" tabindex="0">
              <span class="you-stat-num">${playlistsCount}</span>
              <span class="you-stat-label">Playlists</span>
            </div>
            <div class="you-stat-card" data-action="navigate" data-path="/playlist/history" role="button" tabindex="0">
              <span class="you-stat-num">${historyCount}</span>
              <span class="you-stat-label">History</span>
            </div>
          </div>
        </div>
      </header>

      <div class="library-list-container you-utility-list">
        ${utilityItems}
      </div>

      <footer class="you-footer-credits">
        <span>Made with</span>
        <span class="material-symbols-rounded you-credits-heart">favorite</span>
        <span>for music lovers &bull; <a href="https://github.com/pawjects/Pawtify" target="_blank" rel="noopener noreferrer">Pawtify</a></span>
      </footer>
    </section>
  `;
}

/**
 * Material 3 Expressive Settings Sections
 * Supports Light, Dark, and AMOLED themes + Dynamic Artwork Color toggle.
 */
export function renderSettingsSections() {
  const historyCount = state.recentlyPlayed?.length || 0;
  const quality = state.audioQuality || 'high';
  const themeMode = state.theme || 'amoled';
  const dynamicColor = state.dynamicColor !== false;

  return `
    <div class="settings-flat-container">
      <!-- 1. Appearance & Material 3 Expressive Theming -->
      <div class="settings-flat-header">
        <span class="material-symbols-rounded">palette</span> Appearance &amp; Dynamic Color
      </div>
      <div class="settings-flat-group">
        <div class="settings-flat-row settings-row-stack">
          <div class="settings-flat-info">
            <div class="settings-flat-label">Theme Mode</div>
            <div class="settings-flat-desc">Switch between crisp Light, elevated Dark, and true-black AMOLED</div>
          </div>
          <div class="m3e-segmented-group" role="radiogroup" aria-label="Theme mode">
            <button class="m3e-segment-btn ${themeMode === 'light' ? 'active' : ''}" data-action="set-theme" data-theme="light" type="button" role="radio" aria-checked="${themeMode === 'light'}">
              <span class="material-symbols-rounded">light_mode</span>
              <span>Light</span>
            </button>
            <button class="m3e-segment-btn ${themeMode === 'dark' ? 'active' : ''}" data-action="set-theme" data-theme="dark" type="button" role="radio" aria-checked="${themeMode === 'dark'}">
              <span class="material-symbols-rounded">dark_mode</span>
              <span>Dark</span>
            </button>
            <button class="m3e-segment-btn ${themeMode === 'amoled' ? 'active' : ''}" data-action="set-theme" data-theme="amoled" type="button" role="radio" aria-checked="${themeMode === 'amoled'}">
              <span class="material-symbols-rounded">contrast</span>
              <span>AMOLED</span>
            </button>
          </div>
        </div>

        <div class="settings-flat-row">
          <div class="settings-flat-info">
            <div class="settings-flat-label">Dynamic Artwork Color</div>
            <div class="settings-flat-desc">Adapt accents from playing cover art (Expressive Emerald default)</div>
          </div>
          <button class="md3-switch ${dynamicColor ? 'active' : ''}" data-action="toggle-dynamic-color" type="button" role="switch" aria-checked="${dynamicColor ? 'true' : 'false'}" aria-label="Toggle Dynamic Artwork Color">
            <span class="md3-switch-thumb"></span>
          </button>
        </div>
      </div>

      <!-- 2. Playback & Engine -->
      <div class="settings-flat-header">
        <span class="material-symbols-rounded">play_arrow</span> Playback
      </div>
      <div class="settings-flat-group">
        <div class="settings-flat-row">
          <div class="settings-flat-info">
            <div class="settings-flat-label">Continuous Streaming (Autoplay)</div>
            <div class="settings-flat-desc">Keep playing similar tracks when your queue ends</div>
          </div>
          <button class="md3-switch ${state.autoplay !== false ? 'active' : ''}" data-action="toggle-autoplay" type="button" role="switch" aria-checked="${state.autoplay !== false ? 'true' : 'false'}" aria-label="Toggle Continuous Autoplay">
            <span class="md3-switch-thumb"></span>
          </button>
        </div>

        <div class="settings-flat-row">
          <div class="settings-flat-info">
            <div class="settings-flat-label">Shuffle Playback</div>
            <div class="settings-flat-desc">Randomize the order of queued tracks</div>
          </div>
          <button class="md3-switch ${state.shuffleMode ? 'active' : ''}" data-action="toggle-shuffle" type="button" role="switch" aria-checked="${state.shuffleMode ? 'true' : 'false'}" aria-label="Toggle Shuffle">
            <span class="md3-switch-thumb"></span>
          </button>
        </div>

        <div class="settings-flat-row">
          <div class="settings-flat-info">
            <div class="settings-flat-label">Gapless Preloading</div>
            <div class="settings-flat-desc">Buffer upcoming audio tracks early for seamless transitions</div>
          </div>
          <button class="md3-switch ${state.gaplessPreload !== false ? 'active' : ''}" data-action="toggle-gapless" type="button" role="switch" aria-checked="${state.gaplessPreload !== false ? 'true' : 'false'}" aria-label="Toggle Gapless Preloading">
            <span class="md3-switch-thumb"></span>
          </button>
        </div>

        <div class="settings-flat-row">
          <div class="settings-flat-info">
            <div class="settings-flat-label">5-Band Equalizer</div>
            <div class="settings-flat-desc">Active profile: ${escapeHTML(EQ_PRESETS[getCurrentEQPreset()]?.label || 'Custom')}</div>
          </div>
          <button class="btn btn-soft btn-sm" data-action="open-equalizer" type="button">
            <span class="material-symbols-rounded">equalizer</span> Configure
          </button>
        </div>

        <div class="settings-flat-row settings-row-stack">
          <div class="settings-flat-info">
            <div class="settings-flat-label">Audio Quality</div>
            <div class="settings-flat-desc">Target bitrate for audio streams</div>
          </div>
          <div class="m3e-segmented-group" role="radiogroup" aria-label="Audio quality">
            <button class="m3e-segment-btn ${quality === 'normal' ? 'active' : ''}" data-action="set-audio-quality" data-quality="normal" type="button" role="radio" aria-checked="${quality === 'normal'}">128k</button>
            <button class="m3e-segment-btn ${quality === 'high' ? 'active' : ''}" data-action="set-audio-quality" data-quality="high" type="button" role="radio" aria-checked="${quality === 'high'}">160k Opus</button>
            <button class="m3e-segment-btn ${quality === 'very-high' ? 'active' : ''}" data-action="set-audio-quality" data-quality="very-high" type="button" role="radio" aria-checked="${quality === 'very-high'}">256k</button>
          </div>
        </div>
      </div>

      <!-- 3. Storage & Offline -->
      <div class="settings-flat-header">
        <span class="material-symbols-rounded">database</span> Storage &amp; Offline
      </div>
      <div class="settings-flat-group">
        ${!isAppInstalled() ? `
        <div class="settings-flat-row install-pwa-row">
          <div class="settings-flat-info">
            <div class="settings-flat-label">PWA Progressive App</div>
            <div class="settings-flat-desc">Install to home screen for offline playback</div>
          </div>
          <button class="btn btn-soft btn-sm" data-action="install-pwa" type="button">
            <span class="material-symbols-rounded">download</span> Install
          </button>
        </div>
        ` : ''}

        <div class="settings-flat-row">
          <div class="settings-flat-info">
            <div class="settings-flat-label">Import from YouTube / Spotify</div>
            <div class="settings-flat-desc">Paste a public playlist, album, or track URL</div>
          </div>
          <button class="btn btn-soft btn-sm" data-action="open-import-url-modal" type="button">
            <span class="material-symbols-rounded">link</span> Import URL
          </button>
        </div>

        <div class="settings-flat-row">
          <div class="settings-flat-info">
            <div class="settings-flat-label">Clear Cached Data</div>
            <div class="settings-flat-desc">Flush temporary image/audio cache (preserves playlists)</div>
          </div>
          <button class="btn btn-soft btn-sm btn-danger-text" data-action="clear-cache" type="button">
            <span class="material-symbols-rounded">delete</span> Clear
          </button>
        </div>

        <div class="settings-flat-row settings-row-stack">
          <div class="settings-flat-info">
            <div class="settings-flat-label">Library Backup</div>
            <div class="settings-flat-desc">Import saved playlists or export a JSON backup of your library</div>
          </div>
          <div class="settings-btn-row settings-library-actions">
            <button class="btn btn-soft btn-sm" data-action="import-library" type="button">
              <span class="material-symbols-rounded">download</span>
              <span>Import Library</span>
            </button>
            <button class="btn btn-soft btn-sm" data-action="export-library" type="button">
              <span class="material-symbols-rounded">upload</span>
              <span>Export Library</span>
            </button>
          </div>
        </div>
      </div>

      <!-- 4. Privacy & About -->
      <div class="settings-flat-header">
        <span class="material-symbols-rounded">security</span> Privacy &amp; About
      </div>
      <div class="settings-flat-group">
        <div class="settings-flat-row">
          <div class="settings-flat-info">
            <div class="settings-flat-label">Listening History</div>
            <div class="settings-flat-desc">${historyCount} tracks recorded locally</div>
          </div>
          <button class="btn btn-soft btn-sm btn-danger-text" data-action="clear-history" type="button" ${historyCount === 0 ? 'disabled' : ''}>
            <span class="material-symbols-rounded">history</span> Wipe
          </button>
        </div>

        <div class="settings-flat-row">
          <div class="settings-flat-info">
            <div class="settings-flat-label">Pawtify Web Player</div>
            <div class="settings-flat-desc">Material 3 Expressive &bull; 100% Client-Side &bull; Zero Telemetry</div>
          </div>
          <a href="https://github.com/pawjects/Pawtify" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">
            <span class="material-symbols-rounded">code</span> GitHub
          </a>
        </div>
      </div>
    </div>
  `;
}

/**
 * Settings Page View
 */
export function renderSettingsPage() {
  return `
    <section class="page settings-page">
      <div class="settings-header-sticky">
        <button class="settings-back-btn" data-action="go-back" data-fallback="/you" type="button" aria-label="Back" title="Back">
          <span class="material-symbols-rounded">arrow_back</span>
        </button>
        <div>
          <h1 class="settings-page-title">Settings</h1>
          <p class="settings-page-sub">Appearance, dynamic color, and playback controls</p>
        </div>
      </div>
      ${renderSettingsSections()}
    </section>
  `;
}
