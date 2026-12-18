import { launch, check, go, clickBtn, summary, BASE } from './lib.mjs';
import { SHOTS } from './lib.mjs';
import os from 'os';
const TMP = os.tmpdir();
const { browser, ctx, page, errors } = await launch();
await go(page, '#/bible?b=1&c=1&t=web');
// All 66 books represented
const ot = await page.$$eval('select[aria-label="Book"] option', o => o.length);
await page.selectOption('select[aria-label="Testament"]', 'NT'); await page.waitForTimeout(800);
const nt = await page.$$eval('select[aria-label="Book"] option', o => o.map(x => x.textContent));
check('OT book dropdown has 39 books', ot === 39, `got ${ot}`);
check('NT book dropdown has 27 books', nt.length === 27 && nt[0] === 'Matthew' && nt[26] === 'Revelation', `got ${nt.length}`);
check('Testament change navigates to Matthew 1', (await page.textContent('.chapter-title')).trim() === 'Matthew 1');
await page.selectOption('select[aria-label="Book"]', '43'); await page.waitForTimeout(800);
await page.selectOption('select[aria-label="Chapter"]', '3'); await page.waitForTimeout(800);
check('Book + chapter dropdowns → John 3', (await page.textContent('.chapter-title')).trim() === 'John 3');
const v16 = await page.textContent('.verse[data-v="16"]');
check('John 3:16 WEB text correct', v16.includes('For God so loved the world, that he gave his one and only Son'), v16.slice(0, 80));
await page.selectOption('select[aria-label="Translation"]', 'kjv'); await page.waitForTimeout(900);
check('Translation switch to KJV', (await page.textContent('.verse[data-v="16"]')).includes('only begotten Son'));
await page.selectOption('select[aria-label="Translation"]', 'tl1905'); await page.waitForTimeout(900);
check('Translation switch to Ang Biblia 1905', (await page.textContent('.verse[data-v="16"]')).includes('Sapagka\'t gayon na lamang'));
await page.selectOption('select[aria-label="Translation"]', 'web'); await page.waitForTimeout(900);
await clickBtn(page, 'Next chapter'); await page.waitForTimeout(900);
check('Next chapter → John 4', (await page.textContent('.chapter-title')).trim() === 'John 4');
await clickBtn(page, 'Previous chapter'); await page.waitForTimeout(900);
check('Previous chapter → John 3', (await page.textContent('.chapter-title')).trim() === 'John 3');
// verse selection & actions
await page.click('.verse[data-v="16"]'); await page.click('.verse[data-v="17"]');
check('Verse selection shows action bar', await page.isVisible('.verse-actions') && (await page.textContent('.va-head')).includes('John 3:16-17'));
await clickBtn(page, 'Highlight', '.verse-actions'); await page.click('.hl-swatch.hl-green'); await page.waitForTimeout(500);
check('Highlight applied (green)', await page.$eval('.verse[data-v="16"]', e => e.classList.contains('hl-green')));
await page.click('.verse[data-v="16"]'); await page.click('.verse[data-v="17"]');
await clickBtn(page, 'Bookmark', '.verse-actions'); await page.waitForTimeout(500);
check('Bookmark marker shown', !!(await page.$('.verse[data-v="16"] .bm-mark')));
await page.click('.verse[data-v="16"]');
await clickBtn(page, 'Copy', '.verse-actions'); await page.waitForTimeout(300);
const clip = await page.evaluate(() => navigator.clipboard.readText());
check('Copy verse includes reference + translation', clip.includes('John 3:16 (WEB)') && clip.includes('For God so loved'), clip.slice(0, 90));
await page.keyboard.press('Escape');
// reference search
await page.fill('input[type="search"]', 'Ps 23:1'); await page.keyboard.press('Enter'); await page.waitForTimeout(1200);
check('Reference search "Ps 23:1" → Psalms 23', (await page.textContent('.chapter-title')).trim() === 'Psalms 23');
await page.fill('input[type="search"]', 'Juan 3:16'); await page.keyboard.press('Enter'); await page.waitForTimeout(1200);
check('Tagalog reference "Juan 3:16" → John 3', (await page.textContent('.chapter-title')).trim() === 'John 3');
check('Next chapter auto-marked John 3 as read', (await page.textContent('.reader')).includes('Chapter read ✓'));
await page.click('.reader button:has-text("Chapter read")'); await page.waitForTimeout(500);
check('Mark as read toggles off', (await page.textContent('.reader')).includes('Mark chapter as read'));

// Downloads: WEB full download
await go(page, '#/downloads');
const webCard = page.locator('article.tr-card', { hasText: 'World English Bible' });
await webCard.locator('button:has-text("Download")').click();
await page.waitForFunction(() => document.body.innerText.includes('downloaded — it now works offline'), null, { timeout: 60000 });
await page.waitForTimeout(800);
const st = await page.evaluate(async () => { const db = await import('./js/database.js'); return { books: (await db.getAll('bibleBooks')).length, tr: await db.get('translations', 'web') }; });
check('WEB downloaded: 66 books in IndexedDB', st.books === 66 && st.tr.books.length === 66, `books=${st.books}`);
check('Download card shows "Available offline"', await page.locator('article.tr-card', { hasText: 'World English Bible' }).locator('.badge-ok').count() === 1);
// Cancel + resume on KJV
await page.route('**/data/bibles/kjv/*.js', async r => { await new Promise(x => setTimeout(x, 120)); r.continue(); });
const kjv = page.locator('article.tr-card', { hasText: 'King James' });
await kjv.locator('button:has-text("Download")').click(); await page.waitForTimeout(900);
await kjv.locator('button:has-text("Cancel")').click().catch(() => {});
await page.waitForTimeout(1500);
const partial = await page.evaluate(async () => (await (await import('./js/database.js')).get('translations', 'kjv'))?.books?.length || 0);
check('KJV download can be cancelled (partial)', partial > 0 && partial < 66, `kjv books=${partial}`);
await page.locator('article.tr-card', { hasText: 'King James' }).locator('button:has-text("Resume download")').click();
await page.waitForFunction(() => document.body.innerText.includes('KJV downloaded'), null, { timeout: 60000 });
const full = await page.evaluate(async () => (await (await import('./js/database.js')).get('translations', 'kjv')).books.length);
check('KJV resume completes download', full === 66);

// Offline reading + search
await ctx.setOffline(true);
await go(page, '#/bible?b=19&c=23&t=web');
check('Offline: WEB Psalm 23 loads from IndexedDB', (await page.textContent('.verse[data-v="1"]')).includes('Yahweh is my shepherd') && (await page.textContent('.reader-head')).includes('Offline copy'));
await go(page, '#/bible?b=19&c=23&t=asv');
check('Offline: non-downloaded ASV shows clear explanation', (await page.textContent('.unavailable-box')).includes('not downloaded on this device'));
await go(page, '#/bible?b=43&c=1&t=web');
await page.fill('input[type="search"]', 'faith hope love'); await page.keyboard.press('Enter'); await page.waitForTimeout(2500);
const res = await page.$$eval('.result-list li', l => l.map(x => x.textContent));
check('Offline word search across downloaded translations', res.length > 0 && res.some(r => r.includes('1 Corinthians 13:13')), `${res.length} results`);
check('Offline indicator visible', await page.isVisible('#offline-pill'));
await ctx.setOffline(false);
// Delete translation
await go(page, '#/downloads');
await page.locator('article.tr-card', { hasText: 'King James' }).locator('button:has-text("Delete")').click();
await page.click('.modal-actions button:has-text("Delete")'); await page.waitForTimeout(800);
const after = await page.evaluate(async () => (await (await import('./js/database.js')).getAll('bibleBooks', 'trans', 'kjv')).length);
check('Delete translation removes its books', after === 0);
await page.setViewportSize({ width: 390, height: 844 });
await go(page, '#/bible?b=43&c=3&t=web');
await page.click('.verse[data-v="16"]');
await page.screenshot({ path: SHOTS + 'm-bible.png' });
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no console errors');
summary(); await browser.close();
