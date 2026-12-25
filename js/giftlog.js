// Thankyear Monthly: the gift log.
// A church types in each week's gifts here. Everything is kept in this browser's localStorage
// (no server, no network requests). A backup file can be saved and restored at any time.
// Money is integer cents and dates are YYYY-MM-DD strings, as in the rest of the app.
// These are pure functions over a plain "log" object, so they are easy to test; loadLog/saveLog
// are the only parts that touch storage.

import { loadJSON, saveJSON, getStore } from './storage.js';
import { parseAmount, parseDate, toCents } from './parse.js';
import { plainMoney, formatDateNumeric } from './format.js';

export const GIFTLOG_KEY = 'thankyear.giftlog';
export const LOG_VERSION = 1;
export const LARGE_GIFT_CENTS = 25000; // IRS written acknowledgment threshold: one gift of $250 or more
export const MAX_GIFT_CENTS = 1_000_000_000; // $10,000,000: anything bigger is almost surely a typo
export const MAX_DONORS = 20000;
export const MAX_GIFTS = 100000;
export const BACKUP_REMINDER_DAYS = 30;
export const DEFAULT_FUND = 'General Fund';
export const METHODS = ['Check', 'Cash', 'Online', 'Card', 'ACH', 'Other'];

const DONOR_FIELDS = { name: 120, firstName: 60, envelope: 30, email: 120, address1: 120, address2: 120, city: 60, state: 30, zip: 20 };
const GIFT_TEXT_FIELDS = { fund: 60, method: 30, checkNumber: 30, memo: 200, description: 200 };

export function emptyLog() {
  return { version: LOG_VERSION, donors: [], gifts: [], nextId: 1, lastBackupAt: '' };
}

function text(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normName(name) {
  return text(name, 200).toLowerCase().replace(/[^a-z0-9&]+/g, ' ').trim();
}

function isISODate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && parseDate(s) === s;
}

function newId(log, prefix) {
  const n = Number.isInteger(log.nextId) && log.nextId > 0 ? log.nextId : 1;
  log.nextId = n + 1;
  return prefix + n;
}

function clone(log) {
  return { ...log, donors: log.donors.map((d) => ({ ...d })), gifts: log.gifts.map((g) => ({ ...g })) };
}

/** Parse a money string typed by a person: "1,250", "$40.5". Returns cents or null. */
export function parseMoneyInput(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) : null;
  const s = text(value, 40);
  if (!s) return null;
  const n = parseAmount(s);
  return n == null ? null : toCents(n);
}

// ---------- donors ----------

export function cleanDonor(input) {
  const out = {};
  for (const [k, max] of Object.entries(DONOR_FIELDS)) out[k] = text(input?.[k], max);
  out.state = out.state.toUpperCase();
  return out;
}

export function getDonor(log, id) {
  return log.donors.find((d) => d.id === id) || null;
}

/** Exact (case- and punctuation-insensitive) name match. */
export function findDonorByName(log, name) {
  const key = normName(name);
  if (!key) return null;
  return log.donors.find((d) => normName(d.name) === key) || null;
}

/** Whether one more donor may be added. Free version: `limit` donors. Monthly plan: no limit. */
export function canAddDonor(log, { monthly, limit }) {
  if (log.donors.length >= MAX_DONORS) return false;
  if (monthly || !Number.isFinite(limit)) return true;
  return log.donors.length < limit;
}

/** @returns {{log, donor} | {error: string}} */
export function addDonor(log, input, opts = { monthly: true, limit: Infinity }) {
  const d = cleanDonor(input);
  if (!d.name) return { error: 'Type the donor\u2019s name.' };
  if (findDonorByName(log, d.name) && !input?.allowDuplicateName) {
    return { error: `A donor named \u201c${d.name}\u201d is already in the log.` };
  }
  if (!canAddDonor(log, opts)) return { error: 'limit' };
  const next = clone(log);
  const donor = { id: newId(next, 'd'), ...d };
  next.donors.push(donor);
  return { log: next, donor };
}

export function updateDonor(log, id, input) {
  const i = log.donors.findIndex((d) => d.id === id);
  if (i < 0) return { error: 'That donor is no longer in the log.' };
  const d = cleanDonor({ ...log.donors[i], ...input });
  if (!d.name) return { error: 'Type the donor\u2019s name.' };
  const other = findDonorByName(log, d.name);
  if (other && other.id !== id) return { error: `A donor named \u201c${d.name}\u201d is already in the log.` };
  const next = clone(log);
  next.donors[i] = { id, ...d };
  return { log: next, donor: next.donors[i] };
}

/** Remove a donor and all of their gifts. */
export function deleteDonor(log, id) {
  const next = clone(log);
  next.donors = next.donors.filter((d) => d.id !== id);
  next.gifts = next.gifts.filter((g) => g.donorId !== id);
  return { log: next };
}

// ---------- gifts ----------

/** Validate and clean a gift typed into the form. @returns {{gift} | {error}} */
export function cleanGift(log, input) {
  const donorId = String(input?.donorId ?? '');
  if (!getDonor(log, donorId)) return { error: 'Choose a donor.' };
  const date = typeof input?.date === 'string' ? parseDate(input.date) : null;
  if (!date) return { error: 'Enter the date the gift was received.' };
  const amountCents = typeof input?.amountCents === 'number' ? Math.round(input.amountCents) : parseMoneyInput(input?.amount);
  if (amountCents == null || !Number.isFinite(amountCents)) return { error: 'Enter the gift amount, like 50 or 1,250.00.' };
  if (amountCents <= 0) return { error: 'The amount must be more than $0.' };
  if (amountCents > MAX_GIFT_CENTS) return { error: 'That amount looks too large. Check for an extra zero.' };
  let goodsCents = 0;
  const rawGoods = input?.goodsCents ?? input?.goods;
  if (rawGoods !== undefined && rawGoods !== null && rawGoods !== '') {
    goodsCents = typeof rawGoods === 'number' ? Math.round(rawGoods) : parseMoneyInput(rawGoods);
    if (goodsCents == null || goodsCents < 0) return { error: 'Enter the value of goods or services as an amount, or leave it blank.' };
    if (goodsCents > amountCents) return { error: 'Goods or services can\u2019t be worth more than the gift.' };
  }
  const gift = { donorId, date, amountCents, goodsCents };
  for (const [k, max] of Object.entries(GIFT_TEXT_FIELDS)) gift[k] = text(input?.[k], max);
  if (!gift.fund) gift.fund = DEFAULT_FUND;
  if (goodsCents > 0 && !gift.description) return { error: 'Describe the goods or services the donor received (for example, "dinner ticket").' };
  return { gift };
}

export function addGift(log, input, now = new Date()) {
  if (log.gifts.length >= MAX_GIFTS) return { error: 'The gift log is full. Save a backup and start a new log for the new year.' };
  const r = cleanGift(log, input);
  if (r.error) return r;
  const next = clone(log);
  const gift = { id: newId(next, 'g'), ...r.gift, enteredAt: now.toISOString() };
  next.gifts.push(gift);
  return { log: next, gift };
}

export function updateGift(log, id, input) {
  const i = log.gifts.findIndex((g) => g.id === id);
  if (i < 0) return { error: 'That gift is no longer in the log.' };
  // A typed amount ("125") replaces the stored cents rather than being ignored in favor of them.
  const base = { ...log.gifts[i] };
  if (input && 'amount' in input) delete base.amountCents;
  if (input && 'goods' in input) delete base.goodsCents;
  const r = cleanGift(log, { ...base, ...input });
  if (r.error) return r;
  const next = clone(log);
  next.gifts[i] = { id, ...r.gift, enteredAt: log.gifts[i].enteredAt || '' };
  return { log: next, gift: next.gifts[i] };
}

export function deleteGift(log, id) {
  const next = clone(log);
  next.gifts = next.gifts.filter((g) => g.id !== id);
  return { log: next };
}

function byDate(a, b) {
  return a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1;
}

/** Gifts from `from` to `to` (inclusive, YYYY-MM-DD; either may be empty), oldest first. */
export function giftsBetween(log, from = '', to = '') {
  return log.gifts.filter((g) => (!from || g.date >= from) && (!to || g.date <= to)).sort(byDate);
}

/** Most recently entered gifts first. */
export function recentGifts(log, n = 25) {
  return [...log.gifts].sort((a, b) => ((a.enteredAt || '') < (b.enteredAt || '') ? 1 : (a.enteredAt || '') > (b.enteredAt || '') ? -1 : b.id.localeCompare(a.id, 'en', { numeric: true }))).slice(0, n);
}

export function isLargeGift(g) {
  return g.amountCents >= LARGE_GIFT_CENTS;
}

/** The first and last day of a month given as YYYY-MM. */
export function monthRange(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(ym || '');
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}` };
}

function group(gifts, keyOf) {
  const map = new Map();
  for (const g of gifts) {
    const k = keyOf(g);
    const row = map.get(k) || { key: k, count: 0, totalCents: 0 };
    row.count++;
    row.totalCents += g.amountCents;
    map.set(k, row);
  }
  return [...map.values()];
}

/** Totals for a date range: by fund, by method and by donor, plus the gifts of $250 or more. */
export function periodReport(log, from, to) {
  const gifts = giftsBetween(log, from, to);
  const names = new Map(log.donors.map((d) => [d.id, d.name]));
  const byFund = group(gifts, (g) => g.fund || DEFAULT_FUND).sort((a, b) => b.totalCents - a.totalCents || a.key.localeCompare(b.key));
  const byMethod = group(gifts, (g) => g.method || 'Not recorded').sort((a, b) => b.totalCents - a.totalCents || a.key.localeCompare(b.key));
  const byDonor = group(gifts, (g) => g.donorId)
    .map((r) => ({ ...r, name: names.get(r.key) || '(removed donor)' }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    from,
    to,
    gifts,
    giftCount: gifts.length,
    donorCount: byDonor.length,
    totalCents: gifts.reduce((s, g) => s + g.amountCents, 0),
    goodsCents: gifts.reduce((s, g) => s + (g.goodsCents || 0), 0),
    byFund,
    byMethod,
    byDonor,
    largeGifts: gifts.filter(isLargeGift),
  };
}

export function monthlyReport(log, ym) {
  const r = monthRange(ym);
  if (!r) return null;
  return { month: ym, ...periodReport(log, r.from, r.to) };
}

/** Years that have gifts, newest first. */
export function yearsWithGifts(log) {
  return [...new Set(log.gifts.map((g) => Number(g.date.slice(0, 4))))].sort((a, b) => b - a);
}

// ---------- statements: hand the log to the statement maker as a spreadsheet ----------

function csvCell(v) {
  const s = String(v ?? '');
  // Leading = + - @ would be read as a formula by spreadsheet apps; the statement maker reads it as text either way.
  return /[",\r\n]/.test(s) || /^[=+\-@]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export const STATEMENT_CSV_HEADERS = ['Donor ID', 'Name', 'First Name', 'Email', 'Address', 'Address 2', 'City', 'State', 'ZIP', 'Date', 'Amount', 'Fund', 'Method', 'Check #', 'Memo', 'Description', 'Goods/Services Value'];

/**
 * The log as a CSV in a layout the statement maker maps automatically.
 * Donor ID is the envelope number when there is one. Donors who share a name and have no envelope
 * number get a log number (L3) so the statement maker keeps them apart.
 */
export function toStatementCSV(log, year = null) {
  const counts = new Map();
  for (const d of log.donors) counts.set(normName(d.name), (counts.get(normName(d.name)) || 0) + 1);
  const donors = new Map(log.donors.map((d) => [d.id, d]));
  const lines = [STATEMENT_CSV_HEADERS.join(',')];
  const gifts = [...log.gifts].filter((g) => year == null || g.date.startsWith(String(year) + '-')).sort(byDate);
  for (const g of gifts) {
    const d = donors.get(g.donorId);
    if (!d) continue;
    const id = d.envelope || (counts.get(normName(d.name)) > 1 ? 'L' + d.id.slice(1) : '');
    lines.push([
      id, d.name, d.firstName, d.email, d.address1, d.address2, d.city, d.state, d.zip,
      formatDateNumeric(g.date), plainMoney(g.amountCents), g.fund, g.method, g.checkNumber, g.memo,
      g.goodsCents > 0 ? g.description : '', g.goodsCents > 0 ? plainMoney(g.goodsCents) : '',
    ].map(csvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

// ---------- importing gifts from a giving export (PayPal, Planning Center, Tithe.ly...) ----------

function giftFingerprint(donorId, g) {
  return [donorId, g.date, g.amountCents, text(g.checkNumber, 30).toLowerCase()].join('|');
}

/**
 * Add gifts read by the statement maker's importer (donors.js processRows) to the log.
 * Donors are matched by envelope number, then by name; new donors are created.
 * A gift with the same donor, date, amount and check number as one already in the log is skipped.
 * @returns {{log, added, skipped, newDonors, blockedDonors}}
 */
export function importGifts(log, result, opts = { monthly: true, limit: Infinity }, now = new Date()) {
  let next = clone(log);
  const seen = new Set(next.gifts.map((g) => giftFingerprint(g.donorId, g)));
  let added = 0;
  let skipped = 0;
  let newDonors = 0;
  let blockedDonors = 0;
  for (const rd of result?.donors || []) {
    let donor = (rd.id && next.donors.find((d) => d.envelope && d.envelope.toLowerCase() === String(rd.id).toLowerCase())) || findDonorByName(next, rd.name);
    if (!donor) {
      const r = addDonor(next, { name: rd.name, envelope: rd.id, email: rd.email, address1: rd.address1, address2: rd.address2, city: rd.city, state: rd.state, zip: rd.zip }, opts);
      if (r.error) {
        blockedDonors++;
        continue;
      }
      next = r.log;
      donor = r.donor;
      newDonors++;
    }
    for (const g of rd.gifts || []) {
      if (g.amountCents == null || g.amountCents <= 0 || !g.date) {
        skipped++;
        continue;
      }
      const fp = giftFingerprint(donor.id, g);
      if (seen.has(fp)) {
        skipped++;
        continue;
      }
      const r = addGift(next, { donorId: donor.id, date: g.date, amountCents: g.amountCents, goodsCents: g.goodsCents || 0, fund: g.fund, method: g.method, checkNumber: g.checkNumber, memo: g.memo, description: g.description || (g.goodsCents > 0 ? 'Goods or services' : '') }, now);
      if (r.error) {
        skipped++;
        continue;
      }
      next = r.log;
      seen.add(fp);
      added++;
    }
  }
  return { log: next, added, skipped, newDonors, blockedDonors };
}

// ---------- backup ----------

export function exportBackup(log, now = new Date()) {
  return JSON.stringify({
    app: 'Thankyear',
    kind: 'gift-log-backup',
    version: LOG_VERSION,
    savedAt: now.toISOString(),
    donors: log.donors,
    gifts: log.gifts,
  }, null, 1);
}

export function backupFilename(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `thankyear-gift-log-backup-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`;
}

/**
 * Read a backup file. Every donor and gift is rebuilt from known fields and checked,
 * so a damaged or hand-edited file can't put anything unexpected into the app.
 * @returns {{log, donorCount, giftCount} | {error}}
 */
export function parseBackup(raw) {
  let data;
  try {
    data = JSON.parse(String(raw));
  } catch {
    return { error: 'That file is not a Thankyear backup (it could not be read).' };
  }
  if (!data || data.kind !== 'gift-log-backup' || !Array.isArray(data.donors) || !Array.isArray(data.gifts)) {
    return { error: 'That file is not a Thankyear gift log backup.' };
  }
  if (data.version > LOG_VERSION) return { error: 'That backup was made by a newer version of Thankyear. Reload the page and try again.' };
  if (data.donors.length > MAX_DONORS || data.gifts.length > MAX_GIFTS) return { error: 'That backup is too large to restore.' };
  const log = emptyLog();
  const idMap = new Map();
  let maxN = 0;
  for (const d of data.donors) {
    const clean = cleanDonor(d);
    if (!clean.name || typeof d.id !== 'string' || !/^d\d{1,9}$/.test(d.id) || idMap.has(d.id)) continue;
    idMap.set(d.id, true);
    maxN = Math.max(maxN, Number(d.id.slice(1)));
    log.donors.push({ id: d.id, ...clean });
  }
  let skipped = 0;
  const giftIds = new Set();
  for (const g of data.gifts) {
    if (!g || typeof g.id !== 'string' || !/^g\d{1,9}$/.test(g.id) || giftIds.has(g.id) || !idMap.has(g.donorId) || !isISODate(g.date)) {
      skipped++;
      continue;
    }
    const r = cleanGift(log, { donorId: g.donorId, date: g.date, amountCents: Number(g.amountCents), goodsCents: Number(g.goodsCents) || 0, fund: g.fund, method: g.method, checkNumber: g.checkNumber, memo: g.memo, description: g.description });
    if (r.error || !Number.isInteger(Number(g.amountCents))) {
      skipped++;
      continue;
    }
    giftIds.add(g.id);
    maxN = Math.max(maxN, Number(g.id.slice(1)));
    log.gifts.push({ id: g.id, ...r.gift, enteredAt: typeof g.enteredAt === 'string' ? g.enteredAt.slice(0, 40) : '' });
  }
  log.nextId = maxN + 1;
  log.lastBackupAt = typeof data.savedAt === 'string' ? data.savedAt.slice(0, 40) : '';
  return { log, donorCount: log.donors.length, giftCount: log.gifts.length, skipped };
}

export function markBackedUp(log, now = new Date()) {
  return { ...log, lastBackupAt: now.toISOString() };
}

/** True when there are gifts and no backup has been saved in the last 30 days. */
export function backupDue(log, now = new Date(), days = BACKUP_REMINDER_DAYS) {
  if (!log.gifts.length) return false;
  const t = Date.parse(log.lastBackupAt || '');
  if (!Number.isFinite(t)) return true;
  return now.getTime() - t > days * 86400000;
}

// ---------- storage ----------

/** Load the log from this browser. A missing or damaged log comes back empty, never as an error. */
export function loadLog(store = getStore()) {
  const raw = loadJSON(GIFTLOG_KEY, null, store);
  if (!raw || typeof raw !== 'object') return emptyLog();
  const r = parseBackup(JSON.stringify({ ...raw, kind: 'gift-log-backup', savedAt: raw.lastBackupAt || '' }));
  if (r.error) return emptyLog();
  return { ...r.log, lastBackupAt: typeof raw.lastBackupAt === 'string' ? raw.lastBackupAt.slice(0, 40) : '', nextId: Math.max(r.log.nextId, Number.isInteger(raw.nextId) ? raw.nextId : 1) };
}

/** @returns {boolean} false when the browser refused to save (storage full or turned off). */
export function saveLog(log, store = getStore()) {
  return saveJSON(GIFTLOG_KEY, { version: LOG_VERSION, donors: log.donors, gifts: log.gifts, nextId: log.nextId, lastBackupAt: log.lastBackupAt || '' }, store);
}
