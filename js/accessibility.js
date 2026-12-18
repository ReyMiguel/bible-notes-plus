// Accessibility & session helpers: inactivity auto-lock, lock-on-hide, motion preference, keyboard help.
import * as vault from './encryption.js';
import { getPrefs } from './prefs.js';

export function initAccessibility() {
  // Any user activity resets the confidential-notes auto-lock timer.
  const touch = () => vault.touch();
  let last = 0;
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
    window.addEventListener(ev, () => { const now = Date.now(); if (now - last > 5000) { last = now; touch(); } }, { passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && getPrefs().security.lockOnHide) {
      // Give the editor a moment to flush its encrypted save, then lock.
      setTimeout(() => { if (document.visibilityState === 'hidden') vault.lock(); }, 300);
    }
  });
  // Follow OS reduced-motion changes live.
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const apply = () => document.documentElement.classList.toggle('os-reduce-motion', mq.matches);
  apply(); mq.addEventListener?.('change', apply);
}
