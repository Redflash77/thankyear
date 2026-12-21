import test from 'node:test';
import assert from 'node:assert/strict';
import { autoDetect, detectHeaderRow, mappingProblems, normalizeHeader, emptyMapping } from '../../js/mapping.js';

const named = (headers) => {
  const m = autoDetect(headers);
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v >= 0).map(([k, v]) => [k, headers[v]]));
};

test('normalizeHeader', () => {
  assert.equal(normalizeHeader('Check #'), 'check number');
  assert.equal(normalizeHeader('Check No.'), 'check number');
  assert.equal(normalizeHeader('Goods/Services Value'), 'goods services value');
  assert.equal(normalizeHeader('  E-mail  '), 'e mail');
});

test('detects a typical church giving export', () => {
  const m = named(['Donor', 'Date', 'Amount', 'Fund', 'Check #', 'Method', 'Email', 'Address', 'City', 'State', 'Zip']);
  assert.deepEqual(m, {
    name: 'Donor', date: 'Date', amount: 'Amount', fund: 'Fund', checkNumber: 'Check #', method: 'Method',
    email: 'Email', address1: 'Address', city: 'City', state: 'State', zip: 'Zip',
  });
});

test('detects first/last name and synonyms', () => {
  const m = named(['First Name', 'Last Name', 'Gift', 'Received', 'Designation', 'Payment Type', 'Street', 'Postal Code', 'Envelope #', 'Description', 'Goods/Services Value', 'Memo']);
  assert.equal(m.firstName, 'First Name');
  assert.equal(m.lastName, 'Last Name');
  assert.equal(m.name, undefined, 'First Name must not be taken as the full name');
  assert.equal(m.amount, 'Gift');
  assert.equal(m.date, 'Received');
  assert.equal(m.fund, 'Designation');
  assert.equal(m.method, 'Payment Type');
  assert.equal(m.address1, 'Street');
  assert.equal(m.zip, 'Postal Code');
  assert.equal(m.donorId, 'Envelope #');
  assert.equal(m.description, 'Description');
  assert.equal(m.goodsValue, 'Goods/Services Value');
  assert.equal(m.memo, 'Memo');
});

test('other synonyms: Giver, Member, Contributor, Total, Category, Donor ID', () => {
  assert.equal(named(['Giver', 'Total', 'Date']).name, 'Giver');
  assert.equal(named(['Giver', 'Total', 'Date']).amount, 'Total');
  assert.equal(named(['Member', 'Amount', 'Date']).name, 'Member');
  assert.equal(named(['Contributor', 'Amount', 'Date', 'Category']).fund, 'Category');
  assert.equal(named(['Donor ID', 'Name', 'Amount', 'Date']).donorId, 'Donor ID');
  assert.equal(named(['Donor ID', 'Name', 'Amount', 'Date']).name, 'Name');
});

test('prefers an exact "Amount" over "Total"; does not take a transaction ID as donor ID', () => {
  const m = named(['Transaction ID', 'Name', 'Total', 'Amount', 'Transaction Type', 'Date']);
  assert.equal(m.amount, 'Amount');
  assert.equal(m.donorId, undefined);
  assert.equal(m.method, undefined);
});

test('partial matches: "Donation Date", "Donor Full Name", "Gift Amount (USD)"', () => {
  const m = named(['Donor Full Name', 'Donation Date', 'Gift Amount (USD)']);
  assert.equal(m.name, 'Donor Full Name');
  assert.equal(m.date, 'Donation Date');
  assert.equal(m.amount, 'Gift Amount (USD)');
});

test('each column is used at most once', () => {
  const m = autoDetect(['Name', 'Amount', 'Date']);
  const used = Object.values(m).filter((v) => v >= 0);
  assert.equal(new Set(used).size, used.length);
});

test('finds the header row below a report title block', () => {
  const rows = [['Grace Church'], ['Donations by donor'], ['Jan - Dec 2026'], [], ['Donor', 'Date', 'Amount'], ['Ann', '1/1/2026', '5']];
  assert.equal(detectHeaderRow(rows.filter((r) => r.length)), 3);
  assert.equal(detectHeaderRow([['x', 'y'], ['1', '2']]), 0);
});

test('mappingProblems requires a name, a date and an amount', () => {
  assert.equal(mappingProblems(emptyMapping()).length, 3);
  assert.deepEqual(mappingProblems({ ...emptyMapping(), name: 0, date: 1, amount: 2 }), []);
  assert.deepEqual(mappingProblems({ ...emptyMapping(), lastName: 0, date: 1, amount: 2 }), []);
});
