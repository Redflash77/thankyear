// Real-world export shapes (tests/fixtures/*.csv), run through the same steps app.js uses:
// parse, find the header row, auto-map columns, detect grouped reports, then build donors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCSV, csvCell } from '../../js/csv.js';
import { autoDetect, detectHeaderRow, mappingProblems, findGroupedNameColumn } from '../../js/mapping.js';
import { processRows, isTotalLabel } from '../../js/donors.js';
import { parseAmount, parseDate, detectDecimalComma, currencyOfAmount, normalizeCurrency } from '../../js/parse.js';
import { readLicense } from '../../js/license.js';

const fixture = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

function importFile(text, opts = {}) {
  const parsed = parseCSV(text);
  const hi = detectHeaderRow(parsed.rows);
  const headerRow = parsed.rows[hi];
  const width = Math.max(...parsed.rows.slice(hi, hi + 50).map((r) => r.length));
  const headers = Array.from({ length: width }, (_, i) => String(headerRow[i] ?? '').trim() || `Column ${i}`);
  const mapping = autoDetect(headers);
  const dataRows = parsed.rows.slice(hi + 1);
  const grouped = findGroupedNameColumn(headerRow, dataRows, mapping);
  if (grouped >= 0) mapping.name = grouped;
  const problems = mappingProblems(mapping, { noDates: !!opts.noDates });
  const result = processRows(dataRows, mapping, { taxYear: 2026, lines: parsed.lines.slice(hi + 1), fillDown: grouped >= 0, ...opts });
  const totals = Object.fromEntries(result.donors.map((d) => [d.name, d.totalCents]));
  return { parsed, headers, mapping, grouped, problems, result, totals, col: (k) => headers[mapping[k]] };
}

test('QuickBooks "Sales by Customer Detail": title rows, grouped names, subtotal rows, commas in amounts', () => {
  const r = importFile(fixture('quickbooks-sales-by-customer-detail.csv'));
  assert.equal(r.parsed.lines[detectHeaderRow(r.parsed.rows)], 5, 'header found below the title block');
  assert.equal(r.grouped, 0, 'the unlabeled first column holds donor names');
  assert.deepEqual(r.problems, []);
  assert.equal(r.col('amount'), 'Amount', 'not Balance or Sales Price');
  assert.equal(r.mapping.checkNumber, -1, 'QuickBooks "Num" is a receipt number, not a check number');
  assert.deepEqual(r.totals, { 'Allen Smith': 135000, 'Garcia, Maria': 32550, 'Total Wine & More': 50000, "Brian O'Neil": 7500 });
  assert.equal(r.result.summary.grandTotalCents, 225050, 'subtotal and grand total rows are not double-counted');
  assert.equal(r.result.warnings.skippedTotals, 5);
  assert.equal(r.result.donors.find((d) => d.name === 'Allen Smith').gifts[1].fund, 'Missions', '"Donations:Missions" prints as "Missions"');
});

test('total-row detection does not swallow a donor named "Total ..."', () => {
  assert.equal(isTotalLabel('TOTAL'), true);
  assert.equal(isTotalLabel('Grand Total:'), true);
  assert.equal(isTotalLabel('Totals 2026'), true);
  assert.equal(isTotalLabel('Total for Smith, John'), true);
  assert.equal(isTotalLabel('Total Smith, John', 'Smith, John'), true, 'QuickBooks Desktop style, matches the heading');
  assert.equal(isTotalLabel('Total Wine & More'), false);
  assert.equal(isTotalLabel('Totally Fresh Bakery'), false);
});

test('Google Sheets export with First Name / Last Name columns', () => {
  const r = importFile(fixture('google-sheets-first-last.csv'));
  assert.equal(r.col('firstName'), 'First Name');
  assert.equal(r.col('lastName'), 'Last Name');
  assert.deepEqual(r.totals, { 'John & Mary Whitaker': 20000, 'Esther Nakamura': 34500, 'Samuel Ortiz': 2000 });
  assert.equal(r.result.donors.find((d) => d.lastName === 'Whitaker').firstName, 'John & Mary');
});

test('PayPal activity download: pending/denied rows, other currencies and transfers are not counted; refunds net out', () => {
  const r = importFile(fixture('paypal-activity.csv'));
  assert.equal(r.col('amount'), 'Gross');
  assert.equal(r.col('status'), 'Status');
  assert.equal(r.col('currency'), 'Currency');
  assert.equal(r.mapping.checkNumber, -1, '"Reference Txn ID" is not a check number');
  assert.deepEqual(r.totals, { 'Dana Fox': 125000, 'Lee Chen': 7500 });
  const w = r.result.warnings;
  assert.deepEqual(w.statusCounts, { Pending: 1, Denied: 1 });
  assert.deepEqual(w.currencyCounts, { EUR: 1 });
  assert.deepEqual(w.negative, [4], 'the refund is reported');
  assert.deepEqual(w.noName, [6, 7, 10], 'currency conversions and the bank withdrawal have no name and are reported, not counted');
  assert.equal(w.headingRows, 0, 'so the app does not offer to fill names down');
  assert.equal(r.result.donors.find((d) => d.name === 'Dana Fox').hasNegative, true);
});

test('Planning Center-style export: Person / Person ID / Received / Payment Status', () => {
  const r = importFile(fixture('planning-center-giving.csv'));
  assert.equal(r.col('name'), 'Person');
  assert.equal(r.col('donorId'), 'Person ID', 'not "Donation ID", which is per gift');
  assert.equal(r.col('date'), 'Received');
  assert.equal(r.col('amount'), 'Amount', 'not Net Amount');
  assert.deepEqual(r.totals, { 'Ruth Ann Baker': 8000, 'Tom Ellis': 100000, 'Ada Kim': 30000 });
  assert.deepEqual(r.result.warnings.statusCounts, { Failed: 1 });
  assert.equal(r.result.warnings.outsideYear, 1);
});

test('Tithe.ly-style export: Giving Type is the fund; a Refunded gift is left out', () => {
  const r = importFile(fixture('tithely-giving.csv'));
  assert.equal(r.col('fund'), 'Giving Type');
  assert.deepEqual(r.totals, { 'Kelly Wright': 15000, 'Marcus Hale': 26000 });
  assert.deepEqual(r.result.warnings.statusCounts, { Refunded: 1 });
});

test('semicolon-delimited European file: dd.mm.yyyy dates and 1.000,00 amounts', () => {
  const r = importFile(fixture('european-semicolon.csv'));
  assert.equal(r.parsed.delimiter, ';');
  assert.equal(r.result.decimalComma, true);
  assert.deepEqual(r.totals, { 'Anna Schmidt': 125050, 'Pierre Dubois': 107500 }, '"1.000" is one thousand here, not one');
  assert.equal(r.result.warnings.badDate.length, 0);
});

test('Windows line endings and a UTF-8 BOM, with accented names', () => {
  const r = importFile(fixture('windows-crlf-bom.csv'));
  assert.equal(r.headers[0], 'Donor Name', 'BOM stripped from the first header');
  assert.deepEqual(r.totals, { 'José Peña': 150000, "Zoë O'Brien": 10000 });
  assert.equal(r.result.donors.find((d) => d.name === "Zoë O'Brien").zip, '06355', 'leading zero kept');
});

test('names and amounts but no dates: blocked until the user confirms, then counted in the tax year', () => {
  const blocked = importFile(fixture('names-amounts-no-dates.csv'));
  assert.equal(blocked.problems.length, 1);
  assert.match(blocked.problems[0], /no gift dates/);
  const r = importFile(fixture('names-amounts-no-dates.csv'), { noDates: true });
  assert.deepEqual(r.problems, []);
  assert.equal(r.result.noDates, true);
  assert.deepEqual(r.totals, { 'Martha Lee': 120000, 'Victor Okafor': 250000, 'Grace Chapel Youth Group': 8550 });
  assert.deepEqual(r.result.yearCounts, { 2026: 3 });
  assert.equal(r.result.donors[0].hasDates, false);
});

test('duplicate donors whose names differ in case, spacing and order are merged when the address matches', () => {
  const r = importFile(fixture('duplicate-donors.csv'));
  assert.deepEqual(r.totals, { 'John Smith': 40000, 'Mary Jones': 10000 });
  assert.equal(r.result.donors.find((d) => d.name === 'John Smith').giftCount, 4);
});

test('possible duplicates without a matching address are flagged, not merged', () => {
  const r = importFile('Name,Address,Date,Amount\nJohn Smith,12 Oak St,1/5/2026,100\n"Smith, John",,2/5/2026,50\nAnn Lee,1 A St,1/1/2026,5\nAnn Lee,9 B St,1/1/2026,5\n');
  assert.equal(r.result.donors.length, 4);
  assert.deepEqual(r.result.possibleDuplicates, [['Smith, John', 'John Smith']], 'two Ann Lees at different addresses are expected');
});

test('amount parsing: decimal comma mode, currency detection, dotted dates', () => {
  assert.equal(parseAmount('1.000', { decimalComma: true }), 1000);
  assert.equal(parseAmount('1.234,50', { decimalComma: true }), 1234.5);
  assert.equal(parseAmount('1,234', { decimalComma: true }), null, 'ambiguous: reported, not guessed');
  assert.equal(parseAmount('1.000'), 1, 'US files keep the decimal point');
  assert.equal(parseAmount('9'.repeat(40)), null);
  assert.equal(detectDecimalComma(['1.000,00', '250,50', '75']), true);
  assert.equal(detectDecimalComma(['1,200.00', '50.00', '100']), false);
  assert.equal(currencyOfAmount('€50'), 'EUR');
  assert.equal(currencyOfAmount('C$50'), 'CAD');
  assert.equal(currencyOfAmount('$50'), 'USD');
  assert.equal(currencyOfAmount('50'), null);
  assert.equal(normalizeCurrency('usd'), 'USD');
  assert.equal(normalizeCurrency(' eur '), 'EUR');
  assert.equal(parseDate('31.12.2026'), '2026-12-31');
  assert.equal(parseDate('31.02.2026'), null);
  assert.equal(parseDate('1'.repeat(1000)), null);
});

test('a $ sign written in the amount column still counts as US dollars; a € sign does not', () => {
  const r = importFile('Name,Date,Amount\nA,1/1/2026,$10.00\nA,1/2/2026,€20.00\nB,1/3/2026,USD 5\n');
  assert.deepEqual(r.totals, { A: 1000, B: 500 });
  assert.deepEqual(r.result.warnings.currencyCounts, { EUR: 1 });
});

test('goods/services value without a description is reported (the IRS requires a description)', () => {
  const r = importFile('Name,Date,Amount,Goods/Services Value\nCo LLC,9/26/2026,500,120\n');
  assert.deepEqual(r.result.warnings.goodsNoDescription, [2]);
});

test('hostile headers and names: no prototype pollution, nothing special about __proto__', () => {
  const csv = '__proto__,constructor,Name,Date,Amount,toString\n{"x":1},1,__proto__,1/1/2026,10,a\nx,2,constructor,1/2/2026,20,b\ny,3,hasOwnProperty,1/3/2026,30,c\n';
  const r = importFile(csv);
  assert.equal(({}).x, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.deepEqual(Object.keys(r.totals).sort(), ['__proto__', 'constructor', 'hasOwnProperty'].sort());
  assert.equal(r.result.summary.grandTotalCents, 6000);
  for (const v of Object.values(r.mapping)) assert.equal(typeof v, 'number');
});

test('parser limits stop early with a reason instead of building huge structures', () => {
  assert.deepEqual(parseCSV('a,b\n1,2\n3,4\n5,6', { maxRows: 2 }).error, { kind: 'rows', line: 3 });
  assert.deepEqual(parseCSV('a' + ','.repeat(500) + '\n1', { maxColumns: 200 }).error, { kind: 'columns', line: 1 });
  assert.deepEqual(parseCSV('Name,Amount\n"' + 'x'.repeat(20000) + ',5\n', { maxCellLength: 10000 }).error, { kind: 'cell', line: 2 });
  assert.equal(parseCSV('a,b\n1,2', { maxRows: 5, maxColumns: 5, maxCellLength: 5 }).error, undefined);
});

test('CSV export neutralizes formulas, including after a tab or carriage return', () => {
  for (const v of ['=HYPERLINK("http://x","y")', '+1+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1']) assert.ok(csvCell(v).replace(/^"/, '').startsWith("'"), v);
  assert.equal(csvCell('-$25.00'), '-$25.00');
  assert.equal(csvCell('1,234.50'), '"1,234.50"');
});

test('a tampered stored license cannot inject a provider name or extra fields', () => {
  const store = new Map([['thankyear.license', JSON.stringify({ unlocked: true, code: 'cs_test_abc12345', provider: '__proto__', extra: '<img>' })]]);
  const s = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const lic = readLicense(s);
  assert.equal(lic.provider, 'stripe');
  assert.equal(lic.extra, undefined);
  store.set('thankyear.license', JSON.stringify({ unlocked: true, code: 'X'.repeat(100000) }));
  assert.equal(readLicense(s), null);
  store.set('thankyear.license', '"just a string"');
  assert.equal(readLicense(s), null);
});
