// Bible Notes+ — application entry point.
import { openDB, requestPersistence } from './database.js';
import { loadPrefs, applyPrefs, getPrefs } from './prefs.js';
import { setLang, t } from './i18n.js';
import { h, $, toast, prefersReducedMotion } from './utils.js';
import { icon } from './icons.js';
import { route, buildNav, startRouter } from './navigation.js';
import { ensureDefaults } from './categories.js';
import * as vault from './encryption.js';
import { renderLockPill } from './vault-ui.js';
import { initAccessibility } from './accessibility.js';
import { startReminderEngine } from './reminders.js';
import { renderDashboard, greeting } from './dashboard.js';
import { renderBible } from './bible.js';
import { renderNotesList, renderNoteEditor, renderCalendar } from './notes.js';
import { renderAI } from './ai.js';
import { renderDownloads } from './bible-downloads.js';
import { renderBookmarks } from './bookmarks.js';
import { renderPlans } from './plans.js';
import { renderSettings } from './settings.js';
import { isNative, initNativeListeners } from './native.js';
import { startShareReceiver } from './share-receive.js';

async function boot() {
  try { await openDB(); }
  catch (e) {
    document.getElementById('main').append(h('div', { class: 'card error-card', role: 'alert' }, h('h2', {}, 'Storage unavailable'),
      h('p', {}, 'Bible Notes+ could not open its local database. Private/incognito windows or disabled site storage can cause this. ' + e.message)));
    window.__bnpStarted = true; hideSplash(); return;
  }
  await loadPrefs();
  setLang(getPrefs().lang);
  applyPrefs();
  showSplash();
  await ensureDefaults();
  vault.setAutoLockMinutes(getPrefs().security.autoLockMinutes);
  await vault.autoUnlockIfNoLock().catch(() => { });

  route('home', { title: 'navHome', render: (m) => renderDashboard(m) });
  route('bible', { title: 'navBible', render: (m, p) => renderBible(m, p) });
  route('notes', { title: 'navNotes', render: (m, p) => renderNotesList(m, p) });
  route('lessons', { title: 'navLessons', render: (m, p) => renderNotesList(m, p, { lessonsOnly: true }) });
  route('note', { title: 'editNote', nav: 'notes', render: (m, p, id) => renderNoteEditor(m, p, id) });
  route('calendar', { title: 'notesCalendar', nav: 'notes', render: (m, p) => renderCalendar(m, p) });
  route('ai', { title: 'navAI', render: (m, p) => renderAI(m, p) });
  route('downloads', { title: 'navDownloads', render: (m) => renderDownloads(m) });
  route('bookmarks', { title: 'navBookmarks', render: (m, p) => renderBookmarks(m, p) });
  route('plans', { title: 'navPlans', render: (m) => renderPlans(m) });
  route('settings', { title: 'navSettings', render: (m, p) => renderSettings(m, p) });

  buildNav();
  initAccessibility();
  initOfflineIndicator();
  renderLockPill();
  vault.events.addEventListener('locked', renderLockPill);
  vault.events.addEventListener('unlocked', renderLockPill);
  document.addEventListener('prefs-changed', () => { setLang(getPrefs().lang); });

  await startRouter();
  window.__bnpStarted = true;
  hideSplash();
  startReminderEngine();
  initNativeListeners();
  startShareReceiver();
  registerServiceWorker();
  requestPersistence();
}

function showSplash() {
  const s = $('#splash'); if (!s) return;
  $('#splash-greeting').textContent = greeting().title;
  if (prefersReducedMotion()) s.remove();
}
function hideSplash() {
  const s = $('#splash'); if (!s) return;
  setTimeout(() => { s.classList.add('hide'); setTimeout(() => s.remove(), 600); }, prefersReducedMotion() ? 0 : 700);
}

function initOfflineIndicator() {
  const pill = $('#offline-pill');
  const update = () => {
    const off = !navigator.onLine;
    pill.hidden = !off;
    pill.replaceChildren(icon('wifiOff'), h('span', {}, t('offline')));
    pill.title = t('offlineExplain');
  };
  window.addEventListener('online', () => { update(); toast(t('backOnline'), 'success'); });
  window.addEventListener('offline', () => { update(); toast(t('nowOffline'), 'info', 6000); });
  update();
}

function registerServiceWorker() {
  // Service workers only exist for http(s) pages (not when index.html is opened from disk).
  // Not in the Android app either: its files are already inside the APK.
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol) || isNative()) return;
  navigator.serviceWorker.register('service-worker.js').then(reg => {
    const promptUpdate = (worker) => {
      const bar = h('div', { class: 'update-bar', role: 'status' }, h('span', {}, t('updateAvailable')),
        h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => { worker.postMessage({ type: 'SKIP_WAITING' }); } }, t('updateNow')));
      document.body.append(bar);
    };
    if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) promptUpdate(w); });
    });
  }).catch(err => console.warn('Service worker registration failed:', err));
  let reloading = false;
  const hadController = !!navigator.serviceWorker.controller; // first install shouldn't trigger a reload
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloading) { reloading = true; location.reload(); } });
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'NAVIGATE' && e.data.url) location.hash = e.data.url; });
}

boot().catch((e) => {
  console.error(e);
  window.__bnpStarted = true;
  const main = document.getElementById('main');
  if (main) main.append(h('div', { class: 'card error-card', role: 'alert' }, h('h2', {}, 'Bible Notes+ could not start'), h('p', {}, e.message || String(e))));
  hideSplash();
});
