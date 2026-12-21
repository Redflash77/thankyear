import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, parseDate, excelSerialToISO, toCents, normalizeEIN } from '../../js/parse.js';

test('parseAmount: common US formats', () => {
  assert.equal(parseAmount('$1,234.50'), 1234.5);
  assert.equal(parseAmount('1234.5'), 1234.5);
  assert.equal(parseAmount('1,234'), 1234);
  assert.equal(parseAmount('1,234,567.89'), 1234567.89);
  assert.equal(parseAmount('25'), 25);
  assert.equal(parseAmount('.50'), 0.5);
  assert.equal(parseAmount(' $ 100.00 '), 100);
  assert.equal(parseAmount('USD 50'), 50);
  assert.equal(parseAmount('0'), 0);
  assert.equal(parseAmount(42), 42);
});

test('parseAmount: negatives', () => {
  assert.equal(parseAmount('(25.00)'), -25);
  assert.equal(parseAmount('-25'), -25);
  assert.equal(parseAmount('-$25.00'), -25);
  assert.equal(parseAmount('$-25.00'), -25);
  assert.equal(parseAmount('25.00-'), -25);
  assert.equal(parseAmount('($1,000.00)'), -1000);
});

test('parseAmount: other currency symbols and decimal commas', () => {
  assert.equal(parseAmount('€12,50'), 12.5);
  assert.equal(parseAmount('£1,000.00'), 1000);
  assert.equal(parseAmount('1.234,50 €'), 1234.5);
  assert.equal(parseAmount('12,5'), 12.5);
});

test('parseAmount: garbage returns null', () => {
  for (const bad of ['', '   ', 'abc', 'N/A', '$', '12abc', '1.2.3', '--5', '1,23,4', '12..5', null, undefined, NaN, Infinity, '()']) {
    assert.equal(parseAmount(bad), null, `expected null for ${JSON.stringify(bad)}`);
  }
});

test('toCents avoids floating point drift', () => {
  assert.equal(toCents(0.1 + 0.2), 30);
  assert.equal(toCents(1234.5), 123450);
  assert.equal(toCents(null), null);
});

test('parseDate: ISO and year-first', () => {
  assert.equal(parseDate('2026-01-05'), '2026-01-05');
  assert.equal(parseDate('2026-1-5'), '2026-01-05');
  assert.equal(parseDate('2026/01/05'), '2026-01-05');
  assert.equal(parseDate('2026-01-05T10:30:00Z'), '2026-01-05');
  assert.equal(parseDate('2026-01-05 10:30'), '2026-01-05');
});

test('parseDate: US month/day/year', () => {
  assert.equal(parseDate('01/05/2026'), '2026-01-05');
  assert.equal(parseDate('1/5/2026'), '2026-01-05');
  assert.equal(parseDate('1/5/26'), '2026-01-05');
  assert.equal(parseDate('12/31/99'), '1999-12-31');
  assert.equal(parseDate('1-5-2026'), '2026-01-05');
  assert.equal(parseDate('1/5/2026 9:15 AM'), '2026-01-05');
});

test('parseDate: month names', () => {
  assert.equal(parseDate('Jan 5, 2026'), '2026-01-05');
  assert.equal(parseDate('January 5 2026'), '2026-01-05');
  assert.equal(parseDate('Sept. 30, 2026'), '2026-09-30');
  assert.equal(parseDate('December 1st, 2026'), '2026-12-01');
  assert.equal(parseDate('5 Jan 2026'), '2026-01-05');
  assert.equal(parseDate('05-Jan-2026'), '2026-01-05');
  assert.equal(parseDate('5-Jan-26'), '2026-01-05');
});

test('parseDate: Excel serial numbers', () => {
  assert.equal(parseDate('46027'), '2026-01-05');
  assert.equal(parseDate(46027), '2026-01-05');
  assert.equal(parseDate('46027.75'), '2026-01-05');
  assert.equal(excelSerialToISO(45658), '2025-01-01');
  assert.equal(excelSerialToISO(46387), '2026-12-31');
});

test('parseDate: invalid dates and garbage return null', () => {
  for (const bad of ['', 'abc', '13/01/2026', '02/30/2026', '2026-02-29', '2026-13-01', '00/10/2026', 'Foo 5, 2026', '2026', '123', '99999999', '5/5', null, undefined]) {
    assert.equal(parseDate(bad), null, `expected null for ${JSON.stringify(bad)}`);
  }
  assert.equal(parseDate('2028-02-29'), '2028-02-29', 'leap day in a leap year is valid');
});

test('normalizeEIN validates NN-NNNNNNN', () => {
  assert.equal(normalizeEIN('12-3456789'), '12-3456789');
  assert.equal(normalizeEIN('123456789'), '12-3456789');
  assert.equal(normalizeEIN(''), '');
  assert.equal(normalizeEIN('12-345678'), null);
  assert.equal(normalizeEIN('AB-CDEFGHI'), null);
});
