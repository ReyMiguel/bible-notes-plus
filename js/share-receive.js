// Receive notes that other apps share to Bible Notes+ (Android Share menu → "Bible Notes+").
//  • Android app (APK): the ShareReceiver native plugin (native-android/ShareReceiverPlugin.java) hands over
//    the shared text / files; a "shareReceived" event tells a running app that something arrived.
//  • Installed web app (PWA): manifest "share_target" → the service worker keeps the share in the
//    'bnp-share-inbox' cache and reloads the page with ?shared=<id>.
// The user then picks where the note goes: Personal, Confidential, Bible Lessons, another category, or a new one.
import { h, btn, clear, toast, modal, alertDialog } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { sanitizeHTML } from './sanitize.js';
import { listCategories, categoryName, editCategoryDialog } from './categories.js';
import { SECURE_CAT } from './notes.js';
import { ensureUnlocked } from './vault-ui.js';
import { parseFiles, importNotes, imageToDataUrl, textToHtml } from './importer.js';
import { go } from './navigation.js';
import { isNative } from './native.js';

const SHARE_INBOX = 'bnp-share-inbox';
const queue = [];
let showing = false;

/* ------------------------------------------------------------------ */
/* Turning a share into notes                                           */
/* ------------------------------------------------------------------ */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CHECK_RE = /^\s*(?:[☐☑☒✓✔□■▢◻◼]|\[[ xX✓]\]|[-*]\s+\[[ xX]\])\s*/;
const DONE_RE = /^\s*(?:[☑☒✓✔■◼]|\[[xX✓]\]|[-*]\s+\[[xX]\])/;

/** Plain text → note HTML: paragraphs, line breaks, clickable links, and checklists (☐ / ☑ / [ ] / [x]). */
export function sharedTextToHtml(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [], list = [];
  const linkify = (s) => esc(s).replace(/\bhttps?:\/\/[^\s<>"']+/g, (u) => `<a href="${u}">${u}</a>`);
  const flushPara = () => { if (para.length) out.push(`<p>${para.map(linkify).join('<br>')}</p>`); para = []; };
  const flushList = () => {
    if (list.length) out.push('<ul class="checklist">' + list.map(l => `<li data-checked="${l.done ? 1 : 0}"${l.done ? ' class="checked"' : ''}>${linkify(l.text)}</li>`).join('') + '</ul>');
    list = [];
  };
  for (const line of lines) {
    if (CHECK_RE.test(line)) { flushPara(); list.push({ done: DONE_RE.test(line), text: line.replace(CHECK_RE, '') }); continue; }
    flushList();
    if (!line.trim()) flushPara(); else para.push(line);
  }
  flushPara(); flushList();
  return sanitizeHTML(out.join('')) || textToHtml(text);
}

function titleAndBody(subject, text) {
  let title = String(subject || '').trim();
  let body = String(text || '').replace(/\r\n?/g, '\n');
  if (title) {
    // Many apps (e.g. Google Keep) repeat the title as the first line of the text.
    const first = body.split('\n')[0].trim();
    if (first === title) body = body.split('\n').slice(1).join('\n').replace(/^\n+/, '');
    return { title, body };
  }
  const lines = body.split('\n');
  const firstIdx = lines.findIndex(l => l.trim());
  if (firstIdx < 0) return { title: '', body: '' };
  if (CHECK_RE.test(lines[firstIdx])) return { title: t('shareChecklist'), body }; // keep every checklist item
  const first = lines[firstIdx].trim();
  const rest = lines.slice(firstIdx + 1).join('\n').replace(/^\n+/, '');
  if (first.length <= 80) return { title: first, body: rest.trim() ? rest : first };
  return { title: first.slice(0, 60).replace(/\s+\S*$/, '') + '…', body };
}

const b64ToBlob = (b64, type) => {
  const bin = atob(b64); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: type || 'application/octet-stream' });
};

/**
 * share = { title?, text?, html?, url?, files: [File], skipped?: [string] }
 * Returns { notes: [{title, html, source}], skipped: [string] }
 */
export async function shareToNotes(share) {
  const notes = [];
  const skipped = [...(share.skipped || [])];
  const images = [], docs = [];
  for (const f of share.files || []) ((/^image\//.test(f.type) || /\.(png|jpe?g|gif|webp|heic)$/i.test(f.name)) ? images : docs).push(f);

  // Text (and links) shared directly
  let text = share.text || '';
  if (share.url && !text.includes(share.url)) text = (text ? text + '\n' : '') + share.url;
  if (text.trim() || share.html) {
    const { title, body } = titleAndBody(share.title, text);
    const html = share.html ? sanitizeHTML(share.html) : (body.trim() ? sharedTextToHtml(body) : '');
    notes.push({ title: title || t('shareUntitled'), html, source: 'share' });
  }

  // Pictures: added to the shared text's note, or one note per picture
  for (const img of images) {
    const data = await imageToDataUrl(img);
    if (!data) { skipped.push(`${img.name}: ${t('shareImageFailed')}`); continue; }
    const tag = `<p><img src="${data}" alt="${esc(img.name)}"></p>`;
    if (notes.length === 1 && notes[0].source === 'share') notes[0].html += tag;
    else notes.push({ title: share.title?.trim() || t('sharePicture'), html: tag, source: 'share' });
  }

  // Files: .txt, .md, .html, .docx, Keep / Notion / Simplenote exports (.zip, .json)
  if (docs.length) {
    const res = await parseFiles(docs);
    for (const n of res.notes) notes.push(n);
    for (const s of res.skipped) skipped.push(`${s.name}: ${s.reason}`);
    // A single shared file + the app's subject line: use the subject as the title.
    if (res.notes.length === 1 && !text.trim() && share.title?.trim()) res.notes[0].title = share.title.trim();
  }
  return { notes, skipped };
}

/* ------------------------------------------------------------------ */
/* Dialog: where should the note go?                                    */
/* ------------------------------------------------------------------ */
async function showShareDialog(share) {
  if (share.error) { await alertDialog(`${t('shareFailed')}: ${share.error}`, t('shareTitle')); return; }
  let parsed;
  try { parsed = await shareToNotes(share); }
  catch (e) { await alertDialog(`${t('shareFailed')}: ${e.message || e}`, t('shareTitle')); return; }
  const { notes, skipped } = parsed;
  if (!notes.length) {
    await alertDialog(t('shareNothing') + (skipped.length ? '\n\n' + skipped.slice(0, 8).map(s => '• ' + s).join('\n') : ''), t('shareTitle'));
    return;
  }

  const single = notes.length === 1;
  const titleInput = single ? h('input', { type: 'text', class: 'input-lg', value: notes[0].title, maxlength: 300, 'aria-label': t('noteTitle'), id: 'share-title' }) : null;
  const excerpt = single ? notes[0].html.replace(/<img[^>]*>/g, ' 🖼 ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() : '';
  const hasPicture = single && /<img/i.test(notes[0].html);
  const cats = await listCategories();
  const status = h('p', { class: 'error-text', 'aria-live': 'polite' });
  let busy = false;

  const preview = single
    ? h('div', { class: 'share-preview' },
      h('label', { class: 'field' }, h('span', {}, t('noteTitle')), titleInput),
      excerpt ? h('p', { class: 'share-excerpt' }, excerpt.length > 280 ? excerpt.slice(0, 280) + '…' : excerpt) : null,
      hasPicture ? h('p', { class: 'muted small' }, t('shareHasPicture')) : null)
    : h('div', { class: 'share-preview' },
      h('p', {}, h('strong', {}, t('shareManyNotes', { n: notes.length }))),
      h('ul', { class: 'plain-list share-many' }, notes.slice(0, 50).map(n => h('li', {}, '• ' + (n.title || t('untitled'))))),
      notes.length > 50 ? h('p', { class: 'muted small' }, t('shareAndMore', { n: notes.length - 50 })) : null);

  let m;
  const saveTo = async (categoryId, label) => {
    if (busy) return;
    busy = true; status.textContent = '';
    try {
      if (categoryId === SECURE_CAT && !(await ensureUnlocked())) { busy = false; return; }
      if (single && titleInput.value.trim()) notes[0].title = titleInput.value.trim();
      const r = await importNotes(notes, { categoryId, keepDates: false, skipDuplicates: false });
      m.close('saved');
      toast(single ? t('shareSavedTo', { cat: label }) : t('shareSavedManyTo', { n: r.added, cat: label }), 'success', 5000);
      if (skipped.length) toast(t('shareSomeSkipped', { n: skipped.length }), 'info', 6000);
      go(single ? `#/note/${r.ids[0]}` : `#/notes?cat=${encodeURIComponent(categoryId)}`);
    } catch (e) {
      status.textContent = `${t('shareFailed')}: ${e.message || e}`;
      busy = false;
    }
  };

  const catButton = (c) => {
    const label = categoryName(c);
    return h('button', {
      type: 'button', class: 'btn share-cat', style: `--cat:${c.color || 'var(--accent)'}`, 'data-cat': c.id,
      onclick: () => saveTo(c.id, label),
    }, h('span', { class: 'share-cat-emoji', 'aria-hidden': 'true' }, c.emoji || '📝'), h('span', { class: 'btn-label' }, label),
      c.id === SECURE_CAT ? h('small', { class: 'muted' }, t('shareEncrypted')) : null);
  };
  const order = ['personal', SECURE_CAT, 'lessons'];
  const main = order.map(id => cats.find(c => c.id === id)).filter(Boolean);
  const others = cats.filter(c => !order.includes(c.id));

  const body = h('div', { class: 'stack' },
    preview,
    h('h3', { class: 'share-ask' }, single ? t('shareWhere') : t('shareWhereMany')),
    h('div', { class: 'share-cats' }, main.map(catButton)),
    others.length ? h('div', { class: 'share-cats share-cats-others' }, others.map(catButton)) : null,
    h('div', { class: 'share-cats' },
      h('button', {
        type: 'button', class: 'btn share-cat share-cat-new', onclick: async () => {
          if (busy) return;
          const cat = await editCategoryDialog(null);
          if (cat && cat.id) await saveTo(cat.id, categoryName(cat));
        },
      }, icon('plus'), h('span', { class: 'btn-label' }, t('shareNewCategory')))),
    status,
    skipped.length ? h('details', {}, h('summary', {}, t('impSkippedN', { n: skipped.length })),
      h('ul', { class: 'plain-list small' }, skipped.slice(0, 50).map(s => h('li', {}, s)))) : null);

  await new Promise((resolve) => {
    m = modal({ title: single ? t('shareTitle') : t('shareTitleMany'), body, wide: true, actions: [{ label: t('cancel'), value: null }], onClose: resolve });
  });
}

async function enqueue(share) {
  queue.push(share);
  if (showing) return;
  showing = true;
  try { while (queue.length) await showShareDialog(queue.shift()); }
  finally { showing = false; }
}

/* ------------------------------------------------------------------ */
/* Sources                                                              */
/* ------------------------------------------------------------------ */
const plugin = (method) => window.Capacitor.nativePromise('ShareReceiver', method, {});

async function pullNative() {
  let res;
  try { res = await plugin('getPending'); } catch (e) { console.warn('ShareReceiver unavailable', e); return; }
  const s = res && res.share;
  if (!s) return;
  if (s.error) { enqueue({ error: s.error }); return; }
  const files = (s.files || []).map(f => new File([b64ToBlob(f.base64, f.mime)], f.name || 'shared-file', { type: f.mime || '', lastModified: Date.now() }));
  enqueue({ title: s.title, text: s.text, html: s.html, files, skipped: s.skipped || [] });
}

async function pullWebInbox() {
  const params = new URLSearchParams(location.search);
  const id = params.get('shared');
  if (!id) return;
  history.replaceState(null, '', location.pathname + location.hash); // don't re-import on reload
  if (id === 'error' || !('caches' in window)) { enqueue({ error: t('shareReadFailed') }); return; }
  const cache = await caches.open(SHARE_INBOX);
  const metaRes = await cache.match(`/share-inbox/${id}/share.json`);
  if (!metaRes) return; // already handled (e.g. page restored from history)
  const meta = await metaRes.json();
  const files = [];
  for (const f of meta.files || []) {
    const r = await cache.match(f.key);
    if (r) files.push(new File([await r.blob()], f.name || 'shared-file', { type: f.type || '', lastModified: Date.now() }));
  }
  // Delete everything in the inbox — shared notes are not kept in the cache.
  for (const req of await cache.keys()) await cache.delete(req);
  enqueue({ title: meta.title, text: meta.text, url: meta.url, files });
}

export function startShareReceiver() {
  if (isNative()) {
    try { window.Capacitor.addListener('ShareReceiver', 'shareReceived', () => pullNative()); } catch (e) { console.warn(e); }
    pullNative();
  } else if (/^https?:$/.test(location.protocol)) {
    pullWebInbox().catch(e => enqueue({ error: e.message || String(e) }));
  }
}
