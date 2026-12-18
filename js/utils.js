// Shared helpers: safe DOM building, dialogs, toasts, formatting.
// All user-provided text is inserted with textContent / text nodes — never innerHTML.

import { t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './native.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/**
 * Create an element safely.
 * h('button', { class: 'btn', onclick: fn, 'aria-label': 'Close' }, 'Text', childNode)
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'selected' || k === 'disabled' || k === 'hidden' || k === 'multiple') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  appendChildren(el, children);
  return el;
}

function appendChildren(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** Button with icon + visible text label (icons are never used alone). */
export function btn(label, opts = {}) {
  const { icon: ic, kind = '', onClick, title, type = 'button', small, attrs = {} } = opts;
  return h('button', {
    type, class: `btn ${kind ? 'btn-' + kind : ''} ${small ? 'btn-sm' : ''}`.trim(),
    onclick: onClick, title: title || undefined, ...attrs,
  }, ic ? icon(ic) : null, h('span', { class: 'btn-label' }, label));
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

export function uid() {
  const a = new Uint8Array(12); crypto.getRandomValues(a);
  return Date.now().toString(36) + '-' + Array.from(a, b => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}

export function debounce(fn, ms = 600) {
  let tm; const d = (...args) => { clearTimeout(tm); tm = setTimeout(() => fn(...args), ms); };
  d.flush = (...args) => { clearTimeout(tm); return fn(...args); };
  d.cancel = () => clearTimeout(tm);
  return d;
}

export function fmtDate(ts, opts = { dateStyle: 'medium', timeStyle: 'short' }) {
  if (!ts) return '';
  try { return new Intl.DateTimeFormat(document.documentElement.lang || 'en', opts).format(new Date(ts)); }
  catch { return new Date(ts).toLocaleString(); }
}
export function fmtBytes(n) {
  if (!n && n !== 0) return '';
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}
export function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function dayOfYear(d = new Date()) {
  return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 864e5);
}

/* ---------- Toasts ---------- */
export function toast(message, type = 'info', ms = 3500) {
  const host = $('#toasts');
  if (!host) return;
  const el = h('div', { class: `toast toast-${type}`, role: type === 'error' ? 'alert' : 'status' },
    icon(type === 'error' ? 'alert' : type === 'success' ? 'check' : 'info'), h('span', {}, message));
  host.appendChild(el);
  setTimeout(() => { el.classList.add('toast-out'); setTimeout(() => el.remove(), 300); }, ms);
}

/* ---------- Modal dialogs ---------- */
let modalStack = [];
export function modal({ title, body, actions = [], onClose, wide = false, dismissible = true }) {
  const prevFocus = document.activeElement;
  const titleId = 'm-' + uid();
  const dialog = h('div', { class: `modal ${wide ? 'modal-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId });
  const backdrop = h('div', { class: 'modal-backdrop' }, dialog);
  let closed = false;
  const close = (result) => {
    if (closed) return; closed = true;
    backdrop.classList.add('closing');
    setTimeout(() => backdrop.remove(), 180);
    modalStack = modalStack.filter(m => m !== api);
    document.removeEventListener('keydown', onKey, true);
    if (prevFocus && prevFocus.focus) prevFocus.focus();
    onClose && onClose(result);
  };
  const onKey = (e) => {
    if (modalStack[modalStack.length - 1] !== api) return;
    if (e.key === 'Escape' && dismissible) { e.preventDefault(); close(null); }
    if (e.key === 'Tab') { // simple focus trap
      const f = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', dialog).filter(x => !x.disabled && x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  appendChildren(dialog, [
    h('div', { class: 'modal-head' },
      h('h2', { id: titleId }, title),
      dismissible ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => close(null), 'aria-label': t('close') }, icon('x'), h('span', { class: 'btn-label' }, t('close'))) : null),
    h('div', { class: 'modal-body' }, body),
    actions.length ? h('div', { class: 'modal-actions' }, actions.map(a => btn(a.label, {
      kind: a.kind || '', icon: a.icon, onClick: async () => {
        const r = a.onClick ? await a.onClick() : true;
        if (r !== false) close(a.value !== undefined ? a.value : r);
      },
    }))) : null,
  ]); // appendChildren skips null (native append() would print "null")
  if (dismissible) backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(null); });
  document.body.appendChild(backdrop);
  document.addEventListener('keydown', onKey, true);
  const api = { close, el: dialog };
  modalStack.push(api);
  requestAnimationFrame(() => {
    const auto = $('[autofocus]', dialog) || $('input, select, textarea', dialog) || $('.modal-actions .btn', dialog);
    auto && auto.focus();
  });
  return api;
}

export function confirmDialog(message, { title = t('pleaseConfirm'), okLabel = t('ok'), cancelLabel = t('cancel'), danger = false } = {}) {
  return new Promise(resolve => {
    modal({
      title, body: h('p', { class: 'modal-text' }, message),
      onClose: (r) => resolve(r === true),
      actions: [
        { label: cancelLabel, value: false },
        { label: okLabel, kind: danger ? 'danger' : 'primary', value: true },
      ],
    });
  });
}

export function alertDialog(message, title = t('notice')) {
  return new Promise(resolve => modal({ title, body: h('p', { class: 'modal-text' }, message), onClose: () => resolve(), actions: [{ label: t('ok'), kind: 'primary' }] }));
}

/**
 * Simple form dialog. fields: [{name, label, type, value, options, placeholder, required, help}]
 * Resolves with values object or null.
 */
export function formDialog(title, fields, { okLabel = t('save'), intro } = {}) {
  return new Promise(resolve => {
    const form = h('form', { class: 'form-stack', onsubmit: (e) => { e.preventDefault(); submit(); } });
    if (intro) form.appendChild(h('p', { class: 'modal-text' }, intro));
    const inputs = {};
    for (const f of fields) {
      const id = 'f-' + uid();
      let input;
      if (f.type === 'select') {
        input = h('select', { id, name: f.name }, f.options.map(o => h('option', { value: o.value, selected: o.value === f.value }, o.label)));
      } else if (f.type === 'textarea') {
        input = h('textarea', { id, name: f.name, rows: f.rows || 4, placeholder: f.placeholder || '' });
        input.value = f.value || '';
      } else if (f.type === 'checkbox') {
        input = h('input', { id, name: f.name, type: 'checkbox', checked: !!f.value });
        form.appendChild(h('label', { class: 'check-row', for: id }, input, h('span', {}, f.label)));
        inputs[f.name] = input; continue;
      } else {
        input = h('input', { id, name: f.name, type: f.type || 'text', placeholder: f.placeholder || '', autocomplete: f.autocomplete || 'off', inputmode: f.inputmode, min: f.min, max: f.max });
        input.value = f.value ?? '';
      }
      if (f.required) input.required = true;
      inputs[f.name] = input;
      form.appendChild(h('div', { class: 'field' }, h('label', { for: id }, f.label), input, f.help ? h('p', { class: 'help' }, f.help) : null));
    }
    form.appendChild(h('button', { type: 'submit', hidden: true }));
    let m;
    const submit = () => {
      if (!form.reportValidity()) return false;
      const vals = {};
      for (const [k, el] of Object.entries(inputs)) vals[k] = el.type === 'checkbox' ? el.checked : el.value;
      m.close(vals); return true;
    };
    m = modal({
      title, body: form, onClose: (r) => resolve(r && typeof r === 'object' ? r : null),
      actions: [{ label: t('cancel'), value: null }, { label: okLabel, kind: 'primary', onClick: () => { submit(); return false; } }],
    });
  });
}

/* ---------- Files ---------- */
export function downloadFile(filename, content, mime = 'application/json') {
  // Android app: WebView can't download blobs, so save the file and open the share sheet instead.
  if (native.isNative()) {
    return native.saveFile(filename, content, mime).catch((e) => { if (!/cancel/i.test(e?.message || '')) toast(t('errSaveFile') + ' ' + (e?.message || ''), 'error'); });
  }
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export function pickFile(accept) {
  return new Promise(resolve => {
    const inp = h('input', { type: 'file', accept, style: { display: 'none' } });
    inp.addEventListener('change', () => { resolve(inp.files[0] || null); inp.remove(); });
    document.body.appendChild(inp); inp.click();
  });
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } }); ta.value = text;
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}

export async function shareText(title, text) {
  if (native.isNative()) {
    try { return await native.shareNative({ title, text }); } catch (e) { if (/cancel/i.test(e?.message || '')) return 'cancelled'; }
  }
  if (navigator.share) {
    try { await navigator.share({ title, text }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  return (await copyText(text)) ? 'copied' : 'failed';
}

/* ---------- Base64 ---------- */
export function bufToB64(buf) {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBuf(b64) {
  const s = atob(b64); const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function emptyState(iconName, title, text, action) {
  return h('div', { class: 'empty' }, icon(iconName, 'empty-icon'), h('h3', {}, title), text ? h('p', {}, text) : null, action || null);
}

export function prefersReducedMotion() {
  return document.documentElement.classList.contains('no-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Strip HTML to plain text (uses an inert template; scripts never run). */
export function htmlToText(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html || '').replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  return (tpl.content.textContent || '').replace(/\s+\n/g, '\n').trim();
}
