// Minimal, safe Markdown → DOM renderer for AI responses.
// Builds DOM nodes directly (text is always inserted as text), so model output can never inject HTML.

function inline(text, parent) {
  // tokens: **bold**, *italic* / _italic_, `code`
  const re = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`)/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
    const tok = m[0];
    let el;
    if (tok.startsWith('**') || tok.startsWith('__')) { el = document.createElement('strong'); inline(tok.slice(2, -2), el); }
    else if (tok.startsWith('`')) { el = document.createElement('code'); el.textContent = tok.slice(1, -1); }
    else { el = document.createElement('em'); inline(tok.slice(1, -1), el); }
    parent.appendChild(el);
    last = m.index + tok.length;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

export function renderMarkdown(src) {
  const frag = document.createDocumentFragment();
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  let list = null, listType = null, para = [], quote = null;
  const flushPara = () => {
    if (!para.length) return;
    const p = document.createElement('p');
    para.forEach((l, i) => { if (i) p.appendChild(document.createElement('br')); inline(l, p); });
    frag.appendChild(p); para = [];
  };
  const endList = () => { list = null; listType = null; };
  const endQuote = () => { quote = null; };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    let m;
    if (!line.trim()) { flushPara(); endList(); endQuote(); continue; }
    if ((m = /^(#{1,4})\s+(.*)$/.exec(line))) {
      flushPara(); endList(); endQuote();
      const hEl = document.createElement('h' + Math.min(4, m[1].length + 1)); // # → h2 (h1 reserved for page)
      inline(m[2].replace(/#+\s*$/, ''), hEl); frag.appendChild(hEl); continue;
    }
    if (/^(\*\s*){3,}$|^(-\s*){3,}$|^(_\s*){3,}$/.test(line.trim())) { flushPara(); endList(); endQuote(); frag.appendChild(document.createElement('hr')); continue; }
    if ((m = /^>\s?(.*)$/.exec(line))) {
      flushPara(); endList();
      if (!quote) { quote = document.createElement('blockquote'); frag.appendChild(quote); }
      const p = document.createElement('p'); inline(m[1], p); quote.appendChild(p); continue;
    }
    if ((m = /^\s*([-*•])\s+(.*)$/.exec(line)) || (m = /^\s*(\d+)[.)]\s+(.*)$/.exec(line))) {
      flushPara(); endQuote();
      const type = /\d/.test(m[1]) ? 'ol' : 'ul';
      if (!list || listType !== type) {
        list = document.createElement(type); listType = type;
        if (type === 'ol' && +m[1] > 1) list.setAttribute('start', m[1]);
        frag.appendChild(list);
      }
      const li = document.createElement('li'); inline(m[2], li); list.appendChild(li); continue;
    }
    if (list && /^\s{2,}\S/.test(raw)) { // continuation of a list item
      const li = list.lastElementChild; li.appendChild(document.createElement('br')); inline(line.trim(), li); continue;
    }
    endList(); endQuote();
    para.push(line);
  }
  flushPara();
  return frag;
}

/** Split markdown into sections by headings (for "regenerate one section"). */
export function splitSections(src) {
  const lines = String(src || '').split('\n');
  const sections = []; let cur = { heading: null, lines: [] };
  for (const l of lines) {
    if (/^#{1,4}\s+/.test(l)) { if (cur.heading || cur.lines.join('').trim()) sections.push(cur); cur = { heading: l.replace(/^#{1,4}\s+/, '').trim(), lines: [l] }; }
    else cur.lines.push(l);
  }
  if (cur.heading || cur.lines.join('').trim()) sections.push(cur);
  return sections.map(s => ({ heading: s.heading, text: s.lines.join('\n') }));
}
