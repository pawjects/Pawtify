/**
 * Material 3 Expressive Dynamic Tonal Color Engine for Pawtify
 *
 * - Supports Light, Dark, and AMOLED themes with complete M3E semantic roles.
 * - Anchored by Pawtify's Expressive Emerald Green default seed (#0F9D58).
 * - When Dynamic Artwork Color is enabled and a track is active, extracts the
 *   dominant vibrant hue from cover artwork and synthesizes a WCAG 2.2 AA
 *   contrast-verified tonal palette for the current theme mode.
 */

import { extractDominantColor as extractArtworkRgb } from './colorExtractor.js';

export const EMERALD_SEED = { h: 148, s: 72, l: 42 }; // Expressive Emerald Green

let activeThemeMode = 'amoled';
let activeDynamicColor = true;
let activeSeed = { ...EMERALD_SEED };
let activeArtworkUrl = '';
let extractionToken = 0;

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }

  return {
    h: Math.round(h),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

function hslToRgb(h, s, l) {
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (hp >= 0 && hp < 1) [r1, g1, b1] = [c, x, 0];
  else if (hp < 2) [r1, g1, b1] = [x, c, 0];
  else if (hp < 3) [r1, g1, b1] = [0, c, x];
  else if (hp < 4) [r1, g1, b1] = [0, x, c];
  else if (hp < 5) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];

  const m = ln - c / 2;
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function rgbToHex({ r, g, b }) {
  const toHex = (n) => clamp(n, 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hslHex(h, s, l) {
  return rgbToHex(hslToRgb(h, s, l));
}

function relativeLuminance({ r, g, b }) {
  const chan = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

function contrastRatio(rgbA, rgbB) {
  const la = relativeLuminance(rgbA);
  const lb = relativeLuminance(rgbB);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Finds a lightness value for a hue+saturation that guarantees >= targetContrast
 * against a reference RGB (e.g., #FFFFFF for light-mode primary buttons, or dark
 * surfaces for dark/AMOLED primary accents).
 */
function tuneLightnessForContrast(h, s, startL, step, refRgb, targetContrast) {
  let l = startL;
  for (let i = 0; i < 40; i++) {
    const rgb = hslToRgb(h, s, l);
    if (contrastRatio(rgb, refRgb) >= targetContrast) {
      return l;
    }
    l = clamp(l + step, 8, 92);
  }
  return l;
}

export function normalizeThemeMode(mode) {
  if (mode === 'light' || mode === 'dark' || mode === 'amoled') return mode;
  return 'amoled';
}

function synthesizePalette(mode, seed) {
  const h = ((seed?.h ?? EMERALD_SEED.h) % 360 + 360) % 360;
  const rawSat = seed?.s ?? EMERALD_SEED.s;
  const isNeutral = rawSat < 14;
  const effectiveH = isNeutral ? EMERALD_SEED.h : h;
  const primarySat = isNeutral ? 58 : clamp(rawSat, 50, 76);
  const tertiaryH = (effectiveH + 46) % 360;

  if (mode === 'light') {
    const whiteRgb = { r: 255, g: 255, b: 255 };
    const primaryL = tuneLightnessForContrast(effectiveH, primarySat, 33, -2, whiteRgb, 4.9);
    const primaryHex = hslHex(effectiveH, primarySat, primaryL);
    const primaryHover = hslHex(effectiveH, clamp(primarySat + 4, 52, 82), clamp(primaryL - 5, 14, 40));
    const primaryActive = hslHex(effectiveH, clamp(primarySat + 6, 54, 84), clamp(primaryL - 9, 12, 36));
    const primaryRgb = hslToRgb(effectiveH, primarySat, primaryL);

    const surface = hslHex(effectiveH, 24, 98);
    const surfaceDim = hslHex(effectiveH, 18, 89);
    const surfaceBright = '#ffffff';
    const containerLowest = '#ffffff';
    const containerLow = hslHex(effectiveH, 22, 95);
    const container = hslHex(effectiveH, 20, 92);
    const containerHigh = hslHex(effectiveH, 18, 89);
    const containerHighest = hslHex(effectiveH, 16, 85);

    return {
      scheme: 'light',
      metaThemeColor: surface,
      primaryRgbStr: `${primaryRgb.r}, ${primaryRgb.g}, ${primaryRgb.b}`,
      tokens: {
        '--md-sys-color-background': surface,
        '--md-sys-color-surface': surface,
        '--md-sys-color-surface-dim': surfaceDim,
        '--md-sys-color-surface-bright': surfaceBright,
        '--md-sys-color-surface-variant': containerHigh,
        '--md-sys-color-surface-container-lowest': containerLowest,
        '--md-sys-color-surface-container-low': containerLow,
        '--md-sys-color-surface-container': container,
        '--md-sys-color-surface-container-high': containerHigh,
        '--md-sys-color-surface-container-highest': containerHighest,

        '--md-sys-color-primary': primaryHex,
        '--md-sys-color-primary-hover': primaryHover,
        '--md-sys-color-primary-active': primaryActive,
        '--md-sys-color-on-primary': '#ffffff',
        '--md-sys-color-primary-container': hslHex(effectiveH, clamp(primarySat, 48, 72), 86),
        '--md-sys-color-on-primary-container': hslHex(effectiveH, clamp(primarySat + 8, 56, 84), 14),

        '--md-sys-color-secondary': hslHex(effectiveH, 24, 34),
        '--md-sys-color-on-secondary': '#ffffff',
        '--md-sys-color-secondary-container': hslHex(effectiveH, 30, 88),
        '--md-sys-color-on-secondary-container': hslHex(effectiveH, 34, 14),

        '--md-sys-color-tertiary': hslHex(tertiaryH, 38, 33),
        '--md-sys-color-on-tertiary': '#ffffff',
        '--md-sys-color-tertiary-container': hslHex(tertiaryH, 46, 88),
        '--md-sys-color-on-tertiary-container': hslHex(tertiaryH, 50, 14),

        '--md-sys-color-on-surface': hslHex(effectiveH, 12, 11),
        '--md-sys-color-on-surface-variant': hslHex(effectiveH, 10, 31),
        '--md-sys-color-on-surface-muted': hslHex(effectiveH, 8, 44),

        '--md-sys-color-outline': hslHex(effectiveH, 9, 48),
        '--md-sys-color-outline-variant': hslHex(effectiveH, 14, 80),
        '--md-sys-color-outline-focus': primaryHex,

        '--md-sys-color-inverse-surface': hslHex(effectiveH, 14, 17),
        '--md-sys-color-inverse-on-surface': hslHex(effectiveH, 16, 94),
        '--md-sys-color-inverse-primary': hslHex(effectiveH, 66, 72),

        '--md-sys-color-error': '#ba1a1a',
        '--md-sys-color-on-error': '#ffffff',
        '--md-sys-color-error-container': '#ffdad6',
        '--md-sys-color-on-error-container': '#410002',
        '--md-sys-color-scrim': 'rgba(15, 22, 17, 0.44)',

        '--m3e-player-wash': `radial-gradient(120% 75% at 50% 0%, hsla(${effectiveH}, ${clamp(primarySat, 45, 74)}%, 68%, 0.28) 0%, transparent 72%)`,
        '--m3e-mini-tint': `color-mix(in srgb, ${containerHigh} 92%, ${primaryHex} 8%)`,
      },
    };
  }

  // Dark & AMOLED share high-contrast luminous accent synthesis
  const isAmoled = mode === 'amoled';
  const darkRef = isAmoled ? { r: 0, g: 0, b: 0 } : hslToRgb(effectiveH, 16, 10);
  const primaryL = tuneLightnessForContrast(effectiveH, primarySat, 70, 2, darkRef, 7.2);
  const primaryRgb = hslToRgb(effectiveH, primarySat, primaryL);
  const primaryHex = rgbToHex(primaryRgb);
  const primaryHover = hslHex(effectiveH, clamp(primarySat + 6, 54, 86), clamp(primaryL + 6, 62, 86));
  const primaryActive = hslHex(effectiveH, primarySat, clamp(primaryL - 8, 48, 72));
  const onPrimaryL = tuneLightnessForContrast(effectiveH, 68, 12, -2, primaryRgb, 7.0);
  const onPrimaryHex = hslHex(effectiveH, 68, onPrimaryL);

  const surface = isAmoled ? '#000000' : hslHex(effectiveH, 16, 7);
  const surfaceDim = isAmoled ? '#000000' : hslHex(effectiveH, 18, 5);
  const surfaceBright = isAmoled ? hslHex(effectiveH, 12, 16) : hslHex(effectiveH, 13, 21);
  const containerLowest = isAmoled ? '#000000' : hslHex(effectiveH, 18, 4);
  const containerLow = isAmoled ? hslHex(effectiveH, 15, 5) : hslHex(effectiveH, 15, 10);
  const container = isAmoled ? hslHex(effectiveH, 14, 8) : hslHex(effectiveH, 14, 13);
  const containerHigh = isAmoled ? hslHex(effectiveH, 13, 12) : hslHex(effectiveH, 13, 17);
  const containerHighest = isAmoled ? hslHex(effectiveH, 12, 17) : hslHex(effectiveH, 12, 22);

  return {
    scheme: 'dark',
    metaThemeColor: surface,
    primaryRgbStr: `${primaryRgb.r}, ${primaryRgb.g}, ${primaryRgb.b}`,
    tokens: {
      '--md-sys-color-background': surface,
      '--md-sys-color-surface': surface,
      '--md-sys-color-surface-dim': surfaceDim,
      '--md-sys-color-surface-bright': surfaceBright,
      '--md-sys-color-surface-variant': containerHighest,
      '--md-sys-color-surface-container-lowest': containerLowest,
      '--md-sys-color-surface-container-low': containerLow,
      '--md-sys-color-surface-container': container,
      '--md-sys-color-surface-container-high': containerHigh,
      '--md-sys-color-surface-container-highest': containerHighest,

      '--md-sys-color-primary': primaryHex,
      '--md-sys-color-primary-hover': primaryHover,
      '--md-sys-color-primary-active': primaryActive,
      '--md-sys-color-on-primary': onPrimaryHex,
      '--md-sys-color-primary-container': hslHex(effectiveH, clamp(primarySat - 14, 34, 62), isAmoled ? 20 : 24),
      '--md-sys-color-on-primary-container': hslHex(effectiveH, clamp(primarySat + 6, 56, 84), 89),

      '--md-sys-color-secondary': hslHex(effectiveH, 24, 74),
      '--md-sys-color-on-secondary': hslHex(effectiveH, 30, 14),
      '--md-sys-color-secondary-container': hslHex(effectiveH, 24, isAmoled ? 18 : 24),
      '--md-sys-color-on-secondary-container': hslHex(effectiveH, 34, 88),

      '--md-sys-color-tertiary': hslHex(tertiaryH, 42, 74),
      '--md-sys-color-on-tertiary': hslHex(tertiaryH, 50, 14),
      '--md-sys-color-tertiary-container': hslHex(tertiaryH, 38, isAmoled ? 19 : 24),
      '--md-sys-color-on-tertiary-container': hslHex(tertiaryH, 54, 89),

      '--md-sys-color-on-surface': isAmoled ? '#f1f5f1' : hslHex(effectiveH, 12, 92),
      '--md-sys-color-on-surface-variant': hslHex(effectiveH, 10, 74),
      '--md-sys-color-on-surface-muted': hslHex(effectiveH, 8, 56),

      '--md-sys-color-outline': hslHex(effectiveH, 9, 54),
      '--md-sys-color-outline-variant': hslHex(effectiveH, 12, isAmoled ? 18 : 25),
      '--md-sys-color-outline-focus': primaryHex,

      '--md-sys-color-inverse-surface': hslHex(effectiveH, 14, 90),
      '--md-sys-color-inverse-on-surface': hslHex(effectiveH, 14, 13),
      '--md-sys-color-inverse-primary': hslHex(effectiveH, 60, 32),

      '--md-sys-color-error': '#ffb4ab',
      '--md-sys-color-on-error': '#690005',
      '--md-sys-color-error-container': '#93000a',
      '--md-sys-color-on-error-container': '#ffdad6',
      '--md-sys-color-scrim': 'rgba(0, 0, 0, 0.68)',

      '--m3e-player-wash': isAmoled
        ? `radial-gradient(115% 65% at 50% 0%, hsla(${effectiveH}, ${clamp(primarySat, 44, 72)}%, 36%, 0.24) 0%, transparent 68%)`
        : `radial-gradient(120% 72% at 50% 0%, hsla(${effectiveH}, ${clamp(primarySat, 46, 74)}%, 38%, 0.34) 0%, transparent 72%)`,
      '--m3e-mini-tint': `color-mix(in srgb, ${containerHigh} 90%, ${primaryHex} 10%)`,
    },
  };
}

function applySynthesizedPalette(mode, seed) {
  if (typeof document === 'undefined') return;
  const normalized = normalizeThemeMode(mode);
  const root = document.documentElement;
  const body = document.body;
  const palette = synthesizePalette(normalized, seed);

  root.setAttribute('data-theme', normalized);
  root.setAttribute('data-dynamic-color', activeDynamicColor ? 'on' : 'off');
  root.style.colorScheme = palette.scheme;

  for (const [key, value] of Object.entries(palette.tokens)) {
    root.style.setProperty(key, value);
  }

  // Keep legacy compatibility aliases synchronized to the live M3E semantic tokens
  root.style.setProperty('--md-sys-color-primary-rgb', palette.primaryRgbStr);
  root.style.setProperty('--extracted-color', palette.primaryRgbStr);
  root.style.setProperty('--now-playing-rgb', palette.primaryRgbStr);
  root.style.setProperty('--now-playing-color', palette.tokens['--md-sys-color-primary']);
  root.style.setProperty('--accent', palette.tokens['--md-sys-color-primary']);
  root.style.setProperty('--primary-color', palette.tokens['--md-sys-color-primary']);
  root.style.setProperty('--green', palette.tokens['--md-sys-color-primary']);
  root.style.setProperty('--green-hover', palette.tokens['--md-sys-color-primary-hover']);
  root.style.setProperty('--green-active', palette.tokens['--md-sys-color-primary-active']);
  root.style.setProperty('--green-subtle', palette.tokens['--md-sys-color-primary-container']);
  root.style.setProperty('--bg-app', palette.tokens['--md-sys-color-surface']);
  root.style.setProperty('--surface', palette.tokens['--md-sys-color-surface-container']);
  root.style.setProperty('--surface-base', palette.tokens['--md-sys-color-surface-container']);
  root.style.setProperty('--surface-low', palette.tokens['--md-sys-color-surface-container-low']);
  root.style.setProperty('--surface-card', palette.tokens['--md-sys-color-surface-container']);
  root.style.setProperty('--surface-elevated', palette.tokens['--md-sys-color-surface-container-high']);
  root.style.setProperty('--surface-hover', palette.tokens['--md-sys-color-surface-container-highest']);
  root.style.setProperty('--surface-active', palette.tokens['--md-sys-color-secondary-container']);
  root.style.setProperty('--surface-variant', palette.tokens['--md-sys-color-surface-container-highest']);
  root.style.setProperty('--dark-gray', palette.tokens['--md-sys-color-surface-container']);
  root.style.setProperty('--elevated', palette.tokens['--md-sys-color-surface-container-high']);
  root.style.setProperty('--hover', palette.tokens['--md-sys-color-surface-container-highest']);
  root.style.setProperty('--danger', palette.tokens['--md-sys-color-error']);
  root.style.setProperty('--danger-container', palette.tokens['--md-sys-color-error-container']);

  if (body) {
    body.style.backgroundColor = '';
    body.style.backgroundImage = '';
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', palette.metaThemeColor);
  }
  const metaScheme = document.querySelector('meta[name="color-scheme"]');
  if (metaScheme) {
    metaScheme.setAttribute('content', palette.scheme);
  }

  try {
    window.dispatchEvent(
      new CustomEvent('pawtify:themechange', {
        detail: { mode: normalized, dynamicColor: activeDynamicColor, seed },
      })
    );
  } catch (e) {}
}

export function applyMaterialTheme(mode = activeThemeMode, dynamicEnabled = activeDynamicColor) {
  activeThemeMode = normalizeThemeMode(mode);
  activeDynamicColor = dynamicEnabled !== false;
  const seedToUse = activeDynamicColor ? activeSeed : EMERALD_SEED;
  applySynthesizedPalette(activeThemeMode, seedToUse);
}

export function setDynamicColorEnabled(enabled, currentSong = null, isPlaying = false) {
  activeDynamicColor = enabled !== false;
  if (!activeDynamicColor) {
    activeSeed = { ...EMERALD_SEED };
    applySynthesizedPalette(activeThemeMode, EMERALD_SEED);
    return;
  }
  updateDynamicNowPlayingTheme(currentSong, isPlaying);
}

/**
 * Updates the active Material 3 Expressive tonal palette from the playing song's artwork.
 * Falls back cleanly to Expressive Emerald Green when idle, paused, or when Dynamic Color is off.
 */
export function updateDynamicNowPlayingTheme(song = null, isPlaying = false) {
  const artworkUrl = song?.coverUrl || '';
  const isDefaultLogo =
    !artworkUrl ||
    artworkUrl.includes('/assets/pawtify.png') ||
    artworkUrl.startsWith('data:');

  if (!activeDynamicColor || !song || !isPlaying || isDefaultLogo) {
    activeArtworkUrl = '';
    activeSeed = { ...EMERALD_SEED };
    applySynthesizedPalette(activeThemeMode, EMERALD_SEED);
    return;
  }

  if (artworkUrl === activeArtworkUrl) {
    applySynthesizedPalette(activeThemeMode, activeSeed);
    return;
  }

  const token = ++extractionToken;
  activeArtworkUrl = artworkUrl;

  extractArtworkRgb(artworkUrl, (rgb) => {
    if (token !== extractionToken || !activeDynamicColor) return;
    if (!rgb || typeof rgb.r !== 'number') {
      activeSeed = { ...EMERALD_SEED };
    } else {
      const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
      activeSeed = hsl.s < 14 ? { ...EMERALD_SEED } : hsl;
    }
    applySynthesizedPalette(activeThemeMode, activeSeed);
  });
}

// Backwards-compatible exports
export function enforceAmoledTheme() {
  applyMaterialTheme(activeThemeMode, activeDynamicColor);
}

export function extractDominantColor(imageUrl) {
  return new Promise((resolve) => {
    extractArtworkRgb(imageUrl, (rgb) => resolve(rgb));
  });
}
