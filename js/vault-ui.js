// User-facing flows for the confidential vault: setup, unlock, recovery, lock indicator.
import * as vault from './encryption.js';
import { h, btn, modal, toast, downloadFile, uid, $, clear, alertDialog } from './utils.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import * as native from './native.js';

function field(label, input, help) {
  const id = 'v-' + uid(); input.id = id;
  return h('div', { class: 'field' }, h('label', { for: id }, label), input, help ? h('p', { class: 'help' }, help) : null);
}
const pinInput = () => h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', pattern: '[0-9]{6,12}', maxlength: 12, class: 'input-lg' });
const pwInput = () => h('input', { type: 'password', autocomplete: 'new-password', minlength: 8, class: 'input-lg' });

/** Make sure the vault is set up and unlocked. Resolves true when content may be shown. */
export async function ensureUnlocked() {
  if (vault.isUnlocked()) return true;
  if (!(await vault.isConfigured())) return setupWizard();
  if ((await vault.mode()) === 'none') { await vault.autoUnlockIfNoLock(); return true; }
  return unlockDialog();
}

/** Choose protection + credentials, then show the recovery code. */
export function setupWizard({ changing = false } = {}) {
  return new Promise(resolve => {
    let chosen = 'pin';
    const pin = pinInput(), pin2 = pinInput(), pw = pwInput(), pw2 = pwInput();
    const ackNone = h('input', { type: 'checkbox' });
    const credsBox = h('div', { class: 'stack' });
    const err = h('p', { class: 'error-text', role: 'alert' });
    const options = [
      ['pin', t('protPin'), t('protPinHelp')],
      ['password', t('protPassword'), t('protPasswordHelp')],
      ['both', t('protBoth'), t('protBothHelp')],
      ['none', t('protNone'), t('protNoneHelp')],
    ];
    const radios = h('fieldset', { class: 'radio-cards' }, h('legend', {}, t('chooseProtection')),
      options.map(([v, label, help]) => h('label', { class: 'radio-card' },
        h('input', { type: 'radio', name: 'prot', value: v, checked: v === chosen, onchange: () => { chosen = v; drawCreds(); } }),
        h('span', {}, h('strong', {}, label), h('small', {}, help)))));
    function drawCreds() {
      clear(credsBox); err.textContent = '';
      if (chosen === 'pin' || chosen === 'both') credsBox.append(field(t('newPin'), pin, t('pinRule')), field(t('confirmPin'), pin2));
      if (chosen === 'password' || chosen === 'both') credsBox.append(field(t('newPassword'), pw, t('passwordRule')), field(t('confirmPassword'), pw2));
      if (chosen === 'none') credsBox.append(h('div', { class: 'warn-box' }, icon('alert'), h('p', {}, t('noneWarning'))), h('label', { class: 'check-row' }, ackNone, h('span', {}, t('noneAck'))));
    }
    drawCreds();
    const body = h('div', { class: 'stack' }, h('p', {}, t('vaultIntro')), radios, credsBox, err,
      h('p', { class: 'muted small' }, t('vaultDisclosure')));
    const m = modal({
      title: changing ? t('changeProtection') : t('setUpConfidential'), body, wide: true,
      onClose: (r) => { if (r !== 'done') resolve(r === true); },
      actions: [{ label: t('cancel'), value: false }, {
        label: t('continue'), kind: 'primary', onClick: async () => {
          err.textContent = '';
          if ((chosen === 'pin' || chosen === 'both') && (!/^\d{6,12}$/.test(pin.value) || pin.value !== pin2.value)) { err.textContent = !/^\d{6,12}$/.test(pin.value) ? t('pinRule') : t('pinMismatch'); return false; }
          if ((chosen === 'password' || chosen === 'both') && (pw.value.length < 8 || pw.value !== pw2.value)) { err.textContent = pw.value.length < 8 ? t('passwordRule') : t('passwordMismatch'); return false; }
          if (chosen === 'none' && !ackNone.checked) { err.textContent = t('noneAckRequired'); return false; }
          body.setAttribute('aria-busy', 'true');
          try {
            const code = await vault.setup(chosen, { pin: pin.value, password: pw.value });
            pin.value = pin2.value = pw.value = pw2.value = '';
            if (code) { m.close('done'); resolve(await showRecoveryCode(code)); }
            else { toast(t('vaultReady'), 'success'); m.close('done'); resolve(true); }
          } catch (e) { err.textContent = e.message; }
          return false;
        },
      }],
    });
  });
}

/** Show the recovery code; user must save it and confirm. */
export function showRecoveryCode(code) {
  return new Promise(resolve => {
    const confirmBox = h('input', { type: 'checkbox' });
    const retype = h('input', { type: 'text', class: 'input-lg', autocomplete: 'off', maxlength: 5, 'aria-describedby': 'retype-help' });
    const err = h('p', { class: 'error-text', role: 'alert' });
    const text = `Bible Notes+ — Confidential Notes Recovery Code\n\n${code}\n\nCreated: ${new Date().toLocaleString()}\n\nKeep this code somewhere safe and private. It can unlock your confidential notes if you forget your PIN or password.\nIf you lose BOTH your PIN/password AND this code, your confidential notes cannot be recovered by anyone.\n`;
    const body = h('div', { class: 'stack' },
      h('p', {}, t('recoveryIntro')),
      h('div', { class: 'recovery-code', 'aria-label': t('recoveryCode') }, code),
      h('div', { class: 'row wrap gap' },
        btn(t('downloadCode'), { icon: 'download', onClick: () => downloadFile('bible-notes-plus-recovery-code.txt', text, 'text/plain') }),
        btn(t('printCode'), { icon: 'print', onClick: () => printText(text) })),
      h('div', { class: 'warn-box' }, icon('alert'), h('p', {}, t('recoveryWarning'))),
      h('label', { class: 'check-row' }, confirmBox, h('span', {}, t('recoverySavedAck'))),
      field(t('retypeLast5'), retype), h('p', { class: 'help', id: 'retype-help' }, t('retypeLast5Help')), err);
    modal({
      title: t('recoveryCode'), body, wide: true, dismissible: false,
      onClose: (r) => resolve(!!r),
      actions: [{
        label: t('iSavedIt'), kind: 'primary', onClick: async () => {
          const last = code.replace(/-/g, '').slice(-5);
          if (!confirmBox.checked) { err.textContent = t('recoveryAckRequired'); return false; }
          if (vault.normalizeRecoveryCode(retype.value) !== last) { err.textContent = t('retypeMismatch'); return false; }
          await vault.confirmRecoverySaved();
          toast(t('vaultReady'), 'success');
          return true;
        },
      }],
    });
  });
}

function printText(text) {
  if (native.isNative()) { downloadFile('bible-notes-plus-recovery-code.txt', text, 'text/plain'); return; }
  const w = window.open('', '_blank', 'noopener=no,width=600,height=500');
  if (!w) { alertDialog(t('popupBlocked')); return; }
  const pre = w.document.createElement('pre');
  pre.style.cssText = 'font: 16px/1.6 monospace; white-space: pre-wrap; padding: 24px';
  pre.textContent = text;
  w.document.body.appendChild(pre);
  w.document.title = 'Recovery code';
  w.focus(); w.print();
}

/** Unlock with PIN/password (+ optional authenticator code). */
export function unlockDialog() {
  return new Promise(async resolve => {
    const meta = await vault.getMeta();
    const m0 = meta.mode;
    const pin = pinInput(), pw = h('input', { type: 'password', autocomplete: 'current-password', class: 'input-lg' });
    const totp = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, class: 'input-lg' });
    const err = h('p', { class: 'error-text', role: 'alert' });
    const form = h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); go(); } },
      h('p', {}, t('unlockIntro')),
      m0 === 'pin' || m0 === 'both' ? field(t('pin'), pin) : null,
      m0 === 'password' || m0 === 'both' ? field(t('password'), pw) : null,
      meta.totp?.enabled ? field(t('authenticatorCode'), totp, t('authenticatorHelp')) : null,
      err, h('button', { type: 'submit', hidden: true }),
      h('button', { type: 'button', class: 'link-btn', onclick: async () => { m.close('recovery'); resolve(await recoveryDialog()); } }, t('forgotUseRecovery')));
    let busy = false;
    const go = async () => {
      if (busy) return; busy = true; err.textContent = t('checking');
      try {
        await vault.unlock({ pin: pin.value, password: pw.value, totp: totp.value });
        pin.value = pw.value = '';
        m.close('ok'); resolve(true);
      } catch (e) {
        const left = Math.ceil(vault.lockoutRemaining() / 1000);
        err.textContent = e.message === 'LOCKOUT' || left ? t('tooManyAttempts', { s: left }) : e.message === 'BAD_TOTP' ? t('badTotp') : t('badCredentials');
      } finally { busy = false; }
    };
    const m = modal({
      title: t('unlockConfidential'), body: form,
      onClose: (r) => { if (!r) resolve(false); },
      actions: [{ label: t('cancel'), value: null }, { label: t('unlock'), kind: 'primary', icon: 'unlock', onClick: () => { go(); return false; } }],
    });
  });
}

/** Use the recovery code, then set new credentials (and get a new recovery code). */
export function recoveryDialog() {
  return new Promise(resolve => {
    const code = h('input', { type: 'text', class: 'input-lg mono', autocomplete: 'off', placeholder: 'XXXXX-XXXXX-XXXXX-XXXXX-XXXXX' });
    const err = h('p', { class: 'error-text', role: 'alert' });
    modal({
      title: t('useRecoveryCode'),
      body: h('div', { class: 'stack' }, h('p', {}, t('recoveryUseIntro')), field(t('recoveryCode'), code), err),
      onClose: (r) => { if (r !== 'ok') resolve(false); },
      actions: [{ label: t('cancel'), value: null }, {
        label: t('continue'), kind: 'primary', onClick: async () => {
          err.textContent = t('checking');
          try { await vault.unlockWithRecovery(code.value); }
          catch { err.textContent = t('badRecovery'); return false; }
          toast(t('recoveryAccepted'), 'success');
          setTimeout(async () => resolve(await setupWizard({ changing: true }) || vault.isUnlocked()), 50);
          return 'ok';
        },
      }],
    });
  });
}

/** Topbar lock indicator. */
export async function renderLockPill() {
  const host = $('#lock-pill'); if (!host) return;
  clear(host);
  if (!(await vault.isConfigured()) || (await vault.mode()) === 'none') return;
  if (vault.isUnlocked()) host.append(btn(t('lockNow'), { icon: 'lock', small: true, kind: 'ghost', title: t('confidentialUnlocked'), onClick: () => { vault.lock(); toast(t('lockedMsg'), 'info'); } }));
  else host.append(h('span', { class: 'status-pill' }, icon('lock'), h('span', {}, t('confidentialLocked'))));
}
