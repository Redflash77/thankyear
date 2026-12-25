// Post-purchase page.
//  Stripe redirects here with ?session_id=cs_live_...
//  Gumroad buyers follow a link from their receipt and paste their license key here
//  (or arrive with ?license_key=XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX).
// Honor-system unlock: the code's format is checked, but nothing is verified with the provider
// and no network request is made (there is no server). See license.js and README.md.

import { config } from './config.js';
import { isValidUnlockCode, saveLicense, readLicense } from './license.js';

const params = new URLSearchParams(location.search);
const fromUrl = (params.get('session_id') || params.get('license_key') || '').trim();
// Thankyear Monthly's Gumroad receipt links here with ?plan=monthly.
const plan = params.get('plan') === 'monthly' ? 'monthly' : 'yearend';
const PLAN_NAMES = { yearend: 'Thankyear Full', monthly: 'Thankyear Monthly' };

const ok = document.getElementById('thanks-ok');
const enter = document.getElementById('thanks-enter');
const bad = document.getElementById('thanks-bad');
const codeEl = document.getElementById('unlock-code');
const providerEl = document.getElementById('unlock-provider');
const copyBtn = document.getElementById('copy-code');
const copyStatus = document.getElementById('copy-status');
const form = document.getElementById('key-form');
const input = document.getElementById('key-input');
const msg = document.getElementById('key-msg');

const PROVIDER_NAMES = { stripe: 'Stripe checkout', gumroad: 'Gumroad license key' };

function showUnlocked(lic) {
  codeEl.textContent = lic.code;
  providerEl.textContent = PROVIDER_NAMES[lic.provider] || 'purchase';
  document.getElementById('plan-name').textContent = PLAN_NAMES[lic.plan] || PLAN_NAMES.yearend;
  document.getElementById('monthly-ok').hidden = lic.plan !== 'monthly';
  ok.hidden = false;
  enter.hidden = true;
  bad.hidden = true;
}

function removeCodeFromAddressBar() {
  // Keeps the code out of shared screenshots and browser history.
  try {
    history.replaceState(null, '', location.pathname);
  } catch {
    /* ignore */
  }
}

document.getElementById('enter-plan-name').textContent = PLAN_NAMES[plan];

if (fromUrl && isValidUnlockCode(fromUrl)) {
  showUnlocked(saveLicense(fromUrl, undefined, new Date(), plan));
  removeCodeFromAddressBar();
} else {
  const existing = readLicense();
  if (existing) {
    showUnlocked(existing);
  } else {
    enter.hidden = false;
    if (fromUrl) bad.hidden = false; // a code was in the link but it is not in a recognised format
  }
}

form?.addEventListener('submit', (e) => {
  e.preventDefault();
  const value = input.value.trim();
  if (!isValidUnlockCode(value)) {
    msg.textContent = 'That code is not in a recognised format. A Gumroad license key looks like ABCD1234-EF567890-ABCD1234-EF567890.';
    msg.classList.add('is-error');
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  input.removeAttribute('aria-invalid');
  msg.classList.remove('is-error');
  msg.textContent = '';
  showUnlocked(saveLicense(value, undefined, new Date(), plan));
  document.getElementById('thanks-title')?.focus();
});

copyBtn?.addEventListener('click', async () => {
  const text = codeEl.textContent;
  try {
    await navigator.clipboard.writeText(text);
    copyStatus.textContent = 'Copied.';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(codeEl);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    copyStatus.textContent = 'Press Ctrl+C (or Cmd+C) to copy the selected code.';
  }
});

document.querySelectorAll('[data-support-email]').forEach((n) => {
  if (!config.supportEmail) {
    n.hidden = true;
    return;
  }
  n.querySelectorAll('a').forEach((a) => {
    a.href = `mailto:${config.supportEmail}`;
    a.textContent = config.supportEmail;
  });
});

// No analytics on this page: its URL can carry a license key or checkout session id.
