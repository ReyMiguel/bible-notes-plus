// Holy Bible reader: testament → book → chapter navigation, verse actions, highlights, bookmarks,
// reading settings, search (references + words), reading history and progress.
import * as db from './database.js';
import { h, btn, clear, toast, modal, copyText, shareText, emptyState, debounce, fmtDate } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { BOOKS, bookName, chapterCount, formatRef, parseReference, TOTAL_CHAPTERS } from './bibleref.js';
import { getChapter, listReadable, translationAbbr, BibleUnavailableError, searchDownloaded, searchEsv, downloadedTranslations, resolveReadable } from './bible-downloads.js';
import { getPrefs, savePrefs, FONTS } from './prefs.js';
import { go } from './navigation.js';
import { createNote } from './notes.js';
import { verseBlockHTML } from './editor.js';

export const HL_COLORS = [
  ['yellow', 'hlYellow'], ['green', 'hlGreen'], ['blue', 'hlBlue'], ['pink', 'hlPink'], ['orange', 'hlOrange'], ['purple', 'hlPurple'],
];

/* ---------- Data helpers (also used by dashboard / bookmarks) ---------- */
export async function addHistory(b, c, trans) {
  await db.put('history', { id: `${b}.${c}`, b, c, trans, at: Date.now() });
  const all = (await db.getAll('history')).sort((x, y) => y.at - x.at);
  if (all.length > 30) await db.delMany('history', all.slice(30).map(x => x.id));
}
export async function recentChapters(limit = 10) { return (await db.getAll('history')).sort((x, y) => y.at - x.at).slice(0, limit); }
export async function isRead(b, c) { return !!(await db.get('progress', `${b}.${c}`)); }
export async function setRead(b, c, read = true) {
  if (read) await db.put('progress', { id: `${b}.${c}`, b, c, at: Date.now() });
  else await db.del('progress', `${b}.${c}`);
}
export async function progressSummary() {
  const read = await db.getAll('progress');
  const ot = read.filter(r => r.b <= 39).length, nt = read.length - ot;
  return { total: read.length, pct: read.length / TOTAL_CHAPTERS * 100, ot, nt, otTotal: 929, ntTotal: 260, set: new Set(read.map(r => r.id)) };
}
export async function toggleBookmark({ b, c, v, trans, text }, favorite = null) {
  const id = `${b}.${c}.${v}`;
  const ex = await db.get('bookmarks', id);
  if (ex && favorite === null) { await db.del('bookmarks', id); return false; }
  await db.put('bookmarks', { id, b, c, v, trans, text: (text || '').slice(0, 400), favorite: favorite ?? ex?.favorite ?? false, at: ex?.at || Date.now() });
  return true;
}

/* ---------- Reader view ---------- */
export async function renderBible(main, params) {
  const prefs = getPrefs();
  const last = prefs.lastRead || { b: 43, c: 1 };
  let b = clampBook(+params.b || last.b);
  let c = Math.min(Math.max(1, +params.c || (params.b ? 1 : last.c)), chapterCount(b));
  let trans = params.t || last.t || prefs.defaultTranslation;
  const focusVerse = +params.v || 0;
  const focusEnd = +params.ve || focusVerse;
  const translations = await listReadable();
  if (!translations.find(x => x.id === trans)) trans = 'web';
  let esvFallback = false;
  if (!params.t && trans === 'esv') {
    const r = await resolveReadable('esv');
    if (r !== 'esv') { trans = r; esvFallback = true; }
  }
  const downloaded = new Set(await downloadedTranslations());

  const selected = new Set();
  let verses = [];

  /* Controls */
  const testSel = h('select', { 'aria-label': t('testament') }, h('option', { value: 'OT' }, t('oldTestament')), h('option', { value: 'NT' }, t('newTestament')));
  const bookSel = h('select', { 'aria-label': t('book') });
  const chapSel = h('select', { 'aria-label': t('chapter') });
  const transSel = h('select', { 'aria-label': t('translation') }, translations.map(x => h('option', { value: x.id, selected: x.id === trans },
    `${x.abbr}${x.id === 'esv' ? ' · ' + t('online') : downloaded.has(x.id) ? ' · ' + t('offlineShort') : ''}`)));
  const fillBooks = () => {
    clear(bookSel);
    for (const bk of BOOKS.filter(x => x.t === testSel.value)) bookSel.append(h('option', { value: bk.id, selected: bk.id === b }, bookName(bk.id)));
  };
  const fillChapters = () => {
    clear(chapSel);
    for (let i = 1; i <= chapterCount(+bookSel.value); i++) chapSel.append(h('option', { value: i, selected: i === c }, `${t('chapter')} ${i}`));
  };
  testSel.value = BOOKS[b - 1].t; fillBooks(); fillChapters();
  const nav = (nb, nc, nt = trans) => go(`#/bible?b=${nb}&c=${nc}&t=${nt}`);
  testSel.addEventListener('change', () => { fillBooks(); const nb = +bookSel.value; nav(nb, 1); });
  bookSel.addEventListener('change', () => nav(+bookSel.value, 1));
  chapSel.addEventListener('change', () => nav(b, +chapSel.value));
  transSel.addEventListener('change', () => { savePrefs({ lastRead: { b, c, t: transSel.value } }); nav(b, c, transSel.value); });

  const prev = () => { if (c > 1) nav(b, c - 1); else if (b > 1) nav(b - 1, chapterCount(b - 1)); };
  const next = async () => { await setRead(b, c, true); if (c < chapterCount(b)) nav(b, c + 1); else if (b < 66) nav(b + 1, 1); else toast(t('endOfBible'), 'info'); };
  const prevNext = () => h('div', { class: 'chapter-nav' },
    btn(t('previousChapter'), { icon: 'left', onClick: prev, attrs: { disabled: b === 1 && c === 1 } }),
    btn(t('nextChapter'), { icon: 'right', kind: 'primary', onClick: next, attrs: { disabled: b === 66 && c === chapterCount(66) } }));

  /* Search */
  const searchInput = h('input', { type: 'search', class: 'input-lg', placeholder: t('bibleSearchPlaceholder'), 'aria-label': t('bibleSearchPlaceholder') });
  const searchResults = h('div', { class: 'search-results', 'aria-live': 'polite' });
  const doSearch = async () => {
    const q = searchInput.value.trim(); if (!q) { clear(searchResults); return; }
    const ref = parseReference(q);
    if (ref) { go(`#/bible?b=${ref.b}&c=${ref.c}&t=${trans}${ref.vs ? `&v=${ref.vs}&ve=${ref.ve}` : ''}`); return; }
    clear(searchResults).append(h('p', { class: 'muted' }, t('searching')));
    let results = [];
    try { results = await searchDownloaded(q); } catch (e) { console.error(e); }
    let esvResults = [];
    if (trans === 'esv' || !results.length) { try { esvResults = await searchEsv(q); } catch { } }
    clear(searchResults);
    const dl = await downloadedTranslations();
    searchResults.append(h('div', { class: 'row space-between wrap' }, h('h3', {}, t('searchResultsFor', { q })), btn(t('close'), { icon: 'x', small: true, onClick: () => clear(searchResults) })));
    if (!dl.length && !esvResults.length) searchResults.append(h('p', { class: 'warn-box' }, icon('info'), t('searchNeedsDownload')));
    if (!results.length && !esvResults.length) { searchResults.append(h('p', {}, t('noResults'))); return; }
    if (results.length >= 300) searchResults.append(h('p', { class: 'muted' }, t('searchLimited')));
    const ul = h('ul', { class: 'result-list' });
    for (const r of results) ul.append(h('li', {}, h('a', { href: `#/bible?b=${r.b}&c=${r.c}&t=${r.trans}&v=${r.v}` },
      h('strong', {}, `${formatRef({ b: r.b, c: r.c, vs: r.v })} (${translationAbbr(r.trans)})`), h('span', {}, ' ', highlightTerms(r.text, q)))));
    for (const r of esvResults) {
      const ref = parseReference(r.reference);
      ul.append(h('li', {}, h('a', { href: ref ? `#/bible?b=${ref.b}&c=${ref.c}&t=esv&v=${ref.vs || ''}` : '#/bible' }, h('strong', {}, `${r.reference} (ESV)`), h('span', {}, ' ', r.text))));
    }
    searchResults.append(ul);
  };

  /* Text area */
  const textEl = h('div', { class: 'bible-text', lang: trans === 'tl1905' ? 'tl' : 'en' });
  const refTitle = h('h2', { class: 'chapter-title' }, `${bookName(b)} ${c}`);
  const sourceBadge = h('span', { class: 'badge' });
  const readBtnHost = h('div', { class: 'row center gap wrap' });
  const notice = h('p', { class: 'copyright-notice' });
  const reader = h('article', { class: 'card reader', dataset: { mode: prefs.reader.mode } },
    h('header', { class: 'reader-head' }, refTitle, h('span', { class: 'row gap-sm' }, h('span', { class: 'badge badge-trans' }, translationAbbr(trans)), sourceBadge)),
    textEl, notice, readBtnHost, prevNext());

  const actionBar = h('div', { class: 'verse-actions', role: 'toolbar', 'aria-label': t('verseActions'), hidden: true });

  main.append(
    h('section', { class: 'card bible-controls' },
      h('div', { class: 'control-grid' },
        h('label', { class: 'field' }, h('span', {}, t('testament')), testSel),
        h('label', { class: 'field' }, h('span', {}, t('book')), bookSel),
        h('label', { class: 'field' }, h('span', {}, t('chapter')), chapSel),
        h('label', { class: 'field' }, h('span', {}, t('translation')), transSel)),
      h('form', { class: 'row gap search-row', onsubmit: (e) => { e.preventDefault(); doSearch(); } },
        h('div', { class: 'grow' }, searchInput), btn(t('search'), { icon: 'search', type: 'submit' })),
      h('div', { class: 'row wrap gap' },
        btn(t('textSettings'), { icon: 'type', onClick: readingSettings }),
        btn(t('recentChapters'), { icon: 'restore', onClick: recentDialog }),
        btn(t('bookmarks'), { icon: 'bookmark', onClick: () => go('#/bookmarks') }))),
    esvFallback ? h('div', { class: 'card info-banner' }, icon('info'), h('p', {}, t('esvFallbackNotice', { t: translationAbbr(trans) })),
      btn(t('addEsvKey'), { icon: 'key', small: true, onClick: () => go('#/settings?s=bible') })) : '',
    searchResults, prevNext(), reader, actionBar);

  /* Load chapter */
  const [hls, bms] = await Promise.all([db.getAll('highlights'), db.getAll('bookmarks')]);
  const hlMap = new Map(hls.filter(x => x.b === b && x.c === c).map(x => [x.v, x.color]));
  const bmMap = new Map(bms.filter(x => x.b === b && x.c === c).map(x => [x.v, x]));

  try {
    textEl.append(h('p', { class: 'muted' }, t('loading')));
    const res = await getChapter(trans, b, c);
    verses = res.verses;
    sourceBadge.textContent = { offline: t('srcOffline'), online: t('srcOnline'), 'esv-api': t('srcEsvApi'), 'esv-cache': t('srcEsvCache') }[res.source] || '';
    sourceBadge.className = `badge ${res.source === 'offline' || res.source === 'esv-cache' ? 'badge-ok' : ''}`;
    notice.textContent = res.notice || '';
    drawVerses();
    savePrefs({ lastRead: { b, c, t: esvFallback ? null : trans } });
    addHistory(b, c, trans);
    drawReadBtn();
    if (focusVerse) {
      const el = textEl.querySelector(`[data-v="${focusVerse}"]`);
      if (el) { setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150); for (let v = focusVerse; v <= focusEnd; v++) textEl.querySelector(`[data-v="${v}"]`)?.classList.add('flash'); }
    }
  } catch (e) {
    clear(textEl);
    textEl.append(unavailableHelp(e, trans, b, c));
  }

  function drawVerses() {
    clear(textEl);
    verses.forEach((text, i) => {
      const v = i + 1;
      const bm = bmMap.get(v);
      const span = h('span', {
        class: `verse ${hlMap.has(v) ? 'hl-' + hlMap.get(v) : ''} ${selected.has(v) ? 'selected' : ''}`,
        role: 'button', tabindex: 0, 'aria-pressed': selected.has(v) ? 'true' : 'false', dataset: { v },
        'aria-label': `${t('verse')} ${v}${bm ? ', ' + t('bookmarked') : ''}${hlMap.has(v) ? ', ' + t('highlighted') : ''}`,
      },
      h('sup', { class: 'vnum' }, v), bm ? h('span', { class: 'bm-mark', title: t('bookmarked') }, bm.favorite ? '★' : '🔖') : null,
      text ? text : h('em', { class: 'muted' }, t('verseNotInTranslation')), ' ');
      textEl.append(span);
    });
  }
  textEl.addEventListener('click', (e) => { const el = e.target.closest('.verse'); if (el) toggleSel(+el.dataset.v); });
  textEl.addEventListener('keydown', (e) => { const el = e.target.closest('.verse'); if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleSel(+el.dataset.v); } });

  function toggleSel(v) {
    if (selected.has(v)) selected.delete(v); else selected.add(v);
    const el = textEl.querySelector(`[data-v="${v}"]`);
    el.classList.toggle('selected', selected.has(v)); el.setAttribute('aria-pressed', selected.has(v));
    drawActions();
  }
  const selRange = () => { const vs = [...selected].sort((x, y) => x - y); return { vs, ref: { b, c, vs: vs[0], ve: vs[vs.length - 1] } }; };
  const selText = () => { const { vs } = selRange(); return vs.map(v => `${vs.length > 1 ? v + ' ' : ''}${verses[v - 1]}`).join(' '); };
  const selLabel = () => {
    const { vs } = selRange();
    const contiguous = vs.every((v, i) => !i || v === vs[i - 1] + 1);
    return contiguous ? formatRef(selRange().ref) : `${bookName(b)} ${c}:${vs.join(',')}`;
  };

  function drawActions() {
    clear(actionBar);
    if (!selected.size) { actionBar.hidden = true; document.body.classList.remove('has-verse-bar'); return; }
    actionBar.hidden = false; document.body.classList.add('has-verse-bar');
    const label = `${selLabel()} (${translationAbbr(trans)})`;
    actionBar.append(
      h('div', { class: 'va-head' }, h('strong', {}, label), btn(t('clearSelection'), { icon: 'x', small: true, kind: 'ghost', onClick: clearSel })),
      h('div', { class: 'va-buttons' },
        btn(t('highlight'), { icon: 'highlight', onClick: highlightMenu }),
        btn(t('bookmark'), { icon: 'bookmark', onClick: async () => {
          let added = 0;
          for (const v of selected) if (await toggleBookmark({ b, c, v, trans, text: verses[v - 1] })) added++;
          toast(added ? t('bookmarkAdded') : t('bookmarkRemoved'), 'success'); doneAction();
        } }),
        btn(t('favorite'), { icon: 'star', onClick: async () => {
          for (const v of selected) await toggleBookmark({ b, c, v, trans, text: verses[v - 1] }, true);
          toast(t('addedToFavorites'), 'success'); doneAction();
        } }),
        btn(t('copy'), { icon: 'copy', onClick: async () => { (await copyText(`"${selText()}" — ${label}`)) ? toast(t('copied'), 'success') : toast(t('copyFailed'), 'error'); } }),
        btn(t('share'), { icon: 'share', onClick: async () => {
          const r = await shareText(label, `"${selText()}" — ${label}`);
          if (r === 'copied') toast(t('copiedForSharing'), 'success'); else if (r === 'failed') toast(t('copyFailed'), 'error');
        } }),
        btn(t('createNote'), { icon: 'note', onClick: async () => {
          const { vs, ref } = selRange();
          const items = vs.map(v => ({ v, text: verses[v - 1] }));
          const n = await createNote({ title: label, html: verseBlockHTML({ ref, trans, items }) });
          if (n) go(`#/note/${n.id}`);
        } }),
        btn(t('askAI'), { icon: 'ai', kind: 'primary', onClick: () => go(`#/ai?passage=${encodeURIComponent(selLabel())}&mode=explain&t=${trans}`) })));
  }
  function clearSel() { selected.clear(); textEl.querySelectorAll('.verse.selected').forEach(el => { el.classList.remove('selected'); el.setAttribute('aria-pressed', 'false'); }); drawActions(); }

  // After highlight/bookmark: clear the selection so the verse colors are visible.
  function doneAction() { selected.clear(); drawActions(); refreshMarks(); }
  async function refreshMarks() {
    const [h2, b2] = await Promise.all([db.getAll('highlights'), db.getAll('bookmarks')]);
    hlMap.clear(); h2.filter(x => x.b === b && x.c === c).forEach(x => hlMap.set(x.v, x.color));
    bmMap.clear(); b2.filter(x => x.b === b && x.c === c).forEach(x => bmMap.set(x.v, x));
    drawVerses();
  }

  function highlightMenu() {
    const body = h('div', { class: 'hl-picker' });
    const m = modal({ title: t('chooseHighlight'), body });
    for (const [color, key] of HL_COLORS) body.append(h('button', { type: 'button', class: `hl-swatch hl-${color}`, onclick: async () => {
      await db.putMany('highlights', [...selected].map(v => ({ id: `${b}.${c}.${v}`, b, c, v, color, trans, at: Date.now() })));
      m.close(); toast(t('highlighted'), 'success'); doneAction();
    } }, h('span', {}, t(key))));
    body.append(h('button', { type: 'button', class: 'hl-swatch hl-none', onclick: async () => {
      await db.delMany('highlights', [...selected].map(v => `${b}.${c}.${v}`)); m.close(); toast(t('highlightRemoved'), 'success'); doneAction();
    } }, h('span', {}, t('removeHighlight'))));
  }

  async function drawReadBtn() {
    clear(readBtnHost);
    const r = await isRead(b, c);
    readBtnHost.append(btn(r ? t('markedAsRead') : t('markAsRead'), { icon: 'check', kind: r ? 'success' : '', onClick: async () => { await setRead(b, c, !r); toast(r ? t('markedUnread') : t('markedAsRead'), 'success'); drawReadBtn(); } }));
  }

  function readingSettings() {
    const rp = { ...getPrefs().reader };
    const apply = () => savePrefs({ reader: rp }).then(() => { reader.dataset.mode = rp.mode; });
    const sizeOut = h('output', {}, `${rp.size}px`);
    const font = h('select', { onchange: () => { rp.font = font.value; apply(); } }, Object.entries(FONTS).map(([k, f]) => h('option', { value: k, selected: rp.font === k }, f.label)));
    const lh = h('select', { onchange: () => { rp.lineHeight = +lh.value; apply(); } }, [1.4, 1.6, 1.8, 2, 2.3].map(v => h('option', { value: v, selected: rp.lineHeight === v }, String(v))));
    const width = h('select', { onchange: () => { rp.width = +width.value; apply(); } }, [[34, t('narrow')], [46, t('medium')], [60, t('wide')], [200, t('fullWidth')]].map(([v, l]) => h('option', { value: v, selected: rp.width === v }, l)));
    const modeBtns = h('div', { class: 'seg', role: 'group', 'aria-label': t('readingMode') }, [['theme', t('matchTheme')], ['light', t('light')], ['sepia', t('sepia')], ['dark', t('dark')]].map(([v, l]) =>
      h('button', { type: 'button', class: `seg-btn ${rp.mode === v ? 'on' : ''}`, 'aria-pressed': rp.mode === v, onclick: (e) => { rp.mode = v; modeBtns.querySelectorAll('.seg-btn').forEach(x => { x.classList.toggle('on', x === e.currentTarget); x.setAttribute('aria-pressed', x === e.currentTarget); }); apply(); } }, l)));
    modal({
      title: t('textSettings'),
      body: h('div', { class: 'form-stack' },
        h('div', { class: 'field' }, h('span', { class: 'label' }, t('textSize')), h('div', { class: 'row gap' },
          btn(t('smaller'), { icon: 'minus', onClick: () => { rp.size = Math.max(14, rp.size - 1); sizeOut.textContent = `${rp.size}px`; apply(); } }), sizeOut,
          btn(t('larger'), { icon: 'plus', onClick: () => { rp.size = Math.min(40, rp.size + 1); sizeOut.textContent = `${rp.size}px`; apply(); } }))),
        h('label', { class: 'field' }, h('span', {}, t('font')), font),
        h('label', { class: 'field' }, h('span', {}, t('lineSpacing')), lh),
        h('label', { class: 'field' }, h('span', {}, t('readingWidth')), width),
        h('div', { class: 'field' }, h('span', { class: 'label' }, t('readingMode')), modeBtns)),
      actions: [{ label: t('done'), kind: 'primary' }],
    });
  }

  async function recentDialog() {
    const list = await recentChapters(15);
    modal({
      title: t('recentChapters'),
      body: list.length ? h('ul', { class: 'link-list' }, list.map(r => h('li', {}, h('a', { href: `#/bible?b=${r.b}&c=${r.c}&t=${r.trans}` }, `${bookName(r.b)} ${r.c}`, h('span', { class: 'muted' }, ` · ${translationAbbr(r.trans)} · ${fmtDate(r.at)}`))))) : h('p', {}, t('noRecent')),
    });
  }

  const onKey = (e) => {
    if (e.target.closest('input, select, textarea, [contenteditable]') || document.querySelector('.modal')) return;
    if (e.key === 'ArrowLeft' && e.altKey) prev();
    if (e.key === 'ArrowRight' && e.altKey) next();
    if (e.key === 'Escape' && selected.size) clearSel();
  };
  document.addEventListener('keydown', onKey);
  return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('has-verse-bar'); };
}

function clampBook(b) { return Math.min(66, Math.max(1, b || 1)); }

function highlightTerms(text, q) {
  const frag = document.createDocumentFragment();
  const terms = q.split(/\s+/).filter(x => x.length > 1).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!terms.length) { frag.append(text); return frag; }
  const re = new RegExp(`(${terms.join('|')})`, 'gi');
  text.split(re).forEach((part, i) => frag.append(i % 2 ? h('mark', {}, part) : part));
  return frag;
}

function unavailableHelp(e, trans, b, c) {
  const msg = e instanceof BibleUnavailableError ? e.message : (e.message || String(e));
  const box = h('div', { class: 'unavailable-box', role: 'alert' }, icon('alert', 'big-icon'), h('h3', {}, t('chapterUnavailable')), h('p', {}, msg));
  const row = h('div', { class: 'row wrap gap center' });
  if (trans === 'esv') row.append(btn(t('addEsvKey'), { icon: 'key', kind: 'primary', onClick: () => go('#/settings?s=bible') }));
  else row.append(btn(t('goToDownloads'), { icon: 'download', kind: 'primary', onClick: () => go('#/downloads') }));
  row.append(btn(t('readInWEB'), { icon: 'book', onClick: () => go(`#/bible?b=${b}&c=${c}&t=web`) }));
  box.append(row);
  if (trans !== 'web') box.append(h('p', { class: 'muted small' }, t('webNeedsDownloadOffline')));
  return box;
}
