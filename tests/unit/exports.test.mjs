import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV } from '../../js/csv.js';
import { autoDetect } from '../../js/mapping.js';
import { processRows } from '../../js/donors.js';
import { buildSummaryCSV, buildMailMergeCSV } from '../../js/exports.js';
import { SAMPLE_CSV } from '../../js/sample-data.js';

const { rows, lines } = parseCSV(SAMPLE_CSV);
const { donors } = processRows(rows.slice(1), autoDetect(rows[0]), { taxYear: 2026, lines: lines.slice(1) });

test('summary CSV: header, one row per donor, plain numbers', () => {
  const out = parseCSV(buildSummaryCSV(donors)).rows;
  assert.deepEqual(out[0], ['Donor', 'Email', 'Address', 'Gift count', 'Total', 'Deductible total', 'Single gift of $250 or more']);
  assert.equal(out.length, 15);
  const cedar = out.find((r) => r[0] === 'Cedar Valley Hardware LLC');
  assert.deepEqual(cedar.slice(3), ['2', '750.00', '630.00', 'Yes']);
  const park = out.find((r) => r[0] === 'Evelyn Park');
  assert.equal(park[2], '318 Maple Avenue, Apt 4, Sampleton, OH 00102');
});

test('mail-merge CSV: first name, address lines, totals and a gift list', () => {
  const out = parseCSV(buildMailMergeCSV(donors, { taxYear: 2026 })).rows;
  assert.equal(out[0][1], 'first_name');
  assert.equal(out[0].at(-1), 'gift_list');
  const header = out[0];
  const rowFor = (name) => Object.fromEntries(header.map((h, i) => [h, out.find((r) => r[2] === name)[i]]));
  const m = rowFor('Margaret Ellison');
  assert.equal(m.first_name, 'Margaret');
  assert.equal(m.total, '$750.00');
  assert.equal(m.tax_year, '2026');
  assert.equal(m.has_250_gift, 'yes');
  assert.equal(m.gift_list.split('\n').length, 5);
  assert.match(m.gift_list, /^01\/04\/2026 - General Fund - \$100\.00/);
  const c = rowFor('Cedar Valley Hardware LLC');
  assert.equal(c.first_name, 'Friend');
  assert.match(c.gift_list, /goods\/services \$120\.00, deductible \$380\.00/);
});

test('exports neutralize spreadsheet formulas in donor data', () => {
  const csv = 'Name,Date,Amount\n=HYPERLINK("http://x"),1/1/2026,10\n';
  const p = parseCSV(csv);
  const d = processRows(p.rows.slice(1), autoDetect(p.rows[0]), { taxYear: 2026 }).donors;
  const text = buildSummaryCSV(d);
  assert.ok(text.includes(`"'=HYPERLINK(""http://x"")"`));
});
