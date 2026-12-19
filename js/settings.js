// Settings page: Appearance, Language, Bible, AI, Security, Storage & Backup, Reminders, About.
import * as db from './database.js';
import * as vault from './encryption.js';
import { h, btn, clear, toast, confirmDialog, modal, fmtBytes, fmtDate, alertDialog, copyText } from './utils.js';
import { icon } from './icons.js';
import { t, setLang } from './i18n.js';
import { getPrefs, savePrefs, resetPrefs, THEMES, FONTS, DEFAULT_PREFS } from './prefs.js';
import { listReadable, testEsvKey, esvCacheInfo, clearEsvCache, downloadedTranslations, ESV_COPYRIGHT, loadCatalog } from './bible-downloads.js';
import { listModels, testConnection, FALLBACK_MODELS, MODES } from './ai.js';
import { setupWizard, showRecoveryCode, ensureUnlocked, renderLockPill } from './vault-ui.js';
import { exportDialog, importBackupFlow, APP_VERSION } from './backup.js';
import { openImportDialog } from './importer.js';
import { renderReminderSettings } from './reminders.js';
import { go, buildNav } from './navigation.js';
import { DEVELOPER } from './developer.js';

const SECTIONS = [
  ['appearance', 'setAppearance', 'sun'], ['language', 'setLanguage', 'chat'], ['bible', 'setBible', 'book'], ['ai', 'setAI', 'ai'],
  ['security', 'setSecurity', 'shield'], ['storage', 'setStorage', 'folder'], ['reminders', 'setReminders', 'bell'], ['about', 'setAbout', 'info'],
];

export async function renderSettings(main, params) {
  let sec = params.s || 'appearance';
  const nav = h('nav', { class: 'settings-nav card', 'aria-label': t('navSettings') });
  const body = h('div', { class: 'settings-body' });
  main.append(h('div', { class: 'settings-layout' }, nav, body));
  const drawNav = () => {
    clear(nav);
    for (const [id, key, ic] of SECTIONS) nav.append(h('a', { href: `#/settings?s=${id}`, class: `settings-link ${sec === id ? 'active' : ''}`, 'aria-current': sec === id ? 'page' : undefined }, icon(ic), h('span', {}, t(key))));
  };
  drawNav();
  const renderers = { appearance, language, bible, ai, security, storage, reminders, about };
  clear(body);
  body.append(h('h2', { class: 'section-title' }, t(SECTIONS.find(s => s[0] === sec)?.[1] || 'setAppearance')));
  await (renderers[sec] || appearance)(body);
}

/* ---------- small form helpers ---------- */
const field = (label, control, help) => h('div', { class: 'field' }, h('label', {}, h('span', {}, label), control), help ? h('p', { class: 'help' }, help) : null);
const select = (value, options, onchange) => { const s = h('select', { onchange: () => onchange(s.value) }, options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l))); return s; };
const range = (value, min, max, step, onchange, fmt = (v) => v) => {
  const out = h('output', {}, fmt(value));
  const r = h('input', { type: 'range', min, max, step, value, oninput: () => { out.textContent = fmt(r.value); }, onchange: () => onchange(+r.value) });
  return h('div', { class: 'row gap' }, r, out);
};
const card = (title, ...children) => h('section', { class: 'card settings-card' }, title ? h('h3', {}, title) : null, ...children);

/* ---------- Appearance ---------- */
async function appearance(body) {
  const p = getPrefs();
  const themeGrid = h('div', { class: 'theme-grid' });
  const drawThemes = () => {
    clear(themeGrid);
    for (const [id, th] of Object.entries(THEMES)) themeGrid.append(themeBtn(id, t(th.label), th));
    themeGrid.append(themeBtn('custom', t('themeCustom'), { ...(THEMES[p.customColors?.base || 'warm']), ...(p.customColors || {}) }));
  };
  const themeBtn = (id, label, c) => h('button', { type: 'button', class: `theme-swatch ${getPrefs().theme === id ? 'on' : ''}`, 'aria-pressed': getPrefs().theme === id, onclick: async () => { await savePrefs({ theme: id }); drawThemes(); } },
    h('span', { class: 'swatch-preview', style: { background: c.bg, color: c.text, borderColor: c.border } }, h('span', { style: { background: c.card } }, 'Aa'), h('span', { class: 'dot', style: { background: c.accent } })), h('span', {}, label));
  drawThemes();

  // Custom theme editor
  const cc = { base: 'warm', ...(THEMES.warm), ...(p.customColors || {}) };
  const colorRow = (key, label) => { const i = h('input', { type: 'color', value: cc[key], onchange: async () => { cc[key] = i.value; await savePrefs({ theme: 'custom', customColors: pick(cc) }); drawThemes(); } }); return field(label, i); };
  const pick = (c) => ({ base: c.base, bg: c.bg, card: c.card, text: c.text, accent: c.accent, highlight: c.highlight, muted: c.muted, border: c.border });
  const savedList = h('div', { class: 'row wrap gap-sm' });
  const drawSaved = () => {
    clear(savedList);
    for (const s of getPrefs().savedThemes || []) savedList.append(h('span', { class: 'chip' },
      h('button', { type: 'button', class: 'link-btn', onclick: async () => { await savePrefs({ theme: 'custom', customColors: s.colors }); location.reload(); } }, s.name),
      h('button', { type: 'button', class: 'link-btn', 'aria-label': `${t('delete')} ${s.name}`, onclick: async () => { await savePrefs({ savedThemes: getPrefs().savedThemes.filter(x => x !== s) }); drawSaved(); } }, '✕')));
  };
  drawSaved();

  body.append(
    card(t('theme'), themeGrid),
    card(t('customTheme'), h('p', { class: 'muted' }, t('customThemeHelp')),
      h('div', { class: 'grid-2' }, colorRow('text', t('textColor')), colorRow('bg', t('backgroundColor')), colorRow('accent', t('accentColor')), colorRow('highlight', t('highlightColor')), colorRow('card', t('cardBackground'))),
      h('div', { class: 'row wrap gap' }, btn(t('saveThemeAs'), { icon: 'plus', onClick: async () => {
        const { formDialog } = await import('./utils.js');
        const v = await formDialog(t('saveThemeAs'), [{ name: 'name', label: t('themeName'), required: true }]);
        if (v) { await savePrefs({ savedThemes: [...(getPrefs().savedThemes || []), { name: v.name, colors: pick(cc) }] }); drawSaved(); toast(t('saved'), 'success'); }
      } })), savedList),
    card(t('interface'),
      field(t('interfaceSize'), range(p.uiScale, 90, 160, 5, (v) => savePrefs({ uiScale: v }), (v) => `${v}%`), t('interfaceSizeHelp')),
      field(t('font'), select(p.uiFont, Object.entries(FONTS).map(([k, f]) => [k, f.label]), (v) => savePrefs({ uiFont: v }))),
      field(t('fontWeight'), select(p.uiFontWeight, [[400, t('normal')], [700, t('bold')]], (v) => savePrefs({ uiFontWeight: +v }))),
      h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: p.animations, onchange: (e) => savePrefs({ animations: e.target.checked }) }), h('span', {}, t('enableAnimations'))),
      h('p', { class: 'muted small' }, t('reducedMotionNote'))),
    card(t('bibleReaderText'), ...typographyFields('reader')),
    card(t('notesEditorText'), ...typographyFields('editor')),
    card(t('aiResponseText'), ...typographyFields('aiText')),
    card(null, btn(t('resetAppearance'), { icon: 'restore', onClick: async () => {
      if (!(await confirmDialog(t('confirmResetAppearance')))) return;
      for (const k of ['theme', 'customColors', 'uiScale', 'uiFont', 'uiFontWeight', 'animations', 'reader', 'editor', 'aiText']) await savePrefs({ [k]: structuredClone(DEFAULT_PREFS[k]) });
      toast(t('resetDone'), 'success'); go('#/settings?s=appearance');
    } })));
}

function typographyFields(section) {
  const p = getPrefs()[section];
  const set = (k, v) => savePrefs({ [section]: { [k]: v } });
  const out = [
    field(t('font'), select(p.font, Object.entries(FONTS).map(([k, f]) => [k, f.label]), (v) => set('font', v))),
    field(t('textSize'), range(p.size, 14, 36, 1, (v) => set('size', v), (v) => `${v}px`)),
    field(t('lineSpacing'), range(p.lineHeight, 1.2, 2.6, 0.1, (v) => set('lineHeight', v), (v) => (+v).toFixed(1))),
  ];
  if ('paraSpacing' in p) out.push(field(t('paragraphSpacing'), range(p.paraSpacing, 0, 2, 0.1, (v) => set('paraSpacing', v), (v) => `${(+v).toFixed(1)}em`)));
  if (section === 'reader') {
    out.push(field(t('readingWidth'), select(p.width, [[34, t('narrow')], [46, t('medium')], [60, t('wide')], [200, t('fullWidth')]], (v) => set('width', +v))));
    out.push(field(t('fontWeight'), select(p.weight || 400, [[400, t('normal')], [600, t('semibold')], [700, t('bold')]], (v) => set('weight', +v))));
    out.push(field(t('readingMode'), select(p.mode, [['theme', t('matchTheme')], ['light', t('light')], ['sepia', t('sepia')], ['dark', t('dark')]], (v) => set('mode', v))));
  }
  out.push(btn(t('resetDefault'), { icon: 'restore', small: true, onClick: async () => { await resetPrefs(section); toast(t('resetDone'), 'success'); go(location.hash); } }));
  return out;
}

/* ---------- Language ---------- */
async function language(body) {
  const p = getPrefs();
  body.append(card(t('appLanguage'),
    h('div', { class: 'seg', role: 'group' }, [['en', 'English'], ['tl', 'Filipino / Tagalog']].map(([v, l]) =>
      h('button', { type: 'button', class: `seg-btn ${p.lang === v ? 'on' : ''}`, 'aria-pressed': p.lang === v, onclick: async () => { await savePrefs({ lang: v }); setLang(v); buildNav(); go('#/settings?s=language'); } }, l))),
    h('p', { class: 'muted' }, t('languageNote'))));
}

/* ---------- Bible ---------- */
async function bible(body) {
  const p = getPrefs();
  const trs = await listReadable();
  const dl = await downloadedTranslations();
  const esvKey = await db.getSetting('esvKey', '');
  const keyIn = h('input', { type: 'password', class: 'input-lg', autocomplete: 'off', placeholder: esvKey ? '••••••••' + esvKey.slice(-4) : t('pasteKeyHere') });
  const result = h('p', { role: 'status' });
  const info = await esvCacheInfo();
  body.append(
    card(t('defaultTranslation'),
      field(t('defaultTranslation'), select(p.defaultTranslation, trs.map(x => [x.id, `${x.abbr} — ${x.name}${dl.includes(x.id) ? ' (' + t('offlineShort') + ')' : x.id === 'esv' ? ' (' + t('online') + ')' : ''}`]), (v) => savePrefs({ defaultTranslation: v }))),
      field(t('fallbackTranslation'), select(p.fallbackTranslation, trs.filter(x => x.id !== 'esv').map(x => [x.id, `${x.abbr} — ${x.name}`]), (v) => savePrefs({ fallbackTranslation: v })), t('fallbackHelp')),
      field(t('defaultTestament'), select(p.defaultTestament, [['OT', t('oldTestament')], ['NT', t('newTestament')]], (v) => savePrefs({ defaultTestament: v })))),
    card(t('esvApiKey'),
      h('p', {}, t('esvKeyIntro')),
      h('ol', {}, h('li', {}, t('esvStep1'), ' ', h('a', { href: 'https://api.esv.org/account/create-application/', target: '_blank', rel: 'noopener noreferrer' }, 'api.esv.org')), h('li', {}, t('esvStep2')), h('li', {}, t('esvStep3'))),
      field(t('esvApiKey'), keyIn, t('keyStoredLocally')),
      h('div', { class: 'row wrap gap' },
        btn(t('saveAndTest'), { icon: 'check', kind: 'primary', onClick: async () => {
          const k = keyIn.value.trim() || esvKey; if (!k) { result.textContent = t('pasteKeyFirst'); return; }
          result.textContent = t('testing');
          try { const txt = await testEsvKey(k); await db.setSetting('esvKey', k); keyIn.value = ''; result.textContent = `${t('esvKeyWorks')} “${txt.replace(/\s+/g, ' ').slice(0, 80)}”`; toast(t('saved'), 'success'); }
          catch (e) { result.textContent = `${t('testFailed')} ${e.message}${/fetch|network/i.test(e.message) ? ' ' + t('corsNote') : ''}`; }
        } }),
        esvKey ? btn(t('removeKey'), { icon: 'trash', kind: 'danger-ghost', onClick: async () => { await db.setSetting('esvKey', ''); await clearEsvCache(); toast(t('keyRemoved'), 'success'); go('#/settings?s=bible'); } }) : null),
      result,
      h('p', { class: 'muted small' }, t('esvCacheUsage', { n: info.total, max: info.max }), ' · ', ESV_COPYRIGHT)),
    card(t('bibleDownloads'), h('p', {}, t('manageDownloadsHelp')), btn(t('goToDownloads'), { icon: 'download', onClick: () => go('#/downloads') })));
}

/* ---------- AI ---------- */
async function ai(body) {
  const p = getPrefs();
  const key = await db.getSetting('geminiKey', '');
  const keyIn = h('input', { type: 'password', class: 'input-lg', autocomplete: 'off', placeholder: key ? '••••••••' + key.slice(-4) : t('pasteKeyHere') });
  const status = h('div', { role: 'status', class: 'stack-sm' });
  const cachedModels = await db.getSetting('geminiModels', null);
  const modelSel = h('select', { onchange: () => savePrefs({ ai: { model: modelSel.value } }) });
  const fillModels = (list) => {
    clear(modelSel);
    const ids = [...new Set([p.ai.model, ...list.map(m => m.id || m)])];
    for (const id of ids) modelSel.append(h('option', { value: id, selected: id === getPrefs().ai.model }, (list.find(m => m.id === id)?.label ? `${list.find(m => m.id === id).label} (${id})` : id)));
  };
  fillModels(cachedModels || FALLBACK_MODELS.map(id => ({ id })));
  const proxyIn = h('input', { type: 'url', class: 'input-lg', value: p.ai.proxyUrl || '', placeholder: 'https://your-proxy.example.com/v1beta' });

  const test = async () => {
    clear(status).append(h('p', {}, t('testing')));
    try {
      const r = await testConnection();
      await db.setSetting('geminiModels', r.models);
      fillModels(r.models);
      clear(status).append(h('p', { class: 'ok-text' }, icon('check'), ' ', t('aiConnected', { n: r.count })), r.selectedAvailable ? null : h('p', { class: 'warn-box' }, t('modelNotListed')));
    } catch (e) { clear(status).append(h('p', { class: 'error-text' }, icon('alert'), ' ', e.message)); }
  };

  body.append(
    card(t('geminiApiKey'),
      h('p', {}, t('geminiKeyIntro')),
      h('ol', {}, h('li', {}, t('aiSetupStep1'), ' ', h('a', { href: 'https://aistudio.google.com/app/apikey', target: '_blank', rel: 'noopener noreferrer' }, 'aistudio.google.com')), h('li', {}, t('aiSetupStep2')), h('li', {}, t('aiSetupStep3'))),
      field(t('geminiApiKey'), keyIn, t('keyStoredLocally')),
      h('div', { class: 'row wrap gap' },
        btn(t('saveAndTest'), { icon: 'check', kind: 'primary', onClick: async () => { const k = keyIn.value.trim(); if (k) { await db.setSetting('geminiKey', k); keyIn.value = ''; keyIn.placeholder = '••••••••' + k.slice(-4); toast(t('saved'), 'success'); } await test(); } }),
        key ? btn(t('removeKey'), { icon: 'trash', kind: 'danger-ghost', onClick: async () => { if (await confirmDialog(t('confirmRemoveKey'), { danger: true })) { await db.setSetting('geminiKey', ''); toast(t('keyRemoved'), 'success'); go('#/settings?s=ai'); } } }) : null),
      status,
      h('div', { class: 'warn-box' }, icon('info'), h('p', {}, t('geminiPrivacy')))),
    card(t('modelSelection'), field(t('model'), modelSel, t('modelHelp')), btn(t('refreshModelList'), { icon: 'refresh', onClick: test })),
    card(t('proxyTitle'), h('p', { class: 'muted' }, t('proxyHelp')), field(t('proxyUrl'), proxyIn),
      btn(t('save'), { icon: 'check', onClick: async () => { const v = proxyIn.value.trim(); if (v && !/^https:\/\//i.test(v)) { toast(t('proxyHttps'), 'error'); return; } await savePrefs({ ai: { proxyUrl: v } }); toast(t('saved'), 'success'); } })),
    card(t('generationDefaults'),
      field(t('defaultMode'), select(p.ai.defaultMode, MODES.slice(0, 10).map(([v, k]) => [v, t(k)]), (v) => savePrefs({ ai: { defaultMode: v } }))),
      field(t('responseLanguage'), select(p.ai.responseLang, [['English', 'English'], ['Filipino (Tagalog)', 'Filipino (Tagalog)'], ['Taglish (mix of Tagalog and English)', 'Taglish'], ['Cebuano', 'Cebuano'], ['Spanish', 'Español']], (v) => savePrefs({ ai: { responseLang: v } }))),
      field(t('aiTranslation'), select(p.ai.translation, (await listReadable()).map(x => [x.id, x.abbr]), (v) => savePrefs({ ai: { translation: v } })), t('aiTranslationHelp')),
      h('p', { class: 'muted small' }, t('moreOptionsInAi'))));
}

/* ---------- Security ---------- */
async function security(body) {
  const meta = await vault.getMeta();
  const p = getPrefs();
  const host = h('div', { class: 'stack' });
  body.append(host);
  const status = !meta ? t('vaultNotSetUp') : meta.mode === 'none' ? t('vaultModeNone') : t('vaultModeIs', { m: t('prot_' + meta.mode) });
  host.append(card(t('confidentialProtection'),
    h('p', {}, h('strong', {}, t('status') + ': '), status, vault.isUnlocked() ? ` · ${t('unlocked')}` : meta && meta.mode !== 'none' ? ` · ${t('locked')}` : ''),
    h('p', { class: 'muted' }, t('vaultDisclosure')),
    h('div', { class: 'row wrap gap' },
      !meta ? btn(t('setUpConfidential'), { icon: 'shield', kind: 'primary', onClick: async () => { await setupWizard(); renderLockPill(); go('#/settings?s=security'); } }) : null,
      meta ? btn(t('changeProtection'), { icon: 'key', onClick: async () => { if (await ensureUnlocked()) { await setupWizard({ changing: true }); renderLockPill(); go('#/settings?s=security'); } } }) : null,
      meta && meta.mode !== 'none' && vault.isUnlocked() ? btn(t('lockNow'), { icon: 'lock', onClick: () => { vault.lock(); go('#/settings?s=security'); } }) : null,
      meta && meta.mode !== 'none' && !vault.isUnlocked() ? btn(t('unlock'), { icon: 'unlock', kind: 'primary', onClick: async () => { await ensureUnlocked(); go('#/settings?s=security'); } }) : null)));

  if (meta && meta.mode !== 'none') {
    host.append(card(t('recoveryCode'),
      h('p', {}, meta.recoveryConfirmed ? t('recoveryConfirmed') : t('recoveryNotConfirmed')),
      h('p', { class: 'muted' }, t('recoveryExplain')),
      btn(t('newRecoveryCode'), { icon: 'refresh', onClick: async () => {
        if (!(await ensureUnlocked())) return;
        if (!(await confirmDialog(t('confirmNewRecovery')))) return;
        const code = await vault.regenerateRecoveryCode(); await showRecoveryCode(code); go('#/settings?s=security');
      } })));

    const totpOn = !!meta.totp?.enabled;
    host.append(card(t('authenticatorTitle'),
      h('p', {}, t('authenticatorExplain')),
      h('div', { class: 'warn-box' }, icon('info'), h('p', {}, t('authenticatorNotRecovery'))),
      h('p', {}, h('strong', {}, t('status') + ': '), totpOn ? t('enabled') : t('disabled')),
      totpOn ? btn(t('disableAuthenticator'), { icon: 'x', onClick: async () => { if (!(await ensureUnlocked())) return; await vault.disableTotp(); toast(t('authenticatorDisabled'), 'success'); go('#/settings?s=security'); } })
        : btn(t('enableAuthenticator'), { icon: 'shield', onClick: totpSetup })));
  }

  host.append(card(t('autoLock'),
    field(t('autoLockAfter'), select(p.security.autoLockMinutes, [[1, t('minutesN', { n: 1 })], [2, t('minutesN', { n: 2 })], [5, t('minutesN', { n: 5 })], [10, t('minutesN', { n: 10 })], [15, t('minutesN', { n: 15 })], [30, t('minutesN', { n: 30 })], [0, t('never')]],
      async (v) => { await savePrefs({ security: { autoLockMinutes: +v } }); vault.setAutoLockMinutes(+v); toast(t('saved'), 'success'); })),
    h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: p.security.lockOnHide, onchange: (e) => savePrefs({ security: { lockOnHide: e.target.checked } }) }), h('span', {}, t('lockOnHide'))),
    h('p', { class: 'muted small' }, t('autoLockHelp'))));

  host.append(card(t('privacy'), h('ul', { class: 'plain-list' }, ['privacy1', 'privacy2', 'privacy3', 'privacy4', 'privacy5'].map(k => h('li', {}, t(k))))));

  async function totpSetup() {
    if (!(await ensureUnlocked())) return;
    const secret = vault.newTotpSecret();
    const uri = `otpauth://totp/${encodeURIComponent('Bible Notes+:Confidential')}?secret=${secret}&issuer=${encodeURIComponent('Bible Notes+')}&algorithm=SHA1&digits=6&period=30`;
    const code = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, class: 'input-lg', autocomplete: 'one-time-code' });
    const err = h('p', { class: 'error-text', role: 'alert' });
    modal({
      title: t('enableAuthenticator'), wide: true,
      body: h('div', { class: 'stack' },
        h('ol', {}, h('li', {}, t('totpStep1')), h('li', {}, t('totpStep2')), h('li', {}, t('totpStep3'))),
        h('div', { class: 'recovery-code' }, secret.match(/.{1,4}/g).join(' ')),
        h('div', { class: 'row wrap gap' }, btn(t('copyKey'), { icon: 'copy', onClick: async () => { await copyText(secret); toast(t('copied'), 'success'); } }), h('a', { class: 'btn', href: uri }, icon('link'), h('span', { class: 'btn-label' }, t('openInAuthenticator')))),
        h('label', { class: 'field' }, h('span', {}, t('enterCodeFromApp')), code), err),
      actions: [{ label: t('cancel'), value: null }, { label: t('verifyAndEnable'), kind: 'primary', onClick: async () => {
        if (!(await vault.verifyTotp(secret, code.value))) { err.textContent = t('badTotp'); return false; }
        await vault.enableTotp(secret); toast(t('authenticatorEnabled'), 'success'); go('#/settings?s=security');
      } }],
    });
  }
}

/* ---------- Storage ---------- */
async function storage(body) {
  const est = await db.storageEstimate();
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const counts = {};
  for (const s of ['notes', 'bookmarks', 'highlights', 'conversations', 'plans']) counts[s] = await db.count(s);
  const last = await db.getSetting('lastBackupAt', null);
  const dl = await downloadedTranslations();
  await loadCatalog().catch(() => { });
  const esv = await esvCacheInfo();
  body.append(
    card(t('localStorage'),
      est ? h('p', {}, t('storageUsed', { used: fmtBytes(est.usage), quota: fmtBytes(est.quota) })) : h('p', { class: 'muted' }, t('storageUnknown')),
      est ? h('progress', { max: est.quota, value: est.usage }) : null,
      h('p', {}, persisted ? t('storagePersisted') : t('storageNotPersisted')),
      persisted ? null : btn(t('requestPersistence'), { icon: 'shield', onClick: async () => { const ok = await db.requestPersistence(); toast(ok ? t('storagePersisted') : t('persistDenied'), ok ? 'success' : 'info'); go('#/settings?s=storage'); } }),
      h('ul', { class: 'plain-list' }, Object.entries(counts).map(([k, v]) => h('li', {}, `${t('store_' + k)}: ${v}`))),
      h('div', { class: 'warn-box' }, icon('info'), h('p', {}, t('deviceSpecific')))),
    card(t('backupRestore'),
      h('p', {}, last ? t('lastBackup', { d: fmtDate(last) }) : t('neverBackedUp')),
      h('div', { class: 'row wrap gap' }, btn(t('exportBackup'), { icon: 'download', kind: 'primary', onClick: exportDialog }), btn(t('restoreBackup'), { icon: 'upload', onClick: () => importBackupFlow(() => go('#/settings?s=storage')) }))),
    card(t('impTitle'), h('p', {}, t('impSettingsHelp')),
      h('div', { class: 'row wrap gap' }, btn(t('impButton'), { icon: 'upload', kind: 'primary', onClick: () => openImportDialog(() => go('#/notes')) }))),
    card(t('downloadedTranslations'), h('p', {}, dl.length ? dl.map(x => x.toUpperCase()).join(', ') : t('noneDownloaded')), h('p', { class: 'muted small' }, t('esvCacheUsage', { n: esv.total, max: esv.max })),
      h('div', { class: 'row wrap gap' }, btn(t('manageDownloads'), { icon: 'download', onClick: () => go('#/downloads') }), esv.total ? btn(t('clearEsvCache'), { icon: 'trash', onClick: async () => { await clearEsvCache(); toast(t('cleared'), 'success'); go('#/settings?s=storage'); } }) : null)),
    card(t('clearCache'), h('p', { class: 'muted' }, t('clearCacheHelp')),
      h('div', { class: 'row wrap gap' },
        btn(t('clearAppCache'), { icon: 'refresh', onClick: async () => {
          if (!(await confirmDialog(t('confirmClearCache')))) return;
          if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
          const reg = await navigator.serviceWorker?.getRegistration(); if (reg) await reg.update();
          toast(t('cacheCleared'), 'success'); setTimeout(() => location.reload(), 800);
        } }),
        btn(t('clearHistory'), { icon: 'trash', onClick: async () => { if (await confirmDialog(t('confirmClearHistory'))) { await db.clearStore('history'); toast(t('cleared'), 'success'); } } }))),
    card(t('dangerZone'), h('p', {}, t('deleteAllHelp')),
      btn(t('deleteAllData'), { icon: 'trash', kind: 'danger', onClick: deleteAll })));
}

async function deleteAll() {
  if (!(await confirmDialog(t('confirmDeleteAll1'), { danger: true, okLabel: t('continue') }))) return;
  const { formDialog } = await import('./utils.js');
  const v = await formDialog(t('deleteAllData'), [{ name: 'word', label: t('typeDeleteToConfirm'), required: true }], { okLabel: t('deleteAllData') });
  if (!v || v.word.trim().toUpperCase() !== 'DELETE') { toast(t('notDeleted'), 'info'); return; }
  vault.lock();
  try { localStorage.clear(); } catch { }
  if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
  const dbs = indexedDB.databases ? await indexedDB.databases() : [{ name: 'bible-notes-plus' }];
  (await db.openDB()).close();
  for (const d of dbs) if (d.name) indexedDB.deleteDatabase(d.name);
  await alertDialog(t('allDeleted'));
  location.href = location.pathname;
}

/* ---------- Reminders ---------- */
async function reminders(body) { const host = h('div', { class: 'card settings-card stack' }); body.append(host); await renderReminderSettings(host); }

/* ---------- About ---------- */
async function about(body) {
  let cat = []; try { cat = await loadCatalog(); } catch { }
  body.append(
    card('Bible Notes+', h('p', {}, `${t('version')} ${APP_VERSION}`), h('p', {}, t('aboutText')),
      h('p', { class: 'muted small' }, `© ${DEVELOPER.copyrightYear} ${DEVELOPER.name}. ${t('allRightsReserved')}. ${t('copyrightNotice')}`)),
    h('section', { class: 'card settings-card dev-card' },
      h('h3', {}, t('aboutDeveloper')),
      h('div', { class: 'dev-head' },
        h('div', { class: 'dev-avatar', 'aria-hidden': 'true' }, 'RMQ'),
        h('div', {}, h('p', { class: 'dev-name' }, DEVELOPER.name), h('p', { class: 'muted' }, t('devRole')))),
      h('p', {}, t('devBio1')),
      h('p', {}, t('devBio2')),
      h('ul', { class: 'plain-list dev-links' },
        h('li', {}, h('strong', {}, 'GitHub: '), h('a', { href: DEVELOPER.github, target: '_blank', rel: 'noopener noreferrer' }, DEVELOPER.githubLabel)),
        h('li', {}, h('strong', {}, 'Facebook: '), DEVELOPER.facebook))),
    card(t('privacyInfo'), h('ul', { class: 'plain-list' }, ['privacy1', 'privacy2', 'privacy3', 'privacy4', 'privacy5', 'privacy6'].map(k => h('li', {}, t(k))))),
    card(t('licensesAttribution'),
      h('h4', {}, 'English Standard Version (ESV)'), h('p', {}, ESV_COPYRIGHT), h('p', { class: 'muted small' }, t('esvLicenseNote')),
      ...cat.map(c => [h('h4', {}, `${c.name} (${c.abbr})`), h('p', {}, `${c.license}. ${t('source')}: ${c.source}`)]).flat(),
      h('h4', {}, t('fonts')), h('p', {}, 'Lora, Atkinson Hyperlegible, Cormorant Garamond — SIL Open Font License 1.1 (assets/fonts).'),
      h('h4', {}, 'Google Gemini'), h('p', {}, t('geminiAttribution'))),
    card(t('disclaimer'), h('p', {}, t('disclaimerText'))));
}
