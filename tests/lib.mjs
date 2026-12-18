import { chromium } from 'playwright';
import fs from 'fs';
fs.mkdirSync(new URL('./shots/', import.meta.url), { recursive: true });
export const BASE = process.env.BNP_URL || 'http://127.0.0.1:8765/index.html';
export const SHOTS = new URL('./shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
export async function launch(opts = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, ...opts });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(`[console] ${m.text()}`); });
  page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
  return { browser, ctx, page, errors };
}
export const results = [];
export function check(name, cond, extra = '') { results.push({ name, ok: !!cond, extra }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); }
export async function go(page, hash) { await page.goto(BASE + hash); await page.waitForSelector('#main > *', { timeout: 10000 }); await page.waitForTimeout(600); }
export async function clickBtn(page, text, scope = 'body') { await page.locator(`${scope} button:has-text("${text}"), ${scope} a.btn:has-text("${text}")`).first().click(); }
export function summary() { const f = results.filter(r => !r.ok); console.log(`\n${results.length - f.length}/${results.length} passed`); if (f.length) console.log('FAILED:\n' + f.map(x => ' - ' + x.name + ' ' + x.extra).join('\n')); }
