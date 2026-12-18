// Home dashboard: greeting, verse of the day, quick actions, continue reading, recent notes/lessons,
// favorite verses, reading progress, today's plan readings and reminders.
import * as db from './database.js';
import { h, btn, toast, dayOfYear, fmtDate, htmlToText } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { getPrefs } from './prefs.js';
import { formatRef, bookName } from './bibleref.js';
import { getVerses, translationAbbr, loadCatalog, ESV_COPYRIGHT } from './bible-downloads.js';
import { recentNotes, createNote } from './notes.js';
import { toggleBookmark, progressSummary } from './bible.js';
import { favoriteVerses } from './bookmarks.js';
import { todaysReadings, planName, dayReadingLabel, bar } from './plans.js';
import { upcomingToday } from './reminders.js';
import { verseBlockHTML } from './editor.js';
import { go } from './navigation.js';
import { TOTAL_CHAPTERS } from './bibleref.js';

export function greeting(d = new Date()) {
  const hr = d.getHours();
  if (hr < 12) return { title: t('goodMorning'), sub: t('goodMorningSub') };
  if (hr < 18) return { title: t('goodAfternoon'), sub: t('goodAfternoonSub') };
  return { title: t('goodEvening'), sub: t('goodEveningSub') };
}

let dailyCache = null;
async function dailyList() {
  if (dailyCache) return dailyCache;
  if (window.BNP_DATA?.daily) return (dailyCache = window.BNP_DATA.daily);
  const res = await fetch('data/daily-verses.json');
  if (!res.ok) throw new Error('daily verses unavailable');
  return (dailyCache = await res.json());
}

/** Verse of the day: same verse for everyone on a given local date. Text comes from a real translation source. */
export async function verseOfTheDay() {
  const list = await dailyList();
  const item = list[(dayOfYear() + new Date().getFullYear()) % list.length];
  const ref = { b: item.b, c: item.c, vs: item.vs, ve: item.ve };
  const pref = getPrefs().defaultTranslation;
  let trans = pref, items = null, note = '';
  if (pref === 'esv') {
    try { const r = await getVerses('esv', ref); items = r.items; note = ESV_COPYRIGHT; }
    catch (e) { trans = getPrefs().fallbackTranslation || 'web'; note = e.code === 'nokey' ? t('esvDailyNoKey', { t: translationAbbr(trans) }) : t('esvDailyFallback', { reason: e.message }); }
  }
  if (!items) {
    if (!item.text[trans]) trans = 'web';
    items = item.text[trans].map((text, i) => ({ v: item.vs + i, text }));
  }
  const lang = getPrefs().lang === 'tl' ? 'tl' : 'en';
  return { ref, trans, items, reflection: item.reflection[lang], note };
}

export async function renderDashboard(main) {
  await loadCatalog().catch(() => { });
  const g = greeting();
  main.append(h('section', { class: 'hero anim-up' },
    h('p', { class: 'hero-kicker' }, fmtDate(Date.now(), { dateStyle: 'full' })),
    h('h2', { class: 'hero-title' }, g.title), h('p', { class: 'hero-sub' }, g.sub)));

  // Verse of the day
  const verseCard = h('section', { class: 'card verse-of-day anim-verse', 'aria-labelledby': 'votd-h' }, h('p', { class: 'muted' }, t('loading')));
  main.append(verseCard);
  verseOfTheDay().then(v => {
    const label = `${formatRef(v.ref)} (${translationAbbr(v.trans)})`;
    const text = v.items.map(i => i.text).join(' ');
    verseCard.replaceChildren(
      h('h2', { id: 'votd-h', class: 'card-kicker' }, icon('cross'), t('verseOfTheDay')),
      h('blockquote', { class: 'votd-text' }, h('p', {}, `“${text}”`), h('footer', {}, '— ', h('cite', {}, label))),
      h('p', { class: 'votd-reflection' }, h('strong', {}, t('reflection') + ': '), v.reflection),
      v.note ? h('p', { class: 'muted small' }, v.note) : '',
      h('div', { class: 'row wrap gap' },
        btn(t('readFullChapter'), { icon: 'book', kind: 'primary', onClick: () => go(`#/bible?b=${v.ref.b}&c=${v.ref.c}&v=${v.ref.vs}&ve=${v.ref.ve}&t=${v.trans}`) }),
        btn(t('bookmark'), { icon: 'bookmark', onClick: async () => { for (const it of v.items) await toggleBookmark({ b: v.ref.b, c: v.ref.c, v: it.v, trans: v.trans, text: it.text }, true); toast(t('addedToFavorites'), 'success'); } }),
        btn(t('createNote'), { icon: 'note', onClick: async () => { const n = await createNote({ title: label, html: verseBlockHTML({ ref: v.ref, trans: v.trans, items: v.items }) }); if (n) go(`#/note/${n.id}`); } })));
  }).catch(e => verseCard.replaceChildren(h('p', { class: 'error-text' }, t('errDailyVerse'), ' ', e.message)));

  // Quick actions
  main.append(h('section', { class: 'quick-grid anim-up', 'aria-label': t('quickActions') },
    quick('book', t('readBible'), '#/bible'), quick('plus', t('newNote'), null, async () => { const n = await createNote({}); if (n) go(`#/note/${n.id}`); }),
    quick('ai', t('askAI'), '#/ai'), quick('lessons', t('navLessons'), '#/lessons'), quick('plans', t('navPlans'), '#/plans'), quick('download', t('navDownloads'), '#/downloads')));

  const grid = h('div', { class: 'dash-grid' });
  main.append(grid);

  // Continue reading
  const last = getPrefs().lastRead;
  const prog = await progressSummary();
  grid.append(h('section', { class: 'card anim-up' }, h('h2', { class: 'card-kicker' }, icon('book'), t('continueReading')),
    last ? h('p', { class: 'big-ref' }, `${bookName(last.b)} ${last.c}`) : h('p', {}, t('startReading')),
    btn(t('continue'), { icon: 'right', kind: 'primary', onClick: () => go(`#/bible?b=${last?.b || 43}&c=${last?.c || 1}${last?.t ? '&t=' + last.t : ''}`) }),
    h('div', { class: 'spacer' }), bar(t('bibleReadingProgress'), prog.total, TOTAL_CHAPTERS)));

  // Today's plan + reminders
  const plans = await todaysReadings();
  const rems = await upcomingToday();
  grid.append(h('section', { class: 'card anim-up' }, h('h2', { class: 'card-kicker' }, icon('plans'), t('todaysReading')),
    plans.length ? h('ul', { class: 'plain-list' }, plans.map(({ plan, day }) => h('li', {}, h('strong', {}, planName(plan)), h('br'), `${t('day')} ${day + 1}: ${dayReadingLabel(plan.schedule[day])}`)))
      : h('p', { class: 'muted' }, t('noActivePlan')),
    btn(plans.length ? t('openPlans') : t('startAPlan'), { icon: 'plans', onClick: () => go('#/plans') }),
    rems.length ? h('div', { class: 'reminder-list' }, h('h3', {}, icon('bell'), t('remindersToday')), h('ul', { class: 'plain-list' }, rems.map(r => h('li', {}, `${r.time} · ${r.label || t('reminder')}`)))) : null));

  // Recent notes
  const notes = await recentNotes(4);
  grid.append(listCard('note', t('recentNotes'), notes.map(n => n.locked ? h('span', {}, icon('lock'), ' ', t('lockedNote'))
    : h('a', { href: `#/note/${n.id}` }, h('strong', {}, n.title || t('untitled')), h('span', { class: 'muted small' }, ' · ' + htmlToText(n.html).slice(0, 60)))), t('noNotesYet'), '#/notes', t('allNotes')));

  // Recent lessons
  const lessons = await recentNotes(3, 'lessons');
  grid.append(listCard('lessons', t('recentLessons'), lessons.map(n => h('a', { href: `#/note/${n.id}` }, h('strong', {}, n.title || t('untitled')))), t('noLessonsYet'), '#/lessons', t('allLessons')));

  // Favorite verses
  const favs = await favoriteVerses(4);
  grid.append(listCard('star', t('favoriteVerses'), favs.map(f => h('a', { href: `#/bible?b=${f.b}&c=${f.c}&v=${f.v}&t=${f.trans || 'web'}` }, h('strong', {}, formatRef({ b: f.b, c: f.c, vs: f.v })), h('span', { class: 'muted small' }, ' · ' + (f.text || '').slice(0, 70)))), t('noFavorites'), '#/bookmarks', t('allBookmarks')));

  // AI quick access
  grid.append(h('section', { class: 'card anim-up' }, h('h2', { class: 'card-kicker' }, icon('ai'), t('aiAssistant')),
    h('p', {}, t('aiQuickText')),
    h('form', { class: 'stack-sm', onsubmit: (e) => { e.preventDefault(); const v = e.target.q.value.trim(); go(`#/ai?mode=explain&passage=${encodeURIComponent(v)}`); } },
      h('label', { class: 'field' }, h('span', {}, t('biblePassage')), h('input', { name: 'q', type: 'text', placeholder: 'Psalm 23', required: true })),
      btn(t('explainPassage'), { icon: 'ai', kind: 'primary', type: 'submit' }))));

  if (!(await db.getSetting('welcomed', false))) welcomeTips(main);
}

function quick(ic, label, href, onClick) {
  return href ? h('a', { class: 'quick', href }, icon(ic), h('span', {}, label)) : h('button', { type: 'button', class: 'quick', onclick: onClick }, icon(ic), h('span', {}, label));
}
function listCard(ic, title, items, emptyText, href, linkText) {
  return h('section', { class: 'card anim-up' }, h('h2', { class: 'card-kicker' }, icon(ic), title),
    items.length ? h('ul', { class: 'link-list' }, items.map(i => h('li', {}, i))) : h('p', { class: 'muted' }, emptyText),
    h('a', { class: 'more-link', href }, linkText, ' ', icon('right')));
}

function welcomeTips(main) {
  const card = h('section', { class: 'card welcome-tips anim-up', role: 'note' },
    h('h2', {}, t('welcomeTitle')),
    h('ul', { class: 'plain-list' }, ['tip1', 'tip2', 'tip3', 'tip4'].map(k => h('li', {}, t(k)))),
    btn(t('gotIt'), { icon: 'check', kind: 'primary', onClick: async () => { await db.setSetting('welcomed', true); card.remove(); } }));
  main.insertBefore(card, main.children[1] || null);
}
