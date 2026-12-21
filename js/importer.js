// Import notes from other apps: Google Keep (Takeout), Simplenote, Notion, Obsidian, plain text,
// Markdown, Word (.docx) and HTML — as single files or inside .zip archives.
// Everything runs locally in the browser; nothing is uploaded. All imported HTML is sanitized.
import { h, btn, clear, toast, modal, alertDialog, uid } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { sanitizeHTML } from './sanitize.js';
import { renderMarkdown } from './markdown.js';
import { listCategories, categoryName } from './categories.js';
import { saveNote, allNoteRecords, SECURE_CAT } from './notes.js';
import { ensureUnlocked } from './vault-ui.js';

const MAX_TOTAL_BYTES = 500 * 1024 * 1024;
const MAX_NOTES = 5000;
const TEXT_EXT = /\.(txt|text)$/i, MD_EXT = /\.(md|markdown)$/i, HTML_EXT = /\.html?$/i, DOCX_EXT = /\.docx$/i, JSON_EXT = /\.json$/i, ZIP_EXT = /\.zip$/i;
const IMG_EXT = /\.(png|jpe?g|gif|webp)$/i;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const baseName = (p) => p.split('/').pop();
const stripExt = (n) => n.replace(/\.[^.]+$/, '');

/* ------------------------------------------------------------------ */
/* Minimal ZIP reader (stored + deflate), using the browser's DecompressionStream */
/* ------------------------------------------------------------------ */
export async function readZip(blob) {
  const size = blob.size;
  const tailLen = Math.min(size, 65557);
  const tail = new DataView(await blob.slice(size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error(t('impErrZip'));
  const count = tail.getUint16(eocd + 10, true);
  const cdSize = tail.getUint32(eocd + 12, true);
  const cdOffset = tail.getUint32(eocd + 16, true);
  if (cdOffset === 0xffffffff || count === 0xffff) throw new Error(t('impErrZip64'));
  const cd = new DataView(await blob.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const entries = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    const method = cd.getUint16(p + 10, true);
    const compSize = cd.getUint32(p + 20, true);
    const uncompSize = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true), extraLen = cd.getUint16(p + 30, true), commentLen = cd.getUint16(p + 32, true);
    const localOffset = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue; // folder
    entries.push({
      name, size: uncompSize,
      async blob() {
        const lh = new DataView(await blob.slice(localOffset, localOffset + 30).arrayBuffer());
        if (lh.getUint32(0, true) !== 0x04034b50) throw new Error(t('impErrZip'));
        const start = localOffset + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
        const raw = blob.slice(start, start + compSize);
        if (method === 0) return raw;
        if (method !== 8) throw new Error(t('impErrZipMethod'));
        return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      },
      async text() { return (await this.blob()).text(); },
    });
  }
  return entries;
}

/* ------------------------------------------------------------------ */
/* Converters → { title, html, createdAt?, updatedAt?, pinned?, archived?, source } */
/* ------------------------------------------------------------------ */
export function textToHtml(text) {
  return String(text).replace(/\r\n?/g, '\n').split(/\n{2,}/).map(par => `<p>${esc(par).replace(/\n/g, '<br>')}</p>`).join('');
}

function stripFrontmatter(md) {
  const m = /^---\s*\n([\s\S]*?)\n---\s*\n?/.exec(md);
  if (!m) return { body: md, meta: {} };
  const meta = {};
  for (const line of m[1].split('\n')) { const kv = /^(\w[\w-]*):\s*(.*)$/.exec(line); if (kv) meta[kv[1].toLowerCase()] = kv[2].replace(/^["']|["']$/g, ''); }
  return { body: md.slice(m[0].length), meta };
}

export function markdownToHtml(md) {
  const div = document.createElement('div');
  div.append(renderMarkdown(md));
  // "- [ ] task" / "- [x] done" → checklist items
  for (const ul of div.querySelectorAll('ul')) {
    const items = [...ul.children];
    if (items.length && items.every(li => /^\[( |x|X)\]\s?/.test(li.textContent))) {
      ul.className = 'checklist';
      for (const li of items) {
        const done = /^\[(x|X)\]/.test(li.textContent);
        const first = li.firstChild;
        if (first && first.nodeType === 3) first.textContent = first.textContent.replace(/^\[( |x|X)\]\s?/, '');
        li.dataset.checked = done ? '1' : '0';
        if (done) li.classList.add('checked');
      }
    }
  }
  return div.innerHTML;
}

function titleFromText(text, fallback) {
  const first = String(text).split('\n').map(s => s.trim()).find(Boolean) || '';
  return first.length && first.length <= 90 ? first.replace(/^#+\s*/, '') : fallback;
}
// Notion adds a 32-character id to file names: "My page 1a2b3c...e.md"
const cleanTitle = (name) => stripExt(baseName(name)).replace(/\s+[0-9a-f]{32}$/i, '').replace(/_/g, ' ').trim() || t('untitled');

function fromText(name, text, mtime) {
  const title = cleanTitle(name);
  return { title, html: textToHtml(text), createdAt: mtime, updatedAt: mtime, source: 'text' };
}
function fromMarkdown(name, md, mtime) {
  const { body, meta } = stripFrontmatter(md);
  let content = body;
  let title = meta.title || cleanTitle(name);
  const h1 = /^#\s+(.+)\n?/.exec(content.trimStart());
  if (h1 && (!meta.title)) { title = h1[1].trim(); content = content.trimStart().slice(h1[0].length); }
  const created = Date.parse(meta.created || meta.date || '') || mtime;
  return { title, html: markdownToHtml(content), createdAt: created, updatedAt: mtime, source: 'markdown' };
}
async function fromHtml(name, html, mtime, findFile) {
  const doc = new DOMParser().parseFromString(sanitizeForParse(html), 'text/html');
  let title = doc.querySelector('title')?.textContent?.trim() || '';
  const h1 = doc.body.querySelector('h1');
  if (!title && h1) title = h1.textContent.trim();
  if (h1 && h1.textContent.trim() === title) h1.remove();
  // Images stored next to the page (Notion / Keep exports) become embedded pictures.
  for (const img of doc.body.querySelectorAll('img')) {
    const src = img.getAttribute('src') || '';
    if (/^(data:|https:)/i.test(src)) continue;
    let rel = src; try { rel = decodeURIComponent(src); } catch { /* keep raw */ }
    const f = findFile && findFile(rel);
    const data = f ? await imageToDataUrl(await f.blob()) : null;
    if (data) img.setAttribute('src', data); else img.remove();
  }
  return { title: title || cleanTitle(name), html: sanitizeHTML(doc.body.innerHTML), createdAt: mtime, updatedAt: mtime, source: 'html' };
}
// Drop scripts/handlers before DOMParser sees them (DOMParser never runs scripts; this just keeps it quiet).
const sanitizeForParse = (html) => String(html).replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');

/* ---- Word (.docx) ---- */
export async function fromDocx(name, blob, mtime) {
  const entries = await readZip(blob);
  const docEntry = entries.find(e => e.name === 'word/document.xml');
  if (!docEntry) throw new Error(t('impErrDocx'));
  const xml = new DOMParser().parseFromString(await docEntry.text(), 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const kids = (el, local) => [...el.childNodes].filter(n => n.namespaceURI === W && n.localName === local);
  const kid = (el, local) => kids(el, local)[0];
  const on = (rPr, local) => { const e = rPr && kid(rPr, local); return !!e && e.getAttributeNS(W, 'val') !== 'false' && e.getAttributeNS(W, 'val') !== '0'; };
  let title = '';
  const runHtml = (r) => {
    let txt = '';
    for (const n of r.childNodes) {
      if (n.namespaceURI !== W) continue;
      if (n.localName === 't') txt += esc(n.textContent);
      else if (n.localName === 'tab') txt += ' ';
      else if (n.localName === 'br') txt += '<br>';
    }
    if (!txt) return '';
    const rPr = kid(r, 'rPr');
    if (on(rPr, 'b')) txt = `<b>${txt}</b>`;
    if (on(rPr, 'i')) txt = `<i>${txt}</i>`;
    if (rPr && kid(rPr, 'u') && kid(rPr, 'u').getAttributeNS(W, 'val') !== 'none') txt = `<u>${txt}</u>`;
    if (on(rPr, 'strike')) txt = `<s>${txt}</s>`;
    return txt;
  };
  const paraHtml = (p) => {
    let inner = '';
    for (const n of p.childNodes) {
      if (n.namespaceURI !== W) continue;
      if (n.localName === 'r') inner += runHtml(n);
      else if (n.localName === 'hyperlink') for (const r of kids(n, 'r')) inner += runHtml(r);
    }
    const pPr = kid(p, 'pPr');
    const style = pPr && kid(pPr, 'pStyle') ? kid(pPr, 'pStyle').getAttributeNS(W, 'val') : '';
    const list = pPr && kid(pPr, 'numPr');
    return { inner, style, list: !!list };
  };
  const out = [];
  let inList = false;
  const body = xml.getElementsByTagNameNS(W, 'body')[0];
  for (const node of body ? body.childNodes : []) {
    if (node.namespaceURI !== W) continue;
    if (node.localName === 'p') {
      const { inner, style, list } = paraHtml(node);
      if (list) { if (!inList) { out.push('<ul>'); inList = true; } out.push(`<li>${inner}</li>`); continue; }
      if (inList) { out.push('</ul>'); inList = false; }
      if (/^Title$/i.test(style) && !title) { title = node.textContent.trim(); continue; }
      const hm = /^Heading([1-3])$/i.exec(style);
      if (hm) out.push(`<h${+hm[1] + 1}>${inner}</h${+hm[1] + 1}>`);
      else if (/Quote/i.test(style)) out.push(`<blockquote><p>${inner}</p></blockquote>`);
      else out.push(`<p>${inner || '<br>'}</p>`);
    } else if (node.localName === 'tbl') {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push('<table class="note-table"><tbody>');
      for (const tr of kids(node, 'tr')) {
        out.push('<tr>');
        for (const tc of kids(tr, 'tc')) out.push(`<td>${kids(tc, 'p').map(p => paraHtml(p).inner).join('<br>')}</td>`);
        out.push('</tr>');
      }
      out.push('</tbody></table>');
    }
  }
  if (inList) out.push('</ul>');
  const coreEntry = entries.find(e => e.name === 'docProps/core.xml');
  let created = mtime;
  if (coreEntry) {
    const core = await coreEntry.text();
    const m = /<dcterms:created[^>]*>([^<]+)</.exec(core); if (m && Date.parse(m[1])) created = Date.parse(m[1]);
    const tm = /<dc:title>([^<]*)</.exec(core); if (!title && tm && tm[1].trim()) title = tm[1].trim();
  }
  return { title: title || cleanTitle(name), html: sanitizeHTML(out.join('')), createdAt: created, updatedAt: mtime, source: 'word' };
}

/* ---- Google Keep (Takeout) ---- */
function isKeepJson(o) { return o && typeof o === 'object' && ('textContent' in o || 'listContent' in o || 'textContentHtml' in o) && ('userEditedTimestampUsec' in o || 'createdTimestampUsec' in o || 'isTrashed' in o); }
async function fromKeep(o, findFile) {
  let html = '';
  if (o.textContentHtml) html = sanitizeHTML(o.textContentHtml);
  else if (o.textContent) html = textToHtml(o.textContent);
  if (Array.isArray(o.listContent) && o.listContent.length) {
    html += '<ul class="checklist">' + o.listContent.map(i => `<li data-checked="${i.isChecked ? 1 : 0}"${i.isChecked ? ' class="checked"' : ''}>${esc(i.text)}</li>`).join('') + '</ul>';
  }
  for (const a of o.attachments || []) {
    const f = findFile && findFile(a.filePath);
    if (f && /^image\//.test(a.mimetype || '') ) { const data = await imageToDataUrl(await f.blob()); if (data) html += `<p><img src="${data}" alt="${esc(a.filePath)}"></p>`; }
  }
  if (Array.isArray(o.annotations)) for (const an of o.annotations) if (an.url && /^https?:/i.test(an.url)) html += `<p><a href="${esc(an.url)}">${esc(an.title || an.url)}</a></p>`;
  if (Array.isArray(o.labels) && o.labels.length) html += `<p><small>${esc(t('impLabels'))}: ${o.labels.map(l => esc(l.name)).join(', ')}</small></p>`;
  const us = (v) => (v ? Math.round(Number(v) / 1000) : undefined);
  return {
    title: (o.title || '').trim() || titleFromText(o.textContent || '', t('impKeepNote')),
    html, createdAt: us(o.createdTimestampUsec) || us(o.userEditedTimestampUsec), updatedAt: us(o.userEditedTimestampUsec),
    pinned: !!o.isPinned, archived: !!o.isArchived, trashed: !!o.isTrashed, source: 'keep',
  };
}

/* ---- Simplenote ---- */
function isSimplenote(o) { return o && typeof o === 'object' && Array.isArray(o.activeNotes); }
function fromSimplenote(o) {
  return o.activeNotes.map(n => {
    const content = String(n.content || '');
    const lines = content.replace(/\r\n?/g, '\n').split('\n');
    const title = (lines[0] || '').trim().slice(0, 120) || t('untitled');
    const rest = lines.slice(1).join('\n').replace(/^\n+/, '');
    const html = (n.markdown ? markdownToHtml(rest) : textToHtml(rest)) + (n.tags?.length ? `<p><small>${esc(t('impLabels'))}: ${n.tags.map(esc).join(', ')}</small></p>` : '');
    return { title, html, createdAt: Date.parse(n.creationDate) || undefined, updatedAt: Date.parse(n.lastModified) || undefined, pinned: !!n.pinned, source: 'simplenote' };
  });
}

export async function imageToDataUrl(blob, maxDim = 1200) {
  if (blob.size > 15 * 1024 * 1024) return null;
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } catch { return null; }
}

/* ------------------------------------------------------------------ */
/* Collect notes from files (and zips, including one level of nested zips — Notion) */
/* ------------------------------------------------------------------ */
export async function parseFiles(files, onProgress = () => { }) {
  const notes = [], skipped = [];
  let total = 0;
  for (const f of files) total += f.size;
  if (total > MAX_TOTAL_BYTES) throw new Error(t('impErrTooBig'));

  // Normalise everything into "virtual files" {name, size, mtime, blob(), text()}
  const vfiles = [];
  const addZip = async (zipBlob, prefix, mtime, depth) => {
    for (const e of await readZip(zipBlob)) {
      const name = prefix + e.name;
      if (ZIP_EXT.test(e.name) && depth < 2) { await addZip(await e.blob(), name.replace(/\.zip$/i, '') + '/', mtime, depth + 1); continue; }
      vfiles.push({ name, size: e.size, mtime, blob: () => e.blob(), text: () => e.text() });
    }
  };
  for (const f of files) {
    if (ZIP_EXT.test(f.name)) {
      try { await addZip(f, '', f.lastModified, 0); } catch (e) { skipped.push({ name: f.name, reason: e.message }); }
    } else vfiles.push({ name: f.name, size: f.size, mtime: f.lastModified, blob: async () => f, text: () => f.text() });
  }
  const byPath = new Map(vfiles.map(v => [v.name, v]));
  const findNear = (from) => (fileName) => {
    if (!fileName) return null;
    const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
    return byPath.get(dir + fileName) || byPath.get(fileName) || vfiles.find(v => baseName(v.name) === baseName(fileName)) || null;
  };
  // Google Keep exports every note as both .json and .html; prefer the .json.
  const keepJsonBases = new Set();
  for (const v of vfiles) if (JSON_EXT.test(v.name) && /keep\//i.test(v.name)) keepJsonBases.add(v.name.replace(/\.json$/i, ''));

  let done = 0;
  for (const v of vfiles) {
    onProgress(++done, vfiles.length);
    if (notes.length >= MAX_NOTES) { skipped.push({ name: v.name, reason: t('impErrMaxNotes', { n: MAX_NOTES }) }); break; }
    const name = v.name;
    if (/(^|\/)(__MACOSX|\.)/.test(name)) continue;           // system files
    try {
      if (JSON_EXT.test(name)) {
        let o; try { o = JSON.parse(await v.text()); } catch { skipped.push({ name, reason: t('impErrJson') }); continue; }
        if (isKeepJson(o)) {
          const n = await fromKeep(o, findNear(name));
          if (n.trashed) { skipped.push({ name: n.title, reason: t('impSkipTrashed') }); continue; }
          notes.push(n);
        } else if (isSimplenote(o)) notes.push(...fromSimplenote(o));
        else if (o && o.format === 'bible-notes-plus-backup') skipped.push({ name, reason: t('impIsBackup') });
        else skipped.push({ name, reason: t('impUnknownJson') });
      } else if (HTML_EXT.test(name)) {
        if (keepJsonBases.has(name.replace(/\.html?$/i, ''))) continue; // duplicate of a Keep .json
        if (/archive_browser\.html$/i.test(name)) continue;          // Takeout index page
        notes.push(await fromHtml(name, await v.text(), v.mtime, findNear(name)));
      } else if (MD_EXT.test(name)) notes.push(fromMarkdown(name, await v.text(), v.mtime));
      else if (TEXT_EXT.test(name)) {
        if (/Labels\.txt$/i.test(name)) continue;                   // Keep label list
        notes.push(fromText(name, await v.text(), v.mtime));
      } else if (DOCX_EXT.test(name)) notes.push(await fromDocx(name, await v.blob(), v.mtime));
      else if (IMG_EXT.test(name)) continue;                          // attached images are pulled in by their notes
      else skipped.push({ name, reason: t('impUnsupported') });
    } catch (e) {
      skipped.push({ name, reason: e.message || String(e) });
    }
  }
  return { notes: notes.filter(n => (n.title || '').trim() || (n.html || '').replace(/<[^>]+>/g, '').trim()), skipped };
}

/* Fingerprint for duplicate detection (title + text), stored on non-confidential imported notes. */
export function fingerprint(n) {
  const s = (n.title || '') + '\u0000' + (n.html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  let h1 = 0x811c9dc5, h2 = 0;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = (h2 * 31 + c) | 0; }
  return (h1 >>> 0).toString(36) + '-' + (h2 >>> 0).toString(36) + '-' + s.length.toString(36);
}

export async function importNotes(items, { categoryId, keepDates = true, skipDuplicates = true }) {
  const existing = new Set((await allNoteRecords()).map(r => r.importKey).filter(Boolean));
  let added = 0, dups = 0;
  const ids = [];
  for (const n of items) {
    const key = fingerprint(n);
    if (skipDuplicates && existing.has(key)) { dups++; continue; }
    const now = Date.now();
    const id = uid();
    await saveNote({
      id, title: n.title, html: n.html, categoryId, style: {},
      createdAt: keepDates && n.createdAt ? n.createdAt : now,
      updatedAt: keepDates && n.updatedAt ? n.updatedAt : now,
      pinned: n.pinned, archived: n.archived, source: 'import:' + (n.source || 'file'),
      importKey: categoryId === SECURE_CAT ? null : key,
    }, { keepUpdatedAt: keepDates });
    existing.add(key); added++; ids.push(id);
  }
  return { added, dups, ids };
}

/* ------------------------------------------------------------------ */
/* UI                                                                  */
/* ------------------------------------------------------------------ */
const HOWTO = [
  ['Google Keep', 'impHowKeep'],
  ['Xiaomi Notes / Samsung Notes / ColorNote', 'impHowPhone'],
  ['Microsoft Word / OneNote', 'impHowWord'],
  ['Notion', 'impHowNotion'],
  ['Obsidian', 'impHowObsidian'],
  ['Simplenote', 'impHowSimplenote'],
];

export function openImportDialog(onDone) {
  const input = h('input', { type: 'file', multiple: true, accept: '.zip,.json,.txt,.md,.markdown,.html,.htm,.docx', class: 'sr-only', id: 'imp-files' });
  const status = h('div', { class: 'stack-sm', 'aria-live': 'polite' });
  const body = h('div', { class: 'stack' },
    h('p', {}, t('impIntro')),
    h('details', { class: 'imp-howto' }, h('summary', {}, t('impHowTitle')),
      h('dl', { class: 'meta-list imp-list' }, HOWTO.map(([app, key]) => [h('dt', {}, app), h('dd', {}, t(key))]).flat())),
    h('p', { class: 'muted small' }, t('impPrivacy')),
    h('div', { class: 'warn-box' }, icon('info'), h('p', {}, h('strong', {}, t('shareHowTitle') + ': '), t('shareHowText'))),
    input,
    h('label', { for: 'imp-files', class: 'btn btn-primary imp-pick' }, icon('upload'), h('span', { class: 'btn-label' }, t('impChooseFiles'))),
    status);
  const m = modal({ title: t('impTitle'), body, wide: true });
  input.addEventListener('change', async () => {
    const files = [...input.files];
    if (!files.length) return;
    clear(status).append(h('p', { class: 'typing' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('impReading')));
    try {
      const res = await parseFiles(files, (d, tot) => { const el = status.querySelector('.typing'); if (el) el.lastChild.textContent = `${t('impReading')} ${d}/${tot}`; });
      m.close('next');
      previewDialog(res, onDone);
    } catch (e) {
      clear(status).append(h('p', { class: 'error-text' }, e.message || String(e)));
    }
  });
}

async function previewDialog({ notes, skipped }, onDone) {
  if (!notes.length) {
    await alertDialog(t('impNothingFound') + (skipped.length ? '\n\n' + skipped.slice(0, 12).map(s => `• ${s.name}: ${s.reason}`).join('\n') : ''), t('impTitle'));
    return;
  }
  const cats = await listCategories();
  const catSel = h('select', { 'aria-label': t('category') }, cats.map(c => h('option', { value: c.id, selected: c.id === 'personal' }, `${c.emoji} ${categoryName(c)}`)));
  const keepDates = h('input', { type: 'checkbox', checked: true });
  const skipDup = h('input', { type: 'checkbox', checked: true });
  const inclArchived = h('input', { type: 'checkbox', checked: true });
  const hasArchived = notes.some(n => n.archived);
  const checks = notes.map(() => h('input', { type: 'checkbox', checked: true }));
  const countEl = h('strong', {});
  const updateCount = () => { countEl.textContent = t('impSelected', { n: checks.filter(c => c.checked).length, total: notes.length }); };
  checks.forEach(c => c.addEventListener('change', updateCount)); updateCount();
  const src = (s) => ({ keep: 'Google Keep', simplenote: 'Simplenote', word: 'Word', markdown: 'Markdown', html: 'HTML', text: t('impPlainText') }[s] || s);
  const list = h('ul', { class: 'imp-preview' }, notes.map((n, i) => h('li', {}, h('label', { class: 'check-row' }, checks[i],
    h('span', {}, h('strong', {}, n.title || t('untitled')), h('small', { class: 'muted' }, ` · ${src(n.source)}${n.pinned ? ' · ' + t('pinned') : ''}${n.archived ? ' · ' + t('viewArchived') : ''}${n.createdAt ? ' · ' + new Date(n.createdAt).toLocaleDateString() : ''}`))))));
  const body = h('div', { class: 'stack' },
    h('p', {}, countEl),
    h('div', { class: 'row wrap gap-sm' },
      btn(t('impSelectAll'), { small: true, onClick: () => { checks.forEach(c => { c.checked = true; }); updateCount(); } }),
      btn(t('selectNone'), { small: true, onClick: () => { checks.forEach(c => { c.checked = false; }); updateCount(); } })),
    list,
    h('label', { class: 'field' }, h('span', {}, t('impSaveInto')), catSel),
    h('label', { class: 'check-row' }, keepDates, h('span', {}, t('impKeepDates'))),
    h('label', { class: 'check-row' }, skipDup, h('span', {}, t('impSkipDup'))),
    hasArchived ? h('label', { class: 'check-row' }, inclArchived, h('span', {}, t('impInclArchived'))) : null,
    skipped.length ? h('details', {}, h('summary', {}, t('impSkippedN', { n: skipped.length })),
      h('ul', { class: 'plain-list small' }, skipped.slice(0, 200).map(s => h('li', {}, h('strong', {}, s.name), ': ', s.reason)))) : null);
  modal({
    title: t('impPreviewTitle'), body, wide: true,
    actions: [{ label: t('cancel'), value: null }, {
      label: t('import'), kind: 'primary', icon: 'download', onClick: async () => {
        let items = notes.filter((_, i) => checks[i].checked);
        if (!inclArchived.checked) items = items.filter(n => !n.archived);
        if (!items.length) { toast(t('impNoneSelected'), 'error'); return false; }
        if (catSel.value === SECURE_CAT && !(await ensureUnlocked())) return false;
        try {
          const r = await importNotes(items, { categoryId: catSel.value, keepDates: keepDates.checked, skipDuplicates: skipDup.checked });
          toast(t('impDone', { n: r.added }) + (r.dups ? ' ' + t('impDupsSkipped', { n: r.dups }) : ''), 'success', 6000);
          onDone && onDone(r);
        } catch (e) { alertDialog(`${t('importFailed')}: ${e.message}`); return false; }
      },
    }],
  });
}
