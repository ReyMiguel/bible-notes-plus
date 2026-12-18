import { launch, check, go, clickBtn, summary } from './lib.mjs';
import { SHOTS } from './lib.mjs';
import os from 'os';
const TMP = os.tmpdir();
const { browser, ctx, page, errors } = await launch();
await go(page, '#/notes');
await page.selectOption('select[aria-label="Category"]', 'confidential'); await page.waitForTimeout(400);
await page.click('button:has-text("New note") >> nth=0');
// setup wizard
await page.waitForSelector('.modal');
check('Setup wizard appears for first confidential note', (await page.textContent('.modal')).includes('Set up Confidential notes'));
const pins = page.locator('.modal input[inputmode="numeric"]');
await pins.nth(0).fill('1234'); await pins.nth(1).fill('1234');
await page.click('.modal-actions button:has-text("Continue")'); await page.waitForTimeout(300);
check('Short PIN rejected', (await page.textContent('.modal .error-text')).includes('6 to 12 digits'));
await pins.nth(0).fill('246810'); await pins.nth(1).fill('246810');
await page.click('.modal-actions button:has-text("Continue")');
await page.waitForSelector('.recovery-code', { timeout: 20000 });
const code = (await page.textContent('.recovery-code')).trim();
check('Recovery code generated (25 chars, 5 groups)', /^[0-9A-Z]{5}(-[0-9A-Z]{5}){4}$/.test(code), code);
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.modal button:has-text("Download as file")')]);
check('Recovery code downloadable', (await dl.suggestedFilename()).includes('recovery-code'));
await page.click('.modal-actions button:has-text("I saved it")'); await page.waitForTimeout(200);
check('Must confirm saving recovery code', (await page.textContent('.modal .error-text')).length > 0);
await page.check('.modal input[type="checkbox"]'); await page.fill('.modal input[maxlength="5"]', 'WRONG');
await page.click('.modal-actions button:has-text("I saved it")'); await page.waitForTimeout(200);
check('Retype mismatch rejected', (await page.textContent('.modal .error-text')).includes('do not match'));
await page.fill('.modal input[maxlength="5"]', code.replace(/-/g, '').slice(-5));
await page.click('.modal-actions button:has-text("I saved it")');
await page.waitForSelector('.note-title-input', { timeout: 15000 });
await page.fill('.note-title-input', 'My secret prayer');
await page.click('.editor-area'); await page.keyboard.type('Lord, please help me with SECRETWORD123.');
await page.waitForTimeout(1800);
check('Confidential note saved', (await page.textContent('.save-status')).includes('Saved'));
const raw = await page.evaluate(async () => { const db = await import('./js/database.js'); const all = await db.getAll('notes'); const v = await db.get('vault', 'meta'); return { all: JSON.stringify(all), vault: JSON.stringify(v) }; });
check('Encrypted at rest: no plaintext title/content in IndexedDB', !raw.all.includes('SECRETWORD123') && !raw.all.includes('My secret prayer') && raw.all.includes('"enc"'));
check('PIN not stored in vault metadata', !raw.vault.includes('246810') && raw.vault.includes('PBKDF2'));
// lock
await page.click('#lock-pill button'); await page.waitForTimeout(800);
check('Manual lock leaves editor', page.url().includes('#/notes'));
check('Locked notes hidden from list', (await page.textContent('#main')).includes('locked') && !(await page.textContent('#main')).includes('My secret prayer'));
// wrong PIN
await page.click('.locked-banner button:has-text("Unlock")'); await page.waitForSelector('.modal');
await page.fill('.modal input[type="password"]', '111111'); await page.click('.modal-actions button:has-text("Unlock")');
await page.waitForFunction(() => document.querySelector('.modal .error-text')?.textContent.includes('not correct'), null, { timeout: 15000 });
check('Invalid PIN rejected', true);
await page.fill('.modal input[type="password"]', '246810'); await page.click('.modal-actions button:has-text("Unlock")');
await page.waitForSelector('.modal', { state: 'detached', timeout: 15000 }); await page.waitForTimeout(500);
check('Correct PIN unlocks', (await page.textContent('#main')).includes('My secret prayer'));
// auto-lock
await page.evaluate(async () => { const v = await import('./js/encryption.js'); v.setAutoLockMinutes(0.02); });
await page.waitForTimeout(2200);
check('Automatic lock after inactivity', await page.evaluate(async () => !(await import('./js/encryption.js')).isUnlocked()));
await page.evaluate(async () => { const v = await import('./js/encryption.js'); v.setAutoLockMinutes(5); });
// recovery code
await go(page, '#/notes');
await page.click('.locked-banner button:has-text("Unlock")'); await page.waitForSelector('.modal');
await page.click('.modal button:has-text("Forgot? Use your recovery code")');
await page.waitForSelector('.modal input.mono');
await page.fill('.modal input.mono', 'AAAAA-BBBBB-CCCCC-DDDDD-EEEEE'); await page.click('.modal-actions button:has-text("Continue")');
await page.waitForFunction(() => document.querySelector('.modal .error-text')?.textContent.includes('not correct'), null, { timeout: 15000 });
check('Wrong recovery code rejected', true);
await page.fill('.modal input.mono', code.toLowerCase().replace(/-/g, ' '));
await page.click('.modal-actions button:has-text("Continue")');
await page.waitForSelector('.radio-cards', { timeout: 20000 });
await page.waitForTimeout(400); check('Recovery code accepted → set new protection', (await page.locator('.modal').last().textContent()).includes('Change PIN / password'));
await page.click('.modal .radio-card:has-text("Password") >> nth=0');
await page.fill('.modal input[autocomplete="new-password"] >> nth=0', 'NewPassw0rd!'); await page.fill('.modal input[autocomplete="new-password"] >> nth=1', 'NewPassw0rd!');
await page.click('.modal-actions button:has-text("Continue")');
await page.waitForSelector('.recovery-code', { timeout: 20000 });
const code2 = (await page.textContent('.recovery-code')).trim();
await page.check('.modal input[type="checkbox"]'); await page.fill('.modal input[maxlength="5"]', code2.replace(/-/g, '').slice(-5));
await page.click('.modal-actions button:has-text("I saved it")'); await page.waitForTimeout(800);
await page.evaluate(async () => (await import('./js/encryption.js')).lock());
const ok = await page.evaluate(async () => { const v = await import('./js/encryption.js'); try { await v.unlock({ password: 'NewPassw0rd!' }); } catch (e) { return e.message; } const n = await (await import('./js/notes.js')).recentNotes(5); return n.map(x => x.title).join('|'); });
check('Note readable with new password after recovery', ok.includes('My secret prayer'), ok);
const oldCode = await page.evaluate(async (c) => { const v = await import('./js/encryption.js'); v.lock(); try { await v.unlockWithRecovery(c); return 'opened'; } catch { return 'rejected'; } }, code);
check('Old recovery code no longer works', oldCode === 'rejected');
// TOTP RFC 6238 test vector (SHA1, secret "12345678901234567890", T=59 → 94287082 (8 digits) → 6-digit 287082)
const totp = await page.evaluate(async () => { const v = await import('./js/encryption.js'); const s = v.base32Encode(new TextEncoder().encode('12345678901234567890')); return [await v.totpCode(s, 59000), await v.totpCode(s, 1111111109000), await v.totpCode(s, 2000000000000)]; });
check('TOTP matches RFC 6238 vectors', totp.join(',') === '287082,081804,279037', totp.join(','));
// enable TOTP and require at unlock
const t2 = await page.evaluate(async () => {
  const v = await import('./js/encryption.js'); await v.unlock({ password: 'NewPassw0rd!' });
  const s = v.newTotpSecret(); await v.enableTotp(s); v.lock();
  let r1, r2;
  try { await v.unlock({ password: 'NewPassw0rd!', totp: '000000' }); r1 = 'opened'; } catch (e) { r1 = e.message; }
  try { await v.unlock({ password: 'NewPassw0rd!', totp: await v.totpCode(s) }); r2 = 'opened'; } catch (e) { r2 = e.message; }
  await v.disableTotp(); return [r1, r2];
});
check('Authenticator code required when enabled', t2[0] === 'BAD_TOTP' && t2[1] === 'opened', t2.join(','));
// Settings > Security renders
await go(page, '#/settings?s=security');
check('Security settings show status', (await page.textContent('#main')).includes('Locked with Password'));
// lockout after many attempts
const lo = await page.evaluate(async () => { const v = await import('./js/encryption.js'); v.lock(); let last; for (let i = 0; i < 6; i++) { try { await v.unlock({ password: 'bad' + i }); } catch (e) { last = e.message; } } return [last, v.lockoutRemaining() > 0]; });
check('Repeated failures trigger temporary lockout', lo[0] === 'LOCKOUT' && lo[1], lo.join(','));
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no console errors');
summary(); await browser.close();
