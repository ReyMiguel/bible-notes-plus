// Rich-text editor built on contenteditable. All inserted/pasted HTML goes through the sanitizer.
import { h, btn, modal, formDialog, toast, uid } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { sanitizeHTML } from './sanitize.js';
import { FONTS } from './prefs.js';
import { parseReference, formatRef } from './bibleref.js';
import { getVerses, listReadable, translationAbbr, resolveReadable } from './bible-downloads.js';
import { getPrefs } from './prefs.js';

const exec = (cmd, val = null) => document.execCommand(cmd, false, val);
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Create an editor. Returns { el, area, getHTML(), setHTML(html), insertVerse(), focus() }.
 * onInput() is called after every change.
 */
export function createEditor({ html = '', onInput = () => { }, noteStyle = {} } = {}) {
  const area = h('div', { class: 'editor-area', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': t('noteContent'), spellcheck: 'true' });
  area.innerHTML = sanitizeHTML(html);
  try { exec('styleWithCSS', true); } catch { }
  let savedRange = null;
  const saveSel = () => { const s = getSelection(); if (s.rangeCount && area.contains(s.anchorNode)) savedRange = s.getRangeAt(0).cloneRange(); };
  const restoreSel = () => { area.focus(); if (savedRange) { const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange); } };
  area.addEventListener('keyup', saveSel); area.addEventListener('mouseup', saveSel); area.addEventListener('input', () => { saveSel(); onInput(); });
  area.addEventListener('blur', saveSel);

  // Safe paste: sanitize HTML, or insert plain text.
  area.addEventListener('paste', (e) => {
    e.preventDefault();
    const cd = e.clipboardData;
    const html = cd.getData('text/html');
    if (html) exec('insertHTML', sanitizeHTML(html));
    else exec('insertText', cd.getData('text/plain'));
    onInput();
  });
  area.addEventListener('drop', (e) => { // block dropping arbitrary HTML
    if (e.dataTransfer?.files?.length) { e.preventDefault(); const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/')); if (f) insertImageFile(f); return; }
    const html = e.dataTransfer?.getData('text/html');
    if (html) { e.preventDefault(); exec('insertHTML', sanitizeHTML(html)); onInput(); }
  });
  // Checklist toggling
  area.addEventListener('click', (e) => {
    const li = e.target.closest('ul.checklist > li');
    if (li && e.offsetX < 30) { li.classList.toggle('checked'); li.dataset.checked = li.classList.contains('checked') ? '1' : '0'; onInput(); }
  });
  area.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); addLink(); }
    if (e.key === 'Tab' && closestIn('li')) { e.preventDefault(); exec(e.shiftKey ? 'outdent' : 'indent'); onInput(); }
  });

  function closestIn(sel) { const s = getSelection(); const n = s.anchorNode; const el = n && (n.nodeType === 1 ? n : n.parentElement); const r = el && el.closest(sel); return r && area.contains(r) ? r : null; }
  const run = (fn) => () => { restoreSel(); fn(); saveSel(); onInput(); };

  /* ---------- Toolbar ---------- */
  const tb = h('div', { class: 'editor-toolbar', role: 'toolbar', 'aria-label': t('formatting') });
  const tool = (label, ic, fn, extra = {}) => {
    const { text, ...rest } = extra;
    return h('button', { type: 'button', class: 'tool', title: label, 'aria-label': label, onmousedown: (e) => e.preventDefault(), onclick: run(fn), ...rest },
      ic ? icon(ic) : null, text ? h('span', { class: 'tool-text', 'aria-hidden': 'true' }, text) : null,
      h('span', { class: 'tool-cap', 'aria-hidden': 'true' }, label));
  };
  const sel = (label, options, fn) => {
    const s = h('select', { class: 'tool-select', 'aria-label': label, title: label, onchange: () => { if (s.value) { restoreSel(); fn(s.value); saveSel(); onInput(); s.selectedIndex = 0; } } },
      h('option', { value: '' }, label), options.map(([v, l]) => h('option', { value: v }, l)));
    return s;
  };
  const colorTool = (label, ic, cmd) => {
    const inp = h('input', { type: 'color', value: cmd === 'foreColor' ? '#7a2b33' : '#fff2a8', 'aria-label': label, title: label,
      onmousedown: saveSel, onchange: () => { restoreSel(); exec(cmd, inp.value); saveSel(); onInput(); } });
    return h('label', { class: 'tool color-tool', title: label }, icon(ic), h('span', { class: 'tool-cap' }, label), inp);
  };
  const group = (...items) => h('div', { class: 'tool-group' }, ...items);

  tb.append(
    group(tool(t('undo'), 'restore', () => exec('undo')), tool(t('redo'), 'refresh', () => exec('redo'))),
    group(
      sel(t('textStyle'), [['p', t('paragraph')], ['h2', t('heading1')], ['h3', t('heading2')], ['h4', t('heading3')], ['blockquote', t('quote')]], v => exec('formatBlock', v)),
      sel(t('font'), Object.entries(FONTS).map(([k, f]) => [f.css, f.label]), v => exec('fontName', v)),
      sel(t('size'), [['2', t('sizeSmall')], ['3', t('sizeNormal')], ['4', t('sizeLarge')], ['5', t('sizeXL')], ['6', t('sizeXXL')]], v => exec('fontSize', v)),
    ),
    group(
      tool(t('bold'), null, () => exec('bold'), { text: 'B', class: 'tool tool-b' }),
      tool(t('italic'), null, () => exec('italic'), { text: 'I', class: 'tool tool-i' }),
      tool(t('underline'), null, () => exec('underline'), { text: 'U', class: 'tool tool-u' }),
      tool(t('strikethrough'), null, () => exec('strikeThrough'), { text: 'S', class: 'tool tool-s' }),
      colorTool(t('fontColor'), 'type', 'foreColor'),
      colorTool(t('highlightText'), 'highlight', 'hiliteColor'),
      tool(t('clearFormatting'), 'x', () => exec('removeFormat')),
    ),
    group(
      tool(t('bulletList'), 'list', () => exec('insertUnorderedList')),
      tool(t('numberedList'), null, () => exec('insertOrderedList'), { text: '1.' }),
      tool(t('checklist'), 'check', insertChecklist),
      tool(t('indent'), 'right', () => exec('indent')),
      tool(t('outdent'), 'left', () => exec('outdent')),
    ),
    group(
      sel(t('align'), [['justifyLeft', t('alignLeft')], ['justifyCenter', t('alignCenter')], ['justifyRight', t('alignRight')], ['justifyFull', t('alignJustify')]], v => exec(v)),
      sel(t('lineSpacing'), [['1.2', '1.2'], ['1.5', '1.5'], ['1.8', '1.8'], ['2', '2.0'], ['2.4', '2.4']], v => setBlockStyle('line-height', v)),
      sel(t('paragraphSpacing'), [['0', t('none')], ['0.5em', t('small')], ['1em', t('medium')], ['1.6em', t('large')]], v => setBlockStyle('margin-bottom', v)),
    ),
    group(
      tool(t('link'), 'link', addLink),
      tool(t('image'), 'image', pickImage),
      tool(t('table'), 'table', insertTable),
      tool(t('divider'), 'minus', () => exec('insertHorizontalRule')),
      tool(t('insertVerse'), 'book', insertVerse, { text: t('verseShort'), class: 'tool tool-wide' }),
    ),
  );

  function setBlockStyle(prop, val) {
    const s = getSelection(); if (!s.rangeCount) return;
    const blocks = new Set();
    const range = s.getRangeAt(0);
    const walker = document.createTreeWalker(area, NodeFilter.SHOW_ELEMENT);
    let n = walker.currentNode;
    const isBlock = (el) => /^(P|DIV|H[1-6]|LI|BLOCKQUOTE)$/.test(el.tagName);
    const startBlock = (el) => { while (el && el !== area && !isBlock(el)) el = el.parentElement; return el && el !== area ? el : null; };
    const sb = startBlock(range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement);
    if (sb) blocks.add(sb);
    while ((n = walker.nextNode())) if (isBlock(n) && range.intersectsNode(n)) blocks.add(n);
    if (!blocks.size) { exec('formatBlock', 'p'); return setBlockStyle(prop, val); }
    blocks.forEach(b => b.style.setProperty(prop, val));
  }

  function insertChecklist() {
    exec('insertHTML', `<ul class="checklist"><li data-checked="0">${escapeHtml(getSelection().toString() || t('checklistItem'))}</li></ul><p><br></p>`);
  }

  async function addLink() {
    const text = getSelection().toString();
    const v = await formDialog(t('insertLink'), [
      { name: 'url', label: t('linkAddress'), type: 'url', placeholder: 'https://', required: true },
      { name: 'text', label: t('linkText'), value: text },
    ], { okLabel: t('insert') });
    if (!v) return;
    if (!/^(https?:|mailto:)/i.test(v.url)) { toast(t('errLinkScheme'), 'error'); return; }
    restoreSel();
    exec('insertHTML', `<a href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(v.text || v.url)}</a>`);
    onInput();
  }

  function pickImage() {
    const inp = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', style: { display: 'none' } });
    inp.addEventListener('change', () => { if (inp.files[0]) insertImageFile(inp.files[0]); inp.remove(); });
    document.body.append(inp); inp.click();
  }
  async function insertImageFile(file) {
    try {
      const dataUrl = await resizeImage(file, 1200, 0.82);
      restoreSel();
      exec('insertHTML', `<img src="${dataUrl}" alt="${escapeHtml(file.name)}">`);
      onInput();
    } catch { toast(t('errImage'), 'error'); }
  }

  async function insertTable() {
    const v = await formDialog(t('insertTable'), [
      { name: 'rows', label: t('rows'), type: 'number', value: 3, min: 1, max: 30 },
      { name: 'cols', label: t('columns'), type: 'number', value: 3, min: 1, max: 10 },
      { name: 'header', label: t('headerRow'), type: 'checkbox', value: true },
    ], { okLabel: t('insert') });
    if (!v) return;
    const r = Math.min(30, Math.max(1, +v.rows || 3)), c = Math.min(10, Math.max(1, +v.cols || 3));
    let html = '<table class="note-table"><tbody>';
    for (let i = 0; i < r; i++) { html += '<tr>'; for (let j = 0; j < c; j++) html += (i === 0 && v.header) ? '<th><br></th>' : '<td><br></td>'; html += '</tr>'; }
    html += '</tbody></table><p><br></p>';
    restoreSel(); exec('insertHTML', html); onInput();
  }

  async function insertVerse(prefill = '') {
    const res = await verseDialog(prefill);
    if (!res) return;
    restoreSel();
    exec('insertHTML', verseBlockHTML(res));
    onInput();
  }

  const el = h('div', { class: 'editor' }, tb, area);
  applyNoteStyle(area, noteStyle);
  return {
    el, area, toolbar: tb,
    getHTML: () => sanitizeHTML(area.innerHTML),
    setHTML: (x) => { area.innerHTML = sanitizeHTML(x); },
    insertHTML: (x) => { area.focus(); exec('insertHTML', sanitizeHTML(x)); onInput(); },
    insertVerse, focus: () => area.focus(), applyStyle: (s) => applyNoteStyle(area, s),
  };
}

export function applyNoteStyle(area, s = {}) {
  area.style.fontFamily = s.font ? (FONTS[s.font]?.css || '') : '';
  area.style.fontSize = s.size ? `${s.size / 16}rem` : '';
  area.style.lineHeight = s.lineHeight || '';
  area.style.setProperty('--para', s.paraSpacing ? `${s.paraSpacing}em` : '');
  area.style.background = s.bg || '';
  area.style.color = s.color || '';
}

export function verseBlockHTML({ ref, trans, items }) {
  const text = items.map(it => `<sup>${it.v}</sup> ${escapeHtml(it.text)}`).join(' ');
  const label = `${formatRef(ref)} (${translationAbbr(trans)})`;
  return `<blockquote class="verse-quote" data-ref="${ref.b}.${ref.c}.${ref.vs || 1}.${ref.ve || ref.vs || ''}" data-trans="${escapeHtml(trans)}"><p>${text}</p><p class="verse-ref">— ${escapeHtml(label)}</p></blockquote><p><br></p>`;
}

/** Ask for a reference + translation and load its text. Resolves {ref, trans, items} or null. */
export async function verseDialog(prefill = '') {
  const translations = await listReadable();
  const def = await resolveReadable(getPrefs().defaultTranslation);
  const v = await formDialog(t('insertVerse'), [
    { name: 'ref', label: t('reference'), placeholder: 'John 3:16-17', value: prefill, required: true, help: t('referenceHelp') },
    { name: 'trans', label: t('translation'), type: 'select', value: def, options: translations.map(x => ({ value: x.id, label: `${x.abbr} — ${x.name}` })) },
  ], { okLabel: t('insert') });
  if (!v) return null;
  const ref = parseReference(v.ref);
  if (!ref) { toast(t('errBadReference'), 'error'); return null; }
  if (!ref.vs) { ref.vs = 1; }
  try {
    const r = await getVerses(v.trans, ref);
    if (!ref.ve) ref.ve = r.items.length + ref.vs - 1;
    return { ref, trans: v.trans, items: r.items.filter(x => x.text) };
  } catch (e) { toast(e.message, 'error'); return null; }
}

function resizeImage(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}
