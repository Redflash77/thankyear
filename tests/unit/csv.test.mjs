import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, detectDelimiter, toCSV, csvCell } from '../../js/csv.js';

test('parses a simple CSV with header', () => {
  const { rows, delimiter } = parseCSV('Name,Amount\nAnn,10\nBob,20\n');
  assert.equal(delimiter, ',');
  assert.deepEqual(rows, [['Name', 'Amount'], ['Ann', '10'], ['Bob', '20']]);
});

test('handles quoted fields with commas, escaped quotes and embedded newlines', () => {
  const text = 'Name,Address,Note\r\n"Smith, John","12 Oak St\r\nApt 4","He said ""thanks"""\r\nAnn,"1 Elm",plain\r\n';
  const { rows, lines } = parseCSV(text);
  assert.deepEqual(rows[1], ['Smith, John', '12 Oak St\r\nApt 4', 'He said "thanks"']);
  assert.deepEqual(rows[2], ['Ann', '1 Elm', 'plain']);
  assert.deepEqual(lines, [1, 2, 4], 'line numbers account for the newline inside quotes');
});

test('strips a UTF-8 byte order mark', () => {
  const { rows } = parseCSV('\ufeffDonor,Amount\nAnn,5');
  assert.equal(rows[0][0], 'Donor');
});

test('detects semicolon delimiters (European exports)', () => {
  const text = 'Name;Date;Amount\nAnn;01/05/2026;12,50\nBob;02/05/2026;1.234,00\n';
  assert.equal(detectDelimiter(text), ';');
  const { rows } = parseCSV(text);
  assert.deepEqual(rows[1], ['Ann', '01/05/2026', '12,50']);
});

test('detects tab delimiters (pasted from a spreadsheet)', () => {
  const { rows, delimiter } = parseCSV('Name\tAmount\nAnn, Jr.\t$1,000.00\n');
  assert.equal(delimiter, '\t');
  assert.deepEqual(rows[1], ['Ann, Jr.', '$1,000.00']);
});

test('ignores blank lines, CR-only line endings and a missing final newline', () => {
  const { rows } = parseCSV('A,B\r\r1,2\r\n\n,\n3,4');
  assert.deepEqual(rows, [['A', 'B'], ['1', '2'], ['3', '4']]);
});

test('keeps empty fields and trailing empty columns', () => {
  const { rows } = parseCSV('A,B,C\n1,,\n');
  assert.deepEqual(rows[1], ['1', '', '']);
});

test('unterminated quote does not throw and keeps the rest of the text', () => {
  const { rows } = parseCSV('A,B\n1,"oops\n2,3');
  assert.equal(rows.length, 2);
  assert.equal(rows[1][1], 'oops\n2,3');
});

test('toCSV quotes when needed, adds BOM and neutralizes formula injection', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('+1'), "'+1");
  assert.equal(csvCell('-25.00'), '-25.00', 'negative numbers stay numbers');
  assert.equal(csvCell('-$25.00'), '-$25.00');
  assert.equal(csvCell(12), '12');
  const out = toCSV([['a', 'b'], ['1', 'x\ny']]);
  assert.ok(out.startsWith('\ufeff'));
  assert.equal(out, '\ufeffa,b\r\n1,"x\ny"\r\n');
});

test('round trip: toCSV output parses back to the same rows', () => {
  const rows = [['Name', 'Note'], ['O\'Brien, Pat', 'line1\nline2'], ['Ann', 'has "quotes"']];
  const back = parseCSV(toCSV(rows)).rows;
  assert.deepEqual(back, rows);
});
