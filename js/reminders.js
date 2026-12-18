// Reminders (daily verse, Bible reading, devotional, Bible study, personal).
// Browser/PWA: shown reliably only while Bible Notes+ is open (or recently open in the background).
// Android app (APK): scheduled as real Android notifications through native.js, so they arrive even when the app is closed.
// Missed reminders are shown the next time the app is opened. Nothing is sent to any server.
import * as db from './database.js';
import { h, btn, clear, uid, toast, confirmDialog, dayKey } from './utils.js';
import { t } from './i18n.js';
import * as native from './native.js';

export const TYPES = [['verse', 'remVerse'], ['reading', 'remReading'], ['devotional', 'remDevotional'], ['study', 'remStudy'], ['personal', 'remPersonal']];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
let timer = null;

export async function listReminders() { return (await db.getAll('reminders')).sort((a, b) => a.time.localeCompare(b.time)); }
export async function notificationSupport() {
  if (native.isNative()) return native.notificationPermission();
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission; // 'granted' | 'denied' | 'default'
}
export async function requestPermission() {
  if (native.isNative()) return native.requestNotificationPermission();
  if (!('Notification' in window)) return 'unsupported';
  try { return await Notification.requestPermission(); } catch { return 'denied'; }
}

function dueTime(r, d = new Date()) { const [hh, mm] = r.time.split(':').map(Number); const x = new Date(d); x.setHours(hh, mm, 0, 0); return x; }

function reminderText(r) {
  const title = r.label || t(TYPES.find(x => x[0] === r.type)?.[1] || 'reminder');
  const body = { verse: t('remVerseBody'), reading: t('remReadingBody'), devotional: t('remDevotionalBody'), study: t('remStudyBody'), personal: r.note || t('remPersonalBody') }[r.type];
  const url = { verse: '#/home', reading: '#/bible', devotional: '#/ai?mode=devotional', study: '#/lessons', personal: '#/notes' }[r.type] || '#/home';
  return { title, body, url };
}

/** Android app: (re)schedule all reminders as real Android notifications (they work even when the app is closed). */
export async function syncNativeReminders() {
  if (!native.isNative()) return;
  try {
    await native.syncReminderNotifications(await listReminders(), reminderText,
      () => db.getSetting('nativeReminderIds', []), (ids) => db.setSetting('nativeReminderIds', ids));
  } catch (e) { console.warn('Could not schedule reminders', e); toast(t('errScheduleReminders'), 'error'); }
}

async function fire(r) {
  const { title, body, url } = reminderText(r);
  let shown = false;
  if (native.isNative()) {
    try { await native.showNotificationNow(title, body, url); shown = true; } catch { /* toast below */ }
    toast(`🔔 ${title} — ${body}`, 'info', 8000);
    return shown;
  }
  if ((await notificationSupport()) === 'granted') {
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) { await reg.showNotification(title, { body, icon: 'assets/icons/icon-192.png', badge: 'assets/icons/favicon-32.png', tag: `bnp-${r.id}`, data: { url } }); shown = true; }
      else { new Notification(title, { body, icon: 'assets/icons/icon-192.png' }); shown = true; }
    } catch { /* fall back to toast */ }
  }
  toast(`🔔 ${title} — ${body}`, 'info', 8000);
  return shown;
}

/** Check all reminders; fire any that are due today and not yet fired. */
export async function checkReminders() {
  const now = new Date(); const today = dayKey(now);
  for (const r of await listReminders()) {
    if (!r.enabled || !r.days.includes(now.getDay())) continue;
    if (r.lastFired === today) continue;
    if (now >= dueTime(r, now)) { r.lastFired = today; await db.put('reminders', r); await fire(r); }
  }
}

export function startReminderEngine() {
  clearInterval(timer);
  // In the Android app, Android itself delivers the scheduled notifications; just keep the schedule in sync.
  if (native.isNative()) { syncNativeReminders(); return; }
  checkReminders();
  timer = setInterval(checkReminders, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkReminders(); });
}

/** Reminders that are still upcoming today (for the dashboard). */
export async function upcomingToday() {
  const now = new Date();
  return (await listReminders()).filter(r => r.enabled && r.days.includes(now.getDay()) && r.lastFired !== dayKey(now) && dueTime(r, now) > now);
}

/* ---------- Settings UI ---------- */
export async function renderReminderSettings(host) {
  clear(host);
  const permRow = h('div', { class: 'stack-sm' });
  const drawPerm = async () => {
    const s = await notificationSupport();
    clear(permRow);
    permRow.append(h('p', { class: 'muted' }, native.isNative() ? t('remExplainApp') : t('remExplain')),
      h('p', {}, h('strong', {}, t('notifications') + ': '), t('perm_' + s)),
      s === 'default' ? btn(t('allowNotifications'), { icon: 'bell', kind: 'primary', onClick: async () => { await requestPermission(); drawPerm(); } }) : '',
      s === 'denied' ? h('p', { class: 'warn-box' }, native.isNative() ? t('permDeniedHelpApp') : t('permDeniedHelp')) : '',
      s === 'granted' ? btn(t('testNotification'), { icon: 'bell', onClick: () => fire({ id: 'test', type: 'verse', label: t('testNotification') }) }) : '');
  };
  drawPerm();
  const list = h('div', { class: 'stack-sm' });
  host.append(permRow, list, btn(t('addReminder'), { icon: 'plus', kind: 'primary', onClick: () => edit(null) }));

  async function draw() {
    clear(list);
    const all = await listReminders();
    if (!all.length) list.append(h('p', { class: 'muted' }, t('noReminders')));
    for (const r of all) list.append(h('div', { class: 'card row space-between wrap gap reminder-row' },
      h('div', {}, h('strong', {}, `${r.time} · ${r.label || t(TYPES.find(x => x[0] === r.type)[1])}`),
        h('p', { class: 'muted small' }, r.days.length === 7 ? t('everyDay') : r.days.map(d => t('day_' + DAYS[d])).join(', '))),
      h('div', { class: 'row gap-sm wrap' },
        h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: r.enabled, onchange: async (e) => { r.enabled = e.target.checked; await db.put('reminders', r); syncNativeReminders(); } }), h('span', {}, t('enabled'))),
        btn(t('edit'), { icon: 'edit', small: true, onClick: () => edit(r) }),
        btn(t('delete'), { icon: 'trash', small: true, kind: 'danger-ghost', onClick: async () => { if (await confirmDialog(t('confirmDeleteReminder'), { danger: true, okLabel: t('delete') })) { await db.del('reminders', r.id); draw(); syncNativeReminders(); } } }))));
  }

  async function edit(r) {
    const { modal } = await import('./utils.js');
    const type = h('select', {}, TYPES.map(([v, k]) => h('option', { value: v, selected: r?.type === v }, t(k))));
    const time = h('input', { type: 'time', value: r?.time || '07:00', class: 'input-lg' });
    const label = h('input', { type: 'text', value: r?.label || '', placeholder: t('optionalLabel') });
    const note = h('input', { type: 'text', value: r?.note || '', placeholder: t('optionalMessage') });
    const dayBoxes = DAYS.map((d, i) => h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: r ? r.days.includes(i) : true, value: i }), h('span', {}, t('day_' + d))));
    modal({
      title: r ? t('editReminder') : t('addReminder'),
      body: h('div', { class: 'form-stack' },
        h('label', { class: 'field' }, h('span', {}, t('reminderType')), type),
        h('label', { class: 'field' }, h('span', {}, t('time')), time),
        h('label', { class: 'field' }, h('span', {}, t('label')), label),
        h('label', { class: 'field' }, h('span', {}, t('message')), note),
        h('fieldset', {}, h('legend', {}, t('repeatOn')), h('div', { class: 'row wrap gap-sm' }, dayBoxes))),
      actions: [{ label: t('cancel'), value: null }, { label: t('save'), kind: 'primary', onClick: async () => {
        const days = dayBoxes.filter(l => l.firstChild.checked).map(l => +l.firstChild.value);
        if (!days.length || !time.value) { toast(t('reminderInvalid'), 'error'); return false; }
        const rec = { id: r?.id || uid(), type: type.value, time: time.value, label: label.value.trim(), note: note.value.trim(), days, enabled: r?.enabled ?? true, lastFired: r?.lastFired || null };
        // Don't immediately fire a reminder whose time already passed today when it's created.
        if (!r && new Date() >= dueTime(rec)) rec.lastFired = dayKey();
        await db.put('reminders', rec); toast(t('saved'), 'success'); draw();
        if ((await notificationSupport()) === 'default') { await requestPermission(); drawPerm(); }
        syncNativeReminders();
      } }],
    });
  }
  draw();
}
