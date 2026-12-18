// Reading plans (predefined + custom) and the reading-progress overview.
import * as db from './database.js';
import { h, btn, clear, uid, toast, confirmDialog, modal, emptyState, fmtDate, dayKey } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { BOOKS, bookName, allChapters, TOTAL_CHAPTERS } from './bibleref.js';
import { progressSummary, setRead } from './bible.js';

export const TEMPLATES = [
  { id: 'bible-year', nameKey: 'planBibleYear', descKey: 'planBibleYearDesc', days: 365, chapters: () => allChapters() },
  { id: 'nt-90', nameKey: 'planNT90', descKey: 'planNT90Desc', days: 90, chapters: () => allChapters(b => b.t === 'NT') },
  { id: 'gospels-30', nameKey: 'planGospels30', descKey: 'planGospels30Desc', days: 30, chapters: () => allChapters(b => b.id >= 40 && b.id <= 43) },
  { id: 'psalms-30', nameKey: 'planPsalms30', descKey: 'planPsalms30Desc', days: 30, chapters: () => allChapters(b => b.id === 19) },
  { id: 'proverbs-31', nameKey: 'planProverbs31', descKey: 'planProverbs31Desc', days: 31, chapters: () => allChapters(b => b.id === 20) },
  { id: 'ot-year', nameKey: 'planOTYear', descKey: 'planOTYearDesc', days: 365, chapters: () => allChapters(b => b.t === 'OT') },
];

/** Spread chapters evenly over N days. */
export function distribute(chapters, days) {
  const out = []; const n = chapters.length;
  for (let d = 0; d < days; d++) out.push(chapters.slice(Math.round(d * n / days), Math.round((d + 1) * n / days)));
  return out.filter(x => x.length);
}

export async function listPlans() { return (await db.getAll('plans')).sort((a, b) => b.startedAt - a.startedAt); }

export async function startPlan(tpl, custom) {
  const schedule = custom ? distribute(custom.chapters, custom.days) : distribute(tpl.chapters(), tpl.days);
  const plan = { id: uid(), templateId: tpl?.id || 'custom', name: custom?.name || null, nameKey: tpl?.nameKey || null, schedule, completed: [], status: 'active', startedAt: Date.now(), pausedAt: null, pausedTotal: 0 };
  await db.put('plans', plan);
  return plan;
}
export function planName(p) { return p.name || t(p.nameKey) || t('customPlan'); }

/** Which day the plan is on, counting from start date minus paused time. */
export function currentDay(p) {
  const now = p.status === 'paused' ? p.pausedAt : Date.now();
  const startDay = new Date(p.startedAt); startDay.setHours(0, 0, 0, 0);
  return Math.min(p.schedule.length - 1, Math.max(0, Math.floor((now - startDay - (p.pausedTotal || 0)) / 864e5)));
}
/** The next day the user should read (first incomplete day). */
export function nextDay(p) { const done = new Set(p.completed); for (let i = 0; i < p.schedule.length; i++) if (!done.has(i)) return i; return -1; }

const chapLabel = (id) => { const [b, c] = id.split('.').map(Number); return `${bookName(b)} ${c}`; };
export function dayReadingLabel(chapters) {
  // Compact "Genesis 1–3" style labels.
  const groups = [];
  for (const id of chapters) {
    const [b, c] = id.split('.').map(Number);
    const g = groups[groups.length - 1];
    if (g && g.b === b && g.to === c - 1) g.to = c; else groups.push({ b, from: c, to: c });
  }
  return groups.map(g => `${bookName(g.b)} ${g.from}${g.to !== g.from ? '–' + g.to : ''}`).join('; ');
}

export async function completeDay(p, day, done = true) {
  const set = new Set(p.completed);
  if (done) { set.add(day); for (const id of p.schedule[day]) { const [b, c] = id.split('.').map(Number); await setRead(b, c, true); } }
  else set.delete(day);
  p.completed = [...set].sort((a, b) => a - b);
  if (p.completed.length === p.schedule.length) p.status = 'completed';
  else if (p.status === 'completed') p.status = 'active';
  await db.put('plans', p);
}

export async function renderPlans(main) {
  const plansHost = h('div', { class: 'stack' });
  const progressHost = h('div');
  main.append(
    h('section', { class: 'card' }, h('h2', {}, t('readingProgress')), progressHost),
    h('div', { class: 'row space-between wrap gap' }, h('h2', { class: 'section-title' }, t('myPlans')),
      h('div', { class: 'row gap wrap' }, btn(t('startAPlan'), { icon: 'plus', kind: 'primary', onClick: choosePlan }), btn(t('createCustomPlan'), { icon: 'edit', onClick: customPlan }))),
    plansHost);

  async function drawProgress() {
    const s = await progressSummary();
    clear(progressHost).append(
      bar(t('wholeBible'), s.total, TOTAL_CHAPTERS), bar(t('oldTestament'), s.ot, s.otTotal), bar(t('newTestament'), s.nt, s.ntTotal),
      h('details', { class: 'book-progress' }, h('summary', {}, t('progressByBook')),
        h('div', { class: 'book-grid' }, BOOKS.map(b => {
          const read = b.verses.filter((_, i) => s.set.has(`${b.id}.${i + 1}`)).length;
          return h('a', { class: 'book-cell', href: `#/bible?b=${b.id}&c=1`, title: `${bookName(b.id)}: ${read}/${b.verses.length}` },
            h('span', {}, bookName(b.id)), h('progress', { max: b.verses.length, value: read }), h('small', {}, `${read}/${b.verses.length}`));
        }))));
  }

  async function draw() {
    clear(plansHost);
    const plans = await listPlans();
    if (!plans.length) { plansHost.append(emptyState('plans', t('noPlans'), t('noPlansHelp'), btn(t('startAPlan'), { icon: 'plus', kind: 'primary', onClick: choosePlan }))); return; }
    for (const p of plans) plansHost.append(planCard(p));
  }

  function planCard(p) {
    const done = p.completed.length, total = p.schedule.length;
    const nd = nextDay(p);
    const today = currentDay(p);
    const behind = nd >= 0 && nd < today ? today - nd : 0;
    const body = h('div', { class: 'stack-sm' });
    if (nd >= 0) {
      const reading = p.schedule[nd];
      body.append(h('div', { class: 'plan-today' },
        h('p', {}, h('strong', {}, `${t('day')} ${nd + 1}: `), dayReadingLabel(reading)),
        h('div', { class: 'row wrap gap-sm' }, reading.map(id => { const [b, c] = id.split('.'); return h('a', { class: 'chip', href: `#/bible?b=${b}&c=${c}` }, icon('book'), chapLabel(id)); })),
        p.status === 'active' ? btn(t('markDayComplete'), { icon: 'check', kind: 'success', onClick: async () => { await completeDay(p, nd, true); toast(t('dayCompleted'), 'success'); draw(); drawProgress(); } }) : null));
    }
    return h('article', { class: 'card plan-card' },
      h('div', { class: 'row space-between wrap' }, h('h3', {}, planName(p)),
        h('span', { class: `badge ${p.status === 'completed' ? 'badge-ok' : p.status === 'paused' ? 'badge-warn' : ''}` }, t('status_' + p.status))),
      bar(t('planProgress'), done, total),
      h('p', { class: 'muted small' }, `${t('started')} ${fmtDate(p.startedAt, { dateStyle: 'medium' })}${behind ? ' · ' + t('daysBehind', { n: behind }) : ''}`),
      body,
      h('div', { class: 'row wrap gap-sm' },
        p.status === 'active' ? btn(t('pause'), { icon: 'pause', small: true, onClick: async () => { p.status = 'paused'; p.pausedAt = Date.now(); await db.put('plans', p); draw(); } }) : null,
        p.status === 'paused' ? btn(t('resume'), { icon: 'play', small: true, kind: 'primary', onClick: async () => { p.pausedTotal = (p.pausedTotal || 0) + (Date.now() - p.pausedAt); p.status = 'active'; p.pausedAt = null; await db.put('plans', p); draw(); } }) : null,
        btn(t('viewSchedule'), { icon: 'list', small: true, onClick: () => schedule(p) }),
        btn(t('delete'), { icon: 'trash', small: true, kind: 'danger-ghost', onClick: async () => { if (await confirmDialog(t('confirmDeletePlan'), { danger: true, okLabel: t('delete') })) { await db.del('plans', p.id); draw(); } } })));
  }

  function schedule(p) {
    const list = h('ol', { class: 'schedule-list' });
    p.schedule.forEach((chs, i) => {
      const cb = h('input', { type: 'checkbox', checked: p.completed.includes(i), 'aria-label': `${t('day')} ${i + 1}`, onchange: async () => { await completeDay(p, i, cb.checked); draw(); drawProgress(); } });
      list.append(h('li', { class: p.completed.includes(i) ? 'done' : '' }, h('label', { class: 'check-row' }, cb, h('span', {}, h('strong', {}, `${t('day')} ${i + 1}: `), dayReadingLabel(chs)))));
    });
    modal({ title: planName(p), body: list, wide: true, actions: [{ label: t('done'), kind: 'primary' }] });
  }

  function choosePlan() {
    const m = modal({
      title: t('chooseAPlan'), wide: true,
      body: h('div', { class: 'stack' }, TEMPLATES.map(tp => h('div', { class: 'card plan-choice' },
        h('h3', {}, t(tp.nameKey)), h('p', {}, t(tp.descKey)), h('p', { class: 'muted small' }, t('planStats', { ch: tp.chapters().length, d: tp.days })),
        btn(t('startThisPlan'), { icon: 'play', kind: 'primary', onClick: async () => { await startPlan(tp); m.close(); toast(t('planStarted'), 'success'); draw(); } })))),
    });
  }

  function customPlan() {
    const name = h('input', { type: 'text', class: 'input-lg', placeholder: t('customPlanName') });
    const days = h('input', { type: 'number', min: 1, max: 730, value: 30, class: 'input-lg' });
    const boxes = BOOKS.map(b => h('label', { class: 'check-row book-check' }, h('input', { type: 'checkbox', value: b.id }), h('span', {}, bookName(b.id))));
    const err = h('p', { class: 'error-text', role: 'alert' });
    modal({
      title: t('createCustomPlan'), wide: true,
      body: h('div', { class: 'form-stack' },
        h('label', { class: 'field' }, h('span', {}, t('planName')), name),
        h('label', { class: 'field' }, h('span', {}, t('numberOfDays')), days),
        h('fieldset', {}, h('legend', {}, t('chooseBooks')),
          h('div', { class: 'row wrap gap-sm' }, btn(t('selectOT'), { small: true, onClick: () => boxes.forEach((l, i) => { l.firstChild.checked = i < 39; }) }), btn(t('selectNT'), { small: true, onClick: () => boxes.forEach((l, i) => { l.firstChild.checked = i >= 39; }) }), btn(t('selectNone'), { small: true, onClick: () => boxes.forEach(l => { l.firstChild.checked = false; }) })),
          h('div', { class: 'book-checks' }, boxes)), err),
      actions: [{ label: t('cancel'), value: null }, { label: t('createPlan'), kind: 'primary', onClick: async () => {
        const ids = boxes.filter(l => l.firstChild.checked).map(l => +l.firstChild.value);
        const d = Math.max(1, Math.min(730, +days.value || 0));
        if (!ids.length) { err.textContent = t('chooseAtLeastOneBook'); return false; }
        const chapters = allChapters(b => ids.includes(b.id));
        await startPlan(null, { name: name.value.trim() || t('customPlan'), chapters, days: Math.min(d, chapters.length) });
        toast(t('planStarted'), 'success'); draw();
      } }],
    });
  }

  await Promise.all([draw(), drawProgress()]);
}

export function bar(label, value, max) {
  const pct = max ? Math.round(value / max * 1000) / 10 : 0;
  return h('div', { class: 'progress-block' }, h('div', { class: 'row space-between' }, h('span', {}, label), h('span', { class: 'muted' }, `${value}/${max} · ${pct}%`)),
    h('progress', { max, value, 'aria-label': `${label}: ${pct}%` }));
}

/** Today's readings across active plans (for the dashboard). */
export async function todaysReadings() {
  return (await listPlans()).filter(p => p.status === 'active').map(p => ({ plan: p, day: nextDay(p) })).filter(x => x.day >= 0);
}
export { dayKey };
