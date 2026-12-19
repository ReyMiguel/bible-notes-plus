// Import notes from other apps: Google Keep Takeout, Notion (zip in zip), Simplenote, Word, text, Markdown, HTML.
import { chromium } from 'playwright';
import { pathToFileURL, fileURLToPath } from 'url';
import path from 'path';
import { BASE, SHOTS, check, summary } from './lib.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, 'fixtures', 'import');
const FILE = pathToFileURL(path.resolve(HERE, '..', 'index.html')).href;
const ALL = ['takeout-keep.zip', 'notion-export.zip', 'notes.json', 'Phone note.txt', 'Obsidian daily.md', 'evil.html', 'Bible Study.docx', 'my-backup.json', 'song.mp3'].map(f => path.join(FIX, f));

const readNotes = (p) => p.evaluate(() => new Promise((res, rej) => {
  const r = indexedDB.open('bible-notes-plus');
  r.onsuccess = () => { const q = r.result.transaction('notes').objectStore('notes').getAll(); q.onsuccess = () => res(q.result); q.onerror = rej; };
  r.onerror = rej;
}));

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
for (const [label, url] of [['http', BASE], ['file', FILE]]) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(url + '#/notes'); await p.waitForFunction(() => window.__bnpStarted, null, { timeout: 15000 }); await p.waitForTimeout(1000);
  const before = (await readNotes(p)).length;

  check(`${label}: Notes page has "Import notes" button`, await p.locator('#main button:has-text("Import notes")').count() === 1);
  await p.click('#main button:has-text("Import notes")'); await p.waitForTimeout(400);
  check(`${label}: import dialog shows how-to for Keep, Word, Notion`, /Google Keep[\s\S]*Notion/.test(await p.textContent('.modal')));
  await p.setInputFiles('#imp-files', ALL);
  await p.waitForSelector('.imp-preview', { timeout: 15000 }); await p.waitForTimeout(300);
  const preview = await p.textContent('.modal');
  const titles = await p.$$eval('.imp-preview li strong', els => els.map(e => e.textContent));
  check(`${label}: preview finds 10 notes`, titles.length === 10, titles.join(' | '));
  for (const tt of ['Grocery for Lola', 'Prayer list', 'Psalm 23 reflection', 'Sermon notes', 'Trip plan', 'Choir songs', 'Phone note', 'Daily devotion', 'Evil note', 'Bible Study Week 1'])
    check(`${label}: preview has "${tt}"`, titles.includes(tt));
  check(`${label}: Keep .html duplicates and trashed note not listed`, !titles.some(t => /DUPLICATE|Old trash|archive_browser/.test(t)));
  check(`${label}: skipped list explains backup / mp3 / trash`, /3 file\(s\) were skipped/.test(preview), preview.match(/\d+ file\(s\) were skipped/)?.[0]);
  if (label === 'http') await p.screenshot({ path: SHOTS + 'import-preview.png' });

  await p.click('.modal-actions button:has-text("Import")'); await p.waitForTimeout(1200);
  const notes = await readNotes(p);
  const by = (t) => notes.find(n => n.title === t);
  check(`${label}: 10 notes saved`, notes.length - before === 10, `${notes.length - before}`);
  const g = by('Grocery for Lola');
  check(`${label}: Keep note pinned, original date, label, embedded photo`, g && g.pinned && new Date(g.createdAt).getUTCFullYear() === 2023 && g.html.includes('Family') && /<img src="data:image\/jpeg;base64,/.test(g.html), g && g.html.slice(0, 160));
  const pl = by('Prayer list');
  check(`${label}: Keep checklist → app checklist, archived kept`, pl && pl.archived && pl.html.includes('class="checklist"') && /data-checked="1"[^>]*>Exams/.test(pl.html), pl && pl.html);
  const s = by('Sermon notes');
  check(`${label}: Notion markdown: bold + checklist, id stripped from name`, s && s.html.includes('<strong>Grace</strong>') && s.html.includes('checklist') && /data-checked="1"/.test(s.html), s && s.html);
  const tp = by('Trip plan');
  check(`${label}: Notion HTML: relative image embedded, safe link kept`, tp && /<img src="data:image/.test(tp.html) && tp.html.includes('href="https://example.com"'), tp && tp.html.slice(0, 200));
  const c = by('Choir songs');
  check(`${label}: Simplenote: first line is title, pinned, date`, c && c.pinned && c.html.includes('Amazing Grace') && new Date(c.createdAt).getUTCFullYear() === 2024);
  const d = by('Daily devotion');
  check(`${label}: Obsidian frontmatter title + created date`, d && d.html.includes('<strong>John 3:16</strong>') && new Date(d.createdAt).getUTCMonth() === 2);
  const w = by('Bible Study Week 1');
  check(`${label}: Word: heading, bold, list, table, escaped text, date`, w && /<h2>Opening<\/h2>/.test(w.html) && w.html.includes('<b>Bold part</b>') && /<ul><li>Point A<\/li><li>Point B<\/li><\/ul>/.test(w.html) && w.html.includes('note-table') && w.html.includes('&amp; &lt;safe&gt;') && new Date(w.createdAt).getUTCFullYear() === 2023, w && w.html);
  const e = by('Evil note');
  check(`${label}: malicious HTML stripped (no script/handlers/javascript:/iframe)`, e && !/script|onclick|onerror|javascript:|iframe/i.test(e.html) && e.html.includes('Hello'), e && e.html);
  check(`${label}: no script ran during import`, !(await p.evaluate(() => window.__pwned)));
  check(`${label}: imported notes go to Personal by default`, notes.slice(-10).every(n => n.categoryId === 'personal') || ['Grocery for Lola', 'Trip plan'].every(t => by(t).categoryId === 'personal'));

  // Re-import the same files → duplicates skipped
  await p.click('#main button:has-text("Import notes")'); await p.waitForTimeout(300);
  await p.setInputFiles('#imp-files', ALL); await p.waitForSelector('.imp-preview', { timeout: 15000 });
  await p.click('.modal-actions button:has-text("Import")'); await p.waitForTimeout(1200);
  check(`${label}: re-import skips all 10 duplicates`, (await readNotes(p)).length === notes.length && /10 duplicate/.test(await p.textContent('body')));

  // Choose only some notes and a different category
  await p.click('#main button:has-text("Import notes")'); await p.waitForTimeout(300);
  await p.setInputFiles('#imp-files', [path.join(FIX, 'Phone note.txt'), path.join(FIX, 'Obsidian daily.md')]); await p.waitForSelector('.imp-preview');
  await p.locator('.imp-preview input[type=checkbox]').nth(1).uncheck();
  await p.selectOption('.modal select', 'lessons');
  await p.locator('.modal label:has-text("Skip notes I already imported") input').uncheck();
  check(`${label}: selection counter updates`, (await p.textContent('.modal')).includes('1 of 2 notes selected'));
  await p.click('.modal-actions button:has-text("Import")'); await p.waitForTimeout(1000);
  const after = await readNotes(p);
  check(`${label}: only the chosen note imported into Bible Lessons`, after.length === notes.length + 1 && after.filter(n => n.title === 'Phone note' && n.categoryId === 'lessons').length === 1);

  // Confidential without a vault → asks to set up a vault instead of saving plain text
  await p.click('#main button:has-text("Import notes")'); await p.waitForTimeout(300);
  await p.setInputFiles('#imp-files', [path.join(FIX, 'Phone note.txt')]); await p.waitForSelector('.imp-preview');
  await p.selectOption('.modal select', 'confidential');
  await p.locator('.modal label:has-text("Skip notes I already imported") input').uncheck();
  await p.click('.modal-actions button:has-text("Import")'); await p.waitForTimeout(800);
  const conf = (await readNotes(p)).filter(n => n.categoryId === 'confidential');
  check(`${label}: Confidential import never stores plain text without the vault`, conf.every(n => n.enc && !n.title && !n.html));
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);

  // With the vault set up and unlocked, an import into Confidential is encrypted at rest
  if (label === 'http') {
    await p.evaluate(async () => { const v = await import('./js/encryption.js'); await v.setup('pin', { pin: '246810' }); await v.confirmRecoverySaved(); });
    await p.goto(url + '#/notes'); await p.waitForTimeout(800);
    await p.click('#main button:has-text("Import notes")'); await p.waitForTimeout(300);
    await p.setInputFiles('#imp-files', [path.join(FIX, 'Obsidian daily.md')]); await p.waitForSelector('.imp-preview');
    await p.selectOption('.modal select', 'confidential');
    await p.locator('.modal label:has-text("Skip notes I already imported") input').uncheck();
    await p.click('.modal-actions button:has-text("Import")'); await p.waitForTimeout(1000);
    const enc = (await readNotes(p)).filter(n => n.categoryId === 'confidential');
    const raw = JSON.stringify(enc);
    const dec = await p.evaluate(async () => (await (await import('./js/notes.js')).recentNotes(20)).filter(n => n.categoryId === 'confidential').map(n => n.title).join('|'));
    check('http: Confidential import is encrypted at rest and readable when unlocked', enc.length === 1 && enc[0].enc && !enc[0].importKey && !raw.includes('Daily devotion') && !raw.includes('John 3:16') && dec.includes('Daily devotion'), dec);
  }

  // Settings entry point, and nothing found
  await p.goto(url + '#/settings?s=storage'); await p.waitForTimeout(900);
  check(`${label}: Settings → Storage has import card`, (await p.textContent('#main')).includes('Import notes from other apps'));
  await p.click('#main button:has-text("Import notes")'); await p.waitForTimeout(300);
  await p.setInputFiles('#imp-files', [path.join(FIX, 'song.mp3')]); await p.waitForTimeout(800);
  check(`${label}: unsupported file → clear message`, (await p.textContent('body')).includes('No notes were found'));
  await p.keyboard.press('Escape');
  if (label === 'http') { await p.goto(url + '#/notes'); await p.waitForTimeout(900); await p.screenshot({ path: SHOTS + 'import-notes-list.png' }); }
  check(`${label}: no errors`, errs.length === 0, errs.join(' | '));
  await ctx.close();
}
summary(); await b.close();
