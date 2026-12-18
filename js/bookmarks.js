// Bookmarks, favorite verses, highlights and recently opened chapters.
import * as db from './database.js';
import { h, btn, clear, toast, emptyState, fmtDate } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { formatRef, bookName } from './bibleref.js';
import { translationAbbr, loadCatalog } from './bible-downloads.js';
import { recentChapters, HL_COLORS } from './bible.js';

export async function favoriteVerses(limit = 50) {
  return (await db.getAll('bookmarks')).filter(b => b.favorite).sort((a, b) => b.at - a.at).slice(0, limit);
}

export async function renderBookmarks(main, params) {
  await loadCatalog().catch(() => { });
  const tabs = [['favorites', t('favoriteVerses'), 'star'], ['bookmarks', t('bookmarks'), 'bookmark'], ['highlights', t('highlights'), 'highlight'], ['recent', t('recentChapters'), 'restore']];
  let tab = params.tab || 'favorites';
  const tabBar = h('div', { class: 'tabs', role: 'tablist' });
  const panel = h('div', { class: 'stack', role: 'tabpanel' });
  main.append(tabBar, panel);

  const drawTabs = () => {
    clear(tabBar);
    for (const [id, label, ic] of tabs) tabBar.append(h('button', { type: 'button', role: 'tab', class: `tab ${tab === id ? 'on' : ''}`, 'aria-selected': tab === id, onclick: () => { tab = id; drawTabs(); draw(); } }, icon(ic), h('span', {}, label)));
  };

  const verseLink = (x) => `#/bible?b=${x.b}&c=${x.c}&v=${x.v}&t=${x.trans || 'web'}`;

  async function draw() {
    clear(panel);
    if (tab === 'favorites' || tab === 'bookmarks') {
      let list = (await db.getAll('bookmarks')).sort((a, b) => b.at - a.at);
      if (tab === 'favorites') list = list.filter(x => x.favorite);
      if (!list.length) { panel.append(emptyState(tab === 'favorites' ? 'star' : 'bookmark', t(tab === 'favorites' ? 'noFavorites' : 'noBookmarks'), t('bookmarksHelp'))); return; }
      for (const x of list) panel.append(h('article', { class: 'card verse-card' },
        h('a', { href: verseLink(x), class: 'verse-card-main' }, h('h3', {}, `${formatRef({ b: x.b, c: x.c, vs: x.v })} (${translationAbbr(x.trans || 'web')})`), h('p', {}, x.text || '')),
        h('div', { class: 'row wrap gap-sm' },
          btn(x.favorite ? t('removeFromFavorites') : t('addToFavorites'), { icon: 'star', small: true, onClick: async () => { x.favorite = !x.favorite; await db.put('bookmarks', x); draw(); } }),
          btn(t('removeBookmark'), { icon: 'trash', small: true, kind: 'danger-ghost', onClick: async () => { await db.del('bookmarks', x.id); toast(t('bookmarkRemoved'), 'success'); draw(); } }),
          h('span', { class: 'muted small' }, fmtDate(x.at, { dateStyle: 'medium' })))));
    } else if (tab === 'highlights') {
      const list = (await db.getAll('highlights')).sort((a, b) => b.at - a.at);
      if (!list.length) { panel.append(emptyState('highlight', t('noHighlights'), t('highlightsHelp'))); return; }
      const names = Object.fromEntries(HL_COLORS.map(([c, k]) => [c, t(k)]));
      for (const x of list) panel.append(h('div', { class: `card row space-between wrap gap hl-row` },
        h('a', { href: verseLink(x) }, h('span', { class: `hl-dot hl-${x.color}`, 'aria-hidden': 'true' }), h('strong', {}, formatRef({ b: x.b, c: x.c, vs: x.v })), h('span', { class: 'muted' }, ` · ${names[x.color] || x.color}`)),
        btn(t('removeHighlight'), { icon: 'trash', small: true, kind: 'danger-ghost', onClick: async () => { await db.del('highlights', x.id); draw(); } })));
    } else {
      const list = await recentChapters(30);
      if (!list.length) { panel.append(emptyState('restore', t('noRecent'), '')); return; }
      panel.append(h('ul', { class: 'link-list card' }, list.map(r => h('li', {}, h('a', { href: `#/bible?b=${r.b}&c=${r.c}&t=${r.trans}` }, icon('book'), `${bookName(r.b)} ${r.c}`, h('span', { class: 'muted' }, ` · ${translationAbbr(r.trans)} · ${fmtDate(r.at)}`))))));
    }
  }
  drawTabs(); draw();
}
