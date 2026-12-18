// Bible text provider + "Bible Downloads" center.
// - Public-domain translations (WEB, KJV, ASV, Ang Biblia 1905) are served as per-book JSON files from
//   this app's own /data/bibles folder and can be stored in IndexedDB for offline reading.
// - ESV is read live from the official ESV API (api.esv.org) with the user's own API key.
//   Crossway's terms allow at most 500 verses to be stored, so the ESV cache is capped at 500 verses.
import * as db from './database.js';
import { h, btn, clear, toast, fmtBytes, confirmDialog, fmtDate } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { bookName, BOOKS } from './bibleref.js';
import { getPrefs } from './prefs.js';
import { isNative } from './native.js';

export const ESV_COPYRIGHT = 'Scripture quotations are from the ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers. Used by permission. All rights reserved.';
const ESV_MAX_CACHED_VERSES = 500;

export const ESV = {
  id: 'esv', abbr: 'ESV', name: 'English Standard Version', lang: 'English', langCode: 'en', type: 'api',
  description: 'A modern, essentially literal English translation published by Crossway.',
  license: 'Copyright © Crossway. Read online through the official ESV API with your own free API key. Full offline download is not permitted by the license (max. 500 verses may be stored).',
  source: 'api.esv.org',
};

/** Translations that users often ask for but that this app cannot legally provide. */
export const UNAVAILABLE = [
  { id: 'niv', abbr: 'NIV', name: 'New International Version', lang: 'English', reason: 'Copyrighted by Biblica. No free public API or redistribution licence is available to this app.' },
  { id: 'nkjv', abbr: 'NKJV', name: 'New King James Version', lang: 'English', reason: 'Copyrighted by Thomas Nelson. Redistribution requires a commercial licence.' },
  { id: 'nlt', abbr: 'NLT', name: 'New Living Translation', lang: 'English', reason: 'Copyrighted by Tyndale House. Redistribution requires a licence.' },
  { id: 'nasb', abbr: 'NASB', name: 'New American Standard Bible', lang: 'English', reason: 'Copyrighted by The Lockman Foundation. Redistribution requires a licence.' },
  { id: 'mbb', abbr: 'MBBTAG', name: 'Magandang Balita Biblia', lang: 'Filipino / Tagalog', reason: 'Copyrighted by the Philippine Bible Society. Redistribution requires permission.' },
];

let catalog = null; // public-domain translations from data/bibles/index.json

export const IS_FILE = location.protocol === 'file:';
// Bible files ship inside the app folder (file://) or inside the APK, so reading them never needs internet.
const LOCAL_FILES = () => IS_FILE || isNative();

export async function loadCatalog(forceNetwork = false) {
  if (catalog && !forceNetwork) return catalog;
  // Built-in copy (js/embedded-data.js) works everywhere, including when opened from disk.
  if (!forceNetwork && window.BNP_DATA?.catalog) {
    const cached = await db.getSetting('catalogCache', null);
    catalog = cached && cached.length >= window.BNP_DATA.catalog.length ? cached : window.BNP_DATA.catalog;
    return catalog;
  }
  if (IS_FILE) throw new Error(t('errListingFileMode'));
  try {
    const res = await fetch('data/bibles/index.json', { cache: forceNetwork ? 'reload' : 'default' });
    if (!res.ok) throw new Error(res.status);
    catalog = (await res.json()).translations;
    await db.setSetting('catalogCache', catalog);
  } catch (e) {
    catalog = await db.getSetting('catalogCache', null) || window.BNP_DATA?.catalog || null;
    if (!catalog) throw new Error(t('catalogUnavailable'));
    if (forceNetwork) throw e;
  }
  return catalog;
}

/** All selectable translations: ESV first, then public-domain ones. */
export async function listReadable() {
  const cat = await loadCatalog().catch(() => []);
  return [ESV, ...cat];
}
export function translationAbbr(id) {
  if (id === 'esv') return 'ESV';
  return catalog?.find(x => x.id === id)?.abbr || id.toUpperCase();
}

/* ------------------------------------------------------------------ */
/* Text provider                                                       */
/* ------------------------------------------------------------------ */
export class BibleUnavailableError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

const memBooks = new Map(); // tiny LRU of books fetched online (not downloaded)
function remember(key, val) { memBooks.set(key, val); if (memBooks.size > 4) memBooks.delete(memBooks.keys().next().value); }

/*
 * Book files are small scripts ("BNP_BOOK(trans, b, data)") loaded with <script> tags instead of fetch(),
 * because browsers block fetch() for pages opened straight from disk (file://). This works on both.
 */
const inflight = new Map();
window.BNP_BOOK = (trans, b, data) => { const w = inflight.get(`${trans}:${b}`); if (w) w.resolve(data); };

function fetchBookFile(trans, b, signal) {
  const key = `${trans}:${b}`;
  if (inflight.has(key)) return inflight.get(key).promise;
  let entry;
  const promise = new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    const s = document.createElement('script');
    s.src = `data/bibles/${trans}/${String(b).padStart(2, '0')}.js`;
    s.async = true;
    const done = () => { inflight.delete(key); s.remove(); signal?.removeEventListener('abort', onAbort); };
    const onAbort = () => { done(); reject(new DOMException('Aborted', 'AbortError')); };
    entry = {
      resolve: (data) => {
        done();
        if (!data || data.b !== b || !Array.isArray(data.c)) reject(new Error('Invalid Bible file'));
        else resolve(data);
      },
    };
    s.onerror = () => { done(); reject(new Error(t('errBookFile'))); };
    s.onload = () => setTimeout(() => { if (inflight.get(key) === entry) { done(); reject(new Error('Invalid Bible file')); } }, 0);
    signal?.addEventListener('abort', onAbort);
    inflight.set(key, entry);
    document.head.appendChild(s);
  });
  if (entry) entry.promise = promise;
  return promise;
}

/**
 * Get one chapter. Returns { verses: string[], source, trans, notice? }.
 * Throws BibleUnavailableError with a clear, user-facing reason.
 */
export async function getChapter(trans, b, c) {
  if (trans === 'esv') return getEsvChapter(b, c);
  const stored = await db.get('bibleBooks', `${trans}:${b}`);
  if (stored) return { verses: stored.c[c - 1] || [], source: 'offline', trans };
  const key = `${trans}:${b}`;
  if (memBooks.has(key)) return { verses: memBooks.get(key).c[c - 1] || [], source: 'online', trans };
  if (!navigator.onLine && !LOCAL_FILES()) throw new BibleUnavailableError(t('errNotDownloadedOffline', { t: translationAbbr(trans) }), 'offline');
  try {
    const data = await fetchBookFile(trans, b);
    remember(key, data);
    return { verses: data.c[c - 1] || [], source: 'online', trans };
  } catch (e) {
    throw new BibleUnavailableError(t('errLoadChapter') + ' ' + e.message, 'network');
  }
}

/** Get a verse range as [{v, text}]. */
export async function getVerses(trans, { b, c, vs, ve }) {
  const ch = await getChapter(trans, b, c);
  const start = vs || 1, end = ve || vs || ch.verses.length;
  const out = [];
  for (let v = start; v <= end; v++) out.push({ v, text: ch.verses[v - 1] || '' });
  return { ...ch, items: out };
}

/** Pick a translation that can actually be read right now (for daily verse, AI grounding, etc.). */
export async function resolveReadable(preferred) {
  if (preferred === 'esv') {
    const key = await db.getSetting('esvKey', '');
    if (key && navigator.onLine) return 'esv';
    return getPrefs().fallbackTranslation || 'web';
  }
  return preferred;
}

/* ---------- ESV ---------- */
async function esvCacheTotal() {
  const all = await db.getAll('esvCache');
  return { all, total: all.reduce((s, x) => s + x.count, 0) };
}

async function getEsvChapter(b, c) {
  const cached = await db.get('esvCache', `${b}.${c}`);
  if (cached) { cached.at = Date.now(); db.put('esvCache', cached); return { verses: cached.verses, source: 'esv-cache', trans: 'esv', notice: ESV_COPYRIGHT }; }
  const key = await db.getSetting('esvKey', '');
  if (!key) throw new BibleUnavailableError(t('errEsvNoKey'), 'nokey');
  if (!navigator.onLine) throw new BibleUnavailableError(t('errEsvOffline'), 'offline');
  const q = `${BOOKS[b - 1].name} ${c}`;
  const params = new URLSearchParams({
    q, 'include-passage-references': 'false', 'include-verse-numbers': 'true', 'include-first-verse-numbers': 'true',
    'include-footnotes': 'false', 'include-footnote-body': 'false', 'include-headings': 'false', 'include-short-copyright': 'false',
    'include-copyright': 'false', 'include-selahs': 'true', 'indent-poetry': 'false', 'indent-paragraphs': '0', 'line-length': '0',
  });
  let res;
  try { res = await fetch(`https://api.esv.org/v3/passage/text/?${params}`, { headers: { Authorization: `Token ${key}` } }); }
  catch { throw new BibleUnavailableError(t('errEsvNetwork'), 'network'); }
  if (res.status === 401 || res.status === 403) throw new BibleUnavailableError(t('errEsvKeyInvalid'), 'badkey');
  if (res.status === 429) throw new BibleUnavailableError(t('errEsvRate'), 'rate');
  if (!res.ok) throw new BibleUnavailableError(`${t('errEsvNetwork')} (HTTP ${res.status})`, 'http');
  const data = await res.json();
  const text = (data.passages && data.passages[0]) || '';
  const verses = parseEsvText(text, BOOKS[b - 1].verses[c - 1]);
  if (!verses.some(Boolean)) throw new BibleUnavailableError(t('errEsvEmpty'), 'empty');
  // Respect the 500-verse storage limit: evict least-recently used chapters first.
  const count = verses.filter(Boolean).length;
  const { all, total } = await esvCacheTotal();
  let running = total;
  all.sort((x, y) => x.at - y.at);
  const evict = [];
  while (running + count > ESV_MAX_CACHED_VERSES && all.length) { const old = all.shift(); running -= old.count; evict.push(old.id); }
  if (evict.length) await db.delMany('esvCache', evict);
  if (running + count <= ESV_MAX_CACHED_VERSES) await db.put('esvCache', { id: `${b}.${c}`, b, c, verses, count, at: Date.now() });
  return { verses, source: 'esv-api', trans: 'esv', notice: ESV_COPYRIGHT };
}

/** ESV plain text looks like "[1] In the beginning... [2] The earth..." */
export function parseEsvText(text, expected = 0) {
  const verses = new Array(expected).fill('');
  const parts = text.split(/\[(\d{1,3})\]/);
  for (let i = 1; i < parts.length; i += 2) {
    const v = +parts[i];
    const body = (parts[i + 1] || '').replace(/\s+/g, ' ').replace(/\(ESV\)\s*$/, '').trim();
    if (v >= 1) verses[v - 1] = body;
  }
  return verses;
}

export async function esvCacheInfo() { const { total, all } = await esvCacheTotal(); return { total, chapters: all.length, max: ESV_MAX_CACHED_VERSES }; }
export async function clearEsvCache() { await db.clearStore('esvCache'); }

export async function testEsvKey(key) {
  const res = await fetch('https://api.esv.org/v3/passage/text/?q=John+11:35&include-passage-references=false&include-footnotes=false&include-headings=false&include-short-copyright=false', { headers: { Authorization: `Token ${key}` } });
  if (res.status === 401 || res.status === 403) throw new Error(t('errEsvKeyInvalid'));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const d = await res.json();
  return (d.passages && d.passages[0] || '').trim();
}

/* ---------- Search ---------- */
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Search words/phrases across downloaded translations. Returns [{trans,b,c,v,text}]. */
export async function searchDownloaded(query, { trans = null, testament = 'all', limit = 300 } = {}) {
  const q = fold(query.trim());
  if (q.length < 2) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  const results = [];
  await db.iterate('bibleBooks', (rec) => {
    if (trans && rec.trans !== trans) return true;
    const bk = BOOKS[rec.b - 1];
    if (testament !== 'all' && bk.t !== testament) return true;
    rec.c.forEach((ch, ci) => ch.forEach((text, vi) => {
      if (results.length >= limit) return;
      const f = fold(text);
      if (terms.every(term => f.includes(term))) results.push({ trans: rec.trans, b: rec.b, c: ci + 1, v: vi + 1, text });
    }));
    return results.length < limit;
  });
  return results;
}

export async function searchEsv(query) {
  const key = await db.getSetting('esvKey', '');
  if (!key || !navigator.onLine) return [];
  const res = await fetch(`https://api.esv.org/v3/passage/search/?q=${encodeURIComponent(query)}&page-size=20`, { headers: { Authorization: `Token ${key}` } });
  if (!res.ok) throw new Error(`ESV search HTTP ${res.status}`);
  const d = await res.json();
  return (d.results || []).map(r => ({ trans: 'esv', reference: r.reference, text: r.content }));
}

/* ------------------------------------------------------------------ */
/* Downloads                                                           */
/* ------------------------------------------------------------------ */
const active = new Map(); // trans → {controller, progress}

export async function downloadStatus(trans) {
  const rec = await db.get('translations', trans);
  const books = rec?.books || [];
  return { status: books.length >= 66 ? 'complete' : books.length ? 'partial' : 'none', books, bytes: rec?.bytes || 0, updatedAt: rec?.updatedAt };
}
export async function downloadedTranslations() {
  const all = await db.getAll('translations');
  return all.filter(r => (r.books || []).length >= 66).map(r => r.id);
}
export function isDownloading(trans) { return active.has(trans); }
export function cancelDownload(trans) { const a = active.get(trans); if (a) a.controller.abort(); }

/**
 * Download (or resume) a translation book-by-book into IndexedDB.
 * onProgress({done,total,bytes}). Already stored books are skipped → natural resume.
 */
export async function downloadTranslation(trans, onProgress = () => { }) {
  if (active.has(trans)) return;
  if (!navigator.onLine && !LOCAL_FILES()) throw new Error(t('errOfflineDownload'));
  const controller = new AbortController();
  active.set(trans, { controller });
  const rec = (await db.get('translations', trans)) || { id: trans, books: [], bytes: 0 };
  const have = new Set(rec.books);
  const todo = BOOKS.map(b => b.id).filter(id => !have.has(id));
  let done = have.size;
  onProgress({ done, total: 66, bytes: rec.bytes });
  try {
    const queue = [...todo];
    const worker = async () => {
      while (queue.length) {
        const b = queue.shift();
        const data = await fetchBookFile(trans, b, controller.signal);
        await db.put('bibleBooks', { id: `${trans}:${b}`, trans, b, c: data.c });
        rec.books = [...new Set([...rec.books, b])].sort((x, y) => x - y);
        rec.bytes += JSON.stringify(data.c).length;
        rec.updatedAt = Date.now();
        await db.put('translations', rec);
        done++;
        onProgress({ done, total: 66, bytes: rec.bytes });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return true;
  } finally {
    active.delete(trans);
  }
}

export async function deleteTranslation(trans) {
  const keys = BOOKS.map(b => `${trans}:${b.id}`);
  await db.delMany('bibleBooks', keys);
  await db.del('translations', trans);
}

/* ------------------------------------------------------------------ */
/* Downloads view                                                      */
/* ------------------------------------------------------------------ */
export async function renderDownloads(root) {
  clear(root);
  const list = h('div', { class: 'stack' });
  const search = h('input', { type: 'search', class: 'input-lg', placeholder: t('searchTranslations'), 'aria-label': t('searchTranslations') });
  const offlineNote = h('p', { class: 'muted' }, t('downloadsIntro'));
  root.append(
    h('section', { class: 'card intro-card' }, offlineNote,
      h('div', { class: 'row wrap gap' }, search,
        btn(t('checkForUpdates'), { icon: 'refresh', onClick: async () => {
          try { await loadCatalog(true); toast(t('listingUpdated'), 'success'); draw(); }
          catch { toast(t('errListingUpdate'), 'error'); }
        } }))),
    list);
  search.addEventListener('input', () => draw());

  async function draw() {
    let cat = [];
    try { cat = await loadCatalog(); } catch (e) { list.replaceChildren(h('p', { class: 'error-text' }, e.message)); return; }
    const q = search.value.trim().toLowerCase();
    const match = (x) => !q || [x.name, x.abbr, x.lang, x.description].join(' ').toLowerCase().includes(q);
    clear(list);
    list.append(h('h2', { class: 'section-title' }, t('downloadableTranslations')));
    for (const tr of cat.filter(match)) list.append(await downloadCard(tr));
    if (match(ESV)) { list.append(h('h2', { class: 'section-title' }, t('apiTranslations'))); list.append(await esvCard()); }
    const un = UNAVAILABLE.filter(match);
    if (un.length) {
      list.append(h('h2', { class: 'section-title' }, t('unavailableTranslations')));
      for (const u of un) list.append(h('article', { class: 'card tr-card unavailable' },
        h('div', { class: 'tr-head' }, h('h3', {}, `${u.name} (${u.abbr})`), h('span', { class: 'badge badge-muted' }, t('notAvailable'))),
        h('p', { class: 'muted' }, u.lang), h('p', {}, h('strong', {}, t('why') + ' '), u.reason)));
    }
  }

  async function downloadCard(tr) {
    const st = await downloadStatus(tr.id);
    const bar = h('progress', { max: 66, value: st.books.length, 'aria-label': t('downloadProgress') });
    const label = h('span', { class: 'progress-label' }, `${st.books.length}/66 ${t('books')}`);
    const actions = h('div', { class: 'row wrap gap' });
    const badge = h('span', { class: `badge ${st.status === 'complete' ? 'badge-ok' : st.status === 'partial' ? 'badge-warn' : ''}` },
      st.status === 'complete' ? t('availableOffline') : st.status === 'partial' ? t('partiallyDownloaded') : t('notDownloaded'));
    const card = h('article', { class: 'card tr-card' },
      h('div', { class: 'tr-head' }, h('h3', {}, `${tr.name} (${tr.abbr})`), badge),
      h('dl', { class: 'meta-list' },
        h('dt', {}, t('language')), h('dd', {}, tr.lang),
        h('dt', {}, t('size')), h('dd', {}, fmtBytes(tr.sizeBytes)),
        h('dt', {}, t('license')), h('dd', {}, tr.license),
        h('dt', {}, t('type')), h('dd', {}, t('downloadableFree')),
        st.updatedAt ? [h('dt', {}, t('lastUpdated')), h('dd', {}, fmtDate(st.updatedAt))] : null),
      h('p', {}, tr.description),
      h('div', { class: 'progress-row' }, bar, label),
      actions);
    const paint = async () => {
      const s = await downloadStatus(tr.id);
      clear(actions);
      if (isDownloading(tr.id)) {
        actions.append(btn(t('cancel'), { icon: 'x', onClick: () => cancelDownload(tr.id) }));
      } else if (s.status !== 'complete') {
        actions.append(btn(s.status === 'partial' ? t('resumeDownload') : t('download'), { icon: 'download', kind: 'primary', onClick: start }));
      }
      if (s.books.length && !isDownloading(tr.id)) actions.append(btn(t('delete'), { icon: 'trash', kind: 'danger-ghost', onClick: async () => {
        if (!(await confirmDialog(t('confirmDeleteTranslation', { t: tr.abbr }), { danger: true, okLabel: t('delete') }))) return;
        await deleteTranslation(tr.id); toast(t('translationDeleted', { t: tr.abbr }), 'success'); draw();
      } }));
      if (s.status === 'complete') actions.append(btn(t('readNow'), { icon: 'book', onClick: () => { location.hash = `#/bible?t=${tr.id}`; } }));
    };
    const start = async () => {
      if (!navigator.onLine && !LOCAL_FILES()) { toast(t('errOfflineDownload'), 'error'); return; }
      const p = downloadTranslation(tr.id, ({ done }) => { bar.value = done; label.textContent = `${done}/66 ${t('books')}`; });
      paint();
      try { await p; toast(t('downloadComplete', { t: tr.abbr }), 'success'); }
      catch (e) {
        if (e.name === 'AbortError') toast(t('downloadCancelled'), 'info');
        else toast(t('downloadFailed') + ' ' + e.message, 'error');
      }
      draw();
    };
    paint();
    return card;
  }

  async function esvCard() {
    const key = await db.getSetting('esvKey', '');
    const info = await esvCacheInfo();
    return h('article', { class: 'card tr-card' },
      h('div', { class: 'tr-head' }, h('h3', {}, `${ESV.name} (ESV)`), h('span', { class: `badge ${key ? 'badge-ok' : 'badge-warn'}` }, key ? t('apiKeySet') : t('apiKeyNeeded'))),
      h('dl', { class: 'meta-list' },
        h('dt', {}, t('language')), h('dd', {}, 'English'),
        h('dt', {}, t('type')), h('dd', {}, t('onlineOnlyApi')),
        h('dt', {}, t('license')), h('dd', {}, ESV.license),
        h('dt', {}, t('offlineCache')), h('dd', {}, t('esvCacheUsage', { n: info.total, max: info.max }))),
      h('p', {}, ESV.description),
      h('p', { class: 'muted small' }, ESV_COPYRIGHT),
      h('div', { class: 'row wrap gap' },
        btn(key ? t('changeEsvKey') : t('addEsvKey'), { icon: 'key', kind: key ? '' : 'primary', onClick: () => { location.hash = '#/settings?s=bible'; } }),
        info.total ? btn(t('clearEsvCache'), { icon: 'trash', onClick: async () => { await clearEsvCache(); toast(t('cleared'), 'success'); draw(); } }) : null,
        key ? btn(t('readNow'), { icon: 'book', onClick: () => { location.hash = '#/bible?t=esv'; } }) : null));
  }

  draw();
}
