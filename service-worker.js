/* Bible Notes+ service worker.
 * - Precaches the app shell so the dashboard, notes, settings, etc. work offline.
 * - Bible book files (data/bibles/<id>/NN.js) are NOT cached here: downloaded translations live in IndexedDB.
 * - Cross-origin requests (Gemini, ESV API) are never cached.
 * - User data (notes, decrypted confidential content) is never stored in any cache — it lives only in IndexedDB.
 *   One exception: when another app shares a note to the installed app (Web Share Target), the shared text/files are
 *   held for a moment in the 'bnp-share-inbox' cache so the page can read them, and are deleted as soon as it does.
 * Bump CACHE_VERSION whenever app files change so users receive the update.
 */
const CACHE_VERSION = 'bnp-v1.3.0';
const SHARE_INBOX = 'bnp-share-inbox';
const SHELL = [
  './', 'index.html', 'manifest.json',
  'css/themes.css', 'css/style.css', 'css/editor.css', 'css/responsive.css',
  'js/boot.js', 'js/embedded-data.js', 'js/app.js', 'js/utils.js', 'js/icons.js', 'js/i18n.js', 'js/database.js', 'js/prefs.js', 'js/navigation.js',
  'js/books.js', 'js/bibleref.js', 'js/bible.js', 'js/bible-downloads.js', 'js/notes.js', 'js/categories.js', 'js/editor.js',
  'js/sanitize.js', 'js/markdown.js', 'js/encryption.js', 'js/vault-ui.js', 'js/ai.js', 'js/settings.js', 'js/backup.js',
  'js/reminders.js', 'js/plans.js', 'js/bookmarks.js', 'js/dashboard.js', 'js/accessibility.js', 'js/developer.js', 'js/native.js', 'js/importer.js', 'js/share-receive.js',
  'data/bible-metadata.json', 'data/daily-verses.json', 'data/bibles/index.json',
  'assets/icons/icon-192.png', 'assets/icons/icon-512.png', 'assets/icons/icon-maskable-512.png', 'assets/icons/apple-touch-icon.png', 'assets/icons/favicon-32.png',
  'assets/fonts/lora-latin-400-normal.woff2', 'assets/fonts/lora-latin-400-italic.woff2', 'assets/fonts/lora-latin-700-normal.woff2',
  'assets/fonts/atkinson-hyperlegible-latin-400-normal.woff2', 'assets/fonts/atkinson-hyperlegible-latin-700-normal.woff2',
  'assets/fonts/cormorant-garamond-latin-600-normal.woff2', 'assets/fonts/cormorant-garamond-latin-700-normal.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_VERSION).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE_VERSION && key !== SHARE_INBOX) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// Web Share Target (manifest.json "share_target"): another app shared text or files to the installed app.
async function receiveShare(req) {
  const back = (q) => Response.redirect(new URL('./?' + q + '#/home', self.registration.scope).href, 303);
  try {
    const form = await req.formData();
    const cache = await caches.open(SHARE_INBOX);
    const id = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const files = [];
    let i = 0;
    for (const f of form.getAll('files')) {
      if (!(f instanceof File) || !f.size) continue;
      const key = `/share-inbox/${id}/${i++}`;
      await cache.put(key, new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream' } }));
      files.push({ key, name: f.name, type: f.type, size: f.size });
    }
    const share = { title: String(form.get('title') || ''), text: String(form.get('text') || ''), url: String(form.get('url') || ''), files };
    await cache.put(`/share-inbox/${id}/share.json`, new Response(JSON.stringify(share), { headers: { 'content-type': 'application/json' } }));
    return back('shared=' + encodeURIComponent(id));
  } catch (e) {
    return back('shared=error');
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/share-target')) { event.respondWith(receiveShare(req)); return; }
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;              // Gemini / ESV / anything external: network only
  if (/\/data\/bibles\/[^/]+\/\d+\.js$/.test(url.pathname)) return; // Bible book files: network (stored in IndexedDB when downloaded)

  if (req.mode === 'navigate') {
    // Network first for the page itself, fall back to the cached shell when offline.
    event.respondWith(fetch(req).catch(() => caches.match('index.html')));
    return;
  }
  if (url.pathname.endsWith('/data/bibles/index.json')) {
    // Translation listing: network first so "Check for updates" sees new entries.
    event.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE_VERSION).then((c) => c.put(req, copy)); return res; }).catch(() => caches.match(req)));
    return;
  }
  // App shell: cache first, then update in the background (stale-while-revalidate).
  event.respondWith(caches.match(req).then((cached) => {
    const network = fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE_VERSION).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => cached);
    return cached || network;
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '#/home';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { c.postMessage({ type: 'NAVIGATE', url: target }); if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('./' + target);
  })());
});
