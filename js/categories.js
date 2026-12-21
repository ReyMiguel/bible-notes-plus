// Note categories: defaults (Personal, Confidential, Bible Lessons) + user-defined ones.
import * as db from './database.js';
import { h, btn, uid, toast, confirmDialog, modal, formDialog } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

export const DEFAULT_CATEGORIES = [
  { id: 'personal', nameKey: 'catPersonal', color: '#6b7f5e', emoji: '📝', order: 0, system: true },
  { id: 'confidential', nameKey: 'catConfidential', color: '#7a2b33', emoji: '🔒', order: 1, system: true, secure: true },
  { id: 'lessons', nameKey: 'catLessons', color: '#b98a2e', emoji: '📖', order: 2, system: true },
];
export const EMOJIS = ['📝', '🔒', '📖', '🙏', '✝️', '🕊️', '💡', '❤️', '🌿', '⭐', '📅', '🎵', '👨‍👩‍👧', '⛪', '🌅', '📌', '✉️', '🎓'];
export const COLORS = ['#7a2b33', '#b98a2e', '#6b7f5e', '#2c5a8c', '#7d4e8c', '#c0603a', '#3d7a74', '#5f554b'];

let cache = null;

export async function ensureDefaults() {
  const existing = await db.getAll('categories');
  const ids = new Set(existing.map(c => c.id));
  const missing = DEFAULT_CATEGORIES.filter(c => !ids.has(c.id)).map(c => ({ ...c, name: null, createdAt: Date.now() }));
  if (missing.length) await db.putMany('categories', missing);
  cache = null;
}

export async function listCategories() {
  if (!cache) cache = (await db.getAll('categories')).sort((a, b) => a.order - b.order);
  return cache;
}
export function categoryName(cat) { return cat ? (cat.name || t(cat.nameKey) || cat.id) : t('catUncategorized'); }
export async function getCategory(id) { return (await listCategories()).find(c => c.id === id) || null; }

export async function saveCategory(cat) { await db.put('categories', cat); cache = null; }

export async function createCategory({ name, color, emoji }) {
  const cats = await listCategories();
  const cat = { id: 'cat-' + uid(), name: name.trim(), color, emoji, order: cats.length, createdAt: Date.now() };
  await saveCategory(cat);
  return cat;
}

export async function deleteCategory(id) {
  const cat = await getCategory(id);
  if (!cat || cat.system) throw new Error(t('errCannotDeleteDefault'));
  // Move notes to Personal so nothing is lost.
  const notes = await db.getAll('notes', 'categoryId', id);
  for (const n of notes) { n.categoryId = 'personal'; n.updatedAt = Date.now(); }
  if (notes.length) await db.putMany('notes', notes);
  await db.del('categories', id);
  cache = null;
  return notes.length;
}

export async function moveCategory(id, dir) {
  const cats = [...await listCategories()];
  const i = cats.findIndex(c => c.id === id); const j = i + dir;
  if (i < 0 || j < 0 || j >= cats.length) return;
  [cats[i], cats[j]] = [cats[j], cats[i]];
  cats.forEach((c, k) => { c.order = k; });
  await db.putMany('categories', cats); cache = null;
}

/** Category badge element. */
export function categoryChip(cat) {
  return h('span', { class: 'cat-chip', style: { '--cat': cat?.color || '#888' } }, h('span', { 'aria-hidden': 'true' }, cat?.emoji || '•'), h('span', {}, categoryName(cat)));
}

/** Manage-categories dialog (create, rename, recolor, icon, reorder, delete). */
export async function openCategoryManager(onChange) {
  const body = h('div', { class: 'stack' });
  const m = modal({ title: t('manageCategories'), body, wide: true, actions: [{ label: t('done'), kind: 'primary' }], onClose: () => onChange && onChange() });
  async function draw() {
    body.replaceChildren();
    const cats = await listCategories();
    const list = h('ul', { class: 'cat-manage' });
    cats.forEach((c, i) => list.append(h('li', { class: 'cat-row' },
      h('span', { class: 'cat-swatch', style: { background: c.color } }, c.emoji),
      h('span', { class: 'cat-row-name' }, categoryName(c), c.system ? h('small', { class: 'muted' }, ' · ' + t('defaultCategory')) : null),
      h('span', { class: 'row gap-sm' },
        btn(t('moveUp'), { icon: 'up', small: true, attrs: { disabled: i === 0 }, onClick: async () => { await moveCategory(c.id, -1); draw(); } }),
        btn(t('moveDown'), { icon: 'down', small: true, attrs: { disabled: i === cats.length - 1 }, onClick: async () => { await moveCategory(c.id, 1); draw(); } }),
        btn(t('edit'), { icon: 'edit', small: true, onClick: async () => { if (await editCategoryDialog(c)) draw(); } }),
        c.system ? null : btn(t('delete'), { icon: 'trash', small: true, kind: 'danger-ghost', onClick: async () => {
          if (!(await confirmDialog(t('confirmDeleteCategory', { name: categoryName(c) }), { danger: true, okLabel: t('delete') }))) return;
          const moved = await deleteCategory(c.id);
          toast(t('categoryDeleted', { n: moved }), 'success'); draw();
        } })))));
    body.append(list, btn(t('newCategory'), { icon: 'plus', kind: 'primary', onClick: async () => { if (await editCategoryDialog(null)) draw(); } }));
  }
  draw();
  return m;
}

export async function editCategoryDialog(cat) {
  const v = await formDialog(cat ? t('editCategory') : t('newCategory'), [
    { name: 'name', label: t('categoryName'), value: cat ? categoryName(cat) : '', required: true },
    { name: 'emoji', label: t('categoryIcon'), type: 'select', value: cat?.emoji || '📝', options: EMOJIS.map(e => ({ value: e, label: e })) },
    { name: 'color', label: t('categoryColor'), type: 'color', value: cat?.color || COLORS[3] },
  ]);
  if (!v || !v.name.trim()) return false;
  if (cat) { cat.name = v.name.trim(); cat.emoji = v.emoji; cat.color = v.color; await saveCategory(cat); }
  else cat = await createCategory(v);
  toast(t('saved'), 'success');
  return cat; // truthy; the new or edited category
}
