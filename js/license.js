// Unlock logic for Thankyear Full. Works with two checkout providers:
//   Stripe: a Checkout Session ID, e.g. cs_live_a1B2c3D4... (thanks.html?session_id=...)
//   Gumroad: a license key, e.g. ABCD1234-EF567890-ABCD1234-EF567890 (thanks.html?license_key=...
//            or typed into the unlock field)
//
// HONEST LIMITATION: this is an honor-system unlock. There is no server and the app makes no
// network calls, so it cannot ask Stripe or Gumroad whether a code was really paid for. Any
// string with the right shape unlocks the app in this browser.
// Upgrade path (README.md): a small serverless function (for example a free Cloudflare Worker)
// that verifies the code with the provider (Stripe: retrieve the Checkout Session and check
// payment_status === 'paid'; Gumroad: POST /v2/licenses/verify) and returns a signed token
// that the app stores instead.

import { loadJSON, saveJSON, removeKey, getStore } from './storage.js';

export const LICENSE_KEY = 'thankyear.license';
export const STRIPE_PATTERN = /^cs_(live|test)_[A-Za-z0-9]{8,}$/;
export const GUMROAD_PATTERN = /^[A-Z0-9]{8}-[A-Z0-9]{8}-[A-Z0-9]{8}-[A-Z0-9]{8}$/;
/** Kept for compatibility: the Stripe session ID pattern. */
export const CODE_PATTERN = STRIPE_PATTERN;

/** Trim spaces; Gumroad keys are compared in upper case. Stripe IDs are case-sensitive. */
export function normalizeUnlockCode(code) {
  if (typeof code !== 'string') return '';
  const c = code.trim();
  if (/^cs_/i.test(c)) return c;
  return c.toUpperCase();
}

/** Which provider a code comes from: 'stripe', 'gumroad', or null when it matches neither. */
export function detectProvider(code) {
  const c = normalizeUnlockCode(code);
  if (!c || c.length > 255) return null;
  if (STRIPE_PATTERN.test(c)) return 'stripe';
  if (GUMROAD_PATTERN.test(c)) return 'gumroad';
  return null;
}

export function isValidUnlockCode(code) {
  return detectProvider(code) != null;
}

/** Plans: 'yearend' (the $29 one-time unlock) and 'monthly' (Thankyear Monthly, which adds the gift log). */
export const PLANS = ['yearend', 'monthly'];
export function normalizePlan(plan) {
  return plan === 'monthly' ? 'monthly' : 'yearend';
}

export function readLicense(store = getStore()) {
  const lic = loadJSON(LICENSE_KEY, null, store);
  if (!lic || typeof lic !== 'object' || lic.unlocked !== true || !isValidUnlockCode(lic.code)) return null;
  // Rebuild from known fields only: the provider comes from the code itself, never from stored text.
  // Unlocks saved before plans existed are year-end unlocks.
  return { unlocked: true, code: normalizeUnlockCode(lic.code), provider: detectProvider(lic.code), plan: normalizePlan(lic.plan), at: typeof lic.at === 'string' ? lic.at.slice(0, 40) : '' };
}

/** True when this browser has a Thankyear Monthly unlock (honor system, like every unlock here). */
export function isMonthly(store = getStore()) {
  return readLicense(store)?.plan === 'monthly';
}

export function isUnlocked(store = getStore()) {
  return readLicense(store) != null;
}

/** Store the unlock. Returns the saved license, or null if the code is invalid. */
export function saveLicense(code, store = getStore(), now = new Date(), plan = 'yearend') {
  const provider = detectProvider(code);
  if (!provider) return null;
  // A monthly unlock is never downgraded by entering a year-end code later in the same browser.
  const keep = readLicense(store)?.plan === 'monthly' ? 'monthly' : normalizePlan(plan);
  const lic = { unlocked: true, code: normalizeUnlockCode(code), provider, plan: keep, at: now.toISOString() };
  saveJSON(LICENSE_KEY, lic, store);
  return lic;
}

export function clearLicense(store = getStore()) {
  removeKey(LICENSE_KEY, store);
}

/**
 * Apply the free-version limit to a list of selected donors.
 * @returns {{allowed: any[], blockedCount: number, limited: boolean}}
 */
export function applyFreeLimit(items, { unlocked, limit }) {
  const list = Array.isArray(items) ? items : [];
  if (unlocked || !Number.isFinite(limit) || list.length <= limit) {
    return { allowed: list.slice(), blockedCount: 0, limited: false };
  }
  const n = Math.max(0, limit);
  return { allowed: list.slice(0, n), blockedCount: list.length - n, limited: true };
}
