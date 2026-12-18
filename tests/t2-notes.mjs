import { launch, check, go, clickBtn, summary } from './lib.mjs';
import { SHOTS } from './lib.mjs';
import os from 'os';
const TMP = os.tmpdir();
const { browser, ctx, page, errors } = await launch();
await go(page, '#/notes');
await page.click('button:has-text("New note") >> nth=0');
await page.waitForSelector('.note-title-input');
check('New note opens editor', page.url().includes('#/note/'));
const noteUrl = page.url();
await page.fill('.note-title-input', 'Sunday sermon notes');
await page.click('.editor-area');
await page.keyboard.type('Pastor spoke about grace. ');
await page.keyboard.press('Control+B'); await page.keyboard.type('Grace is a gift.'); await page.keyboard.press('Control+B');
await page.waitForTimeout(1500);
check('Autosave indicator shows Saved', (await page.textContent('.save-status')).includes('Saved'));
// toolbar: heading + bullet list + checklist + table + divider
await page.keyboard.press('Enter');
await page.selectOption('select[aria-label="Style"]', 'h3'); await page.keyboard.type('Main points');
await page.keyboard.press('Enter');
await page.click('button[aria-label="Bullets"]'); await page.keyboard.type('Point one');
await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
await page.click('button[aria-label="Checklist"]');
await page.click('button[aria-label="Divider"]');
await page.click('button[aria-label="Table"]'); await page.click('.modal-actions button:has-text("Insert")');
await page.waitForTimeout(400);
const html = await page.$eval('.editor-area', e => e.innerHTML);
check('Bold applied', /<(b|strong)[^>]*>Grace is a gift\.<\/(b|strong)>|font-weight:\s*bold[^>]*>Grace is a gift/.test(html), html.slice(0, 200));
check('Heading inserted', await page.$eval('.editor-area', e => (e.querySelector('h3')?.textContent || '').includes('Main points')));
check('Bullet list inserted', await page.$eval('.editor-area', e => !!e.querySelector('ul:not(.checklist) li') && e.querySelector('ul:not(.checklist) li').textContent.includes('Point one')), html.slice(0,400));
check('Checklist inserted', html.includes('class="checklist"'));
check('Table inserted', html.includes('<table class="note-table"'));
check('Divider inserted', html.includes('<hr'));
// insert Bible verse
await page.click('button[aria-label="Insert Bible verse"]');
await page.fill('.modal input[name="ref"]', 'Ephesians 2:8-9');
await page.selectOption('.modal select[name="trans"]', 'web');
await page.click('.modal-actions button:has-text("Insert")'); await page.waitForTimeout(1200);
const vq = await page.$eval('.editor-area', e => e.querySelector('.verse-quote')?.textContent || '');
check('Bible verse inserted with reference + translation', vq.includes('for by grace you have been saved through faith') && vq.includes('Ephesians 2:8-9 (WEB)'), vq.slice(0, 120));
// sanitize paste
await page.click('.editor-area');
await page.evaluate(() => {
  const dt = new DataTransfer(); dt.setData('text/html', '<p onclick="alert(1)">Safe <b>bold</b><script>window.__xss=1</script><img src=x onerror="window.__xss=2"><a href="javascript:alert(1)">bad</a></p>');
  document.querySelector('.editor-area').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
});
await page.waitForTimeout(500);
const after = await page.$eval('.editor-area', e => e.innerHTML);
check('Pasted HTML sanitized (no script/onerror/javascript:)', !/script|onerror|onclick|javascript:/i.test(after) && after.includes('Safe') && (await page.evaluate(() => window.__xss)) === undefined);
// undo
await page.keyboard.type('XYZ'); await page.click('button[aria-label="Undo"]'); await page.waitForTimeout(200);
check('Undo works', !(await page.$eval('.editor-area', e => e.textContent)).includes('XYZ'));
await page.waitForTimeout(1500);
// appearance per note
await clickBtn(page, 'Appearance'); await page.locator('.modal input[type="checkbox"]').first().check(); await page.click('.modal-actions button:has-text("Save")'); await page.waitForTimeout(1500);
// reload persistence
await page.reload(); await page.waitForSelector('.note-title-input'); await page.waitForTimeout(800);
check('Note persists after reload (title)', (await page.inputValue('.note-title-input')) === 'Sunday sermon notes');
const reHtml = await page.$eval('.editor-area', e => e.innerHTML);
check('Note persists after reload (content + verse)', reHtml.includes('Grace is a gift') && reHtml.includes('verse-quote'));
check('Per-note background style saved', (await page.$eval('.editor-area', e => e.style.background)) !== '');
// pin + favorite + duplicate
await clickBtn(page, 'Pin'); await page.waitForTimeout(500);
await clickBtn(page, 'Favorite'); await page.waitForTimeout(500);
await clickBtn(page, 'Duplicate'); await page.waitForTimeout(1200);
check('Duplicate creates copy', (await page.inputValue('.note-title-input')).includes('(Copy)'));
// trash the duplicate
await clickBtn(page, 'Delete', '.editor-actions'); await page.click('.modal-actions button:has-text("Move to Trash")'); await page.waitForTimeout(1000);
await page.selectOption('select[aria-label="Show"]', 'trash'); await page.waitForTimeout(600);
check('Trash shows deleted note', (await page.textContent('.notes-grid')).includes('(Copy)'));
await page.click('.note-card button:has-text("Restore")'); await page.waitForTimeout(600);
await page.selectOption('select[aria-label="Show"]', 'active'); await page.waitForTimeout(600);
check('Restore from trash works', (await page.$$('.note-card')).length === 2);
await page.selectOption('select[aria-label="Show"]', 'pinned'); await page.waitForTimeout(500);
check('Pinned filter', (await page.$$('.note-card')).length === 1);
await page.selectOption('select[aria-label="Show"]', 'active');
await page.fill('input[type="search"]', 'grace'); await page.waitForTimeout(600);
check('Search by content', (await page.$$('.note-card')).length >= 1);
await page.fill('input[type="search"]', 'zzzznotthere'); await page.waitForTimeout(600);
check('Search no-match', (await page.$$('.note-card')).length === 0);
await page.fill('input[type="search"]', '');
// archive
await page.goto(noteUrl); await page.waitForSelector('.note-title-input');
await clickBtn(page, 'Archive', '.editor-actions'); await page.waitForTimeout(1000);
await page.selectOption('select[aria-label="Show"]', 'archived'); await page.waitForTimeout(500);
check('Archive works', (await page.textContent('.notes-grid')).includes('Sunday sermon notes'));
await page.click('.note-card button:has-text("Unarchive")'); await page.waitForTimeout(500);
// custom categories
await page.selectOption('select[aria-label="Show"]', 'active');
await clickBtn(page, 'Manage categories');
await page.click('.modal button:has-text("New category")');
await page.fill('.modal input[name="name"]', 'Prayer Requests');
await page.click('.modal-actions button:has-text("Save") >> nth=-1'); await page.waitForTimeout(600);
check('Custom category created', (await page.textContent('.cat-manage')).includes('Prayer Requests'));
await page.locator('.cat-row', { hasText: 'Prayer Requests' }).locator('button:has-text("Edit")').click();
await page.fill('.modal input[name="name"] >> nth=-1', 'Prayer List');
await page.click('.modal-actions button:has-text("Save") >> nth=-1'); await page.waitForTimeout(600);
check('Category renamed', (await page.textContent('.cat-manage')).includes('Prayer List'));
await page.locator('.cat-row', { hasText: 'Prayer List' }).locator('button:has-text("Move up")').click(); await page.waitForTimeout(500);
const order = await page.$$eval('.cat-row-name', e => e.map(x => x.textContent));
check('Category reordered', order.indexOf('Prayer List') === 2, order.join(','));
await page.locator('.cat-row', { hasText: 'Prayer List' }).locator('button:has-text("Delete")').click();
await page.click('.modal-actions button:has-text("Delete") >> nth=-1'); await page.waitForTimeout(600);
check('Category deleted', !(await page.textContent('.cat-manage')).includes('Prayer List'));
check('Default categories cannot be deleted (no button)', (await page.locator('.cat-row', { hasText: 'Personal' }).locator('button:has-text("Delete")').count()) === 0);
await page.keyboard.press('Escape');
// lessons
await go(page, '#/lessons'); await page.click('button:has-text("New lesson") >> nth=0'); await page.waitForSelector('.note-title-input');
check('New lesson defaults to Bible Lessons category', (await page.$eval('select[aria-label="Category"]', s => s.value)) === 'lessons');
await page.fill('.note-title-input', 'Lesson: Grace'); await page.waitForTimeout(1300);
// print / PDF
await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
await clickBtn(page, 'Print / PDF'); await page.waitForTimeout(300);
check('Print / PDF builds print view and calls print()', await page.evaluate(() => window.__printed === 1));
// calendar
await go(page, '#/calendar');
check('Calendar shows today with notes', (await page.$$('.cal-cell.today.has')).length === 1 && (await page.textContent('#main')).includes('Sunday sermon notes'));
// dashboard
await go(page, '#/home');
const dash = await page.textContent('#main');
check('Dashboard recent notes + lessons + favorites', dash.includes('Sunday sermon notes') && dash.includes('Lesson: Grace'));
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no console errors');
summary(); await browser.close();
