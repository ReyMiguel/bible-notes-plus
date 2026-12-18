// Allow-list HTML sanitizer for note content and pasted HTML.
// Parsing happens in an inert <template>, so scripts and event handlers never run.
const ALLOWED_TAGS = new Set([
  'p', 'div', 'br', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'sub', 'sup', 'mark', 'font',
  'h1', 'h2', 'h3', 'h4', 'blockquote', 'ul', 'ol', 'li', 'hr', 'a', 'img',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'code', 'pre', 'small', 'cite', 'label', 'input',
]);
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg', 'math', 'head', 'title', 'meta', 'link', 'form', 'button', 'select', 'textarea', 'video', 'audio', 'canvas']);
const ALLOWED_STYLES = new Set([
  'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-decoration-line',
  'text-align', 'line-height', 'margin-left', 'padding-left', 'margin-top', 'margin-bottom', 'width', 'border-collapse',
]);
const GLOBAL_ATTRS = new Set(['style', 'class', 'data-ref', 'data-checked', 'data-trans', 'colspan', 'rowspan', 'align']);
const SAFE_CLASSES = /^(checklist|checked|verse-quote|verse-ref|note-table|ai-section|hl-[a-z]+)$/;

function safeUrl(url, forImage = false) {
  const u = (url || '').trim();
  if (forImage) return /^data:image\/(png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(u) || /^https:\/\//i.test(u) ? u : '';
  return /^(https?:|mailto:|#\/)/i.test(u) ? u : '';
}

function cleanStyle(style) {
  const out = [];
  for (const decl of (style || '').split(';')) {
    const i = decl.indexOf(':'); if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (!ALLOWED_STYLES.has(prop)) continue;
    if (/url\s*\(|expression|javascript:|@import|[<>]/i.test(val)) continue;
    if (val.length > 120) continue;
    out.push(`${prop}: ${val}`);
  }
  return out.join('; ');
}

function cleanNode(node) {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.COMMENT_NODE) { child.remove(); continue; }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const tag = child.tagName.toLowerCase();
    if (DROP_WITH_CONTENT.has(tag)) { child.remove(); continue; }
    if (!ALLOWED_TAGS.has(tag)) { // unwrap unknown element, keep its children
      cleanNode(child);
      child.replaceWith(...Array.from(child.childNodes));
      continue;
    }
    for (const attr of Array.from(child.attributes)) {
      const name = attr.name.toLowerCase();
      let keep = GLOBAL_ATTRS.has(name);
      if (tag === 'a' && name === 'href') { const u = safeUrl(attr.value); if (u) { child.setAttribute('href', u); keep = true; } }
      if (tag === 'img' && (name === 'src' || name === 'alt' || name === 'width')) {
        if (name === 'src') { const u = safeUrl(attr.value, true); if (u) keep = true; } else keep = true;
      }
      if (tag === 'font' && (name === 'face' || name === 'color' || name === 'size')) keep = /^[\w\s#,'"-]{1,60}$/.test(attr.value);
      if (tag === 'input' && (name === 'type' || name === 'checked')) keep = true;
      if (!keep || name.startsWith('on')) child.removeAttribute(attr.name);
    }
    if (tag === 'input' && child.getAttribute('type') !== 'checkbox') { child.remove(); continue; }
    if (child.hasAttribute('style')) {
      const s = cleanStyle(child.getAttribute('style'));
      if (s) child.setAttribute('style', s); else child.removeAttribute('style');
    }
    if (child.hasAttribute('class')) {
      const cls = child.getAttribute('class').split(/\s+/).filter(c => SAFE_CLASSES.test(c));
      if (cls.length) child.setAttribute('class', cls.join(' ')); else child.removeAttribute('class');
    }
    if (tag === 'a') { child.setAttribute('rel', 'noopener noreferrer'); child.setAttribute('target', '_blank'); }
    if (tag === 'img' && !child.getAttribute('src')) { child.remove(); continue; }
    cleanNode(child);
  }
}

// Pre-pass: drop inline event-handler attributes before parsing. (Parsing happens in an inert template and
// nothing would run anyway, but this avoids the browser even evaluating them against the CSP.)
export function stripHandlers(html) { return String(html || '').replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ''); }

/** Returns a sanitized HTML string. */
export function sanitizeHTML(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = stripHandlers(html);
  cleanNode(tpl.content);
  return tpl.innerHTML;
}

/** Returns a sanitized DocumentFragment (for insertion). */
export function sanitizeToFragment(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = sanitizeHTML(html);
  return tpl.content;
}
