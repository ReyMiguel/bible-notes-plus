// Notes: storage (with encryption for the Confidential category), list views, editor page, calendar.
import * as db from './database.js';
import * as vault from './encryption.js';
import { h, btn, clear, uid, debounce, fmtDate, toast, confirmDialog, modal, emptyState, htmlToText, downloadFile, dayKey } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { sanitizeHTML } from './sanitize.js';
import { listCategories, categoryName, getCategory, categoryChip, openCategoryManager } from './categories.js';
import { createEditor, applyNoteStyle } from './editor.js';
import { ensureUnlocked } from './vault-ui.js';
import { getPrefs, savePrefs, FONTS } from './prefs.js';
import { go } from './navigation.js';
import * as native from './native.js';
import { openImportDialog } from './importer.js';

export const SECURE_CAT = 'confidential';
const plainCache = new Map(); // decrypted confidential notes (memory only; cleared on lock)
vault.events.addEventListener('locked', () => plainCache.clear());

/* ------------------------------------------------------------------ */
/* Data layer                                                          */
/* ------------------------------------------------------------------ */
export async function allNoteRecords() { return db.getAll('notes'); }

/** Return a displayable note. Confidential notes are decrypted if the vault is unlocked; otherwise {locked:true}. */
export async function openRecord(rec) {
  if (!rec) return null;
  if (!rec.enc) return { ...rec };
  if (plainCache.has(rec.id) && plainCache.get(rec.id).updatedAt === rec.updatedAt) return { ...rec, ...plainCache.get(rec.id).data, locked: false };
  if (!vault.isUnlocked()) return { ...rec, title: '', html: '', locked: true };
  try {
    const data = await vault.decryptJSON(rec.enc);
    plainCache.set(rec.id, { updatedAt: rec.updatedAt, data });
    return { ...rec, ...data, locked: false };
  } catch {
    return { ...rec, title: '', html: '', locked: true, decryptError: true };
  }
}

export async function getNote(id) { return openRecord(await db.get('notes', id)); }

/**
 * Persist a note. Confidential notes: title/content/style are encrypted with AES-GCM; only dates,
 * flags and category remain readable. NOTE: encryptJSON is invoked synchronously (before any await)
 * so a save started right before an auto-lock still captures the key.
 */
// Imported notes keep a fingerprint (non-confidential only) so re-importing the same file skips duplicates.
const importKeyOf = (note) => (note.categoryId === SECURE_CAT ? null : (note.importKey || null));

export function saveNote(note, { keepUpdatedAt = false } = {}) {
  const now = Date.now();
  const base = {
    id: note.id, categoryId: note.categoryId || 'personal', createdAt: note.createdAt || now,
    updatedAt: keepUpdatedAt && note.updatedAt ? note.updatedAt : now,
    pinned: !!note.pinned, favorite: !!note.favorite, archived: !!note.archived, deletedAt: note.deletedAt || null,
    source: note.source || null, day: note.day || dayKey(new Date(note.createdAt || now)),
    importKey: importKeyOf(note),
  };
  const content = { title: (note.title || '').slice(0, 300), html: sanitizeHTML(note.html || ''), style: note.style || {} };
  if (base.categoryId === SECURE_CAT) {
    let p;
    try { p = vault.encryptJSON(content); } catch (e) { return Promise.reject(e); }
    return p.then(async (enc) => {
      const rec = { ...base, enc, encrypted: true };
      await db.put('notes', rec);
      plainCache.set(rec.id, { updatedAt: rec.updatedAt, data: content });
      return rec;
    });
  }
  const rec = { ...base, ...content };
  return db.put('notes', rec).then(() => { plainCache.delete(rec.id); return rec; });
}

export async function createNote(partial = {}) {
  const note = { id: uid(), title: '', html: '', categoryId: 'personal', style: {}, ...partial, createdAt: Date.now() };
  if (note.categoryId === SECURE_CAT && !(await ensureUnlocked())) return null;
  return saveNote(note);
}

export async function duplicateNote(id) {
  const n = await getNote(id); if (!n || n.locked) return null;
  return createNote({ ...n, id: uid(), title: `${n.title || t('untitled')} (${t('copy')})`, pinned: false, deletedAt: null, archived: false });
}

async function patchRecord(id, patch) {
  const rec = await db.get('notes', id); if (!rec) return;
  Object.assign(rec, patch, { updatedAt: Date.now() });
  await db.put('notes', rec);
  if (rec.enc && plainCache.has(id)) plainCache.get(id).updatedAt = rec.updatedAt;
  return rec;
}
export const trashNote = (id) => patchRecord(id, { deletedAt: Date.now(), pinned: false });
export const restoreNote = (id) => patchRecord(id, { deletedAt: null });
export const archiveNote = (id, archived = true) => patchRecord(id, { archived });
export const togglePin = async (id) => { const r = await db.get('notes', id); return patchRecord(id, { pinned: !r.pinned }); };
export const toggleFavorite = async (id) => { const r = await db.get('notes', id); return patchRecord(id, { favorite: !r.favorite }); };
export async function deleteForever(id) { await db.del('notes', id); plainCache.delete(id); }

/** Recently edited notes (for the dashboard). */
export async function recentNotes(limit = 4, categoryId = null) {
  const recs = (await allNoteRecords()).filter(n => !n.deletedAt && !n.archived && (!categoryId || n.categoryId === categoryId));
  recs.sort((a, b) => b.updatedAt - a.updatedAt);
  return Promise.all(recs.slice(0, limit).map(openRecord));
}

/* ------------------------------------------------------------------ */
/* Printing / PDF                                                      */
/* ------------------------------------------------------------------ */
/** Print sanitized HTML via the browser's print dialog ("Save as PDF" creates a PDF). */
export function printDocument(title, html, subtitle = '') {
  // Android app: WebView has no print dialog, so share a styled HTML file instead (can be opened, printed or saved as PDF).
  if (native.isNative()) {
    const esc = (x) => String(x || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>` +
      `<style>body{font:17px/1.6 Georgia,serif;max-width:760px;margin:24px auto;padding:0 16px;color:#222}h1{font-size:1.8em}blockquote{border-left:4px solid #b98a2e;margin:12px 0;padding:6px 14px;background:#faf5ea}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 8px}.sub,.foot{color:#666;font-size:.9em}</style></head>` +
      `<body><h1>${esc(title || t('untitled'))}</h1>${subtitle ? `<p class="sub">${esc(subtitle)}</p>` : ''}${sanitizeHTML(html)}<p class="foot">Bible Notes+ · ${esc(fmtDate(Date.now()))}</p></body></html>`;
    toast(t('sharingAsFile'), 'info');
    return native.saveFile(`${(title || 'note').slice(0, 60)}.html`, doc, 'text/html', t('printPdf'))
      .catch((e) => { if (!/cancel/i.test(e?.message || '')) toast(t('errSaveFile') + ' ' + (e?.message || ''), 'error'); });
  }
  const root = h('div', { id: 'print-root' });
  root.append(h('h1', {}, title || t('untitled')));
  if (subtitle) root.append(h('p', { class: 'print-sub' }, subtitle));
  const body = h('div', { class: 'print-body' });
  body.innerHTML = sanitizeHTML(html);
  root.append(body, h('p', { class: 'print-foot' }, `Bible Notes+ · ${fmtDate(Date.now())}`));
  document.body.append(root);
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); root.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => { window.print(); setTimeout(done, 1500); }, 50);
}

/* ------------------------------------------------------------------ */
/* List view (My Notes / Bible Lessons)                                */
/* ------------------------------------------------------------------ */
export async function renderNotesList(main, params = {}, { lessonsOnly = false } = {}) {
  const state = {
    q: params.q || '', cat: lessonsOnly ? 'lessons' : (params.cat || 'all'),
    view: params.view || 'active', sort: getPrefs().notesSort || 'updated',
  };
  const cats = await listCategories();
  const listEl = h('div', { class: 'notes-grid', 'aria-live': 'polite' });
  const search = h('input', { type: 'search', class: 'input-lg', placeholder: t('searchNotes'), 'aria-label': t('searchNotes'), value: state.q });
  const catSel = h('select', { 'aria-label': t('category') },
    h('option', { value: 'all' }, t('allCategories')), cats.map(c => h('option', { value: c.id, selected: c.id === state.cat }, `${c.emoji} ${categoryName(c)}`)));
  const viewSel = h('select', { 'aria-label': t('show') }, [
    ['active', t('viewActive')], ['pinned', t('viewPinned')], ['favorites', t('viewFavorites')], ['archived', t('viewArchived')], ['trash', t('viewTrash')],
  ].map(([v, l]) => h('option', { value: v, selected: v === state.view }, l)));
  const sortSel = h('select', { 'aria-label': t('sortBy') }, [
    ['updated', t('sortModified')], ['created', t('sortCreatedNew')], ['createdOld', t('sortCreatedOld')], ['title', t('sortTitle')],
  ].map(([v, l]) => h('option', { value: v, selected: v === state.sort }, l)));

  const newNote = async () => {
    const cat = lessonsOnly ? 'lessons' : (state.cat !== 'all' ? state.cat : 'personal');
    const n = await createNote({ categoryId: cat });
    if (n) go(`#/note/${n.id}`);
  };

  main.append(
    h('div', { class: 'toolbar-row' },
      btn(lessonsOnly ? t('newLesson') : t('newNote'), { icon: 'plus', kind: 'primary', onClick: newNote }),
      lessonsOnly ? btn(t('createLessonWithAI'), { icon: 'ai', onClick: () => go('#/ai?mode=sermon') }) : btn(t('manageCategories'), { icon: 'tag', onClick: () => openCategoryManager(() => go(location.hash)) }),
      lessonsOnly ? null : btn(t('impButton'), { icon: 'upload', onClick: () => openImportDialog(() => go('#/notes')) }),
      btn(t('notesCalendar'), { icon: 'calendar', onClick: () => go('#/calendar') })),
    h('div', { class: 'filter-row' },
      h('div', { class: 'grow' }, search),
      lessonsOnly ? null : h('label', { class: 'inline-field' }, h('span', {}, t('category')), catSel),
      h('label', { class: 'inline-field' }, h('span', {}, t('show')), viewSel),
      h('label', { class: 'inline-field' }, h('span', {}, t('sortBy')), sortSel)),
    listEl);

  const draw = async () => {
    const q = state.q.trim().toLowerCase();
    let recs = await allNoteRecords();
    recs = recs.filter(n => {
      if (state.view === 'trash') return !!n.deletedAt;
      if (n.deletedAt) return false;
      if (state.view === 'archived') return n.archived;
      if (n.archived) return false;
      if (state.view === 'pinned') return n.pinned;
      if (state.view === 'favorites') return n.favorite;
      return true;
    }).filter(n => state.cat === 'all' || n.categoryId === state.cat);
    let notes = await Promise.all(recs.map(openRecord));
    if (q) notes = notes.filter(n => !n.locked && ((n.title || '').toLowerCase().includes(q) || htmlToText(n.html).toLowerCase().includes(q)));
    const sorters = {
      updated: (a, b) => b.updatedAt - a.updatedAt, created: (a, b) => b.createdAt - a.createdAt,
      createdOld: (a, b) => a.createdAt - b.createdAt, title: (a, b) => (a.title || '').localeCompare(b.title || ''),
    };
    notes.sort((a, b) => (state.view === 'active' ? (b.pinned - a.pinned) : 0) || sorters[state.sort](a, b));
    clear(listEl);
    const lockedCount = notes.filter(n => n.locked).length;
    if (lockedCount) listEl.append(h('div', { class: 'card locked-banner' }, icon('lock'), h('p', {}, t('lockedNotesHidden', { n: lockedCount })),
      btn(t('unlock'), { icon: 'unlock', kind: 'primary', onClick: async () => { if (await ensureUnlocked()) draw(); } })));
    if (!notes.length) {
      listEl.append(emptyState(lessonsOnly ? 'lessons' : 'note', q ? t('noResults') : (state.view === 'trash' ? t('trashEmpty') : t('noNotesYet')),
        q ? t('tryDifferentSearch') : (state.view === 'active' ? t('noNotesHelp') : ''),
        state.view === 'active' && !q ? btn(lessonsOnly ? t('newLesson') : t('newNote'), { icon: 'plus', kind: 'primary', onClick: newNote }) : null));
      return;
    }
    for (const n of notes) if (!n.locked) listEl.append(noteCard(n, cats, state.view, draw));
  };
  const redraw = debounce(draw, 200);
  search.addEventListener('input', () => { state.q = search.value; redraw(); });
  catSel.addEventListener('change', () => { state.cat = catSel.value; draw(); });
  viewSel.addEventListener('change', () => { state.view = viewSel.value; draw(); });
  sortSel.addEventListener('change', () => { state.sort = sortSel.value; savePrefs({ notesSort: state.sort }); draw(); });
  const onVault = () => draw();
  vault.events.addEventListener('locked', onVault); vault.events.addEventListener('unlocked', onVault);
  await draw();
  return () => { vault.events.removeEventListener('locked', onVault); vault.events.removeEventListener('unlocked', onVault); };
}

function noteCard(n, cats, view, redraw) {
  const cat = cats.find(c => c.id === n.categoryId);
  const snippet = htmlToText(n.html).slice(0, 180);
  const actions = h('div', { class: 'card-actions' });
  if (view === 'trash') {
    actions.append(
      btn(t('restore'), { icon: 'restore', small: true, onClick: async (e) => { e.stopPropagation(); await restoreNote(n.id); toast(t('noteRestored'), 'success'); redraw(); } }),
      btn(t('deleteForever'), { icon: 'trash', small: true, kind: 'danger-ghost', onClick: async (e) => {
        e.stopPropagation();
        if (await confirmDialog(t('confirmDeleteForever'), { danger: true, okLabel: t('deleteForever') })) { await deleteForever(n.id); toast(t('noteDeleted'), 'success'); redraw(); }
      } }));
  } else if (view === 'archived') {
    actions.append(btn(t('unarchive'), { icon: 'archive', small: true, onClick: async (e) => { e.stopPropagation(); await archiveNote(n.id, false); toast(t('noteUnarchived'), 'success'); redraw(); } }));
  }
  const open = () => { if (view !== 'trash') go(`#/note/${n.id}`); };
  return h('article', { class: 'card note-card', style: { '--cat': cat?.color || 'var(--accent)' } },
    h('button', { type: 'button', class: 'note-card-main', onclick: open, disabled: view === 'trash' },
      h('div', { class: 'note-card-top' }, categoryChip(cat),
        h('span', { class: 'note-flags' }, n.pinned ? h('span', { class: 'flag' }, icon('pin'), t('pinned')) : null, n.favorite ? h('span', { class: 'flag' }, icon('star'), t('favorite')) : null, n.enc ? h('span', { class: 'flag' }, icon('lock'), t('encrypted')) : null)),
      h('h3', {}, n.title || t('untitled')),
      snippet ? h('p', { class: 'snippet' }, snippet) : h('p', { class: 'snippet muted' }, t('emptyNote')),
      h('p', { class: 'note-date' }, `${t('edited')} ${fmtDate(n.updatedAt)}`)),
    actions.childNodes.length ? actions : null);
}

/* ------------------------------------------------------------------ */
/* Editor page                                                         */
/* ------------------------------------------------------------------ */
export async function renderNoteEditor(main, params, id) {
  let rec = await db.get('notes', id);
  if (!rec) { main.append(emptyState('note', t('noteNotFound'), t('noteNotFoundHelp'), btn(t('backToNotes'), { icon: 'back', onClick: () => go('#/notes') }))); return; }
  if (rec.enc && !vault.isUnlocked()) {
    if (!(await ensureUnlocked())) { main.append(emptyState('lock', t('confidentialLocked'), t('unlockToView'), btn(t('unlock'), { icon: 'unlock', kind: 'primary', onClick: () => go(location.hash) }))); return; }
  }
  let note = await openRecord(rec);
  if (note.locked) { main.append(emptyState('alert', t('cannotDecrypt'), t('cannotDecryptHelp'))); return; }
  const cats = await listCategories();
  let dirty = false, saving = false, lastError = null;

  const status = h('span', { class: 'save-status', role: 'status', 'aria-live': 'polite' }, t('saved'));
  const setStatus = (s) => {
    status.className = `save-status save-${s}`;
    status.replaceChildren(icon(s === 'error' ? 'alert' : s === 'saving' ? 'refresh' : 'check'), h('span', {}, t(s === 'error' ? 'unableToSave' : s === 'saving' ? 'saving' : 'saved')));
    if (s === 'error') status.append(btn(t('retry'), { small: true, onClick: () => save() }), btn(t('downloadCopy'), { small: true, onClick: downloadCopy }));
  };
  const titleInput = h('input', { class: 'note-title-input', type: 'text', placeholder: t('noteTitlePlaceholder'), 'aria-label': t('noteTitle'), value: note.title || '', maxlength: 300 });
  const catSel = h('select', { 'aria-label': t('category') }, cats.map(c => h('option', { value: c.id, selected: c.id === note.categoryId }, `${c.emoji} ${categoryName(c)}`)));
  const editor = createEditor({ html: note.html, noteStyle: note.style, onInput: () => markDirty() });

  const collect = () => ({ ...note, title: titleInput.value, html: editor.getHTML(), categoryId: catSel.value });
  const save = () => {
    if (saving) { dirty = true; return Promise.resolve(); }
    saving = true; dirty = false; setStatus('saving');
    const draft = collect();
    return saveNote(draft).then((r) => { note = { ...draft, updatedAt: r.updatedAt }; lastError = null; setStatus('saved'); })
      .catch((e) => { lastError = e; dirty = true; setStatus('error'); console.error(e); })
      .finally(() => { saving = false; if (dirty && !lastError) debounced(); });
  };
  const debounced = debounce(save, 700);
  const markDirty = () => { dirty = true; setStatus('saving'); debounced(); };
  const downloadCopy = () => downloadFile(`${(titleInput.value || 'note').replace(/[^\w\- ]+/g, '').slice(0, 40) || 'note'}.html`,
    `<!DOCTYPE html><meta charset="utf-8"><title>${titleInput.value.replace(/</g, '&lt;')}</title>${editor.getHTML()}`, 'text/html');

  titleInput.addEventListener('input', markDirty);
  catSel.addEventListener('change', async () => {
    const from = note.categoryId, to = catSel.value;
    if (to === SECURE_CAT && !(await ensureUnlocked())) { catSel.value = from; return; }
    if (from === SECURE_CAT && to !== SECURE_CAT && !(await confirmDialog(t('confirmMoveOutConfidential'), { okLabel: t('move') }))) { catSel.value = from; return; }
    note.categoryId = to; debounced.cancel(); await save();
    toast(to === SECURE_CAT ? t('noteNowEncrypted') : t('noteMoved'), 'success');
  });

  const pinBtn = btn(note.pinned ? t('unpin') : t('pin'), { icon: 'pin', small: true, onClick: async () => { note.pinned = !note.pinned; pinBtn.querySelector('.btn-label').textContent = note.pinned ? t('unpin') : t('pin'); await save(); } });
  const favBtn = btn(note.favorite ? t('unfavorite') : t('favorite'), { icon: 'star', small: true, onClick: async () => { note.favorite = !note.favorite; favBtn.querySelector('.btn-label').textContent = note.favorite ? t('unfavorite') : t('favorite'); await save(); } });

  const actions = h('div', { class: 'editor-actions' },
    btn(t('backToNotes'), { icon: 'back', small: true, onClick: () => go(note.categoryId === 'lessons' ? '#/lessons' : '#/notes') }),
    status, h('span', { class: 'grow' }),
    pinBtn, favBtn,
    btn(t('appearance'), { icon: 'type', small: true, onClick: appearanceDialog }),
    btn(t('printPdf'), { icon: 'print', small: true, onClick: () => printDocument(titleInput.value, editor.getHTML(), fmtDate(note.updatedAt)) }),
    btn(t('aiTools'), { icon: 'ai', small: true, onClick: aiDialog }),
    btn(t('duplicate'), { icon: 'duplicate', small: true, onClick: async () => { await save(); const d = await duplicateNote(note.id); if (d) { toast(t('noteDuplicated'), 'success'); go(`#/note/${d.id}`); } } }),
    btn(note.archived ? t('unarchive') : t('archive'), { icon: 'archive', small: true, onClick: async () => { await save(); await archiveNote(note.id, !note.archived); toast(note.archived ? t('noteUnarchived') : t('noteArchived'), 'success'); go('#/notes'); } }),
    btn(t('delete'), { icon: 'trash', small: true, kind: 'danger-ghost', onClick: async () => {
      if (!(await confirmDialog(t('confirmTrash'), { okLabel: t('moveToTrash'), danger: true }))) return;
      await save(); await trashNote(note.id); toast(t('noteTrashed'), 'success'); go('#/notes');
    } }));

  main.append(h('div', { class: 'note-editor-page' }, actions,
    h('div', { class: 'card editor-card' }, titleInput,
      h('div', { class: 'note-meta-row' }, h('label', { class: 'inline-field' }, h('span', {}, t('category')), catSel),
        h('span', { class: 'muted small' }, `${t('created')} ${fmtDate(note.createdAt)}`),
        note.categoryId === SECURE_CAT ? h('span', { class: 'badge badge-ok' }, icon('lock'), t('encryptedAtRest')) : null),
      editor.el)));
  if (params.verse) setTimeout(() => editor.insertVerse(params.verse), 300);
  if (!note.title && !note.html) titleInput.focus();

  function appearanceDialog() {
    const s = { ...(note.style || {}) };
    const font = h('select', {}, h('option', { value: '' }, t('defaultOption')), Object.entries(FONTS).map(([k, f]) => h('option', { value: k, selected: s.font === k }, f.label)));
    const size = h('input', { type: 'range', min: 14, max: 32, value: s.size || getPrefs().editor.size });
    const lh = h('input', { type: 'range', min: 1.2, max: 2.6, step: 0.1, value: s.lineHeight || getPrefs().editor.lineHeight });
    const para = h('input', { type: 'range', min: 0, max: 2, step: 0.1, value: s.paraSpacing ?? getPrefs().editor.paraSpacing });
    const bg = h('input', { type: 'color', value: s.bg || '#fffdf8' }); const useBg = h('input', { type: 'checkbox', checked: !!s.bg });
    const fg = h('input', { type: 'color', value: s.color || '#2b2622' }); const useFg = h('input', { type: 'checkbox', checked: !!s.color });
    const preview = () => { applyNoteStyle(editor.area, read()); };
    const read = () => ({ font: font.value || undefined, size: +size.value, lineHeight: +lh.value, paraSpacing: +para.value, bg: useBg.checked ? bg.value : undefined, color: useFg.checked ? fg.value : undefined });
    [font, size, lh, para, bg, useBg, fg, useFg].forEach(x => x.addEventListener('input', preview));
    const row = (label, ...els) => h('div', { class: 'field' }, h('label', {}, label), h('div', { class: 'row gap' }, ...els));
    modal({
      title: t('noteAppearance'),
      body: h('div', { class: 'form-stack' }, h('p', { class: 'muted' }, t('noteAppearanceHelp')),
        row(t('font'), font), row(t('textSize'), size), row(t('lineSpacing'), lh), row(t('paragraphSpacing'), para),
        row(t('backgroundColor'), h('label', { class: 'check-row' }, useBg, h('span', {}, t('use'))), bg),
        row(t('textColor'), h('label', { class: 'check-row' }, useFg, h('span', {}, t('use'))), fg)),
      onClose: () => applyNoteStyle(editor.area, note.style),
      actions: [
        { label: t('resetDefault'), onClick: () => { note.style = {}; markDirty(); } },
        { label: t('save'), kind: 'primary', onClick: () => { note.style = read(); markDirty(); } },
      ],
    });
  }

  async function aiDialog() {
    const isSecret = catSel.value === SECURE_CAT;
    const ack = h('input', { type: 'checkbox' });
    const err = h('p', { class: 'error-text', role: 'alert' });
    const runTask = (kind) => async () => {
      if (isSecret && !ack.checked) { err.textContent = t('confidentialAiAckRequired'); return false; }
      await save();
      const { queueAiTask } = await import('./ai.js');
      queueAiTask({ kind, title: titleInput.value, text: htmlToText(editor.getHTML()) });
      go('#/ai');
      return true;
    };
    modal({
      title: t('aiTools'),
      body: h('div', { class: 'stack' }, h('p', {}, t('aiNotePrivacy')),
        isSecret ? h('div', { class: 'warn-box' }, icon('alert'), h('div', {}, h('p', {}, t('aiConfidentialWarning')), h('label', { class: 'check-row' }, ack, h('span', {}, t('aiConfidentialAck'))))) : null, err),
      actions: [
        { label: t('cancel'), value: null },
        { label: t('summarizeNote'), icon: 'list', onClick: runTask('summarize') },
        { label: t('improveNote'), icon: 'edit', onClick: runTask('improve') },
        { label: t('organizeLesson'), icon: 'lessons', onClick: runTask('organize') },
      ],
    });
  }

  // Never lose edits: flush on leave, on hide, and right before the vault locks.
  const onHide = () => { if (document.visibilityState === 'hidden' && dirty) debounced.flush(); };
  const onUnload = (e) => { if (dirty) { debounced.flush(); e.preventDefault(); e.returnValue = ''; } };
  const onBeforeLock = () => { if (dirty && catSel.value === SECURE_CAT) { debounced.cancel(); save(); } };
  const onLocked = () => { if (catSel.value === SECURE_CAT || note.enc) { toast(t('lockedMsg'), 'info'); go('#/notes'); } };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('beforeunload', onUnload);
  vault.events.addEventListener('beforelock', onBeforeLock);
  vault.events.addEventListener('locked', onLocked);
  return async () => {
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('beforeunload', onUnload);
    vault.events.removeEventListener('beforelock', onBeforeLock);
    vault.events.removeEventListener('locked', onLocked);
    if (dirty) { debounced.cancel(); await save(); }
  };
}

/* ------------------------------------------------------------------ */
/* Notes calendar                                                      */
/* ------------------------------------------------------------------ */
export async function renderCalendar(main, params) {
  const now = new Date();
  let year = +params.y || now.getFullYear(), month = params.m ? +params.m - 1 : now.getMonth();
  const recs = (await allNoteRecords()).filter(n => !n.deletedAt);
  const byDay = new Map();
  for (const n of recs) { const k = n.day || dayKey(new Date(n.createdAt)); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(n); }
  const grid = h('div', { class: 'calendar-grid', role: 'grid' });
  const dayList = h('div', { class: 'stack' });
  const title = h('h2', { class: 'cal-title' });
  const draw = () => {
    clear(grid);
    title.textContent = new Intl.DateTimeFormat(document.documentElement.lang, { month: 'long', year: 'numeric' }).format(new Date(year, month, 1));
    const fmt = new Intl.DateTimeFormat(document.documentElement.lang, { weekday: 'short' });
    for (let i = 0; i < 7; i++) grid.append(h('div', { class: 'cal-dow', role: 'columnheader' }, fmt.format(new Date(2023, 0, 1 + i))));
    const first = new Date(year, month, 1).getDay();
    const days = new Date(year, month + 1, 0).getDate();
    for (let i = 0; i < first; i++) grid.append(h('div', { class: 'cal-cell empty' }));
    for (let d = 1; d <= days; d++) {
      const k = dayKey(new Date(year, month, d)); const list = byDay.get(k) || [];
      const isToday = k === dayKey();
      grid.append(h('button', { type: 'button', class: `cal-cell ${list.length ? 'has' : ''} ${isToday ? 'today' : ''}`, 'aria-label': `${d}${list.length ? ', ' + t('nNotes', { n: list.length }) : ''}`, onclick: () => showDay(k) },
        h('span', { class: 'cal-num' }, d), list.length ? h('span', { class: 'cal-count' }, list.length) : null));
    }
  };
  const showDay = async (k) => {
    clear(dayList);
    const notes = await Promise.all((byDay.get(k) || []).map(openRecord));
    dayList.append(h('h3', {}, fmtDate(new Date(k + 'T12:00'), { dateStyle: 'full' })));
    if (!notes.length) { dayList.append(h('p', { class: 'muted' }, t('noNotesThisDay')), btn(t('newNote'), { icon: 'plus', onClick: async () => { const n = await createNote({ day: k }); if (n) go(`#/note/${n.id}`); } })); return; }
    for (const n of notes) dayList.append(n.locked
      ? h('div', { class: 'card' }, icon('lock'), ' ', t('lockedNote'))
      : h('a', { class: 'card list-link', href: `#/note/${n.id}` }, h('strong', {}, n.title || t('untitled')), h('span', { class: 'muted' }, ' · ' + fmtDate(n.updatedAt, { timeStyle: 'short' }))));
  };
  main.append(h('div', { class: 'card' },
    h('div', { class: 'row space-between wrap gap' },
      btn(t('previousMonth'), { icon: 'left', onClick: () => { month--; if (month < 0) { month = 11; year--; } draw(); } }),
      title,
      btn(t('nextMonth'), { icon: 'right', onClick: () => { month++; if (month > 11) { month = 0; year++; } draw(); } })),
    grid), dayList);
  draw(); showDay(dayKey());
}
