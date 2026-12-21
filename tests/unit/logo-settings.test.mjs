import test from 'node:test';
import assert from 'node:assert/strict';
import { sniffImageType, checkLogoFile, MAX_LOGO_BYTES } from '../../js/logo.js';
import { defaultTaxYear, defaultSettings, isSafeLogoDataUrl } from '../../js/settings.js';
import { formatMoney, plainMoney, formatDateLong, cityLine, todayISO } from '../../js/format.js';

test('logo: only PNG, JPEG and WebP up to 1 MB; never SVG', () => {
  assert.equal(checkLogoFile({ name: 'logo.png', type: 'image/png', size: 1000 }), '');
  assert.equal(checkLogoFile({ name: 'logo.jpg', type: 'image/jpeg', size: MAX_LOGO_BYTES }), '');
  assert.equal(checkLogoFile({ name: 'logo.webp', type: 'image/webp', size: 10 }), '');
  assert.match(checkLogoFile({ name: 'logo.svg', type: 'image/svg+xml', size: 10 }), /SVG/);
  assert.match(checkLogoFile({ name: 'logo.png.svg', type: 'image/png', size: 10 }), /SVG/);
  assert.match(checkLogoFile({ name: 'logo.gif', type: 'image/gif', size: 10 }), /PNG, JPEG or WebP/);
  assert.match(checkLogoFile({ name: 'big.png', type: 'image/png', size: MAX_LOGO_BYTES + 1 }), /1 MB/);
});

test('logo: file signature sniffing', () => {
  assert.equal(sniffImageType([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png');
  assert.equal(sniffImageType([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg');
  assert.equal(sniffImageType([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]), 'image/webp');
  assert.equal(sniffImageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">')), null);
  assert.equal(sniffImageType([]), null);
});

test('logo data URLs: only png/jpeg/webp base64 are considered safe', () => {
  assert.equal(isSafeLogoDataUrl('data:image/png;base64,AAAA'), true);
  assert.equal(isSafeLogoDataUrl('data:image/svg+xml;base64,AAAA'), false);
  assert.equal(isSafeLogoDataUrl('javascript:alert(1)'), false);
  assert.equal(isSafeLogoDataUrl('data:image/png;base64,AA"onerror="x'), false);
});

test('settings defaults: tax year, statement date, IRS wording', () => {
  assert.equal(defaultTaxYear(new Date(2026, 11, 20)), 2026);
  assert.equal(defaultTaxYear(new Date(2027, 0, 15)), 2026);
  const s = defaultSettings(new Date(2026, 11, 20));
  assert.equal(s.taxYear, 2026);
  assert.equal(s.statementDate, '2026-12-20');
  assert.equal(s.irsWording, 'religious');
  assert.match(s.message, /\{org_name\}/);
});

test('format helpers', () => {
  assert.equal(formatMoney(123450), '$1,234.50');
  assert.equal(formatMoney(-2500), '-$25.00');
  assert.equal(plainMoney(123450), '1234.50');
  assert.equal(plainMoney(-5), '-0.05');
  assert.equal(formatDateLong('2026-01-05'), 'January 5, 2026');
  assert.equal(cityLine('Sampleton', 'OH', '00101'), 'Sampleton, OH 00101');
  assert.equal(cityLine('', 'OH', ''), 'OH');
  assert.equal(todayISO(new Date(2026, 0, 2, 23, 30)), '2026-01-02');
});
