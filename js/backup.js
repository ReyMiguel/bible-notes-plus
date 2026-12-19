// Backup & restore (versioned JSON, optional password encryption), with validation, preview,
// duplicate detection, and explicit confirmation before anything is replaced.
import * as db from './database.js';
import * as vault from './encryption.js';
import { h, btn, modal, toast, downloadFile, pickFile, confirmDialog, fmtDate, alertDialog } from './utils.js';
import { t } from './i18n.js';
import { getPrefs, loadPrefs, applyPrefs } from './prefs.js';
import { syncNativeReminders } from './reminders.js';

export const BACKUP_FORMAT = 'bible-notes-plus-backup';
export const BACKUP_VERSION = 1;
export const APP_VERSION = '1.2.0';
const DATA_STORES = ['notes', 'categories', 'bookmarks', 'highlights', 'history', 'progress', 'conversations', 'plans', 'reminders'];

/** Gather all user data. Confidential notes stay encrypted (vault metadata travels with them). */
export async function collectBackup({ includeKeys = false } = {}) {
  const data = {};
  for (const s of DATA_STORES) data[s] = await db.getAll(s);
  data.prefs = getPrefs();
  if (includeKeys) data.secrets = { geminiKey: await db.getSetting('geminiKey', ''), esvKey: await db.getSetting('esvKey', '') };
  data.vault = await vault.exportMeta();
  const counts = Object.fromEntries(DATA_STORES.map(s => [s, data[s].length]));
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, appVersion: APP_VERSION, exportedAt: new Date().toISOString(), counts, data };
}

export async function exportBackup({ password = '', includeKeys = false } = {}) {
  const backup = await collectBackup({ includeKeys });
  const meta = backup.data.vault;
  const hasSecretNotes = backup.data.notes.some(n => n.enc);
  // In "no lock" mode the data key is non-extractable, so encrypted notes must be carried in plaintext
  // inside a password-encrypted backup to be restorable on another device.
  if (hasSecretNotes && meta?.mode === 'none') {
    if (!password) throw new Error(t('backupNeedsPasswordForConfidential'));
    await vault.autoUnlockIfNoLock();
    for (const n of backup.data.notes) if (n.enc) { const plain = await vault.decryptJSON(n.enc); delete n.enc; delete n.encrypted; Object.assign(n, plain, { needsEncryption: true }); }
    backup.data.vault = null;
  }
  let text = JSON.stringify(backup);
  if (password) text = JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, encrypted: true, exportedAt: backup.exportedAt, payload: await vault.encryptWithPassword(text, password) });
  const name = `bible-notes-plus-backup-${new Date().toISOString().slice(0, 10)}${password ? '-encrypted' : ''}.json`;
  downloadFile(name, text, 'application/json');
  await db.setSetting('lastBackupAt', Date.now());
  return backup.counts;
}

/* ---------- Validation ---------- */
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const VALIDATORS = {
  notes: (n) => typeof n.id === 'string' && typeof n.categoryId === 'string' && (n.enc ? isObj(n.enc) && typeof n.enc.ct === 'string' : typeof (n.html ?? '') === 'string'),
  categories: (c) => typeof c.id === 'string',
  bookmarks: (b) => typeof b.id === 'string' && Number.isInteger(b.b) && Number.isInteger(b.c) && Number.isInteger(b.v),
  highlights: (b) => typeof b.id === 'string' && Number.isInteger(b.b) && typeof b.color === 'string',
  history: (x) => typeof x.id === 'string',
  progress: (x) => typeof x.id === 'string',
  conversations: (c) => typeof c.id === 'string' && Array.isArray(c.messages),
  plans: (p) => typeof p.id === 'string' && Array.isArray(p.schedule),
  reminders: (r) => typeof r.id === 'string' && typeof r.time === 'string' && Array.isArray(r.days),
};

export function validateBackup(obj) {
  const errors = [];
  if (!isObj(obj) || obj.format !== BACKUP_FORMAT) return { ok: false, errors: [t('errNotABackup')] };
  if (typeof obj.version !== 'number' || obj.version > BACKUP_VERSION) return { ok: false, errors: [t('errBackupTooNew', { v: obj.version })] };
  if (!isObj(obj.data)) return { ok: false, errors: [t('errBackupNoData')] };
  for (const s of DATA_STORES) {
    const arr = obj.data[s] ?? [];
    if (!Array.isArray(arr)) { errors.push(`${s}: ${t('errNotAList')}`); continue; }
    const bad = arr.filter(x => !isObj(x) || !VALIDATORS[s](x)).length;
    if (bad) errors.push(t('errInvalidRecords', { n: bad, s }));
  }
  return { ok: errors.length === 0, errors };
}

/* ---------- Import flow ---------- */
export async function importBackupFlow(onDone) {
  const file = await pickFile('application/json,.json');
  if (!file) return;
  if (file.size > 200 * 1024 * 1024) { alertDialog(t('errBackupTooLarge')); return; }
  let obj;
  try { obj = JSON.parse(await file.text()); } catch { alertDialog(t('errNotJson')); return; }
  if (obj && obj.format === BACKUP_FORMAT && obj.encrypted) {
    const pw = await askPassword(t('backupPassword'), t('backupPasswordHelpImport'));
    if (pw === null) return;
    try { obj = JSON.parse(await vault.decryptWithPassword(obj.payload, pw)); }
    catch { alertDialog(t('errBackupPassword')); return; }
  }
  const v = validateBackup(obj);
  if (!v.ok) { alertDialog(`${t('errBackupInvalid')}\n\n• ${v.errors.join('\n• ')}`, t('importFailed')); return; }
  await previewAndImport(obj, onDone);
}

function askPassword(title, help) {
  return new Promise(resolve => {
    const inp = h('input', { type: 'password', class: 'input-lg', autocomplete: 'off' });
    modal({ title, body: h('div', { class: 'stack' }, h('p', {}, help), inp), onClose: (r) => resolve(typeof r === 'string' ? r : null),
      actions: [{ label: t('cancel'), value: null }, { label: t('continue'), kind: 'primary', onClick: () => inp.value }] });
  });
}

async function previewAndImport(obj, onDone) {
  const d = obj.data;
  const rows = [];
  let dupTotal = 0;
  for (const s of DATA_STORES) {
    const incoming = d[s] || [];
    if (!incoming.length) continue;
    const existing = new Set(await db.getAllKeys(s));
    const dups = incoming.filter(x => existing.has(x.id)).length;
    dupTotal += dups;
    rows.push(h('tr', {}, h('td', {}, t('store_' + s)), h('td', {}, incoming.length), h('td', {}, dups)));
  }
  const secretNotes = (d.notes || []).filter(n => n.enc).length;
  const localVault = await vault.getMeta();
  const vaultConflict = secretNotes && d.vault && localVault && (localVault.recovery?.ct !== d.vault.recovery?.ct);
  let mode = 'merge-keep';
  const radios = h('fieldset', { class: 'radio-cards' }, h('legend', {}, t('importHow')),
    [['merge-keep', t('importMergeKeep'), t('importMergeKeepHelp')], ['merge-replace', t('importMergeReplace'), t('importMergeReplaceHelp')], ['replace-all', t('importReplaceAll'), t('importReplaceAllHelp')]]
      .map(([v, l, help]) => h('label', { class: 'radio-card' }, h('input', { type: 'radio', name: 'imode', value: v, checked: v === mode, onchange: () => { mode = v; } }), h('span', {}, h('strong', {}, l), h('small', {}, help)))));
  const includeSettings = h('input', { type: 'checkbox', checked: false });
  const body = h('div', { class: 'stack' },
    h('p', {}, t('backupFrom', { date: fmtDate(obj.exportedAt), v: obj.appVersion || '?' })),
    h('table', { class: 'data-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('item')), h('th', {}, t('inBackup')), h('th', {}, t('alreadyHere')))), h('tbody', {}, rows)),
    dupTotal ? h('p', { class: 'muted' }, t('duplicatesFound', { n: dupTotal })) : null,
    secretNotes ? h('p', { class: vaultConflict ? 'warn-box' : 'muted' }, vaultConflict ? t('vaultConflict', { n: secretNotes }) : t('confidentialInBackup', { n: secretNotes })) : null,
    radios,
    h('label', { class: 'check-row' }, includeSettings, h('span', {}, t('importSettingsToo'))),
    h('p', { class: 'muted small' }, t('bibleNotInBackup')));
  modal({
    title: t('importPreview'), body, wide: true,
    actions: [{ label: t('cancel'), value: null }, {
      label: t('import'), kind: 'primary', onClick: async () => {
        if (mode === 'replace-all' && !(await confirmDialog(t('confirmReplaceAll'), { danger: true, okLabel: t('replaceEverything') }))) return false;
        try {
          const res = await doImport(obj, mode, includeSettings.checked, vaultConflict);
          toast(t('importDone', { n: res.added + res.replaced }), 'success');
          if (res.skippedSecret) alertDialog(t('skippedConfidential', { n: res.skippedSecret }));
          onDone && onDone();
        } catch (e) { alertDialog(`${t('importFailed')}: ${e.message}`); }
      },
    }],
  });
}

async function doImport(obj, mode, includeSettings, vaultConflict) {
  const d = obj.data;
  let added = 0, replaced = 0, skippedSecret = 0;
  let notes = d.notes || [];
  // Confidential notes from a different vault: re-encrypt them with this device's vault.
  if (vaultConflict) {
    const creds = await foreignVaultDialog(d.vault);
    if (!creds) { skippedSecret = notes.filter(n => n.enc).length; notes = notes.filter(n => !n.enc); }
    else {
      if (!vault.isUnlocked()) { const { ensureUnlocked } = await import('./vault-ui.js'); if (!(await ensureUnlocked())) throw new Error(t('confidentialLocked')); }
      const key = await vault.unwrapForeign(d.vault, creds);
      const out = [];
      for (const n of notes) {
        if (!n.enc) { out.push(n); continue; }
        const plain = await vault.decryptJSONWithKey(key, n.enc);
        out.push({ ...n, enc: await vault.encryptJSON(plain) });
      }
      notes = out;
    }
  }
  // Plaintext confidential notes (from a "no lock" vault backup) need encrypting here.
  if (notes.some(n => n.needsEncryption)) {
    const { ensureUnlocked } = await import('./vault-ui.js');
    if (await ensureUnlocked()) {
      notes = await Promise.all(notes.map(async n => { if (!n.needsEncryption) return n; const { title, html, style, needsEncryption, ...rest } = n; return { ...rest, enc: await vault.encryptJSON({ title, html, style }), encrypted: true }; }));
    } else { skippedSecret += notes.filter(n => n.needsEncryption).length; notes = notes.filter(n => !n.needsEncryption); }
  }
  if (mode === 'replace-all') {
    for (const s of DATA_STORES) await db.clearStore(s);
    // Adopt the backup's vault only if its notes are still encrypted with it (not re-encrypted here).
    if (!vaultConflict && d.vault && notes.some(n => n.enc) && !(d.notes || []).some(n => n.needsEncryption)) await vault.importMeta(d.vault);
  } else if (d.vault && notes.some(n => n.enc) && !(await vault.getMeta())) {
    await vault.importMeta(d.vault);
  }
  for (const s of DATA_STORES) {
    const incoming = s === 'notes' ? notes : (d[s] || []);
    if (!incoming.length) continue;
    const existing = new Set(mode === 'replace-all' ? [] : await db.getAllKeys(s));
    const toWrite = [];
    for (const rec of incoming) {
      if (existing.has(rec.id)) { if (mode === 'merge-replace') { toWrite.push(rec); replaced++; } }
      else { toWrite.push(rec); added++; }
    }
    if (toWrite.length) await db.putMany(s, toWrite);
  }
  if (includeSettings && d.prefs) { await db.setSetting('prefs', d.prefs); await loadPrefs(); applyPrefs(); }
  if (d.secrets) {
    if (d.secrets.geminiKey && !(await db.getSetting('geminiKey', ''))) await db.setSetting('geminiKey', d.secrets.geminiKey);
    if (d.secrets.esvKey && !(await db.getSetting('esvKey', ''))) await db.setSetting('esvKey', d.secrets.esvKey);
  }
  const { ensureDefaults } = await import('./categories.js'); await ensureDefaults();
  syncNativeReminders();
  return { added, replaced, skippedSecret };
}

function foreignVaultDialog(meta) {
  return new Promise(resolve => {
    const pin = h('input', { type: 'password', inputmode: 'numeric', class: 'input-lg' });
    const pw = h('input', { type: 'password', class: 'input-lg' });
    const rec = h('input', { type: 'text', class: 'input-lg mono', placeholder: 'XXXXX-XXXXX-…' });
    const m = meta.mode;
    modal({
      title: t('backupVaultTitle'),
      body: h('div', { class: 'form-stack' }, h('p', {}, t('backupVaultHelp')),
        m === 'pin' || m === 'both' ? h('label', { class: 'field' }, h('span', {}, t('pin')), pin) : null,
        m === 'password' || m === 'both' ? h('label', { class: 'field' }, h('span', {}, t('password')), pw) : null,
        h('label', { class: 'field' }, h('span', {}, t('orRecoveryCode')), rec)),
      onClose: (r) => resolve(r && typeof r === 'object' ? r : null),
      actions: [{ label: t('skipConfidential'), value: null }, { label: t('continue'), kind: 'primary', onClick: async () => {
        const creds = rec.value.trim() ? { recovery: rec.value } : { creds: { pin: pin.value, password: pw.value } };
        try { await vault.unwrapForeign(meta, creds); return creds; }
        catch { toast(t('badCredentials'), 'error'); return false; }
      } }],
    });
  });
}

/* ---------- Export UI ---------- */
export function exportDialog() {
  const usePw = h('input', { type: 'checkbox' });
  const pw = h('input', { type: 'password', class: 'input-lg', autocomplete: 'new-password', disabled: true });
  const pw2 = h('input', { type: 'password', class: 'input-lg', autocomplete: 'new-password', disabled: true });
  const keys = h('input', { type: 'checkbox' });
  const err = h('p', { class: 'error-text', role: 'alert' });
  usePw.addEventListener('change', () => { pw.disabled = pw2.disabled = !usePw.checked; });
  modal({
    title: t('exportBackup'),
    body: h('div', { class: 'form-stack' }, h('p', {}, t('exportIntro')),
      h('label', { class: 'check-row' }, usePw, h('span', {}, t('encryptBackup'))),
      h('label', { class: 'field' }, h('span', {}, t('backupPassword')), pw),
      h('label', { class: 'field' }, h('span', {}, t('confirmPassword')), pw2),
      h('label', { class: 'check-row' }, keys, h('span', {}, t('includeApiKeys'))),
      h('p', { class: 'muted small' }, t('exportNote')), err),
    actions: [{ label: t('cancel'), value: null }, { label: t('downloadBackup'), kind: 'primary', icon: 'download', onClick: async () => {
      err.textContent = '';
      if (usePw.checked && (pw.value.length < 8 || pw.value !== pw2.value)) { err.textContent = pw.value.length < 8 ? t('passwordRule') : t('passwordMismatch'); return false; }
      if (keys.checked && !usePw.checked) { err.textContent = t('keysNeedEncryption'); return false; }
      try { const c = await exportBackup({ password: usePw.checked ? pw.value : '', includeKeys: keys.checked }); toast(t('backupDownloaded', { n: c.notes }), 'success'); }
      catch (e) { err.textContent = e.message; return false; }
    } }],
  });
}
