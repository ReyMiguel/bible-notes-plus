// Hash-based router + sidebar (desktop) and bottom bar + "More" menu (mobile).
import { h, $, clear, modal } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { DEVELOPER } from './developer.js';

const credit = () => h('a', { href: '#/settings?s=about', class: 'dev-credit' }, t('developedBy'), ' ', h('strong', {}, DEVELOPER.name));

export const NAV = [
  { id: 'home', icon: 'home', label: 'navHome', bottom: true },
  { id: 'bible', icon: 'book', label: 'navBible', bottom: true },
  { id: 'notes', icon: 'note', label: 'navNotes', bottom: true },
  { id: 'lessons', icon: 'lessons', label: 'navLessons' },
  { id: 'ai', icon: 'ai', label: 'navAI', short: 'navAIShort', bottom: true },
  { id: 'downloads', icon: 'download', label: 'navDownloads' },
  { id: 'bookmarks', icon: 'bookmark', label: 'navBookmarks' },
  { id: 'plans', icon: 'plans', label: 'navPlans' },
  { id: 'settings', icon: 'settings', label: 'navSettings' },
];

const routes = new Map();
let current = null;

/** Register a view: render(main, params, routeInfo) may return a cleanup function. */
export function route(name, { title, render, nav }) { routes.set(name, { title, render, nav: nav || name }); }

export function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '') || 'home';
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  return { name: parts[0] || 'home', arg: parts[1] ? decodeURIComponent(parts[1]) : null, params };
}

export function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

export function buildNav() {
  const side = $('#side-nav'); const bottom = $('#bottom-nav');
  clear(side); clear(bottom);
  const ul = h('ul', { class: 'nav-list' });
  for (const n of NAV) ul.append(h('li', {}, h('a', { href: `#/${n.id}`, class: 'nav-link', dataset: { nav: n.id } }, icon(n.icon), h('span', {}, t(n.label)))));
  side.append(ul);
  const footer = document.getElementById('sidebar-credit');
  if (footer) clear(footer).append(credit(), h('span', { class: 'dev-copy' }, `© ${DEVELOPER.copyrightYear} · ${t('allRightsReserved')}`));
  for (const n of NAV.filter(x => x.bottom)) bottom.append(h('a', { href: `#/${n.id}`, class: 'bnav-link', dataset: { nav: n.id } }, icon(n.icon), h('span', {}, t(n.short || n.label))));
  bottom.append(h('button', { type: 'button', class: 'bnav-link', dataset: { nav: 'more' }, 'aria-haspopup': 'dialog', onclick: openMore }, icon('menu'), h('span', {}, t('navMore'))));
  markActive();
}

function openMore() {
  const list = h('div', { class: 'more-grid' });
  const m = modal({ title: t('navAllSections'), body: list });
  for (const n of NAV) list.append(h('a', { href: `#/${n.id}`, class: 'more-item', onclick: () => m.close() }, icon(n.icon), h('span', {}, t(n.label))));
  const c = credit(); c.addEventListener('click', () => m.close());
  m.el.querySelector('.modal-body').append(h('p', { class: 'more-credit' }, c));
}

function markActive() {
  const navId = current?.nav;
  document.querySelectorAll('[data-nav]').forEach(a => {
    const on = a.dataset.nav === navId || (a.dataset.nav === 'more' && !NAV.find(n => n.bottom && n.id === navId));
    a.classList.toggle('active', on);
    if (a.tagName === 'A') { if (a.dataset.nav === navId) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  });
}

let cleanup = null;
export async function render() {
  const { name, arg, params } = parseHash();
  const r = routes.get(name) || routes.get('home');
  current = { name, nav: r.nav };
  if (typeof cleanup === 'function') { try { await cleanup(); } catch (e) { console.error(e); } }
  cleanup = null;
  const main = $('#main');
  clear(main);
  main.className = `view view-${name}`;
  const title = typeof r.title === 'function' ? r.title(arg, params) : t(r.title);
  $('#page-title').textContent = title;
  document.title = name === 'home' ? 'Bible Notes+' : `${title} · Bible Notes+`;
  // Always-visible way back to the dashboard (senior-friendly).
  const left = $('#topbar-left'); clear(left);
  if (name !== 'home') left.append(h('a', { href: '#/home', class: 'btn btn-ghost btn-sm home-btn' }, icon('home'), h('span', { class: 'btn-label' }, t('navHome'))));
  markActive();
  try { cleanup = await r.render(main, params, arg); }
  catch (e) {
    console.error(e);
    main.append(h('div', { class: 'card error-card', role: 'alert' }, h('h2', {}, t('errSomethingWrong')), h('p', {}, e.message || String(e))));
  }
  if (!params.keepScroll) window.scrollTo({ top: 0 });
  if (document.activeElement === document.body || !main.contains(document.activeElement)) main.focus({ preventScroll: true });
}

export function startRouter() {
  window.addEventListener('hashchange', render);
  return render();
}
