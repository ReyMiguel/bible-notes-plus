// Simulates running inside the Android app: a fake Capacitor native bridge records plugin calls.
import { chromium } from 'playwright';
import { check, summary, BASE } from './lib.mjs';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addInitScript(() => {
  window.__calls = []; window.__listeners = {};
  window.Capacitor = {
    isNativePlatform: () => true, getPlatform: () => 'android',
    addListener: (plugin, ev, cb) => { window.__listeners[plugin + ':' + ev] = cb; return Promise.resolve({ remove() {} }); },
    nativePromise: (plugin, method, opts) => {
      window.__calls.push({ plugin, method, opts: JSON.parse(JSON.stringify(opts || {})) });
      if (plugin === 'Filesystem' && method === 'writeFile') return Promise.resolve({ uri: 'file:///data/user/0/app/cache/' + opts.path });
      if (plugin === 'LocalNotifications' && method === 'checkPermissions') return Promise.resolve({ display: window.__perm || 'prompt' });
      if (plugin === 'LocalNotifications' && method === 'requestPermissions') { window.__perm = 'granted'; return Promise.resolve({ display: 'granted' }); }
      return Promise.resolve({});
    },
  };
});
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
const go = async (h) => { await p.goto(BASE + h); await p.waitForFunction(() => window.__bnpStarted, null, { timeout: 15000 }); await p.waitForTimeout(900); };
const calls = () => p.evaluate(() => window.__calls);
const reset = () => p.evaluate(() => { window.__calls = []; });

await go('#/home');
check('App starts in native mode', await p.evaluate(async () => (await import('./js/native.js')).isNative()));
check('No service worker registered in the APK', await p.evaluate(async () => !(await navigator.serviceWorker.getRegistration())));
// Bible works with no internet (files are inside the APK)
await p.evaluate(() => { window.__onLineDesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine'); Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }); location.hash = '#/bible?b=43&c=3&t=kjv'; });
await p.waitForSelector('.verse[data-v="16"]', { timeout: 10000 });
check('APK: non-downloaded translation readable offline', (await p.textContent('.verse[data-v="16"]')).includes('only begotten Son'));
await p.evaluate(() => { Object.defineProperty(Navigator.prototype, 'onLine', window.__onLineDesc); });
// Share verse → Share plugin
await reset(); await p.click('.verse[data-v="16"]'); await p.click('.verse-actions button:has-text("Share")'); await p.waitForTimeout(400);
let c = await calls();
check('Share verse → Android Share sheet', c.some(x => x.plugin === 'Share' && x.method === 'share' && x.opts.text.includes('For God so loved') && x.opts.text.includes('John 3:16 (KJV)')));
// Backup export → Filesystem + Share file
await go('#/settings?s=storage'); await reset();
await p.click('button:has-text("Export backup")'); await p.click('.modal-actions button:has-text("Download backup")'); await p.waitForTimeout(800);
c = await calls();
const w = c.find(x => x.plugin === 'Filesystem' && x.method === 'writeFile');
check('Backup → saved file in app cache', !!w && w.opts.directory === 'CACHE' && w.opts.path.includes('bible-notes-plus-backup') && JSON.parse(w.opts.data).format === 'bible-notes-plus-backup');
check('Backup → share sheet opened with the file', c.some(x => x.plugin === 'Share' && x.opts.files?.[0]?.startsWith('file:///') && x.opts.files[0].includes('bible-notes-plus-backup')));
// Print/PDF on a note → HTML file shared
await p.evaluate(async () => { const n = await import('./js/notes.js'); const r = await n.createNote({ title: 'Print me', html: '<p>Hello <b>grandma</b><script>x()</script></p>' }); location.hash = '#/note/' + r.id; });
await p.waitForSelector('.note-title-input'); await reset();
await p.click('.editor-actions button:has-text("Print / PDF")'); await p.waitForTimeout(700);
c = await calls(); const pw = c.find(x => x.plugin === 'Filesystem');
check('Print/PDF → shares a styled HTML file (sanitized)', !!pw && pw.opts.path.endsWith('Print me.html') && pw.opts.data.includes('<b>grandma</b>') && !pw.opts.data.includes('<script>') && c.some(x => x.plugin === 'Share'));
check('No browser print dialog used', !(await p.$('#print-root')));
// Reminders → real Android notifications
await go('#/settings?s=reminders'); await reset();
await p.click('button:has-text("Add reminder")');
await p.fill('.modal input[type="time"]', '06:30');
const boxes = p.locator('.modal fieldset input[type="checkbox"]'); for (const i of [0, 2, 4, 5, 6]) await boxes.nth(i).uncheck(); // keep Mon (1) + Wed (3)
await p.click('.modal-actions button:has-text("Save")'); await p.waitForTimeout(1200);
c = await calls();
const sch = c.filter(x => x.plugin === 'LocalNotifications' && x.method === 'schedule').pop();
const ns = sch?.opts?.notifications || [];
check('Reminder → Android notification permission requested', c.some(x => x.method === 'requestPermissions'));
check('Reminder → 2 weekly Android notifications (Mon, Wed 06:30)', ns.length === 2 && ns.every(n => n.schedule.on.hour === 6 && n.schedule.on.minute === 30 && n.isExactNotification === false) && ns.map(n => n.schedule.on.weekday).sort().join() === '2,4', JSON.stringify(ns.map(n => n.schedule)));
check('Notification ids are valid 32-bit ints', ns.every(n => Number.isInteger(n.id) && n.id > 0 && n.id < 2 ** 31));
// Disable → old ones cancelled, none scheduled
await reset(); await p.click('.reminder-row input[type="checkbox"]'); await p.waitForTimeout(800);
c = await calls();
check('Turning reminder off cancels its notifications', c.some(x => x.method === 'cancel' && x.opts.notifications.length === 2) && !c.some(x => x.method === 'schedule'));
check('Settings shows Android reminder explanation', (await p.textContent('#main')).includes('delivered by Android'));
// Tapping a notification navigates
await p.evaluate(() => window.__listeners['LocalNotifications:localNotificationActionPerformed']({ notification: { extra: { url: '#/bible' } } }));
await p.waitForTimeout(800);
check('Tapping a notification opens the right screen', (await p.evaluate(() => location.hash)) === '#/bible');
// Recovery code download → file share
await go('#/notes'); await p.selectOption('select[aria-label="Category"]', 'confidential'); await p.click('button:has-text("New note") >> nth=0');
const pins = p.locator('.modal input[inputmode="numeric"]'); await pins.nth(0).fill('246810'); await pins.nth(1).fill('246810');
await p.click('.modal-actions button:has-text("Continue")'); await p.waitForSelector('.recovery-code', { timeout: 20000 }); await reset();
await p.click('.modal button:has-text("Download as file")'); await p.waitForTimeout(500);
c = await calls();
check('Recovery code → saved & shared as a text file', c.some(x => x.plugin === 'Filesystem' && x.opts.path.endsWith('recovery-code.txt') && x.opts.encoding === 'utf8'));
check('No page errors in native mode', errs.length === 0, errs.join(' | '));
summary(); await b.close();
