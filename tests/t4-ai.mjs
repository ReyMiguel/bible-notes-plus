import { launch, check, go, clickBtn, summary } from './lib.mjs';
import { SHOTS } from './lib.mjs';
import os from 'os';
const TMP = os.tmpdir();
const { browser, ctx, page, errors } = await launch();
// ---- Mock Gemini (tests OUR client code; not a real Gemini call) ----
let lastBody = null, lastHeaders = null, mode = 'ok';
await ctx.route('https://generativelanguage.googleapis.com/**', async (route) => {
  const req = route.request();
  if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash', displayName: 'Gemini 3.5 Flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }] }) });
  lastBody = JSON.parse(req.postData()); lastHeaders = req.headers();
  if (mode === 'badkey') return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }) });
  const md = '## Sermon Title — A Heart That Delights in Doing God\'s Will\n\n## Main Text\nPsalm 40:8\n\n## Lesson 1: Delight, not just duty\n> I delight to do your will, my God. Yes, your law is within my heart. (WEB)\n\nSee also John 4:34 (paraphrase) and Hezekiah 3:16 and John 3:99.\n\n## Closing Prayer\nLord, help us. Amen.';
  const chunks = md.match(/[\s\S]{1,40}/g);
  const body = chunks.map(c => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: c }] } }] })}\n\n`).join('') + `data: ${JSON.stringify({ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }] })}\n\n`;
  return route.fulfill({ status: 200, contentType: 'text/event-stream', body });
});
await go(page, '#/settings?s=ai');
await page.fill('input[placeholder="Paste key here"]', 'TEST-KEY-123');
await page.click('button:has-text("Save & test")');
await page.waitForFunction(() => document.body.innerText.includes('Connected to Gemini'), null, { timeout: 10000 });
check('API connection test lists generateContent models only', (await page.textContent('#main')).includes('1 models available'));
await go(page, '#/ai?mode=sermon&passage=Psalm%2040%3A8&t=web');
await page.click('button:has-text("Send")');
await page.waitForFunction(() => document.querySelectorAll('.msg-model .msg-actions').length === 1, null, { timeout: 15000 });
const userPrompt = lastBody.contents[0].parts[0].text;
check('Request sends key via header (not URL)', lastHeaders['x-goog-api-key'] === 'TEST-KEY-123');
check('Grounding: exact WEB text of Psalm 40:8 sent as SOURCE TEXT', userPrompt.includes('SOURCE TEXT — Psalm 40:8 (WEB)') && userPrompt.includes('I delight to do your will, my God'));
check('System instruction is Bible-centered with no-invention rule', lastBody.systemInstruction.parts[0].text.includes('Never invent a book, chapter, verse, or quotation'));
check('Sermon structure requested', userPrompt.includes('## Alternative Sermon Titles') && userPrompt.includes('Lesson 4'));
const resp = await page.textContent('.msg-model');
check('Streamed answer rendered as headings', (await page.$$('.msg-model .ai-text h3')).length >= 3);
check('Valid references linked', (await page.$$('.refs-panel a.chip-ok')).length >= 2);
check('Invalid reference flagged (John 3:99)', (await page.textContent('.refs-panel')).includes('John 3:99'));
check('Section regenerate buttons present', (await page.$$('button:has-text("Regenerate this section")')).length >= 2);
// regenerate one section
await page.click('button:has-text("Regenerate this section") >> nth=1');
await page.waitForFunction(() => document.body.innerText.includes('Section rewritten'), null, { timeout: 10000 });
check('Section regeneration request includes target heading', lastBody.contents[0].parts[0].text.includes('Rewrite ONLY the section titled'));
// follow up
await page.click('button:has-text("Simpler")');
await page.waitForFunction(() => document.querySelectorAll('.msg-model .msg-actions').length === 2, null, { timeout: 15000 });
check('Follow-up sends conversation history', lastBody.contents.length === 3 && lastBody.contents[1].role === 'model');
// save to lessons
await page.click('.msg-model >> nth=0 >> button:has-text("Save to Bible Lessons")');
await page.waitForSelector('.note-title-input');
check('Saved to Bible Lessons as editable note', (await page.$eval('select[aria-label="Category"]', s => s.value)) === 'lessons' && (await page.inputValue('.note-title-input')).includes('A Heart That Delights'));
check('Saved lesson keeps headings', (await page.$eval('.editor-area', e => e.querySelectorAll('h3').length)) >= 3);
// history persisted
await go(page, '#/ai');
check('Conversation saved in history', (await page.$$('.conv-list li a')).length === 1);
// bad key error + retry button
mode = 'badkey';
await page.fill('textarea', 'What does the Bible say about worry?'); await page.click('button:has-text("Send")');
await page.waitForSelector('.msg-model .warn-box', { timeout: 10000 });
check('Bad key → friendly error + Retry', (await page.textContent('.msg-model .warn-box')).includes('API key was not accepted') && !!(await page.$('.msg-model button:has-text("Retry")')));
mode = 'ok';
await page.click('.msg-model button:has-text("Retry")');
await page.waitForFunction(() => document.querySelectorAll('.msg-model .msg-actions').length >= 1 && !document.querySelector('.msg-model .warn-box'), null, { timeout: 10000 });
check('Retry works', true);
// offline handling
await ctx.setOffline(true);
await page.waitForTimeout(300);
check('Offline banner in AI view', await page.isVisible('.ai-main .warn-box'));
const before = lastBody;
await page.fill('textarea', 'test offline'); await page.click('button:has-text("Send")'); await page.waitForTimeout(500);
check('Offline: no request sent, clear message', lastBody === before && (await page.textContent('#toasts')).includes('offline'));
await ctx.setOffline(false);
// note → AI with consent
await go(page, '#/notes'); await page.click('button:has-text("New note") >> nth=0'); await page.waitForSelector('.note-title-input');
await page.fill('.note-title-input', 'Worry note'); await page.click('.editor-area'); await page.keyboard.type('Do not worry about tomorrow. Matthew 6:34'); await page.waitForTimeout(1200);
await clickBtn(page, 'AI tools'); await page.click('.modal-actions button:has-text("Summarize")');
await page.waitForSelector('.composer');
check('Note task attached but NOT auto-sent', (await page.textContent('.ai-main')).includes('Worry note') && (await page.$$('.msg')).length === 0);
await page.click('button:has-text("Send")');
await page.waitForFunction(() => document.querySelectorAll('.msg-model .msg-actions').length === 1, null, { timeout: 10000 });
check('Note text sent only after explicit Send', lastBody.contents[0].parts[0].text.includes('Do not worry about tomorrow'));
// ---- ESV client (mocked API to test parsing + 500-verse cache limit) ----
let esvCalls = 0;
await ctx.route('https://api.esv.org/**', async (route) => {
  esvCalls++; 
  const q = new URL(route.request().url()).searchParams.get('q');
  if (route.request().headers()['authorization'] !== 'Token ESVKEY') return route.fulfill({ status: 401, body: '{}' });
  const n = q.startsWith('Psalms 119') ? 176 : 30;
  const text = Array.from({ length: n }, (_, i) => `[${i + 1}] Mock verse ${i + 1} of ${q}.`).join(' ') + ' (ESV)';
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ passages: [text] }) });
});
await page.evaluate(async () => (await import('./js/database.js')).setSetting('esvKey', 'ESVKEY'));
await go(page, '#/bible?b=19&c=119&t=esv');
check('ESV chapter parsed into verses', (await page.textContent('.verse[data-v="176"]')).includes('Mock verse 176') && (await page.textContent('.copyright-notice')).includes('Crossway'));
for (const c of [118, 117, 116]) await go(page, `#/bible?b=19&c=${c}&t=esv`);
await go(page, '#/bible?b=19&c=115&t=esv');
const info = await page.evaluate(async () => (await import('./js/bible-downloads.js')).esvCacheInfo());
check('ESV cache never exceeds 500 verses', info.total <= 500, `${info.total} verses in ${info.chapters} chapters`);
const calls = esvCalls; await page.reload(); await page.waitForSelector('.verse'); await page.waitForTimeout(500);
check('Cached ESV chapter served without API call', esvCalls === calls && (await page.textContent('.reader-head')).includes('ESV (saved)'));
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no console errors');
summary(); await browser.close();
