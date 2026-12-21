import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readXlsx, isDateFormatCode, columnIndex, unescapeXml, parseSheet } from '../../js/xlsx.js';

const fixture = (name) => new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));

test('xlsx: workbook saved by a spreadsheet program (inline strings, date format, second sheet ignored)', async () => {
  const book = await readXlsx(fixture('excel-gifts.xlsx'));
  assert.equal(book.error, undefined);
  assert.equal(book.sheetName, 'Gifts 2026');
  assert.equal(book.sheetCount, 2);
  assert.deepEqual(book.rows[0], ['Donor Name', 'Date', 'Amount', 'Fund', 'Email']);
  assert.deepEqual(book.rows[1], ['Ruth & Tom Okafor', '2026-01-04', '25.1', 'General', 'ruth@example.org']);
  assert.deepEqual(book.rows[2].slice(0, 4), ['José Álvarez', '2026-03-15', '100', 'Building Fund']);
  assert.equal(book.rows.length, 5, 'blank row skipped');
  assert.deepEqual(book.lines, [1, 2, 3, 5, 6], 'line numbers are Excel row numbers');
  assert.equal(book.rows[4][0], '=Not A Formula Name');
});

test('xlsx: shared strings, rich text, phonetic hints, deflate, currency and errors', async () => {
  const book = await readXlsx(fixture('excel-shared-strings.xlsx'));
  assert.equal(book.error, undefined);
  assert.equal(book.sheetCount, 1);
  assert.deepEqual(book.rows[1], ['Smith, Anne', '2026-01-05', '1234.5']);
  assert.deepEqual(book.rows[2], ['Lee "Bud" Park', '2026-12-31', '0.3', '', 'TRUE']);
});

test('xlsx: stored entries, x: prefixes, hidden first sheet, absolute targets, 1904 dates, t="d"', async () => {
  const book = await readXlsx(fixture('excel-handmade.xlsx'));
  assert.equal(book.error, undefined);
  assert.equal(book.sheetName, 'Giving');
  assert.deepEqual(book.rows, [
    ['Name', 'Gift date', 'Amount'],
    ["Mary O'Neil", '2026-02-01', '75.25'],
    ['Sam Lee', '2026-02-08', '10'],
  ]);
  assert.deepEqual(book.lines, [1, 3, 4]);
});

test('xlsx: limits and damaged files', async () => {
  const big = await readXlsx(fixture('excel-gifts.xlsx'), { maxRows: 2 });
  assert.equal(big.error.kind, 'rows');
  const wide = await readXlsx(fixture('excel-gifts.xlsx'), { maxColumns: 3 });
  assert.equal(wide.error.kind, 'columns');
  const tiny = await readXlsx(fixture('excel-gifts.xlsx'), { maxUnzippedBytes: 500 });
  assert.equal(tiny.error.kind, 'toobig');
  const broken = await readXlsx(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]));
  assert.equal(broken.error.kind, 'corrupt');
  const bytes = fixture('excel-shared-strings.xlsx');
  const cut = await readXlsx(bytes.slice(0, Math.floor(bytes.length / 2)));
  assert.equal(cut.error.kind, 'corrupt');
});

test('xlsx helpers', () => {
  assert.equal(columnIndex('A1'), 0);
  assert.equal(columnIndex('Z9'), 25);
  assert.equal(columnIndex('AB12'), 27);
  assert.equal(unescapeXml('a &amp; b &#233; &#x41; _x000D_'), 'a & b é A \r');
  assert.ok(isDateFormatCode('mm/dd/yyyy'));
  assert.ok(isDateFormatCode('d\\-mmm\\-yy'));
  assert.ok(!isDateFormatCode('"$"#,##0.00'));
  assert.ok(!isDateFormatCode('[$-409]#,##0.00;[Red]-#,##0.00'));
  assert.ok(!isDateFormatCode('_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)'));
  const { rows } = parseSheet('<sheetData><row><c><v>5</v></c><c t="inlineStr"><is><t>x</t></is></c></row></sheetData>');
  assert.deepEqual(rows, [['5', 'x']], 'rows and cells without r attributes');
});
