// Gemini-powered, Bible-centered AI assistant.
// • Uses the user's own Gemini API key (stored only in this browser) or an optional secure backend proxy.
// • When a passage is given, the exact text of that passage in the chosen translation is sent with the request
//   and the model is told to quote ONLY from it. References in every answer are checked against real
//   book/chapter/verse counts and flagged if they don't exist.
import * as db from './database.js';
import { h, btn, clear, uid, toast, modal, copyText, fmtDate, emptyState, confirmDialog } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { getPrefs, savePrefs } from './prefs.js';
import { renderMarkdown, splitSections } from './markdown.js';
import { parseReference, formatRef, findReferences, bookName } from './bibleref.js';
import { getVerses, listReadable, translationAbbr, resolveReadable } from './bible-downloads.js';
import { createNote, printDocument } from './notes.js';
import { go } from './navigation.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';
export const FALLBACK_MODELS = ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'];

export const MODES = [
  ['qa', 'modeQA'], ['explain', 'modeExplain'], ['devotional', 'modeDevotional'], ['study', 'modeStudy'], ['sermon', 'modeSermon'],
  ['topic', 'modeTopic'], ['context', 'modeContext'], ['related', 'modeRelated'], ['questions', 'modeQuestions'], ['prayer', 'modePrayer'],
  ['summarize', 'modeSummarize'], ['improve', 'modeImprove'], ['organize', 'modeOrganize'],
];

let pendingTask = null;
/** Queue a note task (summarize / improve / organize). The user still presses Send explicitly. */
export function queueAiTask(task) { pendingTask = task; }

/* ------------------------------------------------------------------ */
/* Gemini API                                                          */
/* ------------------------------------------------------------------ */
export class AiError extends Error { constructor(msg, code) { super(msg); this.code = code; } }

async function credentials() {
  const p = getPrefs().ai;
  const key = await db.getSetting('geminiKey', '');
  if (p.proxyUrl) return { proxy: p.proxyUrl.replace(/\/+$/, ''), key: null };
  if (!key) throw new AiError(t('aiNoKey'), 'nokey');
  return { key, proxy: null };
}

function friendlyError(status, body) {
  const msg = body?.error?.message || '';
  if (status === 400 && /api key/i.test(msg)) return new AiError(t('aiErrKey'), 'badkey');
  if (status === 401 || status === 403) return new AiError(t('aiErrKey'), 'badkey');
  if (status === 404) return new AiError(t('aiErrModel'), 'model');
  if (status === 429) return new AiError(t('aiErrQuota'), 'quota');
  if (status >= 500) return new AiError(t('aiErrServer'), 'server');
  return new AiError(`${t('aiErrGeneric')} (HTTP ${status})`, 'http');
}

/** Stream text from Gemini. onText(chunk) is called as text arrives. Returns full text. */
export async function generate({ contents, system, signal, onText = () => { }, temperature = 0.6 }) {
  if (!navigator.onLine) throw new AiError(t('aiOffline'), 'offline');
  const { key, proxy } = await credentials();
  const model = getPrefs().ai.model || FALLBACK_MODELS[0];
  const url = `${proxy || API}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers['x-goog-api-key'] = key;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST', headers, signal,
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { temperature, maxOutputTokens: 16384 } }),
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new AiError(t('aiErrNetwork'), 'network');
  }
  if (!res.ok) { let body = null; try { body = await res.json(); } catch { } throw friendlyError(res.status, body); }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '', full = '', finish = null, blocked = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const json = line.slice(5).trim(); if (!json || json === '[DONE]') continue;
      let evt; try { evt = JSON.parse(json); } catch { continue; }
      if (evt.promptFeedback?.blockReason) blocked = evt.promptFeedback.blockReason;
      const cand = evt.candidates?.[0];
      if (cand?.finishReason) finish = cand.finishReason;
      for (const part of cand?.content?.parts || []) {
        if (part.thought || typeof part.text !== 'string') continue;
        full += part.text; onText(part.text, full);
      }
    }
  }
  if (!full && blocked) throw new AiError(t('aiBlocked'), 'blocked');
  if (!full && finish && finish !== 'STOP') throw new AiError(`${t('aiEmpty')} (${finish})`, 'empty');
  if (!full) throw new AiError(t('aiEmpty'), 'empty');
  return { text: full, finish };
}

export async function listModels(key, proxy) {
  const res = proxy ? await fetch(`${proxy.replace(/\/+$/, '')}/models`) : await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
  if (!res.ok) { let body = null; try { body = await res.json(); } catch { } throw friendlyError(res.status, body); }
  const d = await res.json();
  return (d.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map(m => ({ id: m.name.replace(/^models\//, ''), label: m.displayName || m.name }))
    .filter(m => /gemini/i.test(m.id) && !/(tts|image|audio|embedding|live|transcribe|veo|omni)/i.test(m.id));
}

/** Quick connection test: lists models and checks the selected one exists. */
export async function testConnection() {
  const { key, proxy } = await credentials();
  const models = await listModels(key, proxy);
  const sel = getPrefs().ai.model;
  return { count: models.length, models, selectedAvailable: models.some(m => m.id === sel) };
}

/* ------------------------------------------------------------------ */
/* Prompts                                                             */
/* ------------------------------------------------------------------ */
function systemInstruction(lang) {
  return `You are the Bible study assistant inside the "Bible Notes+" app. You help with Bible questions, passage explanations, devotionals, Bible studies, sermon preparation, prayer, and applying Scripture to everyday life.

GROUNDING RULES (always follow):
1. Ground every statement about what the Bible says in identifiable passages, always cited as Book Chapter:Verse (e.g., "Psalm 40:8", "John 3:16-17"). Use standard English book names.
2. Quote Scripture word-for-word ONLY from the "SOURCE TEXT" blocks supplied in the user's message, and name that translation in parentheses after the quotation. For any other verse, give the reference and summarize it in your own words, labelled "(paraphrase)". Never present remembered or invented wording as an exact quotation.
3. Never invent a book, chapter, verse, or quotation. If you are not certain a reference is correct, say so rather than guessing.
4. Keep these clearly separate and labelled where relevant: what the text says (Scripture), interpretation/explanation, and historical or cultural background (label it "Historical context" and do not present it as a biblical statement).
5. When Christians hold different interpretations, say so briefly and fairly. Do not present a debated interpretation as universally accepted.
6. If the Bible does not directly address the question, or the passage does not directly answer it, say so plainly before offering related principles.
7. Encourage the reader to read the full chapter/context of key passages.
8. If a request is not related to the Bible, faith, prayer, church life, or Christian living, politely explain that you are a Bible study assistant and offer a Bible-related way to help instead.
9. If a SOURCE NOTE says the passage text is unavailable, do not quote it — explain the limitation and paraphrase carefully with references.
10. Format with Markdown: "##" section headings, short paragraphs, numbered or bulleted lists, and ">" for quoted Scripture.
11. Write warmly and clearly, suitable for the stated audience. Respond in ${lang}.`;
}

const AUDIENCE = { personal: 'personal study (one reader)', youth: 'youth / teenagers', adults: 'adults', seniors: 'senior citizens (clear, warm, larger ideas over jargon)', church: 'a church congregation' };
const TONE = { simple: 'simple and easy to understand', conversational: 'conversational', devotional: 'devotional and reflective', pastoral: 'pastoral and encouraging', academic: 'academic and precise', sermon: 'sermon-style, suitable to preach' };
const DEPTH = { brief: 'brief', standard: 'moderately detailed', deep: 'in-depth and thorough' };
const LENGTH = { short: 'about 900–1,200 words', medium: 'about 1,800–2,400 words', long: 'about 3,000–4,000 words' };

function modeInstructions(mode, o) {
  const extras = [
    o.illustrations ? 'Include modern-day illustrations.' : 'Do not include illustrations.',
    o.prayer ? 'End with a short closing prayer.' : 'Do not include a closing prayer.',
    o.questions ? 'Include reflection questions.' : 'Do not include reflection questions.',
  ].join(' ');
  switch (mode) {
    case 'explain': return `TASK: Quick Explanation. Give a short, understandable explanation (150–250 words) of the passage: what it says, what it means, and one practical takeaway. Cite references.`;
    case 'devotional': return `TASK: Devotional. Write a Bible-centered devotional (400–700 words) with: ## Title, ## Scripture (quote from SOURCE TEXT if supplied), ## Reflection, ## Application for today${o.questions ? ', ## Reflection Questions' : ''}${o.prayer ? ', ## Prayer' : ''}. ${extras}`;
    case 'study': return `TASK: Bible Study, ${DEPTH[o.depth]}. Sections: ## Passage Overview, ## Literary & Historical Context (label historical information), ## Verse-by-Verse Observations, ## Key Themes, ## Cross-References (references with short paraphrases), ## Interpretation Notes (note differing views where they exist), ## Practical Lessons${o.questions ? ', ## Discussion Questions' : ''}${o.prayer ? ', ## Closing Prayer' : ''}. ${extras}`;
    case 'sermon': return `TASK: Full Sermon, ${LENGTH[o.length]}, with exactly ${o.lessons} numbered lessons. Use this structure with these "##" headings:
## Sermon Title — a catchy, meaningful title
## Main Text — the reference
## Scripture Reading — quote the relevant scripture from SOURCE TEXT (if no source text is available, say so and give the reference)
## Introduction — explain the central message
## Lesson 1: <title> … through ## Lesson ${o.lessons}: <title> — for EACH lesson: supporting Bible verses (references; quote only SOURCE TEXT), a deep spiritual explanation (several paragraphs, not one sentence)${o.illustrations ? ', a modern-day illustration' : ''}, and practical application
${o.illustrations ? '## Additional Sermon Illustration\n' : ''}## Alternative Sermon Titles — 3–5 options
## Closing Reflection
${o.questions ? '## Reflection Questions\n' : ''}## Memorable Closing Statement
${o.prayer ? '## Closing Prayer — end with "Amen."\n' : ''}Write substantial, spiritually meaningful content. Example of the expected quality: for Psalm 40:8 a sermon might be titled "A Heart That Delights in Doing God's Will", teaching that obedience is not merely an obligation but an expression of love for God, with lessons such as "God's will must become our delight, not just our duty" and "God's Word must be inside our hearts, not merely inside our Bibles."`;
    case 'topic': return `TASK: Topic-based Bible study on the given topic, ${DEPTH[o.depth]}. Sections: ## What the Bible Says (key passages with references), ## Key Passages Explained, ## Old Testament and New Testament Perspective, ## Where Christians Differ (if relevant), ## Application${o.questions ? ', ## Reflection Questions' : ''}${o.prayer ? ', ## Prayer' : ''}.`;
    case 'context': return `TASK: Historical and biblical context of the passage. Clearly separate ## What the Text Says, ## Literary Context (surrounding chapters, genre), ## Historical & Cultural Background (label as historical information, note uncertainty and sources of scholarly debate), ## Why the Context Matters.`;
    case 'related': return `TASK: Suggest 8–12 related Bible passages. For each: the reference, a one-line paraphrase (not a quotation), and why it is related. Only list references you are confident exist.`;
    case 'questions': return `TASK: Write 8–12 reflection and discussion questions on the passage/topic, grouped under ## Observation, ## Interpretation, ## Application. Cite the verses each question is based on.`;
    case 'prayer': return `TASK: Prayer assistance. Write a heartfelt prayer grounded in Scripture for the user's need, then list ## Scriptures to Pray (references with short paraphrases). Be gentle and pastoral.`;
    case 'summarize': return `TASK: Summarize the user's note (provided below) in clear bullet points, then list the Bible references it mentions. Do not add new teaching.`;
    case 'improve': return `TASK: Improve the user's note (provided below): fix grammar and clarity, organize it with headings, keep the author's meaning and voice, and keep every Bible reference. Do not invent quotations. Return the improved note in Markdown.`;
    case 'organize': return `TASK: Organize the user's note (provided below) into a clear Bible lesson: ## Title, ## Main Text, ## Key Points (numbered), ## Supporting Verses, ## Application${o.questions ? ', ## Discussion Questions' : ''}${o.prayer ? ', ## Prayer' : ''}. Keep the author's content and references.`;
    default: return `TASK: Answer the user's Bible question, ${DEPTH[o.depth]}. Start with a direct answer, then supporting passages with references, then a short application. If the Bible does not directly address it, say so.`;
  }
}

async function sourceBlock(passage, trans) {
  const ref = parseReference(passage || '');
  if (!ref) return { ref: null, text: passage ? `SOURCE NOTE: "${passage}" could not be recognised as a Bible reference.` : '' };
  const readable = await resolveReadable(trans);
  try {
    const r = await getVerses(readable, ref);
    const lines = r.items.filter(x => x.text).map(x => `${x.v} ${x.text}`).join('\n');
    const label = `${formatRef({ ...ref, ve: ref.ve || (ref.vs ? ref.vs : undefined) }, 'en')} (${translationAbbr(readable)})`;
    const note = readable !== trans ? `\nSOURCE NOTE: The requested ${translationAbbr(trans)} text was not available, so ${translationAbbr(readable)} is supplied instead. Say so when quoting.` : '';
    return { ref, trans: readable, text: `SOURCE TEXT — ${label}:\n${lines}${note}` };
  } catch (e) {
    return { ref, text: `SOURCE NOTE: The text of ${formatRef(ref, 'en')} in ${translationAbbr(trans)} is NOT available right now (${e.message}). Do not quote it.` };
  }
}

async function buildPrompt({ mode, passage, topic, message, trans, noteText }) {
  const o = getPrefs().ai;
  const src = await sourceBlock(passage, trans);
  const parts = [
    modeInstructions(mode, o),
    `AUDIENCE: ${AUDIENCE[o.audience] || 'adults'}. TONE: ${TONE[o.tone] || 'pastoral'}.`,
    passage ? `MAIN PASSAGE: ${passage}` : '',
    topic ? `TOPIC: ${topic}` : '',
    src.text,
    noteText ? `USER'S NOTE:\n"""\n${noteText.slice(0, 20000)}\n"""` : '',
    message ? `USER'S REQUEST: ${message}` : '',
  ].filter(Boolean);
  return { prompt: parts.join('\n\n'), sourceRef: src.ref, sourceTrans: src.trans };
}

/* ------------------------------------------------------------------ */
/* Conversations                                                       */
/* ------------------------------------------------------------------ */
export async function listConversations() { return (await db.getAll('conversations')).sort((a, b) => b.updatedAt - a.updatedAt); }
async function saveConversation(c) { c.updatedAt = Date.now(); await db.put('conversations', c); }
function newConversation() { return { id: uid(), title: t('newConversation'), createdAt: Date.now(), updatedAt: Date.now(), messages: [] }; }
function toContents(messages) {
  return messages.filter(m => !m.error && m.text).map(m => ({ role: m.role === 'model' ? 'model' : 'user', parts: [{ text: m.role === 'user' ? (m.prompt || m.text) : m.text }] }));
}

/* ------------------------------------------------------------------ */
/* View                                                                */
/* ------------------------------------------------------------------ */
export async function renderAI(main, params) {
  const prefs = getPrefs();
  const hasKey = !!(await db.getSetting('geminiKey', '')) || !!prefs.ai.proxyUrl;
  let conv = params.c ? await db.get('conversations', params.c) : null;
  if (!conv) conv = newConversation();
  let controller = null;

  const histList = h('ul', { class: 'conv-list' });
  const messagesEl = h('div', { class: 'messages', 'aria-live': 'polite' });
  const translations = await listReadable();

  /* Composer */
  const modeSel = h('select', { 'aria-label': t('responseMode') }, MODES.map(([v, k]) => h('option', { value: v, selected: v === (params.mode || prefs.ai.defaultMode) }, t(k))));
  const passageIn = h('input', { type: 'text', placeholder: t('passagePlaceholder'), value: params.passage || '', 'aria-label': t('biblePassage') });
  const transSel = h('select', { 'aria-label': t('translation') }, translations.map(x => h('option', { value: x.id, selected: x.id === (params.t || prefs.ai.translation) }, x.abbr)));
  const topicIn = h('input', { type: 'text', placeholder: t('topicPlaceholder'), 'aria-label': t('topic') });
  const msgIn = h('textarea', { rows: 3, placeholder: t('askPlaceholder'), 'aria-label': t('yourMessage') });
  const sendBtn = btn(t('send'), { icon: 'send', kind: 'primary', type: 'submit' });
  const stopBtn = btn(t('stop'), { icon: 'stop', kind: 'danger', onClick: () => controller?.abort(), attrs: { hidden: true } });
  const noteBox = h('div');
  let noteTask = pendingTask; pendingTask = null;
  if (noteTask) {
    modeSel.value = noteTask.kind;
    noteBox.append(h('div', { class: 'info-banner card' }, icon('note'),
      h('p', {}, t('noteAttached', { title: noteTask.title || t('untitled'), n: noteTask.text.length })),
      btn(t('remove'), { small: true, icon: 'x', onClick: () => { noteTask = null; clear(noteBox); } })));
  }
  const options = optionsPanel();
  const composer = h('form', { class: 'card composer', onsubmit: (e) => { e.preventDefault(); send(); } },
    noteBox,
    h('div', { class: 'composer-grid' },
      h('label', { class: 'field' }, h('span', {}, t('responseMode')), modeSel),
      h('label', { class: 'field' }, h('span', {}, t('biblePassage')), passageIn),
      h('label', { class: 'field' }, h('span', {}, t('translation')), transSel),
      h('label', { class: 'field' }, h('span', {}, t('topic')), topicIn)),
    h('label', { class: 'field' }, h('span', {}, t('yourMessage')), msgIn),
    options,
    h('div', { class: 'row wrap gap' }, sendBtn, stopBtn, h('span', { class: 'muted small grow' }, t('aiNeedsInternet'))));
  msgIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } });

  const suggestions = h('div', { class: 'chips' }, [
    [t('sugg1'), 'qa', '', ''], [t('sugg2'), 'sermon', 'Psalm 40:8', ''], [t('sugg3'), 'devotional', 'Philippians 4:6-7', ''],
    [t('sugg4'), 'topic', '', t('sugg4Topic')], [t('sugg5'), 'context', 'Daniel 3', ''], [t('sugg6'), 'prayer', '', ''],
    [t('sugg7'), 'related', 'Romans 8:28', ''], [t('sugg8'), 'study', 'John 15:1-11', ''],
  ].map(([label, mode, passage, topic]) => h('button', { type: 'button', class: 'chip', onclick: () => {
    modeSel.value = mode; passageIn.value = passage; topicIn.value = topic;
    if (mode === 'qa' || mode === 'prayer') msgIn.value = label;
    msgIn.focus();
  } }, label)));

  const offlineBanner = h('div', { class: 'warn-box', hidden: navigator.onLine }, icon('wifiOff'), h('p', {}, t('aiOfflineBanner')));
  const onNet = () => { offlineBanner.hidden = navigator.onLine; };
  window.addEventListener('online', onNet); window.addEventListener('offline', onNet);

  const side = h('aside', { class: 'ai-side card' },
    h('div', { class: 'row space-between' }, h('h2', {}, t('conversations'))),
    btn(t('newConversation'), { icon: 'plus', kind: 'primary', onClick: () => go('#/ai') }),
    histList);

  main.append(h('div', { class: 'ai-layout' }, side,
    h('section', { class: 'ai-main' },
      !hasKey ? h('div', { class: 'card setup-card' }, icon('key', 'big-icon'), h('h2', {}, t('aiSetupTitle')), h('p', {}, t('aiSetupText')),
        h('ol', {}, h('li', {}, t('aiSetupStep1'), ' ', h('a', { href: 'https://aistudio.google.com/app/apikey', target: '_blank', rel: 'noopener noreferrer' }, 'aistudio.google.com')), h('li', {}, t('aiSetupStep2')), h('li', {}, t('aiSetupStep3'))),
        btn(t('openAiSettings'), { icon: 'settings', kind: 'primary', onClick: () => go('#/settings?s=ai') })) : null,
      offlineBanner,
      h('div', { class: 'row space-between wrap gap conv-head' }, h('h2', { class: 'conv-title' }, conv.title),
        h('div', { class: 'row gap-sm' },
          conv.messages.length ? btn(t('clearConversation'), { icon: 'trash', small: true, onClick: clearConv }) : null)),
      messagesEl,
      conv.messages.length ? null : h('div', { class: 'card' }, h('h3', {}, t('suggestedPrompts')), suggestions),
      composer)));

  drawHistory(); drawMessages();

  async function drawHistory() {
    clear(histList);
    const all = await listConversations();
    if (!all.length) histList.append(h('li', { class: 'muted' }, t('noConversations')));
    for (const c of all) histList.append(h('li', { class: c.id === conv.id ? 'active' : '' },
      h('a', { href: `#/ai?c=${c.id}` }, h('span', {}, c.title), h('small', { class: 'muted' }, fmtDate(c.updatedAt, { dateStyle: 'medium' }))),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `${t('delete')} ${c.title}`, onclick: async () => {
        if (!(await confirmDialog(t('confirmDeleteConversation'), { danger: true, okLabel: t('delete') }))) return;
        await db.del('conversations', c.id); if (c.id === conv.id) go('#/ai'); else drawHistory();
      } }, icon('trash'), h('span', { class: 'btn-label' }, t('delete')))));
  }

  async function clearConv() {
    if (!(await confirmDialog(t('confirmClearConversation'), { danger: true, okLabel: t('clear') }))) return;
    conv.messages = []; await saveConversation(conv); go(`#/ai?c=${conv.id}`);
  }

  function drawMessages() {
    clear(messagesEl);
    conv.messages.forEach((m, i) => messagesEl.append(messageEl(m, i)));
  }

  function messageEl(m, i) {
    if (m.role === 'user') return h('div', { class: 'msg msg-user' }, h('div', { class: 'msg-meta' }, icon('chat'), h('span', {}, t('you')), m.modeLabel ? h('span', { class: 'badge' }, m.modeLabel) : null, m.passage ? h('span', { class: 'badge' }, `${m.passage} · ${translationAbbr(m.trans || 'web')}`) : null), h('p', { class: 'msg-text' }, m.text));
    const wrap = h('div', { class: 'msg msg-model' });
    wrap.append(h('div', { class: 'msg-meta' }, icon('ai'), h('span', {}, t('assistant')), m.stopped ? h('span', { class: 'badge badge-warn' }, t('stopped')) : null));
    if (m.error) {
      wrap.append(h('div', { class: 'warn-box', role: 'alert' }, icon('alert'), h('p', {}, m.error)), btn(t('retry'), { icon: 'refresh', kind: 'primary', onClick: () => regenerate(i) }));
      return wrap;
    }
    const body = h('div', { class: 'ai-text' });
    const sections = splitSections(m.text);
    const sectional = sections.length > 2 && m.mode && ['sermon', 'study', 'devotional', 'topic', 'organize'].includes(m.mode);
    sections.forEach((s, si) => {
      const sec = h('div', { class: 'ai-section' });
      sec.append(renderMarkdown(s.text));
      if (sectional && s.heading) sec.append(h('div', { class: 'section-tools' }, btn(t('regenerateSection'), { icon: 'refresh', small: true, kind: 'ghost', onClick: () => regenerateSection(i, si) })));
      body.append(sec);
    });
    wrap.append(body, referencesPanel(m.text, m.trans));
    wrap.append(h('div', { class: 'msg-actions' },
      btn(t('copy'), { icon: 'copy', small: true, onClick: async () => { (await copyText(m.text)) ? toast(t('copied'), 'success') : toast(t('copyFailed'), 'error'); } }),
      btn(t('saveAsNote'), { icon: 'note', small: true, onClick: () => saveAs(m, 'personal') }),
      btn(t('saveToLessons'), { icon: 'lessons', small: true, onClick: () => saveAs(m, 'lessons') }),
      btn(t('printPdf'), { icon: 'print', small: true, onClick: () => printDocument(titleOf(m.text), mdToHtml(m.text), t('aiGeneratedNotice')) }),
      btn(t('editText'), { icon: 'edit', small: true, onClick: () => editMessage(i) }),
      btn(t('regenerate'), { icon: 'refresh', small: true, onClick: () => regenerate(i) }),
      btn(t('simpler'), { icon: 'minus', small: true, onClick: () => followUp(t('simplerPrompt')) }),
      btn(t('deeper'), { icon: 'plus', small: true, onClick: () => followUp(t('deeperPrompt')) }),
      btn(t('askFollowUp'), { icon: 'chat', small: true, onClick: () => { modeSel.value = 'qa'; msgIn.focus(); msgIn.placeholder = t('followUpPlaceholder'); } })),
      h('p', { class: 'muted small' }, t('aiDisclaimer')));
    return wrap;
  }

  function referencesPanel(text, trans) {
    const refs = findReferences(text);
    if (!refs.length) return h('p', { class: 'refs-none muted small' }, t('noReferencesDetected'));
    const bad = refs.filter(r => !r.valid);
    return h('details', { class: 'refs-panel', open: bad.length > 0 },
      h('summary', {}, t('referencesFound', { n: refs.length }), bad.length ? h('span', { class: 'badge badge-warn' }, t('unverifiedRefs', { n: bad.length })) : h('span', { class: 'badge badge-ok' }, t('allRefsValid'))),
      h('p', { class: 'muted small' }, t('refsExplain')),
      h('div', { class: 'chips' }, refs.map(r => r.valid
        ? h('a', { class: 'chip chip-ok', href: `#/bible?b=${r.ref.b}&c=${r.ref.c}&v=${r.ref.vs}&ve=${r.ref.ve}&t=${trans || 'web'}` }, icon('check'), formatRef(r.ref))
        : h('span', { class: 'chip chip-bad', title: t('refDoesNotExist') }, icon('alert'), `${r.text} — ${t('refDoesNotExist')}`))));
  }

  async function send(overrides = {}) {
    if (controller) return;
    if (!navigator.onLine) { toast(t('aiOffline'), 'error'); return; }
    const mode = overrides.mode || modeSel.value;
    const message = overrides.message ?? msgIn.value.trim();
    const passage = overrides.passage ?? passageIn.value.trim();
    const topic = overrides.topic ?? topicIn.value.trim();
    const trans = transSel.value;
    if (!message && !passage && !topic && !noteTask) { toast(t('aiEmptyInput'), 'error'); msgIn.focus(); return; }
    if (passage && !parseReference(passage)) { toast(t('errBadReference'), 'error'); passageIn.focus(); return; }
    const { prompt } = await buildPrompt({ mode, passage, topic, message, trans, noteText: noteTask?.text });
    const label = t(MODES.find(x => x[0] === mode)[1]);
    const display = message || (noteTask ? `${label}: ${noteTask.title || t('untitled')}` : [label, passage, topic].filter(Boolean).join(' · '));
    conv.messages.push({ id: uid(), role: 'user', text: display, prompt, mode, modeLabel: label, passage, trans, at: Date.now() });
    if (conv.messages.length === 1) conv.title = (passage || topic || message || display).slice(0, 60);
    msgIn.value = ''; noteTask = null; clear(noteBox);
    await runModel(mode, trans);
  }

  async function followUp(text) { await send({ mode: 'qa', message: text, passage: '', topic: '' }); }

  async function runModel(mode, trans, replaceIndex = null) {
    const msg = { id: uid(), role: 'model', text: '', mode, trans, at: Date.now() };
    const history = replaceIndex === null ? conv.messages : conv.messages.slice(0, replaceIndex);
    if (replaceIndex === null) conv.messages.push(msg); else conv.messages[replaceIndex] = msg;
    drawMessages();
    const live = messagesEl.lastElementChild && replaceIndex === null ? messagesEl.lastElementChild : messagesEl.children[replaceIndex];
    clear(live).append(h('div', { class: 'msg-meta' }, icon('ai'), h('span', {}, t('assistant'))), h('div', { class: 'typing' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('generating')));
    const liveText = h('div', { class: 'ai-text' }); live.append(liveText);
    controller = new AbortController();
    sendBtn.hidden = true; stopBtn.hidden = false;
    let raf = 0;
    try {
      const r = await generate({
        contents: toContents(history), system: systemInstruction(getPrefs().ai.responseLang || 'English'), signal: controller.signal,
        onText: (_, full) => { msg.text = full; if (!raf) raf = requestAnimationFrame(() => { raf = 0; clear(liveText).append(renderMarkdown(msg.text)); }); },
      });
      msg.text = r.text;
      if (r.finish === 'MAX_TOKENS') msg.text += `\n\n_${t('aiTruncated')}_`;
    } catch (e) {
      if (e.name === 'AbortError') { msg.stopped = true; if (!msg.text) msg.error = t('aiStoppedEmpty'); }
      else { msg.error = e.message || String(e); msg.text = ''; }
    } finally {
      controller = null; sendBtn.hidden = false; stopBtn.hidden = true;
      cancelAnimationFrame(raf);
    }
    await saveConversation(conv);
    drawMessages(); drawHistory();
    if (location.hash !== `#/ai?c=${conv.id}`) history_replace(`#/ai?c=${conv.id}`);
  }

  async function regenerate(i) {
    if (controller) return;
    const prevUser = conv.messages.slice(0, i).reverse().find(m => m.role === 'user');
    await runModel(prevUser?.mode || 'qa', prevUser?.trans || 'web', i);
  }

  async function regenerateSection(i, si) {
    if (controller) return;
    const m = conv.messages[i];
    const sections = splitSections(m.text);
    const target = sections[si];
    const sectionEl = messagesEl.children[i].querySelectorAll('.ai-section')[si];
    clear(sectionEl).append(h('div', { class: 'typing' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('regeneratingSection')));
    controller = new AbortController(); sendBtn.hidden = true; stopBtn.hidden = false;
    try {
      const prevUser = conv.messages.slice(0, i).reverse().find(x => x.role === 'user');
      const prompt = `${prevUser?.prompt || ''}\n\nBelow is a response you wrote earlier. Rewrite ONLY the section titled "${target.heading}" so it is fresh and stronger, following all grounding rules. Return only that one section in Markdown, starting with the same "##" heading line.\n\nFULL RESPONSE:\n${m.text}`;
      const r = await generate({ contents: [{ role: 'user', parts: [{ text: prompt }] }], system: systemInstruction(getPrefs().ai.responseLang || 'English'), signal: controller.signal });
      let newText = r.text.trim();
      if (!/^#{1,4}\s/.test(newText)) newText = target.text.split('\n')[0] + '\n' + newText;
      sections[si] = { heading: target.heading, text: newText + '\n' };
      m.text = sections.map(s => s.text.replace(/\s+$/, '')).join('\n\n');
      await saveConversation(conv);
      toast(t('sectionRegenerated'), 'success');
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message, 'error');
    } finally { controller = null; sendBtn.hidden = false; stopBtn.hidden = true; drawMessages(); }
  }

  function editMessage(i) {
    const m = conv.messages[i];
    const ta = h('textarea', { rows: 18, class: 'mono-ish' }); ta.value = m.text;
    modal({
      title: t('editText'), wide: true, body: h('div', { class: 'stack' }, h('p', { class: 'muted' }, t('editTextHelp')), ta),
      actions: [{ label: t('cancel'), value: null }, { label: t('save'), kind: 'primary', onClick: async () => { m.text = ta.value; m.edited = true; await saveConversation(conv); drawMessages(); toast(t('saved'), 'success'); } }],
    });
  }

  async function saveAs(m, categoryId) {
    const n = await createNote({ title: titleOf(m.text), html: mdToHtml(m.text) + `<p><em>${t('aiGeneratedNotice')}</em></p>`, categoryId, source: 'ai' });
    if (n) { toast(categoryId === 'lessons' ? t('savedToLessons') : t('savedAsNote'), 'success'); go(`#/note/${n.id}`); }
  }

  function optionsPanel() {
    const o = { ...getPrefs().ai };
    const set = (k, v) => { o[k] = v; savePrefs({ ai: { [k]: v } }); };
    const sel = (k, label, opts) => h('label', { class: 'field' }, h('span', {}, label),
      h('select', { onchange: (e) => set(k, e.target.value) }, opts.map(([v, l]) => h('option', { value: v, selected: String(o[k]) === String(v) }, l))));
    const chk = (k, label) => h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: o[k], onchange: (e) => set(k, e.target.checked) }), h('span', {}, label));
    return h('details', { class: 'options' }, h('summary', {}, t('generationOptions')),
      h('div', { class: 'composer-grid' },
        sel('responseLang', t('responseLanguage'), [['English', 'English'], ['Filipino (Tagalog)', 'Filipino (Tagalog)'], ['Taglish (mix of Tagalog and English)', 'Taglish'], ['Cebuano', 'Cebuano'], ['Spanish', 'Español']]),
        sel('lessons', t('numberOfLessons'), [3, 4, 5, 6, 7].map(n => [n, String(n)])),
        sel('depth', t('explanationDepth'), [['brief', t('depthBrief')], ['standard', t('depthStandard')], ['deep', t('depthDeep')]]),
        sel('audience', t('audience'), [['personal', t('audPersonal')], ['youth', t('audYouth')], ['adults', t('audAdults')], ['seniors', t('audSeniors')], ['church', t('audChurch')]]),
        sel('tone', t('writingStyle'), [['simple', t('toneSimple')], ['conversational', t('toneConversational')], ['devotional', t('toneDevotional')], ['pastoral', t('tonePastoral')], ['academic', t('toneAcademic')], ['sermon', t('toneSermon')]]),
        sel('length', t('sermonLength'), [['short', t('lenShort')], ['medium', t('lenMedium')], ['long', t('lenLong')]])),
      h('div', { class: 'row wrap gap' }, chk('illustrations', t('includeIllustrations')), chk('prayer', t('includePrayer')), chk('questions', t('includeQuestions'))));
  }

  const onPop = () => { };
  return () => { controller?.abort(); window.removeEventListener('online', onNet); window.removeEventListener('offline', onNet); void onPop; };
}

function history_replace(hash) { history.replaceState(null, '', hash); }

function titleOf(md) {
  const m = /^#{1,4}\s+(?:Sermon Title\s*[—:-]\s*)?(.+)$/m.exec(md);
  let title = m ? m[1] : (md.split('\n').find(l => l.trim()) || t('untitled'));
  // If the first heading is the "Sermon Title" label, use the next non-empty line.
  if (/^sermon title$/i.test(title.trim())) { const after = md.split(/^#{1,4}\s+Sermon Title.*$/m)[1] || ''; title = after.split('\n').find(l => l.trim()) || title; }
  return title.replace(/[#*_>`]/g, '').trim().slice(0, 120);
}
export function mdToHtml(md) { const d = document.createElement('div'); d.append(renderMarkdown(md)); return d.innerHTML; }
export { bookName };
