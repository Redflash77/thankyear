import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyLog, addDonor, updateDonor, deleteDonor, addGift, updateGift, deleteGift, findDonorByName, canAddDonor,
  monthlyReport, monthRange, periodReport, giftsBetween, recentGifts, yearsWithGifts, toStatementCSV, importGifts,
  exportBackup, parseBackup, backupDue, markBackedUp, loadLog, saveLog, parseMoneyInput, GIFTLOG_KEY, LARGE_GIFT_CENTS,
} from '../../js/giftlog.js';
import { saveLicense, readLicense, isMonthly, isUnlocked } from '../../js/license.js';
import { parseCSV } from '../../js/csv.js';
import { autoDetect, detectHeaderRow, mappingProblems } from '../../js/mapping.js';
import { processRows } from '../../js/donors.js';

function memStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}

const OPEN = { monthly: true, limit: Infinity };
const NOW = new Date('2027-02-01T15:00:00Z');

function sampleLog() {
  let log = emptyLog();
  const add = (input) => {
    const r = addDonor(log, input, OPEN);
    assert.ok(!r.error, r.error);
    log = r.log;
    return r.donor;
  };
  const a = add({ name: 'Margaret Ellison', address1: '14 Willow Lane', city: 'Sampleton', state: 'oh', zip: '00101' });
  const b = add({ name: 'Daniel & Rosa Whitfield', firstName: 'Daniel and Rosa', envelope: '1002', email: 'whitfields@example.com' });
  const c = add({ name: 'Cedar Valley Hardware LLC' });
  const gift = (input) => {
    const r = addGift(log, input, NOW);
    assert.ok(!r.error, r.error);
    log = r.log;
    return r.gift;
  };
  gift({ donorId: a.id, date: '2027-01-03', amount: '100', fund: 'General Fund', method: 'Check', checkNumber: '2041' });
  gift({ donorId: b.id, date: '2027-01-03', amount: '$50.00', method: 'Cash' });
  gift({ donorId: a.id, date: '2027-01-10', amount: '1,200', fund: 'Building Fund', method: 'Check', checkNumber: '2050' });
  gift({ donorId: c.id, date: '2027-01-17', amount: '300', goods: '40', description: 'Two dinner tickets', fund: 'Youth Ministry', method: 'Check' });
  gift({ donorId: b.id, date: '2027-02-07', amount: '50', method: 'Online' });
  gift({ donorId: a.id, date: '2026-12-27', amount: '75', method: 'Check' });
  return { log, a, b, c };
}

test('money typed by a person', () => {
  assert.equal(parseMoneyInput('1,250'), 125000);
  assert.equal(parseMoneyInput('$40.5'), 4050);
  assert.equal(parseMoneyInput(''), null);
  assert.equal(parseMoneyInput('abc'), null);
});

test('donors: add, duplicate names refused, update, state upper-cased, text trimmed and capped', () => {
  let log = emptyLog();
  const r = addDonor(log, { name: '  Ruth   Delacroix ', state: 'ga', email: 'x'.repeat(500) }, OPEN);
  assert.equal(r.donor.name, 'Ruth Delacroix');
  assert.equal(r.donor.state, 'GA');
  assert.equal(r.donor.email.length, 120);
  log = r.log;
  assert.match(addDonor(log, { name: 'ruth delacroix' }, OPEN).error, /already in the log/);
  assert.match(addDonor(log, { name: '   ' }, OPEN).error, /name/);
  const u = updateDonor(log, r.donor.id, { address1: '56 Primrose Path' });
  assert.equal(u.donor.address1, '56 Primrose Path');
  assert.equal(u.donor.name, 'Ruth Delacroix');
  assert.equal(findDonorByName(u.log, 'RUTH DELACROIX').id, r.donor.id);
  assert.equal(log.donors[0].address1, '', 'the original log object is not changed');
});

test('free version: up to the limit of donors; Monthly has no limit', () => {
  let log = emptyLog();
  for (let i = 0; i < 10; i++) log = addDonor(log, { name: `Donor ${i}` }, { monthly: false, limit: 10 }).log;
  assert.equal(log.donors.length, 10);
  assert.equal(canAddDonor(log, { monthly: false, limit: 10 }), false);
  assert.equal(addDonor(log, { name: 'Donor 11' }, { monthly: false, limit: 10 }).error, 'limit');
  assert.equal(canAddDonor(log, { monthly: true, limit: 10 }), true);
  assert.equal(addDonor(log, { name: 'Donor 11' }, { monthly: true, limit: 10 }).log.donors.length, 11);
});

test('gifts: validation messages', () => {
  const { log, a } = sampleLog();
  assert.match(addGift(log, { donorId: 'd999', date: '2027-01-03', amount: '5' }).error, /Choose a donor/);
  assert.match(addGift(log, { donorId: a.id, date: '', amount: '5' }).error, /date/);
  assert.match(addGift(log, { donorId: a.id, date: '2027-02-30', amount: '5' }).error, /date/);
  assert.match(addGift(log, { donorId: a.id, date: '2027-01-03', amount: '' }).error, /amount/);
  assert.match(addGift(log, { donorId: a.id, date: '2027-01-03', amount: '0' }).error, /more than \$0/);
  assert.match(addGift(log, { donorId: a.id, date: '2027-01-03', amount: '-20' }).error, /more than \$0/);
  assert.match(addGift(log, { donorId: a.id, date: '2027-01-03', amount: '50000000' }).error, /too large/);
  assert.match(addGift(log, { donorId: a.id, date: '2027-01-03', amount: '50', goods: '60', description: 'x' }).error, /more than the gift/);
  assert.match(addGift(log, { donorId: a.id, date: '2027-01-03', amount: '50', goods: '10' }).error, /Describe/);
  const ok = addGift(log, { donorId: a.id, date: '01/24/2027', amount: '20' });
  assert.equal(ok.gift.date, '2027-01-24', 'US dates are accepted too');
  assert.equal(ok.gift.fund, 'General Fund', 'blank fund becomes General Fund');
});

test('gifts: update and delete; deleting a donor removes their gifts', () => {
  const { log, a } = sampleLog();
  const g = log.gifts[0];
  const u = updateGift(log, g.id, { amount: '125' });
  assert.equal(u.gift.amountCents, 12500);
  assert.equal(u.gift.date, g.date);
  assert.equal(deleteGift(u.log, g.id).log.gifts.length, log.gifts.length - 1);
  const d = deleteDonor(log, a.id).log;
  assert.equal(d.donors.length, 2);
  assert.equal(d.gifts.some((x) => x.donorId === a.id), false);
});

test('monthly report: totals by fund, method and donor; $250+ gifts flagged', () => {
  const { log } = sampleLog();
  assert.deepEqual(monthRange('2027-02'), { from: '2027-02-01', to: '2027-02-28' });
  assert.deepEqual(monthRange('2028-02'), { from: '2028-02-01', to: '2028-02-29' });
  assert.equal(monthRange('2027-13'), null);
  const r = monthlyReport(log, '2027-01');
  assert.equal(r.giftCount, 4);
  assert.equal(r.totalCents, 10000 + 5000 + 120000 + 30000);
  assert.equal(r.donorCount, 3);
  assert.deepEqual(r.byFund.map((f) => [f.key, f.totalCents]), [['Building Fund', 120000], ['Youth Ministry', 30000], ['General Fund', 15000]]);
  assert.deepEqual(r.byMethod.map((m) => [m.key, m.count]), [['Check', 3], ['Cash', 1]]);
  assert.deepEqual(r.largeGifts.map((g) => g.amountCents), [120000, 30000]);
  assert.equal(r.goodsCents, 4000);
  assert.ok(r.largeGifts.every((g) => g.amountCents >= LARGE_GIFT_CENTS));
  assert.equal(monthlyReport(log, '2027-03').giftCount, 0);
  assert.equal(periodReport(log, '2026-12-01', '2027-12-31').giftCount, 6);
  assert.deepEqual(yearsWithGifts(log), [2027, 2026]);
  assert.equal(giftsBetween(log, '2027-01-10', '2027-01-17').length, 2);
  assert.equal(recentGifts(log, 2).length, 2);
});

test('statement CSV: the statement maker maps it automatically and gets the same totals', () => {
  const { log, a, c } = sampleLog();
  const csv = toStatementCSV(log, 2027);
  const parsed = parseCSV(csv);
  const hi = detectHeaderRow(parsed.rows);
  const mapping = autoDetect(parsed.rows[hi]);
  assert.deepEqual(mappingProblems(mapping), []);
  const result = processRows(parsed.rows.slice(hi + 1), mapping, { taxYear: 2027 });
  assert.equal(result.summary.donorCount, 3);
  assert.equal(result.summary.giftCount, 5, 'only 2027 gifts');
  assert.equal(result.summary.grandTotalCents, 10000 + 5000 + 120000 + 30000 + 5000);
  const ellison = result.donors.find((d) => d.name === a.name);
  assert.equal(ellison.totalCents, 130000);
  assert.equal(ellison.city, 'Sampleton');
  const whit = result.donors.find((d) => d.name === 'Daniel & Rosa Whitfield');
  assert.equal(whit.firstName, 'Daniel and Rosa', 'the salutation name comes through');
  assert.equal(whit.id, '1002', 'envelope number is the donor ID');
  const hw = result.donors.find((d) => d.name === c.name);
  assert.equal(hw.hasQuidProQuo, true);
  assert.equal(hw.deductibleCents, 26000);
  assert.equal(hw.gifts[0].description, 'Two dinner tickets');
});

test('statement CSV: two donors with the same name stay separate; formula-like text is quoted', () => {
  let log = emptyLog();
  const j1 = addDonor(log, { name: 'John Smith' }, OPEN);
  log = j1.log;
  const j2 = addDonor(log, { name: 'John Smith', allowDuplicateName: true }, OPEN);
  log = j2.log;
  log = addGift(log, { donorId: j1.donor.id, date: '2027-01-03', amount: '10', memo: '=SUM(A1)' }).log;
  log = addGift(log, { donorId: j2.donor.id, date: '2027-01-03', amount: '20' }).log;
  const csv = toStatementCSV(log);
  assert.match(csv, /"=SUM\(A1\)"/);
  const parsed = parseCSV(csv);
  const mapping = autoDetect(parsed.rows[0]);
  const result = processRows(parsed.rows.slice(1), mapping, { taxYear: 2027 });
  assert.equal(result.donors.length, 2);
});

test('import from a giving export: new donors created, existing matched, repeats skipped', () => {
  const { log } = sampleLog();
  const exportCsv = 'Name,Date,Amount,Fund,Check #\nMargaret Ellison,01/03/2027,100.00,General Fund,2041\nMargaret Ellison,02/14/2027,60.00,General Fund,\nPriya Raman,02/14/2027,30.00,General Fund,\n';
  const parsed = parseCSV(exportCsv);
  const result = processRows(parsed.rows.slice(1), autoDetect(parsed.rows[0]), { taxYear: NaN });
  const r = importGifts(log, result, OPEN, NOW);
  assert.equal(r.added, 2);
  assert.equal(r.skipped, 1, 'the Jan 3 check 2041 gift is already in the log');
  assert.equal(r.newDonors, 1);
  assert.equal(r.log.donors.length, 4);
  const again = importGifts(r.log, result, OPEN, NOW);
  assert.equal(again.added, 0, 'importing the same file twice adds nothing');
  const limited = importGifts(log, result, { monthly: false, limit: 3 }, NOW);
  assert.equal(limited.blockedDonors, 1, 'free version: a fourth donor is not created');
  assert.equal(limited.added, 1);
});

test('backup: round trip, damaged files refused, hostile fields rebuilt', () => {
  const { log } = sampleLog();
  const text = exportBackup(log, NOW);
  const r = parseBackup(text);
  assert.equal(r.donorCount, 3);
  assert.equal(r.giftCount, 6);
  assert.deepEqual(r.log.gifts.map((g) => g.amountCents), log.gifts.map((g) => g.amountCents));
  assert.ok(r.log.nextId > Math.max(...log.gifts.map((g) => Number(g.id.slice(1)))));
  assert.equal(r.log.lastBackupAt, NOW.toISOString());
  assert.match(parseBackup('not json').error, /not a Thankyear backup/);
  assert.match(parseBackup('{"kind":"other"}').error, /not a Thankyear gift log backup/);
  assert.match(parseBackup(JSON.stringify({ kind: 'gift-log-backup', version: 99, donors: [], gifts: [] })).error, /newer version/);
  const hostile = JSON.parse(text);
  hostile.donors[0].name = '<img src=x onerror=alert(1)>';
  hostile.donors[0].extra = 'dropped';
  hostile.gifts[0].amountCents = 'lots';
  hostile.gifts[1].donorId = 'd999';
  hostile.gifts[2].__proto__ = { polluted: true };
  const h = parseBackup(JSON.stringify(hostile));
  assert.equal(h.log.donors[0].name, '<img src=x onerror=alert(1)>', 'kept as plain text; the page renders with textContent');
  assert.equal('extra' in h.log.donors[0], false);
  assert.equal(h.giftCount, 4);
  assert.equal(h.skipped, 2);
  assert.equal({}.polluted, undefined);
});

test('backup reminder: due with gifts and no backup in 30 days', () => {
  const { log } = sampleLog();
  assert.equal(backupDue(emptyLog(), NOW), false);
  assert.equal(backupDue(log, NOW), true);
  const saved = markBackedUp(log, new Date('2027-01-15T00:00:00Z'));
  assert.equal(backupDue(saved, NOW), false);
  assert.equal(backupDue(saved, new Date('2027-02-20T00:00:00Z')), true);
});

test('storage: save and load; damaged storage gives an empty log', () => {
  const store = memStore();
  const { log } = sampleLog();
  assert.equal(saveLog(markBackedUp(log, NOW), store), true);
  const back = loadLog(store);
  assert.equal(back.gifts.length, 6);
  assert.equal(back.lastBackupAt, NOW.toISOString());
  assert.equal(back.nextId, log.nextId);
  store.setItem(GIFTLOG_KEY, '{broken');
  assert.deepEqual(loadLog(store).gifts, []);
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} };
  assert.equal(saveLog(log, full), false);
});

test('plans: unlocks are year-end unless saved as monthly; monthly is not downgraded', () => {
  const store = memStore();
  const key = 'ABCD1234-EF567890-ABCD1234-EF567890';
  saveLicense(key, store);
  assert.equal(readLicense(store).plan, 'yearend');
  assert.equal(isMonthly(store), false);
  saveLicense(key, store, new Date(), 'monthly');
  assert.equal(isMonthly(store), true);
  assert.equal(isUnlocked(store), true, 'a monthly unlock also unlocks unlimited statements');
  saveLicense('cs_test_abc12345', store, new Date(), 'yearend');
  assert.equal(isMonthly(store), true);
  store.setItem('thankyear.license', JSON.stringify({ unlocked: true, code: key, plan: 'enterprise' }));
  assert.equal(readLicense(store).plan, 'yearend', 'unknown plan names are treated as year-end');
});
