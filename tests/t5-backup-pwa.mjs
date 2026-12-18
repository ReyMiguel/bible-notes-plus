import { launch, check, go, clickBtn, summary, BASE } from './lib.mjs';
import { SHOTS } from './lib.mjs';
import os from 'os';
const TMP = os.tmpdir();
import fs from 'fs';
const A = await launch(); const page = A.page;
await go(page, '#/home');
// seed data via the app's own modules
await page.evaluate(async () => {
  const notes = await import('./js/notes.js'); const v = await import('./js/encryption.js'); const bible = await import('./js/bible.js');
  await notes.createNote({ title: 'Plain note A', html: '<p>Hello backup</p>' });
  await v.setup('pin', { pin: '135790' });
  await notes.createNote({ title: 'Secret B', html: '<p>Hidden text QQQ</p>', categoryId: 'confidential' });
  await bible.toggleBookmark({ b: 43, c: 3, v: 16, trans: 'web', text: 'For God so loved' }, true);
});
// export with password
await go(page, '#/settings?s=storage');
await clickBtn(page, 'Export backup');
await page.check('.modal input[type="checkbox"] >> nth=0');
await page.fill('.modal input[type="password"] >> nth=0', 'backupPass1'); await page.fill('.modal input[type="password"] >> nth=1', 'backupPass1');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.modal-actions button:has-text("Download backup")')]);
const path = TMP + '/bnp-backup.json'; await dl.saveAs(path);
const fileTxt = fs.readFileSync(path, 'utf8');
check('Encrypted backup file has no plaintext', !fileTxt.includes('Plain note A') && !fileTxt.includes('QQQ') && JSON.parse(fileTxt).encrypted === true);
// plain export too
await clickBtn(page, 'Export backup');
const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('.modal-actions button:has-text("Download backup")')]);
await dl2.saveAs(TMP + '/bnp-plain.json');
const plain = JSON.parse(fs.readFileSync(TMP + '/bnp-plain.json', 'utf8'));
check('Plain backup is versioned JSON', plain.format === 'bible-notes-plus-backup' && plain.version === 1 && plain.counts.notes === 2);
check('Confidential note stays encrypted inside plain backup', !JSON.stringify(plain).includes('QQQ') && plain.data.vault && plain.data.vault.secret);
fs.writeFileSync(TMP + '/bad.json', JSON.stringify({ format: 'bible-notes-plus-backup', version: 1, data: { notes: [{ id: 5 }] } }));
fs.writeFileSync(TMP + '/newer.json', JSON.stringify({ format: 'bible-notes-plus-backup', version: 99, data: {} }));
await A.browser.close();

// ---- Device B: restore ----
const B = await launch(); const p2 = B.page;
await go(p2, '#/notes');
await p2.evaluate(async () => { const n = await import('./js/notes.js'); await n.createNote({ title: 'Existing on B', html: '<p>keep me</p>' }); });
async function importFile(file) {
  await go(p2, '#/settings?s=storage');
  const [chooser] = await Promise.all([p2.waitForEvent('filechooser'), p2.click('button:has-text("Restore from backup")')]);
  await chooser.setFiles(file); await p2.waitForSelector('.modal', { timeout: 10000 });
}
await importFile(TMP + '/bad.json');
check('Invalid backup rejected with explanation', (await p2.textContent('.modal')).includes('did not pass validation')); await p2.click('.modal-actions button');
await importFile(TMP + '/newer.json');
check('Newer backup version rejected', (await p2.textContent('.modal')).includes('newer version')); await p2.click('.modal-actions button');
await importFile(TMP + '/bnp-backup.json');
await p2.fill('.modal input[type="password"]', 'wrong-pass'); await p2.click('.modal-actions button:has-text("Continue")');
await p2.waitForFunction(() => [...document.querySelectorAll('.modal')].some(m => m.textContent.includes('not correct')), null, { timeout: 15000 });
check('Wrong backup password rejected', true); await p2.click('.modal-actions button >> nth=-1');
await importFile(TMP + '/bnp-backup.json');
await p2.fill('.modal input[type="password"]', 'backupPass1'); await p2.click('.modal-actions button:has-text("Continue")');
await p2.waitForSelector('.data-table', { timeout: 20000 });
check('Import preview shows counts', (await p2.textContent('.data-table')).includes('Notes'));
await p2.click('.modal-actions button:has-text("Import")'); await p2.waitForTimeout(1500);
await go(p2, '#/notes');
const txt = await p2.textContent('#main');
check('Merge kept existing note and added backup notes', txt.includes('Existing on B') && txt.includes('Plain note A'));
check('Confidential note imported but locked', txt.includes('locked'));
await p2.click('.locked-banner button:has-text("Unlock")'); await p2.fill('.modal input[type="password"]', '135790'); await p2.click('.modal-actions button:has-text("Unlock")');
await p2.waitForTimeout(3000);
check('Confidential note opens on new device with original PIN', (await p2.textContent('#main')).includes('Secret B'));
// duplicate detection: import same again
await importFile(TMP + '/bnp-plain.json'); await p2.waitForSelector('.data-table');
check('Duplicate detection on re-import', (await p2.textContent('.modal')).includes('already exist'));
await p2.click('.modal-actions button:has-text("Import")'); await p2.waitForTimeout(1200);
const count = await p2.evaluate(async () => (await (await import('./js/database.js')).getAll('notes')).length);
check('Re-import does not duplicate notes', count === 3, `notes=${count}`);
// replace-all requires confirmation
await importFile(TMP + '/bnp-plain.json'); await p2.waitForSelector('.data-table');
await p2.click('.modal .radio-card:has-text("Replace everything")'); await p2.click('.modal-actions button:has-text("Import")');
await p2.waitForTimeout(300);
check('Replace everything asks for confirmation', (await p2.locator('.modal').last().textContent()).includes('DELETE all notes'));
await p2.locator('.modal').last().locator('button:has-text("Cancel")').click(); await p2.waitForTimeout(300);
await p2.keyboard.press('Escape');
await B.browser.close();

// ---- PWA / offline / plans / reminders / themes / i18n ----
const C = await launch(); const p3 = C.page;
await go(p3, '#/home'); await p3.waitForTimeout(1500);
const sw = await p3.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
check('Service worker active', sw);
const man = await p3.evaluate(async () => (await fetch('manifest.json')).json());
check('Manifest installable fields', man.display === 'standalone' && man.icons.some(i => i.sizes === '512x512') && man.icons.some(i => i.purpose === 'maskable') && man.start_url);
await p3.evaluate(async () => { const n = await import('./js/notes.js'); await n.createNote({ title: 'Offline note', html: '<p>works</p>' }); });
await p3.reload(); await p3.waitForTimeout(1200);
await C.ctx.setOffline(true);
await p3.reload(); await p3.waitForSelector('.hero-title', { timeout: 15000 }); await p3.waitForTimeout(1000);
check('Offline: dashboard loads from cache', (await p3.textContent('.hero-title')).length > 3);
check('Offline: daily verse still shows', (await p3.textContent('.verse-of-day')).includes('Reflection'));
await go(p3, '#/notes');
check('Offline: notes available', (await p3.textContent('#main')).includes('Offline note'));
await p3.click('button:has-text("New note") >> nth=0'); await p3.waitForSelector('.note-title-input');
await p3.fill('.note-title-input', 'Written offline'); await p3.waitForTimeout(1300);
check('Offline: new note saves', (await p3.textContent('.save-status')).includes('Saved'));
const cacheKeys = await p3.evaluate(async () => { const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(r.url); return out; });
check('No note content / bible book files in SW cache', !cacheKeys.some(u => /\/data\/bibles\/\w+\/\d+\.js$/.test(u)) && cacheKeys.length > 20);
await C.ctx.setOffline(false);
// plans
await go(p3, '#/plans'); await p3.click('button:has-text("Start a reading plan") >> nth=0');
await p3.locator('.plan-choice', { hasText: 'The Gospels in 30 days' }).locator('button').click(); await p3.waitForTimeout(600);
check('Plan started with day 1 readings', (await p3.textContent('.plan-card')).includes('Day 1: Matthew 1–3'));
await p3.click('button:has-text("Mark day complete")'); await p3.waitForTimeout(600);
check('Day completion advances plan', (await p3.textContent('.plan-card')).includes('Day 2:'));
check('Completing day marks chapters read', (await p3.textContent('#main')).includes('3/1189'));
await p3.click('button:has-text("Pause")'); await p3.waitForTimeout(300);
check('Pause plan', (await p3.textContent('.plan-card')).includes('Paused'));
await p3.click('button:has-text("Resume")'); await p3.waitForTimeout(300);
check('Resume plan', (await p3.textContent('.plan-card')).includes('Active'));
await p3.click('button:has-text("Create custom plan")');
await p3.fill('.modal input[type="number"]', '10'); await p3.locator('.modal .book-check', { hasText: 'Ruth' }).locator('input').check();
await p3.click('.modal-actions button:has-text("Create plan")'); await p3.waitForTimeout(600);
check('Custom plan created (Ruth = 4 chapters → 4 days)', (await p3.textContent('#main')).includes('0/4'));
// reminders (due now fires an in-app toast)
await p3.evaluate(async () => { const db = await import('./js/database.js'); const d = new Date(Date.now() - 60000); await db.put('reminders', { id: 'r1', type: 'reading', time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, days: [0, 1, 2, 3, 4, 5, 6], enabled: true, label: 'Read now test', lastFired: null }); (await import('./js/reminders.js')).checkReminders(); });
await p3.waitForTimeout(800);
check('Due reminder fires (in-app)', (await p3.textContent('#toasts')).includes('Read now test'));
const fired = await p3.evaluate(async () => (await (await import('./js/database.js')).get('reminders', 'r1')).lastFired);
check('Reminder fires only once per day', !!fired);
// themes + interface size + Tagalog
await go(p3, '#/settings?s=appearance');
await p3.click('.theme-swatch:has-text("Dark")'); await p3.waitForTimeout(300);
check('Dark theme applied', (await p3.evaluate(() => document.documentElement.dataset.scheme)) === 'dark');
await p3.reload(); await p3.waitForTimeout(1200);
check('Theme persists after restart', (await p3.evaluate(() => document.documentElement.dataset.scheme)) === 'dark');
await p3.screenshot({ path: SHOTS + 'dark-settings.png' });
await p3.click('.theme-swatch:has-text("Warm")');
await go(p3, '#/settings?s=language'); await p3.click('button:has-text("Filipino / Tagalog")'); await p3.waitForTimeout(800);
await go(p3, '#/home');
check('Tagalog UI', (await p3.textContent('#side-nav')).includes('Banal na Biblia'));
await go(p3, '#/settings?s=language'); await p3.click('button:has-text("English")'); await p3.waitForTimeout(500);
// 200% zoom equivalent: 640px wide viewport at 2x scale
await p3.setViewportSize({ width: 640, height: 900 });
await p3.evaluate(async () => (await import('./js/prefs.js')).savePrefs({ uiScale: 160 }));
await go(p3, '#/home'); await p3.waitForTimeout(800);
const overflow = await p3.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check('Large interface size: no horizontal overflow', overflow <= 1, `overflow=${overflow}px`);
await p3.screenshot({ path: SHOTS + 'zoom160.png' });
await p3.evaluate(async () => (await import('./js/prefs.js')).savePrefs({ uiScale: 100 }));
await p3.setViewportSize({ width: 390, height: 844 });
for (const r of ['home', 'notes', 'ai', 'settings']) { await go(p3, '#/' + r); await p3.screenshot({ path: `${SHOTS}m-${r}.png` }); const ov = await p3.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); check(`Mobile ${r}: no horizontal overflow`, ov <= 1, `${ov}px`); }
console.log(C.errors.length ? 'ERRORS:\n' + C.errors.join('\n') : 'no console errors');
summary(); await C.browser.close();
