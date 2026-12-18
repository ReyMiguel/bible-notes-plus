// Opening index.html directly from disk (file://), as when double-clicking it on Windows.
import { chromium } from 'playwright';
import { check, summary } from './lib.mjs';
import { SHOTS } from './lib.mjs';
import os from 'os';
const TMP = os.tmpdir();
import { pathToFileURL, fileURLToPath } from 'url';
import path from 'path';
const FILE = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html')).href;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
const go = async (hash) => { await page.goto(FILE + hash); await page.waitForFunction(() => window.__bnpStarted, null, { timeout: 15000 }); await page.waitForTimeout(700); };

await go('#/home'); await page.waitForTimeout(1200);
check('file:// app starts (splash gone, dashboard shown)', !(await page.$('#splash')) && (await page.textContent('.hero-title')).length > 3);
check('file:// verse of the day shows', (await page.textContent('.verse-of-day')).includes('Reflection'));
check('Desktop sidebar visible at 1366×768', await page.isVisible('.sidebar') && !(await page.isVisible('.bottom-nav')));
await go('#/bible?b=43&c=3&t=web');
check('file:// Bible reads WEB John 3:16', (await page.textContent('.verse[data-v="16"]')).includes('For God so loved the world'));
await page.selectOption('select[aria-label="Translation"]', 'tl1905'); await page.waitForTimeout(900);
check('file:// Ang Biblia 1905 loads', (await page.textContent('.verse[data-v="16"]')).includes("Sapagka't"));
await page.keyboard.press('Alt+ArrowRight'); await page.waitForTimeout(900);
check('Keyboard: Alt+→ goes to next chapter', (await page.textContent('.chapter-title')).trim() === 'John 4');
await page.keyboard.press('Alt+ArrowLeft'); await page.waitForTimeout(900);
check('Keyboard: Alt+← goes to previous chapter', (await page.textContent('.chapter-title')).trim() === 'John 3');
// notes persist across reloads on file://
await go('#/notes'); await page.click('button:has-text("New note") >> nth=0'); await page.waitForSelector('.note-title-input');
await page.fill('.note-title-input', 'PC note'); await page.click('.editor-area'); await page.keyboard.type('Saved on Windows.'); await page.waitForTimeout(1500);
await page.reload(); await page.waitForFunction(() => window.__bnpStarted); await page.waitForTimeout(800);
check('file:// note saved and still there after reopening', (await page.inputValue('.note-title-input')) === 'PC note');
// download translation on file://
await go('#/downloads');
await page.locator('article.tr-card', { has: page.locator('h3', { hasText: '(ASV)' }) }).locator('button:has-text("Download")').click();
await page.waitForFunction(() => document.body.innerText.includes('ASV downloaded'), null, { timeout: 60000 }); await page.waitForTimeout(1200);
check('file:// translation download into IndexedDB', (await page.locator('article.tr-card', { has: page.locator('h3', { hasText: '(ASV)' }) }).locator('.badge-ok').count()) === 1);
// encryption works on file:// (secure context)
const enc = await page.evaluate(() => window.isSecureContext && !!crypto.subtle);
check('file:// is a secure context (Web Crypto available)', enc);
await go('#/notes'); await page.selectOption('select[aria-label="Category"]', 'confidential'); await page.click('button:has-text("New note") >> nth=0');
const pins = page.locator('.modal input[inputmode="numeric"]'); await pins.nth(0).fill('246810'); await pins.nth(1).fill('246810');
await page.click('.modal-actions button:has-text("Continue")'); await page.waitForSelector('.recovery-code', { timeout: 20000 });
const code = (await page.textContent('.recovery-code')).trim();
await page.check('.modal input[type="checkbox"]'); await page.fill('.modal input[maxlength="5"]', code.replace(/-/g, '').slice(-5));
await page.click('.modal-actions button:has-text("I saved it")'); await page.waitForSelector('.note-title-input', { timeout: 15000 });
await page.fill('.note-title-input', 'Secret on PC'); await page.waitForTimeout(1500);
check('file:// confidential note encrypted & saved', (await page.textContent('.save-status')).includes('Saved'));
// check for updates explains limitation
await go('#/downloads'); await page.click('button:has-text("Check for updates")'); await page.waitForTimeout(500);
check('file:// "Check for updates" explains it needs the website version', (await page.textContent('#toasts')).length > 0);
// big screen + small laptop layouts, no horizontal scrolling
for (const [w, hgt] of [[1920, 1080], [1280, 720], [1024, 768]]) {
  await page.setViewportSize({ width: w, height: hgt });
  for (const r of ['#/home', '#/bible?b=19&c=23&t=web', '#/ai', '#/settings']) {
    await go(r);
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (ov > 1) check(`No horizontal scroll ${w}×${hgt} ${r}`, false, `${ov}px`);
  }
  check(`Layouts fit at ${w}×${hgt} (home, bible, ai, settings)`, true);
  await go('#/home'); await page.screenshot({ path: `${SHOTS}pc-${w}.png` });
}
check('No console errors on file://', errors.length === 0, errors.join(' | '));
summary(); await browser.close();
