// IndexedDB wrapper. All user data lives here (never in the service-worker cache).
// Schema changes must only ADD stores/indexes so existing user data survives app updates.

const DB_NAME = 'bible-notes-plus';
const DB_VERSION = 1;

export const STORES = {
  settings: { keyPath: 'key' },
  notes: { keyPath: 'id', indexes: [['categoryId', 'categoryId'], ['updatedAt', 'updatedAt']] },
  categories: { keyPath: 'id' },
  bookmarks: { keyPath: 'id' },        // id = "b.c.v"
  highlights: { keyPath: 'id' },       // id = "b.c.v"
  history: { keyPath: 'id' },          // recently opened chapters, id = "b.c"
  progress: { keyPath: 'id' },         // chapters marked read, id = "b.c"
  bibleBooks: { keyPath: 'id', indexes: [['trans', 'trans']] }, // id = "trans:b"
  translations: { keyPath: 'id' },     // download status per translation
  esvCache: { keyPath: 'id' },         // limited ESV cache (≤ 500 verses, Crossway terms)
  conversations: { keyPath: 'id', indexes: [['updatedAt', 'updatedAt']] },
  plans: { keyPath: 'id' },
  reminders: { keyPath: 'id' },
  vault: { keyPath: 'key' },           // encryption metadata (wrapped keys only — never plaintext keys/PINs)
};

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB is not supported in this browser.')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, def] of Object.entries(STORES)) {
        let store;
        if (!db.objectStoreNames.contains(name)) store = db.createObjectStore(name, { keyPath: def.keyPath });
        else store = req.transaction.objectStore(name);
        for (const [idx, path] of def.indexes || []) if (!store.indexNames.contains(idx)) store.createIndex(idx, path);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); location.reload(); };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database upgrade blocked. Please close other tabs of Bible Notes+.'));
  });
  return dbPromise;
}

function wrap(req) {
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
}

async function store(name, mode = 'readonly') {
  const db = await openDB();
  return db.transaction(name, mode).objectStore(name);
}

export async function get(name, key) { return wrap((await store(name)).get(key)); }
export async function getAll(name, indexName, query) {
  const s = await store(name);
  return wrap(indexName ? s.index(indexName).getAll(query) : s.getAll());
}
export async function getAllKeys(name, indexName, query) {
  const s = await store(name);
  return wrap(indexName ? s.index(indexName).getAllKeys(query) : s.getAllKeys());
}
export async function put(name, value) { return wrap((await store(name, 'readwrite')).put(value)); }
export async function del(name, key) { return wrap((await store(name, 'readwrite')).delete(key)); }
export async function clearStore(name) { return wrap((await store(name, 'readwrite')).clear()); }
export async function count(name, indexName, query) {
  const s = await store(name);
  return wrap(indexName ? s.index(indexName).count(query) : s.count());
}

/** Write many records in one transaction (atomic). */
export async function putMany(name, values) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, 'readwrite');
    const s = tx.objectStore(name);
    for (const v of values) s.put(v);
    tx.oncomplete = () => resolve(values.length);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

/** Delete many keys in one transaction. */
export async function delMany(name, keys) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, 'readwrite');
    const s = tx.objectStore(name);
    for (const k of keys) s.delete(k);
    tx.oncomplete = () => resolve(keys.length);
    tx.onerror = () => reject(tx.error);
  });
}

/** Iterate a store with a cursor without loading everything into memory. cb returns false to stop. */
export async function iterate(name, cb, indexName, query) {
  const s = await store(name);
  const src = indexName ? s.index(indexName) : s;
  return new Promise((resolve, reject) => {
    const req = src.openCursor(query);
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return resolve();
      if (cb(cur.value) === false) return resolve();
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/* ---- Settings helpers ---- */
export async function getSetting(key, fallback = null) {
  const r = await get('settings', key);
  return r ? r.value : fallback;
}
export async function setSetting(key, value) { return put('settings', { key, value }); }

/** Ask the browser not to evict our data under storage pressure (best effort). */
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch { /* not supported */ }
  return false;
}

export async function storageEstimate() {
  try { if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate(); } catch { }
  return null;
}
