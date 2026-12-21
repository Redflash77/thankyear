import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV } from '../../js/csv.js';
import { autoDetect } from '../../js/mapping.js';
import { processRows, deriveFirstName, deductible, groupDonors, LARGE_GIFT_CENTS } from '../../js/donors.js';
import { SAMPLE_CSV } from '../../js/sample-data.js';

function run(csv, opts = {}) {
  const { rows, lines } = parseCSV(csv);
  const mapping = autoDetect(rows[0]);
  return processRows(rows.slice(1), mapping, { taxYear: 2026, lines: lines.slice(1), ...opts });
}

test('sample data: 14 donors, 41 gifts in 2026, $10,200.00, 8 donors with a $250+ gift', () => {
  const r = run(SAMPLE_CSV);
  assert.equal(r.summary.donorCount, 14);
  assert.equal(r.summary.giftCount, 41);
  assert.equal(r.summary.grandTotalCents, 1020000);
  assert.equal(r.summary.largeGiftDonorCount, 8);
  assert.equal(r.summary.deductibleTotalCents, 1020000 - 12000);
  assert.equal(r.warnings.outsideYear, 2);
  assert.deepEqual(r.yearCounts, { 2025: 2, 2026: 41 });
});

test('groups by donor ID when mapped', () => {
  const csv = 'Donor ID,Name,Date,Amount\n7,Ann Lee,1/1/2026,10\n7,Ann M. Lee,2/1/2026,15\n8,Ann Lee,3/1/2026,5\n';
  const r = run(csv);
  assert.equal(r.donors.length, 2);
  const d7 = r.donors.find((d) => d.id === '7');
  assert.equal(d7.totalCents, 2500);
  assert.equal(d7.giftCount, 2);
  assert.equal(d7.name, 'Ann Lee', 'name comes from the earliest gift');
});

test('without an ID, groups by normalized name + street', () => {
  const csv = [
    'Name,Address,Date,Amount',
    'John Smith,12 Oak Street,1/1/2026,10',
    'JOHN  SMITH,12 Oak St.,2/1/2026,20', // same person, different spelling of the street
    'John Smith,99 Pine Road,3/1/2026,40', // a different John Smith
  ].join('\n');
  const r = run(csv);
  assert.equal(r.donors.length, 2);
  const totals = r.donors.map((d) => d.totalCents).sort((a, b) => a - b);
  assert.deepEqual(totals, [3000, 4000]);
});

test('rows missing a street join the only donor with that name', () => {
  const csv = 'Name,Address,Date,Amount\nMary Jones,5 Elm St,1/1/2026,10\nMary Jones,,6/1/2026,20\n';
  const r = run(csv);
  assert.equal(r.donors.length, 1);
  assert.equal(r.donors[0].totalCents, 3000);
  assert.equal(r.donors[0].address1, '5 Elm St');
});

test('totals, gift count, largest gift and the $250 flag', () => {
  const csv = 'Name,Date,Amount\nA,1/1/2026,100\nA,2/1/2026,249.99\nB,1/1/2026,250\nC,1/1/2026,200\nC,2/1/2026,200\n';
  const r = run(csv);
  const by = Object.fromEntries(r.donors.map((d) => [d.name, d]));
  assert.equal(by.A.totalCents, 34999);
  assert.equal(by.A.largestCents, 24999);
  assert.equal(by.A.hasLargeGift, false, '$249.99 is under the threshold');
  assert.equal(by.B.hasLargeGift, true, 'exactly $250 is flagged');
  assert.equal(by.C.hasLargeGift, false, 'a $400 total made of $200 gifts is not a single $250 gift');
  assert.equal(r.summary.largeGiftDonorCount, 1);
  assert.equal(LARGE_GIFT_CENTS, 25000);
});

test('tax-year filtering excludes and counts other years', () => {
  const csv = 'Name,Date,Amount\nA,12/31/2025,10\nA,1/1/2026,20\nA,12/31/2026,30\nA,1/1/2027,40\n';
  const r = run(csv);
  assert.equal(r.gifts.length, 2);
  assert.equal(r.donors[0].totalCents, 5000);
  assert.equal(r.warnings.outsideYear, 2);
  assert.deepEqual(r.yearCounts, { 2025: 1, 2026: 2, 2027: 1 });
  const r2025 = run(csv, { taxYear: 2025 });
  assert.equal(r2025.summary.grandTotalCents, 1000);
});

test('quid pro quo: deductible = amount minus goods/services value', () => {
  assert.equal(deductible(50000, 12000), 38000);
  assert.equal(deductible(5000, 8000), 0, 'never negative when the benefit exceeds the gift');
  assert.equal(deductible(-2500, 0), -2500, 'refunds pass through');
  assert.equal(deductible(null, 100), null);
  const csv = 'Name,Date,Amount,Description,Goods/Services Value\nCo LLC,9/26/2026,500,Gala dinner for two,120\nCo LLC,3/1/2026,250,,\n';
  const d = run(csv).donors[0];
  assert.equal(d.hasQuidProQuo, true);
  assert.equal(d.totalCents, 75000);
  assert.equal(d.goodsCents, 12000);
  assert.equal(d.deductibleCents, 63000);
});

test('non-cash gifts (description, no amount) are kept without a value', () => {
  const csv = 'Name,Date,Amount,Description\nRuth,6/7/2026,,Upright piano\nRuth,7/1/2026,60,\n';
  const d = run(csv).donors[0];
  assert.equal(d.giftCount, 2);
  assert.equal(d.nonCashCount, 1);
  assert.equal(d.totalCents, 6000);
  assert.equal(d.gifts[0].amountCents, null);
  assert.equal(d.gifts[0].nonCash, true);
});

test('warnings: unreadable amounts and dates, missing names, with line numbers', () => {
  const csv = 'Name,Date,Amount\nA,1/1/2026,abc\nB,someday,10\n,1/2/2026,10\nC,,10\nD,1/3/2026,\nE,1/4/2026,5\n';
  const r = run(csv);
  assert.deepEqual(r.warnings.badAmount, [2]);
  assert.deepEqual(r.warnings.badDate, [3]);
  assert.deepEqual(r.warnings.noName, [4]);
  assert.deepEqual(r.warnings.missingDate, [5]);
  assert.deepEqual(r.warnings.missingAmount, [6]);
  assert.equal(r.donors.length, 1);
});

test('negative amounts (refunds) reduce the total', () => {
  const r = run('Name,Date,Amount\nA,1/1/2026,100\nA,1/2/2026,(25.00)\n');
  assert.equal(r.donors[0].totalCents, 7500);
});

test('fill-down for grouped reports, and total rows are skipped', () => {
  const csv = [
    'Name,Date,Amount',
    '"Smith, John",,',
    ',1/5/2026,50',
    ',2/5/2026,75',
    'Total for Smith; John,,125',
    'Ann Lee,,',
    ',3/1/2026,20',
    'TOTAL,,145',
  ].join('\n');
  const off = run(csv);
  assert.equal(off.donors.length, 0);
  assert.equal(off.warnings.noName.length, 3);
  const on = run(csv, { fillDown: true });
  assert.equal(on.donors.length, 2);
  const smith = on.donors.find((d) => d.name === 'Smith, John');
  assert.equal(smith.totalCents, 12500);
  assert.equal(smith.firstName, 'John');
  assert.equal(on.warnings.skippedTotals, 2);
});

test('deriveFirstName handles common name shapes', () => {
  assert.equal(deriveFirstName('John Smith'), 'John');
  assert.equal(deriveFirstName('Smith, John'), 'John');
  assert.equal(deriveFirstName('Dr. Jane Doe'), 'Jane');
  assert.equal(deriveFirstName('John & Mary Smith'), 'John & Mary');
  assert.equal(deriveFirstName('John and Mary'), 'John and Mary');
  assert.equal(deriveFirstName('Mr. and Mrs. John Smith'), 'John');
  assert.equal(deriveFirstName('Cedar Valley Hardware LLC'), '');
  assert.equal(deriveFirstName('The Johnson Family Foundation'), '');
  assert.equal(deriveFirstName(''), '');
});

test('donors sort by last name', () => {
  const gifts = [
    { line: 2, name: 'Zed Adams', date: '2026-01-01', amountCents: 100, goodsCents: 0, deductibleCents: 100 },
    { line: 3, name: 'Amy Young', date: '2026-01-01', amountCents: 100, goodsCents: 0, deductibleCents: 100 },
  ];
  assert.deepEqual(groupDonors(gifts).map((d) => d.name), ['Zed Adams', 'Amy Young']);
});
