// Android app (APK) integration via Capacitor's native bridge.
// In the browser / PWA this module does nothing: isNative() is false and callers use web APIs.
// Inside the APK, browser features that Android's WebView lacks are replaced with native plugins:
//   • saving files (backups, recovery code, notes) → Filesystem (app cache) + Android share sheet
//   • sharing verses → Share
//   • reminders → LocalNotifications (real scheduled notifications, even when the app is closed)
// Calls go through Capacitor.nativePromise(), provided by the native bridge, so no extra JS package is needed.

const cap = () => window.Capacitor;
export const isNative = () => !!(cap() && typeof cap().isNativePlatform === 'function' && cap().isNativePlatform());
const call = (plugin, method, options = {}) => cap().nativePromise(plugin, method, options);

const safeName = (name) => String(name || 'file').replace(/[^\w\-. ]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'file';

async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Save a file and open Android's share sheet so the user can choose where it goes
 * (Files / Downloads, Google Drive, Messenger, Gmail…). Returns 'shared' or throws.
 */
export async function saveFile(filename, content, mime = 'application/octet-stream', dialogTitle = 'Save or share') {
  const path = `exports/${Date.now()}-${safeName(filename)}`;
  const opts = { path, directory: 'CACHE', recursive: true };
  if (content instanceof Blob) opts.data = await blobToBase64(content);
  else { opts.data = String(content); opts.encoding = 'utf8'; }
  const res = await call('Filesystem', 'writeFile', opts);
  await call('Share', 'share', { title: filename, files: [res.uri], dialogTitle });
  return 'shared';
}

export async function shareNative({ title, text }) {
  await call('Share', 'share', { title, text, dialogTitle: title });
  return 'shared';
}

/* ---------------- Reminders as real Android notifications ---------------- */
// One notification per reminder per weekday, repeating weekly. IDs are derived from the reminder id.
function notifId(reminderId, day) {
  let h = 0;
  for (const ch of String(reminderId)) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return (Math.abs(h) % 200000000) * 10 + day + 1; // stays below 2^31
}

/** Map plugin permission states to the web Notification.permission vocabulary. */
export async function notificationPermission() {
  try {
    const r = await call('LocalNotifications', 'checkPermissions');
    return r.display === 'granted' ? 'granted' : r.display === 'denied' ? 'denied' : 'default';
  } catch { return 'unsupported'; }
}
export async function requestNotificationPermission() {
  try {
    const r = await call('LocalNotifications', 'requestPermissions');
    return r.display === 'granted' ? 'granted' : r.display === 'denied' ? 'denied' : 'default';
  } catch { return 'unsupported'; }
}

/**
 * Replace all scheduled reminder notifications with the given reminders.
 * texts: (reminder) => {title, body, url}
 */
export async function syncReminderNotifications(reminders, texts, getStoredIds, setStoredIds) {
  const old = (await getStoredIds()) || [];
  if (old.length) { try { await call('LocalNotifications', 'cancel', { notifications: old.map(id => ({ id })) }); } catch { } }
  const list = [];
  for (const r of reminders) {
    if (!r.enabled) continue;
    const [hour, minute] = r.time.split(':').map(Number);
    const { title, body, url } = texts(r);
    for (const d of r.days) {
      list.push({
        id: notifId(r.id, d), title, body,
        schedule: { on: { weekday: d + 1, hour, minute }, allowWhileIdle: true }, // Android weekday: Sunday = 1
        isExactNotification: false, // inexact: may arrive a few minutes late, but needs no special alarm permission
        extra: { url },
      });
    }
  }
  if (list.length) {
    if ((await notificationPermission()) !== 'granted') await requestNotificationPermission();
    await call('LocalNotifications', 'schedule', { notifications: list });
  }
  await setStoredIds(list.map(n => n.id));
  return list.length;
}

export async function showNotificationNow(title, body, url = '#/home') {
  await call('LocalNotifications', 'schedule', { notifications: [{ id: 1999999999, title, body, isExactNotification: false, extra: { url } }] });
}

/** Tapping a notification opens the related screen. */
export function initNativeListeners() {
  if (!isNative()) return;
  try {
    cap().addListener('LocalNotifications', 'localNotificationActionPerformed', (ev) => {
      const url = ev?.notification?.extra?.url;
      if (url && url.startsWith('#/')) location.hash = url;
    });
  } catch (e) { console.warn('Notification listener unavailable', e); }
}
