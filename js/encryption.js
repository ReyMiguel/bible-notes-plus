// Confidential-notes vault: real client-side encryption with the Web Crypto API.
//
// Design (envelope encryption):
//   • A random 256-bit AES-GCM "data key" (DEK) encrypts every confidential note.
//   • The DEK is never stored in plaintext. It is stored *wrapped* (AES-GCM) by:
//       - a key derived from the user's PIN and/or password (PBKDF2-SHA-256, 600,000 iterations, random salt)
//       - a key derived from a high-entropy recovery code (same KDF, separate salt)
//   • Mode "none" (user explicitly chose no lock): the DEK is kept as a NON-EXTRACTABLE CryptoKey in
//     IndexedDB. Notes are still encrypted at rest, but anyone using this browser profile can open them.
//   • Every encryption uses a fresh random 96-bit IV.
//   • Optional TOTP (authenticator app) is an extra *verification* step only. It does not encrypt anything
//     and cannot recover data.
import * as db from './database.js';
import { bufToB64, b64ToBuf } from './utils.js';

const ITERATIONS = 600000;
const enc = new TextEncoder();
const dec = new TextDecoder();

let dek = null;               // in-memory data key while unlocked
let autoLockTimer = null;
let autoLockMs = 5 * 60 * 1000;
let failures = 0;
let lockedUntil = 0;

export const events = new EventTarget();
const emit = (type) => events.dispatchEvent(new Event(type));

export async function getMeta() { return (await db.get('vault', 'meta'))?.value || null; }
async function setMeta(value) { await db.put('vault', { key: 'meta', value }); }

export async function isConfigured() { return !!(await getMeta()); }
export function isUnlocked() { return !!dek; }
export async function mode() { return (await getMeta())?.mode || null; }

function rand(n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; }

async function deriveKek(secret, salt, iterations = ITERATIONS) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

async function wrapDek(key, secret) {
  const salt = rand(16), iv = rand(12);
  const kek = await deriveKek(secret, salt);
  const ct = await crypto.subtle.wrapKey('raw', key, kek, { name: 'AES-GCM', iv });
  return { salt: bufToB64(salt), iv: bufToB64(iv), ct: bufToB64(ct), iter: ITERATIONS, kdf: 'PBKDF2-SHA256' };
}

async function unwrapDek(wrapped, secret) {
  const kek = await deriveKek(secret, b64ToBuf(wrapped.salt), wrapped.iter || ITERATIONS);
  return crypto.subtle.unwrapKey('raw', b64ToBuf(wrapped.ct), kek, { name: 'AES-GCM', iv: b64ToBuf(wrapped.iv) },
    { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

/** Build the string that is fed to the KDF for a given protection mode. */
export function secretFor(m, { pin = '', password = '' }) {
  if (m === 'pin') return 'pin\u0000' + pin;
  if (m === 'password') return 'pw\u0000' + password;
  if (m === 'both') return 'both\u0000' + pin + '\u0000' + password;
  throw new Error('Unknown mode');
}

/* ---------- Recovery code: 25 Crockford base-32 chars = 125 bits ---------- */
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function generateRecoveryCode() {
  const bytes = rand(25);
  const chars = Array.from(bytes, b => B32[b & 31]).join('');
  return chars.match(/.{5}/g).join('-');
}
export function normalizeRecoveryCode(code) {
  return (code || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
}

/**
 * First-time setup (or full re-setup). Returns the recovery code to show the user (null for mode "none").
 * If a DEK already exists in memory (e.g. changing protection), it is re-wrapped instead of replaced,
 * so existing encrypted notes stay readable.
 */
export async function setup(m, creds = {}) {
  const existing = await getMeta();
  let key = dek;
  if (existing && !key) throw new Error('Unlock the vault before changing protection.');
  if (!key) key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const meta = { v: 1, mode: m, createdAt: existing?.createdAt || Date.now(), updatedAt: Date.now(), totp: existing?.totp || null };
  let recovery = null;
  if (m === 'none') {
    // Store a non-extractable copy so it can't be read out of the browser as raw bytes.
    const raw = await crypto.subtle.exportKey('raw', key);
    meta.deviceKey = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    meta.totp = null;
  } else {
    meta.secret = await wrapDek(key, secretFor(m, creds));
    recovery = generateRecoveryCode();
    meta.recovery = await wrapDek(key, normalizeRecoveryCode(recovery));
    meta.recoveryConfirmed = false;
  }
  await setMeta(meta);
  dek = key;
  touch();
  emit('unlocked');
  return recovery;
}

export async function confirmRecoverySaved() {
  const meta = await getMeta(); if (!meta) return;
  meta.recoveryConfirmed = true; await setMeta(meta);
}

/** Issue a fresh recovery code (requires unlocked vault). The old code stops working. */
export async function regenerateRecoveryCode() {
  if (!dek) throw new Error('Locked');
  const meta = await getMeta();
  if (!meta || meta.mode === 'none') throw new Error('No protection configured');
  const code = generateRecoveryCode();
  meta.recovery = await wrapDek(dek, normalizeRecoveryCode(code));
  meta.recoveryConfirmed = false; meta.updatedAt = Date.now();
  await setMeta(meta);
  return code;
}

export function lockoutRemaining() { return Math.max(0, lockedUntil - Date.now()); }

/** Unlock with PIN / password. Wrong credentials make AES-GCM authentication fail → rejected. */
export async function unlock(creds) {
  if (lockoutRemaining()) throw new Error('LOCKOUT');
  const meta = await getMeta();
  if (!meta) throw new Error('NOT_CONFIGURED');
  if (meta.mode === 'none') { await unlockDevice(); return true; }
  if (meta.totp?.enabled && !(await verifyTotp(meta.totp.secret, creds.totp))) {
    failures++;
    if (failures >= 5) lockedUntil = Date.now() + Math.min(300000, 30000 * 2 ** (failures - 5));
    throw new Error('BAD_TOTP');
  }
  try {
    dek = await unwrapDek(meta.secret, secretFor(meta.mode, creds));
  } catch {
    failures++;
    if (failures >= 5) lockedUntil = Date.now() + Math.min(300000, 30000 * 2 ** (failures - 5));
    throw new Error('BAD_CREDENTIALS');
  }
  failures = 0; lockedUntil = 0;
  touch(); emit('unlocked');
  return true;
}

async function unlockDevice() {
  const meta = await getMeta();
  if (!meta?.deviceKey) throw new Error('NOT_CONFIGURED');
  dek = meta.deviceKey; // non-extractable; fine for encrypt/decrypt
  touch(); emit('unlocked');
}

/** For mode "none": open automatically. */
export async function autoUnlockIfNoLock() {
  const meta = await getMeta();
  if (meta?.mode === 'none' && !dek) await unlockDevice();
}

/** Recover with the recovery code, then the caller must set new credentials via setup(). */
export async function unlockWithRecovery(code) {
  const meta = await getMeta();
  if (!meta?.recovery) throw new Error('NOT_CONFIGURED');
  try { dek = await unwrapDek(meta.recovery, normalizeRecoveryCode(code)); }
  catch { throw new Error('BAD_RECOVERY'); }
  touch(); emit('unlocked');
  return true;
}

export function lock() {
  if (!dek) return;
  // Listeners may synchronously start a final encrypted save (encryptJSON captures the key immediately).
  emit('beforelock');
  dek = null;
  clearTimeout(autoLockTimer);
  emit('locked');
}

export function setAutoLockMinutes(min) { autoLockMs = Math.max(0, +min || 0) * 60000; touch(); }
/** Reset the inactivity timer (called on user activity). */
export function touch() {
  clearTimeout(autoLockTimer);
  if (dek && autoLockMs > 0) autoLockTimer = setTimeout(async () => { if ((await mode()) !== 'none') lock(); }, autoLockMs);
}

/* ---------- Encrypt / decrypt note payloads ---------- */
export async function encryptJSON(obj) {
  if (!dek) throw new Error('Locked');
  const iv = rand(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dek, enc.encode(JSON.stringify(obj)));
  return { v: 1, alg: 'AES-GCM', iv: bufToB64(iv), ct: bufToB64(ct) };
}
export async function decryptJSON(payload) {
  if (!dek) throw new Error('Locked');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(payload.iv) }, dek, b64ToBuf(payload.ct));
  return JSON.parse(dec.decode(pt));
}

/** Decrypt with an explicitly supplied key (used when importing a backup from another vault). */
export async function decryptJSONWithKey(key, payload) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(payload.iv) }, key, b64ToBuf(payload.ct));
  return JSON.parse(dec.decode(pt));
}
/** Unwrap a foreign vault's DEK (from a backup) with its credentials or recovery code. */
export async function unwrapForeign(meta, { creds, recovery }) {
  if (recovery) return unwrapDek(meta.recovery, normalizeRecoveryCode(recovery));
  return unwrapDek(meta.secret, secretFor(meta.mode, creds));
}

/* ---------- Password-based encryption for backups ---------- */
export async function encryptWithPassword(text, password) {
  const salt = rand(16), iv = rand(12);
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
  return { kdf: 'PBKDF2-SHA256', iter: ITERATIONS, salt: bufToB64(salt), iv: bufToB64(iv), ct: bufToB64(ct) };
}
export async function decryptWithPassword(obj, password) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64ToBuf(obj.salt), iterations: obj.iter || ITERATIONS, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(obj.iv) }, key, b64ToBuf(obj.ct));
  return dec.decode(pt);
}

/** Export the vault metadata for backups. The non-extractable device key (mode "none") cannot be exported. */
export async function exportMeta() {
  const meta = await getMeta(); if (!meta) return null;
  const { deviceKey, ...rest } = meta;
  return rest;
}
/** Replace vault metadata (used by backup restore when this device has no vault yet). */
export async function importMeta(meta) { lock(); await setMeta(meta); }

/** Remove the vault entirely (only used after all confidential notes are gone). */
export async function destroyVault() { lock(); await db.del('vault', 'meta'); }

/* ------------------------------------------------------------------ */
/* TOTP (RFC 6238) — optional authenticator verification                 */
/* ------------------------------------------------------------------ */
export function base32Encode(bytes) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, val = 0, out = '';
  for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += A[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += A[(val << (5 - bits)) & 31];
  return out;
}
export function base32Decode(str) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; const s = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0; const out = [];
  for (const ch of s) { val = (val << 5) | A.indexOf(ch); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
export async function totpCode(secretB32, time = Date.now(), step = 30, digits = 6) {
  const counter = Math.floor(time / 1000 / step);
  const msg = new ArrayBuffer(8); const view = new DataView(msg);
  view.setUint32(0, Math.floor(counter / 2 ** 32)); view.setUint32(4, counter >>> 0);
  const key = await crypto.subtle.importKey('raw', base32Decode(secretB32), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const off = mac[mac.length - 1] & 15;
  const bin = ((mac[off] & 127) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}
export async function verifyTotp(secretB32, code) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 6) return false;
  for (const drift of [-1, 0, 1]) if ((await totpCode(secretB32, Date.now() + drift * 30000)) === c) return true;
  return false;
}
export function newTotpSecret() { return base32Encode(rand(20)); }
export async function enableTotp(secret) { const m = await getMeta(); m.totp = { enabled: true, secret, at: Date.now() }; await setMeta(m); }
export async function disableTotp() { const m = await getMeta(); if (m) { m.totp = null; await setMeta(m); } }
export async function totpEnabled() { return !!(await getMeta())?.totp?.enabled; }
export async function checkTotp(code) { const m = await getMeta(); return m?.totp?.enabled ? verifyTotp(m.totp.secret, code) : true; }
