import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidUnlockCode, detectProvider, saveLicense, readLicense, isUnlocked, clearLicense, applyFreeLimit, LICENSE_KEY, normalizeUnlockCode } from '../../js/license.js';
import { config } from '../../js/config.js';

function memStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}

test('Stripe Checkout Session IDs are accepted', () => {
  assert.equal(isValidUnlockCode('cs_test_abc12345'), true);
  assert.equal(isValidUnlockCode('cs_live_a1B2c3D4e5F6g7H8i9J0'), true);
  assert.equal(detectProvider('cs_live_a1B2c3D4e5F6'), 'stripe');
  assert.equal(isValidUnlockCode('  cs_test_abc12345  '), true, 'surrounding spaces are ignored');
});

test('Gumroad license keys are accepted (case-insensitive, stored upper case)', () => {
  assert.equal(isValidUnlockCode('ABCD1234-EF567890-ABCD1234-EF567890'), true);
  assert.equal(detectProvider('ABCD1234-EF567890-ABCD1234-EF567890'), 'gumroad');
  assert.equal(isValidUnlockCode('abcd1234-ef567890-abcd1234-ef567890'), true);
  assert.equal(normalizeUnlockCode(' abcd1234-ef567890-abcd1234-ef567890 '), 'ABCD1234-EF567890-ABCD1234-EF567890');
});

test('invalid codes are rejected', () => {
  for (const bad of [
    '', 'cs_test_abc', 'cs_prod_abc12345', 'pi_test_abc12345', 'cs_test_abc!2345', 'cs_test_', 'CS_TEST_abc12345',
    'cs_test_abc12345<script>', 'ABCD1234-EF567890-ABCD1234', 'ABCD1234-EF567890-ABCD1234-EF56789', 'ABCD1234EF567890ABCD1234EF567890',
    'ABCD1234-EF567890-ABCD1234-EF56789!', 'ABCD-1234', null, undefined, 42, 'cs_test_' + 'a'.repeat(300),
  ]) {
    assert.equal(isValidUnlockCode(bad), false, `expected invalid: ${String(bad).slice(0, 40)}`);
  }
});

test('saveLicense stores {unlocked, code, provider, plan, at}; invalid codes do not unlock', () => {
  const s = memStore();
  assert.equal(isUnlocked(s), false);
  assert.equal(saveLicense('not-a-code', s), null);
  assert.equal(isUnlocked(s), false);
  const lic = saveLicense('cs_test_abc12345', s, new Date('2026-12-20T12:00:00Z'));
  assert.deepEqual(lic, { unlocked: true, code: 'cs_test_abc12345', provider: 'stripe', plan: 'yearend', at: '2026-12-20T12:00:00.000Z' });
  assert.deepEqual(JSON.parse(s.getItem(LICENSE_KEY)), lic);
  assert.equal(isUnlocked(s), true);
  clearLicense(s);
  assert.equal(isUnlocked(s), false);
  const g = saveLicense('abcd1234-ef567890-abcd1234-ef567890', s);
  assert.equal(g.provider, 'gumroad');
  assert.equal(readLicense(s).code, 'ABCD1234-EF567890-ABCD1234-EF567890');
});

test('tampered or corrupt stored licenses do not unlock', () => {
  const s = memStore();
  s.setItem(LICENSE_KEY, '{not json');
  assert.equal(isUnlocked(s), false);
  s.setItem(LICENSE_KEY, JSON.stringify({ unlocked: true, code: 'anything' }));
  assert.equal(isUnlocked(s), false);
  s.setItem(LICENSE_KEY, JSON.stringify({ unlocked: 'yes', code: 'cs_test_abc12345' }));
  assert.equal(isUnlocked(s), false);
});

test('storage that throws does not crash', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('denied'); } };
  assert.equal(isUnlocked(broken), false);
  assert.doesNotThrow(() => saveLicense('cs_test_abc12345', broken));
});

test('free limit: up to 10 donors, unlimited when unlocked', () => {
  const list = Array.from({ length: 14 }, (_, i) => i);
  const free = applyFreeLimit(list, { unlocked: false, limit: 10 });
  assert.equal(free.allowed.length, 10);
  assert.deepEqual(free.allowed, list.slice(0, 10));
  assert.equal(free.blockedCount, 4);
  assert.equal(free.limited, true);
  const paid = applyFreeLimit(list, { unlocked: true, limit: 10 });
  assert.equal(paid.allowed.length, 14);
  assert.equal(paid.limited, false);
  const exact = applyFreeLimit(list.slice(0, 10), { unlocked: false, limit: 10 });
  assert.equal(exact.limited, false);
  assert.equal(applyFreeLimit([], { unlocked: false, limit: 10 }).allowed.length, 0);
});

test('config: free limit is 10, checkout URL matches its provider (or both are empty)', () => {
  assert.equal(config.freeDonorLimit, 10);
  assert.equal(config.priceLabel, '$29');
  assert.ok(['', 'gumroad', 'stripe'].includes(config.checkoutProvider));
  const patterns = {
    '': /^$/,
    gumroad: /^https:\/\/([a-z0-9-]+\.)?gumroad\.com\/l\/[A-Za-z0-9_-]+\/?$/,
    stripe: /^https:\/\/buy\.stripe\.com\/[A-Za-z0-9_]+$/,
  };
  assert.match(config.checkoutUrl, patterns[config.checkoutProvider],
    'checkoutUrl must be empty with no provider, or a product link for the chosen provider');
  const a = config.analytics;
  assert.ok(
    a.provider === null ||
      (a.provider === 'cloudflare' && /^[a-f0-9]{32}$/.test(a.token || '')) ||
      (a.provider === 'goatcounter' && /^[a-z0-9-]+$/.test(a.code || '')),
    'analytics must be off, or a valid Cloudflare token / GoatCounter code',
  );
});
