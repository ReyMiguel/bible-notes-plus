// "Share to Bible Notes+" from other apps.
// Part 1: Android app — a fake Capacitor bridge plays the ShareReceiver plugin (native-android/ShareReceiverPlugin.java).
// Part 2: installed web app — a real multipart POST to ./share-target through the real service worker.
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { BASE, SHOTS, check, summary } from './lib.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const b64 = (f) => fs.readFileSync(path.join(HERE, 'fixtures', f)).toString('base64');
const DOCX = b64('import/Bible Study.docx'), SIMPLE = b64('import/notes.json'), PNG = b64('share/picture.png');

const readNotes = (p) => p.evaluate(() => new Promise((res, rej) => {
  const r = indexedDB.open('bible-notes-plus');
  r.onsuccess = () => { const q = r.result.transaction('notes').objectStore('notes').getAll(); q.onsuccess = () => res(q.result); q.onerror = rej; };
  r.onerror = rej;
}));
const readCats = (p) => p.evaluate(() => new Promise((res) => {
  const r = indexedDB.open('bible-notes-plus');
  r.onsuccess = () => { const q = r.result.transaction('categories').objectStore('categories').getAll(); q.onsuccess = () => res(q.result); };
}));

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });

/* ---------------- Part 1: Android app ---------------- */
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(() => {
    window.__calls = []; window.__listeners = {};
    // A share waiting from a cold start is put in localStorage by the test before loading the page.
    try { const s = localStorage.getItem('__testShare'); if (s) { window.__pending = JSON.parse(s); localStorage.removeItem('__testShare'); } } catch { }
    window.Capacitor = {
      isNativePlatform: () => true, getPlatform: () => 'android',
      addListener: (plugin, ev, cb) => { window.__listeners[plugin + ':' + ev] = cb; return Promise.resolve({ remove() { } }); },
      nativePromise: (plugin, method, opts) => {
        window.__calls.push({ plugin, method });
        if (plugin === 'ShareReceiver' && method === 'getPending') { const s = window.__pending; window.__pending = null; return Promise.resolve(s ? { share: s } : {}); }
        if (plugin === 'LocalNotifications' && method === 'checkPermissions') return Promise.resolve({ display: 'prompt' });
        return Promise.resolve({});
      },
    };
  });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  const start = async (hash = '#/home') => { await p.goto('about:blank'); await p.goto(BASE + hash); await p.waitForFunction(() => window.__bnpStarted, null, { timeout: 15000 }); await p.waitForTimeout(700); };
  // Simulates Android delivering a share while the app is already open.
  const shareNow = async (share) => { await p.evaluate((s) => { window.__pending = s; window.__listeners['ShareReceiver:shareReceived']({}); }, share); await p.waitForSelector('.share-cats', { timeout: 8000 }); await p.waitForTimeout(250); };

  await start();
  check('Android: app asks the ShareReceiver plugin on start', (await p.evaluate(() => window.__calls)).some(c => c.plugin === 'ShareReceiver' && c.method === 'getPending'));
  check('Android: listens for shares while open', await p.evaluate(() => typeof window.__listeners['ShareReceiver:shareReceived'] === 'function'));
  check('Android: no dialog when nothing was shared', await p.locator('.share-cats').count() === 0);

  // 1. Cold start with a Google Keep–style share (subject + text that repeats the title, checklist, link)
  await p.evaluate(() => localStorage.setItem('__testShare', JSON.stringify({ type: 'text/plain', title: 'Grocery for Lola', text: 'Grocery for Lola\n☐ Rice\n☑ Eggs\nSee https://example.com/list', files: [], skipped: [] })));
  await start();
  await p.waitForSelector('.share-cats', { timeout: 8000 });
  const dlg = await p.textContent('.modal');
  check('Cold start: "Save shared note" dialog opens by itself', dlg.includes('Save shared note') && dlg.includes('Where should this note go?'));
  check('Dialog offers Personal, Confidential, Bible Lessons and New category', ['Personal', 'Confidential', 'Bible Lessons', 'New category'].every(x => dlg.includes(x)), dlg.slice(0, 300));
  check('Title comes from the other app', await p.inputValue('#share-title') === 'Grocery for Lola');
  await p.waitForFunction(() => !document.querySelector('#splash') || getComputedStyle(document.querySelector('#splash')).opacity === '0' || document.querySelector('#splash').hidden, null, { timeout: 5000 }).catch(() => {}); await p.waitForTimeout(1200); await p.screenshot({ path: SHOTS + 'share-dialog.png' });
  const before = (await readNotes(p)).length;
  await p.click('.share-cat[data-cat="personal"]'); await p.waitForTimeout(900);
  let notes = await readNotes(p);
  let n = notes.find(x => x.title === 'Grocery for Lola');
  check('One tap saves it to Personal', notes.length === before + 1 && n && n.categoryId === 'personal');
  check('Checklist kept (Eggs ticked), link clickable, title not repeated', n && /<ul class="checklist"><li data-checked="0">Rice<\/li><li data-checked="1" class="checked">Eggs<\/li><\/ul>/.test(n.html) && n.html.includes('href="https://example.com/list"') && !n.html.includes('Grocery for Lola'), n && n.html);
  check('Opens the saved note', (await p.evaluate(() => location.hash)) === `#/note/${n.id}` && await p.inputValue('.note-title-input') === 'Grocery for Lola');
  check('Shows "Saved to Personal"', (await p.textContent('body')).includes('Saved to Personal'));
  await start('#/notes');
  check('Share is not imported twice after reopening the app', (await readNotes(p)).length === before + 1 && await p.locator('.share-cats').count() === 0);

  // 2. Share while the app is open; edit the title; save to Bible Lessons
  await shareNow({ type: 'text/plain', text: 'Sermon outline\nPoint 1: Grace\nPoint 2: Faith', files: [], skipped: [] });
  check('Title taken from the first line when the app sends none', await p.inputValue('#share-title') === 'Sermon outline');
  await p.fill('#share-title', 'Sunday sermon outline');
  await p.click('.share-cat[data-cat="lessons"]'); await p.waitForTimeout(900);
  n = (await readNotes(p)).find(x => x.title === 'Sunday sermon outline');
  check('Edited title + saved to Bible Lessons', n && n.categoryId === 'lessons' && n.html.includes('Point 1: Grace<br>Point 2: Faith'), n && n.html);

  // 3. New category
  await shareNow({ type: 'text/plain', text: 'Tita Merly birthday — June 5', files: [], skipped: [] });
  await p.click('.share-cat-new'); await p.waitForTimeout(400);
  await p.locator('.modal-backdrop').last().locator('input[name="name"]').fill('Family');
  await p.locator('.modal-backdrop').last().locator('.modal-actions button').last().click(); await p.waitForTimeout(1000);
  const fam = (await readCats(p)).find(c => c.name === 'Family');
  n = (await readNotes(p)).find(x => x.title === 'Tita Merly birthday — June 5');
  check('"New category…" creates the category and saves the note there', fam && n && n.categoryId === fam.id && n.html.includes('June 5'));
  await shareNow({ type: 'text/plain', text: 'Another note', files: [], skipped: [] });
  check('Custom categories appear as choices next time', await p.locator(`.share-cat[data-cat="${fam?.id}"]`).count() === 1);
  await p.click('.modal-actions button:has-text("Cancel")'); await p.waitForTimeout(500);
  check('Cancel saves nothing', !(await readNotes(p)).some(x => x.title === 'Another note'));

  // 4. Confidential without a vault → set-up wizard, never plain text
  await shareNow({ type: 'text/plain', text: 'My secret prayer\nFor healing', files: [], skipped: [] });
  await p.click(`.share-cat[data-cat="confidential"]`); await p.waitForTimeout(600);
  check('Confidential without a vault → asks to set up the lock first', (await p.textContent('body')).includes('Set up Confidential notes'));
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  check('…and stores nothing in plain text', !JSON.stringify(await readNotes(p)).includes('My secret prayer'));
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await p.evaluate(async () => { const v = await import('./js/encryption.js'); await v.setup('pin', { pin: '246810' }); await v.confirmRecoverySaved(); });
  await shareNow({ type: 'text/plain', text: 'My secret prayer\nFor healing', files: [], skipped: [] });
  await p.click(`.share-cat[data-cat="confidential"]`); await p.waitForTimeout(900);
  const conf = (await readNotes(p)).filter(x => x.categoryId === 'confidential');
  const raw = JSON.stringify(await readNotes(p));
  check('Confidential with the vault unlocked → encrypted at rest', conf.length === 1 && conf[0].enc && !raw.includes('My secret prayer') && !raw.includes('For healing'));
  check('…and opens readable', (await p.inputValue('.note-title-input')) === 'My secret prayer');

  // 5. Files: Word + Simplenote export → 2 notes
  await shareNow({ type: '*/*', files: [
    { name: 'Bible Study.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', base64: DOCX },
    { name: 'notes.json', mime: 'application/json', base64: SIMPLE }], skipped: [] });
  const many = await p.textContent('.modal');
  check('Shared files → "2 notes were shared" with their titles', many.includes('Save shared notes') && many.includes('2 notes were shared') && many.includes('Bible Study Week 1') && many.includes('Choir songs'));
  await p.click('.share-cat[data-cat="personal"]'); await p.waitForTimeout(1000);
  notes = await readNotes(p);
  check('Both saved to Personal, notes list opened', ['Bible Study Week 1', 'Choir songs'].every(t => notes.some(x => x.title === t && x.categoryId === 'personal')) && (await p.evaluate(() => location.hash)).startsWith('#/notes?cat=personal'));

  // 6. Text + picture ("share as image" apps) → one note with the picture
  await shareNow({ type: 'image/png', text: "Lola's adobo recipe", files: [{ name: 'IMG_001.png', mime: 'image/png', base64: PNG }], skipped: [] });
  check('Picture share shows a note about the picture', (await p.textContent('.modal')).includes('picture will be saved'));
  await p.click('.share-cat[data-cat="personal"]'); await p.waitForTimeout(900);
  n = (await readNotes(p)).find(x => x.title === "Lola's adobo recipe");
  check('Text + picture saved together', n && /<img src="data:image\/jpeg;base64,/.test(n.html));
  await shareNow({ type: 'image/png', files: [{ name: 'IMG_002.png', mime: 'image/png', base64: PNG }], skipped: [] });
  await p.click('.share-cat[data-cat="personal"]'); await p.waitForTimeout(900);
  check('Picture only → "Shared picture" note', (await readNotes(p)).some(x => x.title === 'Shared picture' && x.html.includes('<img')));

  // 7. Harmful HTML from another app is cleaned
  await shareNow({ type: 'text/html', title: 'Web clip', text: 'Hello', html: '<p onclick="window.__pwned=1">Hello</p><script>window.__pwned=2</script><img src=x onerror="window.__pwned=3">', files: [], skipped: [] });
  await p.click('.share-cat[data-cat="personal"]'); await p.waitForTimeout(900);
  n = (await readNotes(p)).find(x => x.title === 'Web clip');
  check('Shared HTML is sanitized, nothing runs', n && !/onclick|script|onerror/i.test(n.html) && n.html.includes('Hello') && !(await p.evaluate(() => window.__pwned)), n && n.html);

  // 8. Problems are explained
  await p.evaluate(() => { window.__pending = { files: [], skipped: ['movie.mp4: file type not supported'] }; window.__listeners['ShareReceiver:shareReceived']({}); }); await p.waitForTimeout(600);
  check('Nothing usable → clear message', (await p.textContent('body')).includes('Nothing that can be saved'));
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await p.evaluate(() => { window.__pending = { error: 'could not open the file' }; window.__listeners['ShareReceiver:shareReceived']({}); }); await p.waitForTimeout(600);
  check('Native error → clear message', (await p.textContent('body')).includes('Could not save the shared note: could not open the file'));
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);

  // 9. Two shares in a row are both handled, one after the other
  await p.evaluate(() => { window.__pending = { text: 'First of two', files: [] }; window.__listeners['ShareReceiver:shareReceived']({}); });
  await p.waitForSelector('.share-cats'); await p.click('.share-cat[data-cat="personal"]'); await p.waitForTimeout(700);
  await p.evaluate(() => { window.__pending = { text: 'Second of two', files: [] }; window.__listeners['ShareReceiver:shareReceived']({}); });
  await p.waitForSelector('.share-cats'); await p.click('.share-cat[data-cat="lessons"]'); await p.waitForTimeout(700);
  notes = await readNotes(p);
  check('Consecutive shares each saved', notes.some(x => x.title === 'First of two' && x.categoryId === 'personal') && notes.some(x => x.title === 'Second of two' && x.categoryId === 'lessons'));

  // Tagalog
  await p.evaluate(async () => { const pr = await import('./js/prefs.js'); await pr.savePrefs({ lang: 'tl' }); });
  await start();
  await shareNow({ text: 'Tala sa Tagalog', files: [] });
  check('Tagalog dialog', (await p.textContent('.modal')).includes('Saan ilalagay ang talang ito?'));
  await p.click('.modal-actions button'); await p.waitForTimeout(300);
  check('Android: no errors', errs.length === 0, errs.join(' | '));
  await ctx.close();
}

/* ---------------- Part 2: installed web app (Web Share Target) ---------------- */
{
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  const manifest = await (await ctx.request.get(new URL('manifest.json', BASE).href)).json();
  check('Web app manifest declares a share target (POST, files)', manifest.share_target?.method === 'POST' && manifest.share_target.params.files[0].accept.includes('.docx') && manifest.share_target.params.text === 'text');
  await p.goto(BASE + '#/home'); await p.waitForFunction(() => window.__bnpStarted, null, { timeout: 15000 });
  await p.evaluate(() => navigator.serviceWorker.ready); await p.reload(); await p.waitForFunction(() => window.__bnpStarted && !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  // What Android Chrome does when the user picks "Bible Notes+" in the Share menu: a multipart POST to the share_target action.
  await p.evaluate(() => {
    const f = document.createElement('form'); f.method = 'POST'; f.enctype = 'multipart/form-data'; f.action = new URL('share-target', document.baseURI).href;
    for (const [k, v] of [['title', 'Keep: Prayer list'], ['text', 'Prayer list\n☐ Mama\n☑ Exams']]) { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; f.append(i); }
    const fi = document.createElement('input'); fi.type = 'file'; fi.name = 'files'; fi.id = '__f'; fi.multiple = true; f.append(fi);
    document.body.append(f);
  });
  await p.setInputFiles('#__f', [path.join(HERE, 'fixtures', 'share', 'picture.png')]);
  await p.evaluate(() => document.querySelector('#__f').form.submit());
  await p.waitForSelector('.share-cats', { timeout: 15000 }); await p.waitForTimeout(300);
  check('Web share: service worker receives it and the dialog opens', (await p.inputValue('#share-title')) === 'Keep: Prayer list');
  check('Web share: address cleaned (no re-import on reload)', !(await p.evaluate(() => location.search)));
  check('Web share: inbox cache emptied after reading', await p.evaluate(async () => (await (await caches.open('bnp-share-inbox')).keys()).length === 0));
  await p.click('.share-cat[data-cat="lessons"]'); await p.waitForTimeout(900);
  const n = (await readNotes(p)).find(x => x.title === 'Keep: Prayer list');
  check('Web share: saved with checklist + picture', n && n.categoryId === 'lessons' && n.html.includes('data-checked="1" class="checked">Exams') && n.html.includes('<img src="data:image'), n && n.html.slice(0, 200));
  await p.reload(); await p.waitForFunction(() => window.__bnpStarted); await p.waitForTimeout(800);
  check('Web share: reload shows no dialog and adds nothing', await p.locator('.share-cats').count() === 0 && (await readNotes(p)).filter(x => x.title === 'Keep: Prayer list').length === 1);
  check('Web: no errors', errs.length === 0, errs.join(' | '));
  await ctx.close();
}
summary(); await b.close();
