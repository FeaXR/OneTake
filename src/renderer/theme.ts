import type { AccentPreset, AccentSetting, ThemeSetting } from '../shared/types.ts';

/**
 * Colors the canvases draw with. They come from the CSS variables of the current theme
 * (styles.css), read again whenever the theme changes; these are the dark theme's.
 */
export const canvasColors = {
  bg: '#14161a',
  laneBg: '#1a1d22',
  rulerBg: '#1e2126',
  rulerText: '#9aa1ad',
  rulerTick: '#4a505a',
  grid: 'rgba(255,255,255,0.04)',
  wave: '#8fa3bf',
  waveCenter: 'rgba(255,255,255,0.08)',
  cut: '#ef5b5b',
  playhead: '#ffd166',
  markIn: '#4cc38a',
  border: '#353a43',
  live: '#ff4d4d',
  /** The stretch of a recording where the input is silent, flashing. */
  silent: '#e8b04a',
  notRecorded: 'rgba(0, 0, 0, 0.28)',
  /** Outline of the selected segment or cut. */
  selected: '#ffffff',
  /** Text on a segment's colored bar, and on a cut's. */
  segmentText: '#0d0f12',
  cutText: '#1a0d0d',
  overviewBg: '#121418',
  overviewWave: '#5f6f86',
  overviewShade: 'rgba(0, 0, 0, 0.35)',
  overviewFrame: 'rgba(255, 255, 255, 0.7)',
};

/** The CSS variable each canvas color is read from: `--canvas-` plus the name in kebab case. */
const cssName = (key: string) => `--canvas-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

/** Each preset accent color as used on the dark theme and on the light one (darker, to stand out on white). */
export const ACCENT_COLORS: Record<AccentPreset, { dark: string; light: string }> = {
  blue: { dark: '#4f9cf7', light: '#2a74d2' },
  teal: { dark: '#2ec4b6', light: '#128379' },
  green: { dark: '#4cc38a', light: '#208456' },
  purple: { dark: '#a27cf5', light: '#7548d4' },
  pink: { dark: '#f06292', light: '#c7356b' },
  orange: { dark: '#f2a541', light: '#af600f' },
  red: { dark: '#ef6b6b', light: '#c93c3c' },
};

/** The color an accent setting stands for in a theme; a color of the user's own is the same in both. */
export function accentColor(accent: AccentSetting, theme: 'dark' | 'light'): string {
  return accent.startsWith('#') ? accent : ACCENT_COLORS[accent as AccentPreset][theme];
}

const DARK_TEXT = '#0d0f12';

/** Relative luminance of a #rrggbb color (WCAG 2). */
function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

/** Contrast ratio of two #rrggbb colors, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** White or near-black, whichever reads better on `hex`: for buttons filled with the accent. */
export function textOn(hex: string): string {
  return contrast(hex, '#ffffff') >= contrast(hex, DARK_TEXT) ? '#ffffff' : DARK_TEXT;
}

/** `a` moved `t` (0..1) of the way to `b`. */
function mix(a: string, b: string, t: number): string {
  const part = (hex: string, i: number) => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
  return `#${[0, 1, 2].map((i) => Math.round(part(a, i) * (1 - t) + part(b, i) * t).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The accent as a text color: lightened on the dark theme or darkened on the light one just
 * enough to read (4.5:1) on `surface`, the darkest-contrast panel it sits on. Most presets
 * stay as they are; a color of the user's own is made readable too.
 */
export function accentText(accentHex: string, surface: string, theme: 'dark' | 'light'): string {
  const toward = theme === 'dark' ? '#ffffff' : '#000000';
  for (let step = 0; step <= 20; step++) {
    const color = mix(accentHex, toward, step / 20);
    if (contrast(color, surface) >= 4.5) return color;
  }
  return toward;
}

const systemLight = window.matchMedia('(prefers-color-scheme: light)');
let setting: ThemeSetting = 'system';
let accent: AccentSetting = 'blue';
const listeners: (() => void)[] = [];

/** The theme in use: the setting, or the operating system's for 'system'. */
export function currentTheme(): 'dark' | 'light' {
  return setting === 'system' ? (systemLight.matches ? 'light' : 'dark') : setting;
}

/**
 * Shows the app in `theme` with the `accentSetting` color; 'system' follows the operating
 * system, also when it changes later.
 */
export function applyTheme(theme: ThemeSetting, accentSetting: AccentSetting = accent): void {
  setting = theme;
  accent = accentSetting;
  update();
}

/** Called after the theme in use changes (to redraw what the canvases show). */
export function onThemeChange(cb: () => void): void {
  listeners.push(cb);
}

function update(): void {
  const theme = currentTheme();
  const root = document.documentElement;
  const color = accentColor(accent, theme);
  root.style.setProperty('--accent', color);
  root.style.setProperty('--on-accent', textOn(color));
  // --bg-3 of each theme (styles.css): the panel accent-colored text is hardest to read on.
  root.style.setProperty('--accent-text', accentText(color, theme === 'dark' ? '#262a31' : '#e9ecf0', theme));
  if (root.dataset.theme === theme) return;
  root.dataset.theme = theme;
  const style = getComputedStyle(root);
  for (const key of Object.keys(canvasColors) as (keyof typeof canvasColors)[]) {
    const value = style.getPropertyValue(cssName(key)).trim();
    if (value) canvasColors[key] = value;
  }
  for (const cb of listeners) cb();
}

systemLight.addEventListener('change', update);
