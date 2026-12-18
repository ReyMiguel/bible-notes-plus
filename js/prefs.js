// User preferences: loading, saving, and applying themes / typography / accessibility.
import { getSetting, setSetting } from './database.js';

export const THEMES = {
  warm:    { label: 'themeWarm',    bg: '#faf6ef', card: '#fffdf8', text: '#2b2622', muted: '#5f554b', accent: '#7a2b33', accent2: '#b98a2e', border: '#e7dccb', highlight: '#f6e3a1', scheme: 'light' },
  light:   { label: 'themeLight',   bg: '#f6f7f9', card: '#ffffff', text: '#1d2127', muted: '#4f5866', accent: '#2c5a8c', accent2: '#a7792b', border: '#dde2e8', highlight: '#fde68a', scheme: 'light' },
  dark:    { label: 'themeDark',    bg: '#15120f', card: '#211c18', text: '#f3ede3', muted: '#c2b6a6', accent: '#e6b864', accent2: '#e39aa2', border: '#3a322b', highlight: '#6b5a1f', scheme: 'dark' },
  sepia:   { label: 'themeSepia',   bg: '#f3ead6', card: '#faf3e3', text: '#3a2d1e', muted: '#5f4c37', accent: '#8a4a26', accent2: '#7c6a2d', border: '#dfcfae', highlight: '#efd58a', scheme: 'light' },
  classic: { label: 'themeClassic', bg: '#f4eedf', card: '#fbf7ec', text: '#24180f', muted: '#5a4633', accent: '#6b1b1f', accent2: '#9c7425', border: '#d9c9a5', highlight: '#f0d98c', scheme: 'light' },
};

export const FONTS = {
  atkinson: { label: 'Atkinson Hyperlegible', css: "'Atkinson Hyperlegible', system-ui, sans-serif" },
  lora: { label: 'Lora (serif)', css: "'Lora', Georgia, serif" },
  cormorant: { label: 'Cormorant Garamond', css: "'Cormorant Garamond', Georgia, serif" },
  georgia: { label: 'Georgia', css: 'Georgia, "Times New Roman", serif' },
  verdana: { label: 'Verdana', css: 'Verdana, Geneva, sans-serif' },
  system: { label: 'System default', css: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  mono: { label: 'Monospace', css: 'ui-monospace, Consolas, monospace' },
};

export const DEFAULT_PREFS = {
  lang: 'en',
  theme: 'warm',
  customColors: null,          // {bg, card, text, accent, highlight}
  savedThemes: [],             // [{name, colors}]
  uiScale: 100,                // % interface size
  uiFont: 'atkinson',
  uiFontWeight: 400,
  animations: true,
  reader: { font: 'lora', size: 21, lineHeight: 1.8, width: 46, paraSpacing: 0.6, mode: 'theme', weight: 400 },
  editor: { font: 'lora', size: 19, lineHeight: 1.7, paraSpacing: 0.8 },
  aiText: { font: 'atkinson', size: 18, lineHeight: 1.7 },
  defaultTranslation: 'esv',
  fallbackTranslation: 'web',
  defaultTestament: 'OT',
  lastRead: { b: 43, c: 1 },
  ai: {
    model: 'gemini-3.5-flash', proxyUrl: '', responseLang: 'English', defaultMode: 'qa',
    lessons: 4, depth: 'standard', audience: 'adults', tone: 'pastoral', length: 'medium',
    illustrations: true, prayer: true, questions: true, translation: 'esv',
  },
  security: { autoLockMinutes: 5, lockOnHide: false },
  notesSort: 'updated',
};

let prefs = structuredClone(DEFAULT_PREFS);

function deepMerge(base, over) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) out[k] = deepMerge(base[k], v);
    else out[k] = v;
  }
  return out;
}

export async function loadPrefs() {
  const saved = await getSetting('prefs', null);
  prefs = deepMerge(DEFAULT_PREFS, saved || {});
  return prefs;
}
export function getPrefs() { return prefs; }

export async function savePrefs(patch) {
  prefs = deepMerge(prefs, patch);
  await setSetting('prefs', prefs);
  applyPrefs();
  // Small, non-sensitive mirror so the next launch paints with the right theme immediately.
  try { localStorage.setItem('bnp-boot', JSON.stringify({ theme: prefs.theme, colors: themeColors(), scale: prefs.uiScale, lang: prefs.lang })); } catch { }
  document.dispatchEvent(new CustomEvent('prefs-changed', { detail: prefs }));
  return prefs;
}

export async function resetPrefs(section) {
  if (!section) prefs = structuredClone(DEFAULT_PREFS);
  else prefs[section] = structuredClone(DEFAULT_PREFS[section]);
  return savePrefs({});
}

export function themeColors() {
  if (prefs.theme === 'custom' && prefs.customColors) {
    const base = THEMES[prefs.customColors.base || 'warm'] || THEMES.warm;
    return { ...base, ...prefs.customColors };
  }
  return THEMES[prefs.theme] || THEMES.warm;
}

/** Relative luminance helper used to choose readable text on accent backgrounds. */
function lum(hex) {
  const m = /^#?([\da-f]{6})$/i.exec(hex || ''); if (!m) return 0.5;
  const n = parseInt(m[1], 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function applyPrefs() {
  const root = document.documentElement;
  const c = themeColors();
  const set = (k, v) => root.style.setProperty(k, v);
  set('--bg', c.bg); set('--card', c.card); set('--text', c.text); set('--muted', c.muted || c.text);
  set('--accent', c.accent); set('--accent-2', c.accent2 || c.accent); set('--border', c.border || 'rgba(127,127,127,.25)');
  set('--hl', c.highlight || '#f6e3a1');
  set('--on-accent', lum(c.accent) > 0.4 ? '#1a1410' : '#ffffff');
  root.dataset.scheme = c.scheme || (lum(c.bg) < 0.3 ? 'dark' : 'light');
  root.style.colorScheme = root.dataset.scheme;
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = c.bg;

  root.style.fontSize = `${prefs.uiScale}%`;
  set('--ui-font', (FONTS[prefs.uiFont] || FONTS.atkinson).css);
  set('--ui-weight', prefs.uiFontWeight);

  const r = prefs.reader;
  set('--reader-font', (FONTS[r.font] || FONTS.lora).css); set('--reader-size', `${r.size / 16}rem`);
  set('--reader-lh', r.lineHeight); set('--reader-width', `${r.width}rem`); set('--reader-para', `${r.paraSpacing}em`); set('--reader-weight', r.weight || 400);
  const e = prefs.editor;
  set('--editor-font', (FONTS[e.font] || FONTS.lora).css); set('--editor-size', `${e.size / 16}rem`); set('--editor-lh', e.lineHeight); set('--editor-para', `${e.paraSpacing}em`);
  const a = prefs.aiText;
  set('--ai-font', (FONTS[a.font] || FONTS.atkinson).css); set('--ai-size', `${a.size / 16}rem`); set('--ai-lh', a.lineHeight);

  root.classList.toggle('no-motion', !prefs.animations);
  root.lang = prefs.lang === 'tl' ? 'tl' : 'en';
}
