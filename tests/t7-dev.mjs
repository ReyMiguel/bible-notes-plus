import { chromium } from 'playwright';
import { pathToFileURL, fileURLToPath } from 'url';
import path from 'path';
import { SHOTS, BASE } from './lib.mjs';
const FILE = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html')).href;
import { check, summary } from './lib.mjs';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
for (const [label, url] of [['http', BASE], ['file', FILE]]) {
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(url + '#/home'); await p.waitForFunction(() => window.__bnpStarted, null, { timeout: 15000 }); await p.waitForTimeout(1500);
  check(`${label}: sidebar shows "Developed by Rey Miguel Querol"`, (await p.textContent('#sidebar-credit')).includes('Developed by Rey Miguel Querol'));
  await p.goto(url + '#/settings?s=about'); await p.waitForTimeout(1200);
  const about = await p.textContent('#main');
  check(`${label}: About shows developer card`, about.includes('About the developer') && about.includes('Bulacan State University') && about.includes('grandma') && about.includes('github.com/ReyMiguel') && about.includes('All rights reserved'));
  if (label === 'file') await p.screenshot({ path: SHOTS + 'about.png', fullPage: false });
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto(url + '#/home'); await p.waitForTimeout(1200);
  await p.click('.bottom-nav button'); await p.waitForTimeout(400);
  check(`${label}: mobile menu shows credit`, (await p.textContent('.modal')).includes('Developed by Rey Miguel Querol'));
  if (label === 'file') await p.screenshot({ path: SHOTS + 'm-more.png' });
  await p.keyboard.press('Escape');
  await p.goto(url + '#/settings?s=language'); await p.waitForTimeout(800); await p.click('button:has-text("Filipino / Tagalog")'); await p.waitForTimeout(800);
  check(`${label}: Tagalog credit`, (await p.textContent('.bottom-nav, body')).length > 0 && (await p.evaluate(() => document.getElementById('sidebar-credit').textContent)).includes('Ginawa ni'));
  await p.setViewportSize({ width: 1366, height: 768 });
  const stray = [];
  for (const r of ['#/home', '#/bible?b=43&c=3&t=web', '#/bible?b=43&c=3', '#/notes', '#/lessons', '#/ai', '#/downloads', '#/bookmarks', '#/plans', '#/calendar', '#/settings?s=appearance', '#/settings?s=bible', '#/settings?s=ai', '#/settings?s=security', '#/settings?s=storage', '#/settings?s=reminders', '#/settings?s=about']) {
    await p.goto(url + r); await p.waitForTimeout(900);
    const n = await p.evaluate(() => { let c = 0; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let x; while ((x = w.nextNode())) if (/^(null|undefined)$/.test(x.textContent.trim())) c++; return c; });
    if (n) stray.push(`${r}:${n}`);
  }
  check(`${label}: no stray "null"/"undefined" text on any page`, stray.length === 0, stray.join(' '));
  check(`${label}: no errors`, errs.length === 0, errs.join(' | '));
  await ctx.close();
}
summary(); await b.close();
