// Bible book metadata helpers and reference parsing ("John 3:16", "Jn 3", "Juan 3:16-18").
import { BOOKS } from './books.js';
import { getPrefs } from './prefs.js';

export { BOOKS };
export const TOTAL_CHAPTERS = BOOKS.reduce((s, b) => s + b.verses.length, 0); // 1189

export function book(id) { return BOOKS[id - 1]; }
export function bookName(id, lang) {
  const b = BOOKS[id - 1]; if (!b) return '?';
  return (lang || getPrefs().lang) === 'tl' ? b.tl : b.name;
}
export function chapterCount(id) { return BOOKS[id - 1]?.verses.length || 0; }
export function verseCount(id, c) { return BOOKS[id - 1]?.verses[c - 1] || 0; }

export function formatRef({ b, c, vs, ve }, lang) {
  // "Psalm 23" reads more naturally than "Psalms 23" for a single chapter reference.
  const name = b === 19 && (lang || getPrefs().lang) !== 'tl' ? 'Psalm' : bookName(b, lang);
  let s = `${name} ${c}`;
  if (vs) s += `:${vs}`;
  if (ve && ve !== vs) s += `-${ve}`;
  return s;
}

/* Build a lookup of normalized names → book id. */
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIASES = new Map();
const EXTRA = {
  1: ['gn', 'ge'], 2: ['ex', 'exo', 'exodo'], 3: ['lv', 'le'], 4: ['nm', 'nu', 'bilang'], 5: ['dt', 'de'], 6: ['jos'], 7: ['jdg', 'jg', 'hukom'],
  9: ['1sa', '1sm', 'isamuel'], 10: ['2sa', '2sm', 'iisamuel'], 11: ['1ki', '1kg', 'ikings', '1hari'], 12: ['2ki', '2kg', 'iikings', '2hari'],
  13: ['1ch', '1cr', '1cronica'], 14: ['2ch', '2cr', '2cronica'], 16: ['ne'], 17: ['es', 'est'], 19: ['psalm', 'psa', 'pss', 'ps', 'awit', 'mgaawit'],
  20: ['pr', 'prv', 'pro', 'kawikaan'], 21: ['ec', 'ecc', 'qoh', 'eclesiastes'], 22: ['songofsongs', 'sos', 'so', 'canticles', 'song', 'awitngmgaawit'],
  23: ['is'], 24: ['je', 'jr'], 25: ['la', 'panaghoy'], 26: ['eze', 'ezk'], 27: ['da', 'dn'], 28: ['ho'], 29: ['jl'], 30: ['am'], 31: ['ob'], 32: ['jon', 'jnh'],
  33: ['mi', 'mic'], 34: ['na'], 35: ['hb'], 36: ['zep', 'zp'], 37: ['hg'], 38: ['zec', 'zc'], 39: ['ml'],
  40: ['mt', 'mat'], 41: ['mk', 'mr', 'mrk'], 42: ['lk', 'lu'], 43: ['jn', 'jhn'], 44: ['ac', 'act', 'gawa'], 45: ['ro', 'rm', 'roma'],
  46: ['1co', '1corinto', 'icorinthians'], 47: ['2co', '2corinto', 'iicorinthians'], 48: ['ga', 'galacia'], 49: ['ep', 'efeso'], 50: ['php', 'pp', 'filipos'],
  51: ['co', 'colosas'], 52: ['1th', '1ts', '1tesalonica'], 53: ['2th', '2ts', '2tesalonica'], 54: ['1ti', '1tm', '1timoteo'], 55: ['2ti', '2tm', '2timoteo'],
  56: ['ti', 'tt', 'tito'], 57: ['phm', 'pm', 'filemon'], 58: ['he', 'hebreo'], 59: ['jm', 'ja', 'santiago'], 60: ['1pe', '1pt', '1pedro'], 61: ['2pe', '2pt', '2pedro'],
  62: ['1jn', '1jo', '1juan'], 63: ['2jn', '2jo', '2juan'], 64: ['3jn', '3jo', '3juan'], 65: ['jud', 'jd', 'judas'], 66: ['re', 'rv', 'revelations', 'revelationofjohn', 'apocalypse', 'apocalipsis'],
};
for (const b of BOOKS) {
  for (const n of [b.name, b.tl, b.abbr, ...(EXTRA[b.id] || [])]) {
    ALIASES.set(norm(n), b.id);
    // Tagalog names often appear without "Mga"/"Kay"
    const t = norm(n.replace(/^(\d\s*)?(mga taga-|mga |kay )/i, '$1'));
    if (t && !ALIASES.has(t)) ALIASES.set(t, b.id);
  }
  // "First John", "I John"
  const m = /^([123]) (.+)$/.exec(b.name);
  if (m) {
    const words = { 1: ['first', 'i'], 2: ['second', 'ii'], 3: ['third', 'iii'] }[m[1]];
    for (const w of words) ALIASES.set(norm(`${w} ${m[2]}`), b.id);
  }
}

export function lookupBook(name) {
  const n = norm(name || '');
  if (!n) return null;
  if (ALIASES.has(n)) return ALIASES.get(n);
  // unique prefix match (e.g. "phile" → Philemon)
  if (n.length >= 3) {
    const hits = new Set();
    for (const [k, id] of ALIASES) if (k.startsWith(n)) hits.add(id);
    if (hits.size === 1) return [...hits][0];
  }
  return null;
}

/** Parse "John 3:16-18", "1 Cor 13", "Juan 3:16". Returns {b,c,vs,ve} or null. */
export function parseReference(str) {
  const m = /^\s*((?:[1-3]|i{1,3})?\s*[A-Za-zÀ-ÿ.\- ]+?)\s*(\d{1,3})(?:\s*[:.]\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?)?\s*$/i.exec(str || '');
  if (!m) {
    // Book name only → chapter 1
    const b = lookupBook(str); return b ? { b, c: 1 } : null;
  }
  const b = lookupBook(m[1]);
  if (!b) return null;
  const c = +m[2];
  if (c < 1 || c > chapterCount(b)) return null;
  const vs = m[3] ? +m[3] : undefined;
  let ve = m[4] ? +m[4] : vs;
  const max = verseCount(b, c);
  if (vs && (vs < 1 || vs > max)) return null;
  if (ve && ve > max) ve = max;
  if (ve && vs && ve < vs) ve = vs;
  return { b, c, vs, ve };
}

/**
 * Find Bible references inside free text (used to verify AI output).
 * Returns [{text, ref, valid}] — valid=false when the chapter/verse does not exist.
 */
export function findReferences(text) {
  const out = []; const seen = new Set();
  const re = /\b((?:[1-3] ?)?[A-Z][a-zA-Z]+(?: (?:of )?[A-Z][a-z]+)?)\.? (\d{1,3}):(\d{1,3})(?: ?[-–] ?(\d{1,3}))?/g;
  let m;
  while ((m = re.exec(text))) {
    let name = m[1]; let b = lookupBook(name);
    if (!b && name.includes(' ')) { // try trailing word(s) only, e.g. "In John 3:16" → "John"
      const parts = name.split(' ');
      for (let i = 1; i < parts.length && !b; i++) { const cand = parts.slice(i).join(' '); b = lookupBook(cand); if (b) name = cand; }
    }
    if (!b) continue;
    const c = +m[2], vs = +m[3], ve = m[4] ? +m[4] : vs;
    const valid = c >= 1 && c <= chapterCount(b) && vs >= 1 && vs <= verseCount(b, c) && ve >= vs && ve <= verseCount(b, c);
    const key = `${b}.${c}.${vs}.${ve}`;
    if (seen.has(key)) continue; seen.add(key);
    out.push({ text: `${name} ${c}:${vs}${ve !== vs ? '-' + ve : ''}`, ref: { b, c, vs, ve }, valid });
  }
  return out;
}

/** Flat list of all chapters ["1.1", ...] in canonical order (used by reading plans/progress). */
export function allChapters(filter = () => true) {
  const out = [];
  for (const b of BOOKS) if (filter(b)) for (let c = 1; c <= b.verses.length; c++) out.push(`${b.id}.${c}`);
  return out;
}
