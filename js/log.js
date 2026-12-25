// Thankyear Monthly: the gift log page.
// Privacy: the log is saved only in this browser's localStorage. No network requests.
// Security: all donor and gift text is rendered with textContent (never innerHTML).

import { config } from './config.js';
import {
  loadLog, saveLog, addDonor, updateDonor, deleteDonor, addGift, updateGift, deleteGift, getDonor, findDonorByName,
  canAddDonor, recentGifts, giftsBetween, monthlyReport, monthRange, yearsWithGifts, isLargeGift, importGifts,
  exportBackup, backupFilename, parseBackup, markBackedUp, backupDue, DEFAULT_FUND,
} from './giftlog.js';
import { isUnlocked, isMonthly, saveLicense, isValidUnlockCode } from './license.js';
import { loadSettings, loadLogo } from './settings.js';
import { formatMoney, formatDateShort, formatDateLong, todayISO, cityLine, plural } from './format.js';
import { buildReceipt, buildReportPage } from './receipt.js';
import { parseCSV } from './csv.js';
import { readXlsx, isZip } from './xlsx.js';
import { autoDetect, detectHeaderRow, mappingProblems, findGroupedNameColumn } from './mapping.js';
import { processRows } from './donors.js';
import { initAnalytics } from './analytics.js';

const $ = (id) => document.getElementById(id);
const LIMIT = Number.isFinite(config.freeDonorLimit) ? config.freeDonorLimit : 10;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const TABS = ['enter', 'donors', 'report', 'receipts', 'statements', 'backup'];

const state = {
  log: loadLog(),
  settings: loadSettings(),
  logo: loadLogo(),
  editingGiftId: null,
  editingDonorId: null,
  pendingImport: null,
  donorQuery: '',
};

// ---------- helpers ----------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null && text !== '') node.textContent = String(text);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

let toastTimer = null;
function toast(message) {
  const t = $('toast');
  t.textContent = message;
  t.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-visible'), 3200);
}

function monthly() {
  return isMonthly();
}

function limits() {
  return { monthly: monthly(), limit: LIMIT };
}

function thisMonth() {
  return todayISO().slice(0, 7);
}

function thisYear() {
  return Number(todayISO().slice(0, 4));
}

function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function persist(next) {
  state.log = next;
  const ok = saveLog(next);
  $('storage-alert').hidden = ok;
  renderAll();
  return ok;
}

function smallButton(label, onClick, extra = '') {
  const b = el('button', 'btn btn-quiet btn-sm' + (extra ? ' ' + extra : ''), label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function donorName(id) {
  return getDonor(state.log, id)?.name || '(removed donor)';
}

// ---------- tabs ----------

function showTab(name, { focus = false } = {}) {
  if (!TABS.includes(name)) name = 'enter';
  for (const t of TABS) {
    const btn = $('tabbtn-' + t);
    const on = t === name;
    btn.setAttribute('aria-selected', String(on));
    btn.tabIndex = on ? 0 : -1;
    $('tab-' + t).hidden = !on;
  }
  if (focus) $('tabbtn-' + name).focus();
  if (name === 'enter') setTimeout(() => $('g-donor').focus(), 0);
}

function wireTabs() {
  TABS.forEach((t, i) => {
    const btn = $('tabbtn-' + t);
    btn.addEventListener('click', () => {
      showTab(t);
      history.replaceState(null, '', t === 'enter' ? location.pathname : '#' + t);
    });
    btn.addEventListener('keydown', (e) => {
      let j = null;
      if (e.key === 'ArrowRight') j = (i + 1) % TABS.length;
      if (e.key === 'ArrowLeft') j = (i - 1 + TABS.length) % TABS.length;
      if (e.key === 'Home') j = 0;
      if (e.key === 'End') j = TABS.length - 1;
      if (j == null) return;
      e.preventDefault();
      showTab(TABS[j], { focus: true });
    });
  });
}

// ---------- plan ----------

function renderPlan() {
  const n = state.log.donors.length;
  const line = $('plan-line');
  if (monthly()) {
    line.textContent = `Thankyear Monthly: unlimited donors. ${plural(n, 'donor')} and ${plural(state.log.gifts.length, 'gift')} in the log.`;
  } else {
    line.textContent = `Free version: up to ${LIMIT} donors (${n} used). Thankyear Monthly removes the limit.`;
  }
  $('backup-alert').hidden = !backupDue(state.log);
  $('org-alert').hidden = !!state.settings.orgName;
}

function showMonthlyPanel() {
  const panel = $('monthly-panel');
  panel.hidden = false;
  panel.focus();
  panel.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

// ---------- enter gifts ----------

function renderDatalists() {
  const names = $('donor-names');
  clear(names);
  [...state.log.donors].sort((a, b) => a.name.localeCompare(b.name)).forEach((d) => {
    const o = document.createElement('option');
    o.value = d.name;
    names.appendChild(o);
  });
  const funds = $('fund-names');
  clear(funds);
  const used = [...new Set([DEFAULT_FUND, ...state.log.gifts.map((g) => g.fund).filter(Boolean)])].sort();
  used.forEach((f) => {
    const o = document.createElement('option');
    o.value = f;
    funds.appendChild(o);
  });
}

function updateDonorHelp() {
  const v = $('g-donor').value.trim();
  const help = $('g-donor-help');
  if (!v) help.textContent = '';
  else if (findDonorByName(state.log, v)) help.textContent = '';
  else if (!canAddDonor(state.log, limits())) help.textContent = `New name, but the free version holds ${LIMIT} donors.`;
  else help.textContent = 'New donor: they\u2019ll be added. You can add their address under Donors.';
}

function giftFormValues() {
  return {
    date: $('g-date').value,
    amount: $('g-amount').value,
    fund: $('g-fund').value,
    method: $('g-method').value,
    checkNumber: $('g-check').value,
    memo: $('g-memo').value,
    goods: $('g-goods').value,
    description: $('g-desc').value,
  };
}

function setGiftMessage(text) {
  $('gift-msg').textContent = text;
}

function resetGiftForm({ keepBatch = true } = {}) {
  const date = $('g-date').value;
  const fund = $('g-fund').value;
  const method = $('g-method').value;
  $('gift-form').reset();
  if (keepBatch) {
    $('g-date').value = date || todayISO();
    $('g-fund').value = fund || DEFAULT_FUND;
    $('g-method').value = method || 'Check';
  } else {
    $('g-date').value = todayISO();
  }
  state.editingGiftId = null;
  $('gift-submit').textContent = 'Add gift';
  $('gift-cancel').hidden = true;
  $('g-donor-help').textContent = '';
  setGiftMessage('');
}

function onGiftSubmit(e) {
  e.preventDefault();
  setGiftMessage('');
  const name = $('g-donor').value.trim();
  if (!name) {
    setGiftMessage('Type the donor\u2019s name.');
    $('g-donor').focus();
    return;
  }
  let log = state.log;
  let donor = findDonorByName(log, name);
  let createdDonor = false;
  if (!donor) {
    const r = addDonor(log, { name }, limits());
    if (r.error === 'limit') {
      setGiftMessage(`The free version holds ${LIMIT} donors. Thankyear Monthly removes the limit.`);
      showMonthlyPanel();
      return;
    }
    if (r.error) {
      setGiftMessage(r.error);
      return;
    }
    log = r.log;
    donor = r.donor;
    createdDonor = true;
  }
  const values = { ...giftFormValues(), donorId: donor.id };
  const r = state.editingGiftId ? updateGift(log, state.editingGiftId, values) : addGift(log, values);
  if (r.error) {
    setGiftMessage(r.error);
    const target = /^Describe/.test(r.error) ? 'g-desc' : /goods/i.test(r.error) ? 'g-goods' : /date/.test(r.error) ? 'g-date' : 'g-amount';
    if (target === 'g-desc' || target === 'g-goods') document.querySelector('.more-fields').open = true;
    $(target).focus();
    return;
  }
  const editing = !!state.editingGiftId;
  persist(r.log);
  toast(`${editing ? 'Saved' : 'Added'} ${formatMoney(r.gift.amountCents)} from ${donor.name}${createdDonor ? ' (new donor)' : ''}.`);
  resetGiftForm();
  $('g-donor').focus();
}

function startEditGift(id) {
  const g = state.log.gifts.find((x) => x.id === id);
  if (!g) return;
  showTab('enter');
  state.editingGiftId = id;
  $('g-date').value = g.date;
  $('g-donor').value = donorName(g.donorId);
  $('g-amount').value = (g.amountCents / 100).toFixed(2);
  $('g-fund').value = g.fund;
  $('g-method').value = [...$('g-method').options].some((o) => o.value === g.method) ? g.method : 'Other';
  $('g-check').value = g.checkNumber;
  $('g-memo').value = g.memo;
  $('g-goods').value = g.goodsCents ? (g.goodsCents / 100).toFixed(2) : '';
  $('g-desc').value = g.description;
  document.querySelector('.more-fields').open = !!(g.memo || g.goodsCents);
  $('gift-submit').textContent = 'Save changes';
  $('gift-cancel').hidden = false;
  $('g-amount').focus();
}

function removeGift(id) {
  const g = state.log.gifts.find((x) => x.id === id);
  if (!g) return;
  if (!window.confirm(`Delete the ${formatMoney(g.amountCents)} gift from ${donorName(g.donorId)} on ${formatDateShort(g.date)}?`)) return;
  persist(deleteGift(state.log, id).log);
  if (state.editingGiftId === id) resetGiftForm();
  toast('Gift deleted.');
}

function renderRecent() {
  const tbody = $('recent-table').querySelector('tbody');
  clear(tbody);
  const list = recentGifts(state.log, 25);
  $('recent-empty').hidden = list.length > 0;
  $('recent-wrap').hidden = list.length === 0;
  for (const g of list) {
    const tr = el('tr');
    tr.appendChild(el('td', null, formatDateShort(g.date)));
    const who = el('td', null, donorName(g.donorId));
    if (isLargeGift(g)) who.appendChild(el('span', 'flag flag-large', '$250+'));
    tr.appendChild(who);
    tr.appendChild(el('td', null, g.fund));
    tr.appendChild(el('td', null, [g.method, g.checkNumber ? `#${g.checkNumber}` : ''].filter(Boolean).join(' ')));
    tr.appendChild(el('td', 'num', formatMoney(g.amountCents)));
    const act = el('td', 'row-actions');
    act.appendChild(smallButton('Edit', () => startEditGift(g.id)));
    act.appendChild(smallButton('Receipt', () => printReceipts([g])));
    act.appendChild(smallButton('Delete', () => removeGift(g.id), 'danger'));
    tr.appendChild(act);
    tbody.appendChild(tr);
  }
  const date = $('g-date').value;
  const sameDay = date ? giftsBetween(state.log, date, date) : [];
  $('today-total').textContent = sameDay.length
    ? `Gifts dated ${formatDateShort(date)}: ${sameDay.length} totaling ${formatMoney(sameDay.reduce((s, g) => s + g.amountCents, 0))}. Check this against your deposit slip.`
    : '';
}

// ---------- donors ----------

function yearTotals() {
  const y = String(thisYear());
  const map = new Map();
  for (const g of state.log.gifts) {
    if (!g.date.startsWith(y)) continue;
    const r = map.get(g.donorId) || { count: 0, cents: 0 };
    r.count++;
    r.cents += g.amountCents;
    map.set(g.donorId, r);
  }
  return map;
}

function renderDonors() {
  const tbody = $('donor-table').querySelector('tbody');
  clear(tbody);
  const q = state.donorQuery.trim().toLowerCase();
  const totals = yearTotals();
  const list = [...state.log.donors]
    .filter((d) => !q || [d.name, d.envelope, d.email, d.city].join(' ').toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  $('donors-empty').hidden = state.log.donors.length > 0;
  $('donors-wrap').hidden = state.log.donors.length === 0;
  for (const d of list) {
    const tr = el('tr');
    const nameCell = el('td', null, d.name);
    if (d.envelope) nameCell.appendChild(el('span', 'muted', ` #${d.envelope}`));
    tr.appendChild(nameCell);
    const addr = [d.address1, cityLine(d.city, d.state, d.zip)].filter(Boolean).join(', ');
    tr.appendChild(el('td', addr ? null : 'muted', addr || 'No address yet'));
    const t = totals.get(d.id) || { count: 0, cents: 0 };
    tr.appendChild(el('td', 'num', String(t.count)));
    tr.appendChild(el('td', 'num', formatMoney(t.cents)));
    const act = el('td', 'row-actions');
    act.appendChild(smallButton('Edit', () => openDonorForm(d.id)));
    tr.appendChild(act);
    tbody.appendChild(tr);
  }
}

const DONOR_INPUTS = ['name', 'firstName', 'envelope', 'email', 'address1', 'address2', 'city', 'state', 'zip'];

function openDonorForm(id = null) {
  if (!id && !canAddDonor(state.log, limits())) {
    showMonthlyPanel();
    return;
  }
  state.editingDonorId = id;
  const d = id ? getDonor(state.log, id) : null;
  for (const k of DONOR_INPUTS) $('d-' + k).value = d ? d[k] || '' : '';
  $('donor-form-title').textContent = d ? `Edit ${d.name}` : 'Add donor';
  $('donor-delete').hidden = !d;
  $('donor-msg').textContent = '';
  $('donor-form').hidden = false;
  showTab('donors');
  $('d-name').focus();
}

function closeDonorForm() {
  $('donor-form').hidden = true;
  state.editingDonorId = null;
}

function onDonorSubmit(e) {
  e.preventDefault();
  const input = Object.fromEntries(DONOR_INPUTS.map((k) => [k, $('d-' + k).value]));
  const r = state.editingDonorId ? updateDonor(state.log, state.editingDonorId, input) : addDonor(state.log, input, limits());
  if (r.error === 'limit') {
    showMonthlyPanel();
    return;
  }
  if (r.error) {
    $('donor-msg').textContent = r.error;
    $('d-name').focus();
    return;
  }
  persist(r.log);
  closeDonorForm();
  toast(`Saved ${r.donor.name}.`);
}

function onDonorDelete() {
  const d = getDonor(state.log, state.editingDonorId);
  if (!d) return;
  const n = state.log.gifts.filter((g) => g.donorId === d.id).length;
  if (!window.confirm(`Delete ${d.name}${n ? ` and their ${plural(n, 'gift')}` : ''} from the gift log? This can't be undone, except from a backup file.`)) return;
  persist(deleteDonor(state.log, d.id).log);
  closeDonorForm();
  toast(`Deleted ${d.name}.`);
}

// ---------- monthly report ----------

function statCard(label, value) {
  const c = el('div', 'stat');
  c.appendChild(el('span', 'stat-value', value));
  c.appendChild(el('span', 'stat-label', label));
  return c;
}

function smallTable(caption, heads, rows) {
  const wrap = el('div', 'table-wrap');
  const t = el('table', 'data-table');
  t.appendChild(el('caption', 'report-table-caption', caption));
  const thead = el('thead');
  const hr = el('tr');
  heads.forEach((h, i) => {
    const th = el('th', i > 0 ? 'num' : null, h);
    th.scope = 'col';
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  t.appendChild(thead);
  const tbody = el('tbody');
  rows.forEach((r) => {
    const tr = el('tr');
    r.forEach((v, i) => tr.appendChild(el('td', i > 0 ? 'num' : null, v)));
    tbody.appendChild(tr);
  });
  t.appendChild(tbody);
  wrap.appendChild(t);
  return wrap;
}

function currentReport() {
  return monthlyReport(state.log, $('report-month').value || thisMonth());
}

function renderReport() {
  const r = currentReport();
  const cards = $('report-cards');
  const tables = $('report-tables');
  clear(cards);
  clear(tables);
  if (!r) return;
  cards.appendChild(statCard('Total given', formatMoney(r.totalCents)));
  cards.appendChild(statCard('Gifts', String(r.giftCount)));
  cards.appendChild(statCard('Donors', String(r.donorCount)));
  cards.appendChild(statCard('Gifts of $250+', String(r.largeGifts.length)));
  if (!r.giftCount) {
    tables.appendChild(el('p', 'help', 'No gifts in this month yet.'));
    $('report-print').disabled = true;
    return;
  }
  $('report-print').disabled = false;
  const money = (x) => formatMoney(x.totalCents);
  tables.appendChild(smallTable('By fund', ['Fund', 'Gifts', 'Total'], r.byFund.map((x) => [x.key, String(x.count), money(x)])));
  tables.appendChild(smallTable('By payment method', ['Method', 'Gifts', 'Total'], r.byMethod.map((x) => [x.key, String(x.count), money(x)])));
  tables.appendChild(smallTable('By donor', ['Donor', 'Gifts', 'Total'], r.byDonor.map((x) => [x.name, String(x.count), money(x)])));
}

// ---------- receipts ----------

function receiptGifts() {
  const range = monthRange($('receipt-month').value || thisMonth());
  if (!range) return [];
  const list = giftsBetween(state.log, range.from, range.to);
  return $('receipt-large').checked ? list.filter(isLargeGift) : list;
}

function renderReceipts() {
  const list = receiptGifts();
  const tbody = $('receipt-table').querySelector('tbody');
  clear(tbody);
  $('receipts-wrap').hidden = list.length === 0;
  $('receipt-print-all').hidden = list.length < 2;
  $('receipts-empty').textContent = list.length ? '' : $('receipt-large').checked ? 'No gifts of $250 or more in this month.' : 'No gifts in this month.';
  for (const g of list) {
    const tr = el('tr');
    tr.appendChild(el('td', null, formatDateShort(g.date)));
    tr.appendChild(el('td', null, donorName(g.donorId)));
    tr.appendChild(el('td', null, g.fund));
    tr.appendChild(el('td', 'num', formatMoney(g.amountCents)));
    const act = el('td', 'row-actions');
    act.appendChild(smallButton('Print receipt', () => printReceipts([g])));
    tr.appendChild(act);
    tbody.appendChild(tr);
  }
}

// ---------- printing ----------

function freeFooter() {
  return !isUnlocked();
}

function printNodes(nodes) {
  const root = $('print-root');
  clear(root);
  nodes.forEach((n) => root.appendChild(n));
  document.body.classList.toggle('has-print', nodes.length > 0);
  window.print();
}

function printReceipts(gifts) {
  state.settings = loadSettings();
  const nodes = gifts
    .map((g) => {
      const d = getDonor(state.log, g.donorId);
      return d ? buildReceipt(document, d, g, state.settings, { free: freeFooter(), logo: state.logo }) : null;
    })
    .filter(Boolean);
  if (!nodes.length) return;
  printNodes(nodes);
}

function printReport() {
  state.settings = loadSettings();
  const r = currentReport();
  if (!r || !r.giftCount) return;
  const [y, m] = r.month.split('-');
  const title = `Giving report, ${formatDateLong(`${y}-${m}-01`).replace(/ 1, /, ' ')}`;
  printNodes([buildReportPage(document, r, state.settings, { free: freeFooter(), logo: state.logo, title })]);
}

// ---------- statements ----------

function renderStatements() {
  const sel = $('stmt-year');
  const keep = sel.value;
  clear(sel);
  const years = [...new Set([thisYear(), ...yearsWithGifts(state.log)])].sort((a, b) => b - a);
  years.forEach((y) => {
    const o = document.createElement('option');
    o.value = String(y);
    o.textContent = String(y);
    sel.appendChild(o);
  });
  if (keep && years.includes(Number(keep))) sel.value = keep;
  else {
    // In January to March the year that just ended is the one most churches need.
    const prev = thisYear() - 1;
    sel.value = String(Number(todayISO().slice(5, 7)) <= 3 && years.includes(prev) ? prev : years[0]);
  }
  updateStatementLink();
}

function updateStatementLink() {
  const y = $('stmt-year').value;
  const gifts = state.log.gifts.filter((g) => g.date.startsWith(y + '-'));
  const donors = new Set(gifts.map((g) => g.donorId)).size;
  $('stmt-open').href = `app.html#log-${y}`;
  $('stmt-help').textContent = gifts.length
    ? `${plural(gifts.length, 'gift')} from ${plural(donors, 'donor')} in ${y}, totaling ${formatMoney(gifts.reduce((s, g) => s + g.amountCents, 0))}.`
    : `No gifts in ${y} yet.`;
  $('stmt-open').classList.toggle('is-disabled', !gifts.length);
  if (gifts.length) $('stmt-open').removeAttribute('aria-disabled');
  else $('stmt-open').setAttribute('aria-disabled', 'true');
}

// ---------- backup ----------

function renderBackup() {
  const t = Date.parse(state.log.lastBackupAt || '');
  $('last-backup').textContent = Number.isFinite(t)
    ? `Last backup saved ${formatDateLong(todayISO(new Date(t)))}.`
    : state.log.gifts.length ? 'No backup saved yet.' : '';
}

function saveBackup() {
  const now = new Date();
  download(backupFilename(now), exportBackup(state.log, now), 'application/json');
  persist(markBackedUp(state.log, now));
  toast('Backup file saved to your Downloads folder.');
}

async function onRestoreChosen(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  const msg = $('restore-msg');
  if (file.size > MAX_IMPORT_BYTES) {
    msg.textContent = 'That file is too large to be a Thankyear backup.';
    return;
  }
  const r = parseBackup(await file.text());
  if (r.error) {
    msg.textContent = r.error;
    return;
  }
  const now = `${plural(state.log.donors.length, 'donor')} and ${plural(state.log.gifts.length, 'gift')}`;
  const incoming = `${plural(r.donorCount, 'donor')} and ${plural(r.giftCount, 'gift')}`;
  if (state.log.gifts.length || state.log.donors.length) {
    if (!window.confirm(`Replace the gift log in this browser (${now}) with the backup (${incoming})?`)) return;
  }
  persist(r.log);
  msg.textContent = `Restored ${incoming}${r.skipped ? ` (${plural(r.skipped, 'damaged entry', 'damaged entries')} left out)` : ''}.`;
}

// ---------- import a giving export ----------

function decodeText(bytes) {
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    return new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes);
  }
  let text = new TextDecoder('utf-8').decode(bytes);
  if (text.includes('\uFFFD')) {
    try {
      text = new TextDecoder('windows-1252').decode(bytes);
    } catch {
      /* keep utf-8 */
    }
  }
  return text;
}

async function readRows(file) {
  if (/\.(xlsb|xls|ods|numbers)$/i.test(file.name)) return { error: 'Save the file as Excel Workbook (.xlsx) or CSV first, then import that.' };
  if (file.size > MAX_IMPORT_BYTES) return { error: 'That file is larger than 25 MB. Export one month or one year at a time.' };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isZip(bytes)) {
    const book = await readXlsx(bytes.buffer, { maxRows: 200020, maxColumns: 200, maxCellLength: 10000 });
    if (book.error) return { error: 'That workbook could not be read. Save it again as .xlsx or CSV and try once more.' };
    return { rows: book.rows };
  }
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf) return { error: 'Save the file as Excel Workbook (.xlsx) or CSV first, then import that.' };
  const parsed = parseCSV(decodeText(bytes), { maxRows: 200020, maxColumns: 200, maxCellLength: 10000 });
  if (parsed.error) return { error: 'That file could not be read as a spreadsheet. Check that it is a CSV or .xlsx file.' };
  return { rows: parsed.rows };
}

async function onImportChosen(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  $('import-preview').hidden = true;
  state.pendingImport = null;
  const msg = $('import-msg');
  msg.textContent = '';
  if (!file) return;
  let rows;
  try {
    const r = await readRows(file);
    if (r.error) {
      msg.textContent = r.error;
      return;
    }
    rows = r.rows;
  } catch {
    msg.textContent = 'That file could not be read.';
    return;
  }
  if (!rows || rows.length < 2) {
    msg.textContent = 'We could not find a header row followed by gifts in that file.';
    return;
  }
  const hi = detectHeaderRow(rows);
  const headers = rows[hi].map((h) => String(h ?? '').trim());
  const mapping = autoDetect(headers);
  const groupedCol = findGroupedNameColumn(rows[hi], rows.slice(hi + 1), mapping);
  if (groupedCol >= 0) mapping.name = groupedCol;
  const problems = mappingProblems(mapping);
  if (problems.length) {
    msg.textContent = 'We couldn\u2019t find the donor name, date and amount columns in that file. Rename the column headers to Name, Date and Amount, then import it again.';
    return;
  }
  const result = processRows(rows.slice(hi + 1), mapping, { taxYear: NaN, fillDown: groupedCol >= 0 });
  const preview = importGifts(state.log, result, limits());
  if (!preview.added) {
    msg.textContent = preview.skipped
      ? `No new gifts: all ${plural(preview.skipped, 'gift')} in that file are already in the log or have no date or amount.`
      : 'No gifts were found in that file.';
    return;
  }
  const total = preview.log.gifts.slice(state.log.gifts.length).reduce((s, g) => s + g.amountCents, 0);
  const parts = [`Found ${plural(preview.added, 'new gift')} totaling ${formatMoney(total)}`];
  if (preview.newDonors) parts.push(`${plural(preview.newDonors, 'new donor')}`);
  if (preview.skipped) parts.push(`${plural(preview.skipped, 'gift')} already in the log or incomplete, skipped`);
  if (preview.blockedDonors) parts.push(`${plural(preview.blockedDonors, 'donor')} left out because the free version holds ${LIMIT}`);
  $('import-preview-text').textContent = parts.join('; ') + '.';
  $('import-preview').hidden = false;
  state.pendingImport = result;
}

function confirmImport() {
  if (!state.pendingImport) return;
  const r = importGifts(state.log, state.pendingImport, limits());
  state.pendingImport = null;
  $('import-preview').hidden = true;
  persist(r.log);
  $('import-msg').textContent = `Added ${plural(r.added, 'gift')}${r.newDonors ? ` and ${plural(r.newDonors, 'new donor')}` : ''}.`;
  if (r.blockedDonors) showMonthlyPanel();
}

// ---------- unlock ----------

function onUnlockSubmit(e) {
  e.preventDefault();
  const input = $('unlock-input');
  const msg = $('unlock-msg');
  if (!isValidUnlockCode(input.value)) {
    msg.textContent = 'That code is not in a recognized format. A license key looks like ABCD1234-EF567890-ABCD1234-EF567890.';
    msg.classList.add('is-error');
    input.focus();
    return;
  }
  saveLicense(input.value, undefined, new Date(), 'monthly');
  msg.classList.remove('is-error');
  msg.textContent = 'Thankyear Monthly is unlocked in this browser.';
  $('monthly-panel').hidden = true;
  renderAll();
}

// ---------- wiring ----------

function renderAll() {
  renderPlan();
  renderDatalists();
  renderRecent();
  renderDonors();
  renderReport();
  renderReceipts();
  renderStatements();
  renderBackup();
}

function wire() {
  wireTabs();
  $('gift-form').addEventListener('submit', onGiftSubmit);
  $('gift-cancel').addEventListener('click', () => resetGiftForm());
  $('g-donor').addEventListener('input', updateDonorHelp);
  $('g-date').addEventListener('change', renderRecent);
  $('donor-form').addEventListener('submit', onDonorSubmit);
  $('donor-cancel').addEventListener('click', closeDonorForm);
  $('donor-delete').addEventListener('click', onDonorDelete);
  $('donor-add').addEventListener('click', () => openDonorForm(null));
  $('donor-filter').addEventListener('input', (e) => {
    state.donorQuery = e.target.value;
    renderDonors();
  });
  $('report-month').addEventListener('change', renderReport);
  $('report-print').addEventListener('click', printReport);
  $('receipt-month').addEventListener('change', renderReceipts);
  $('receipt-large').addEventListener('change', renderReceipts);
  $('receipt-print-all').addEventListener('click', () => printReceipts(receiptGifts()));
  $('stmt-year').addEventListener('change', updateStatementLink);
  $('stmt-open').addEventListener('click', (e) => {
    if ($('stmt-open').getAttribute('aria-disabled') === 'true') {
      e.preventDefault();
      toast('There are no gifts in that year yet.');
    }
  });
  $('backup-save').addEventListener('click', saveBackup);
  $('backup-alert-save').addEventListener('click', saveBackup);
  $('restore-input').addEventListener('change', onRestoreChosen);
  $('import-input').addEventListener('change', onImportChosen);
  $('import-confirm').addEventListener('click', confirmImport);
  $('import-cancel').addEventListener('click', () => {
    state.pendingImport = null;
    $('import-preview').hidden = true;
  });
  $('monthly-close').addEventListener('click', () => {
    $('monthly-panel').hidden = true;
  });
  $('unlock-form').addEventListener('submit', onUnlockSubmit);
  window.addEventListener('afterprint', () => document.body.classList.remove('has-print'));
  // Another tab (the statement maker) may change settings or the unlock.
  window.addEventListener('storage', () => {
    state.settings = loadSettings();
    state.log = loadLog();
    renderAll();
  });
}

function init() {
  document.querySelectorAll('[data-free-limit]').forEach((n) => {
    n.textContent = String(LIMIT);
  });
  document.querySelectorAll('[data-monthly-price]').forEach((n) => {
    n.textContent = config.monthlyPriceLabel || '$15 a month';
  });
  document.querySelectorAll('[data-yearly-price]').forEach((n) => {
    n.textContent = config.yearlyPriceLabel || '$150 a year';
  });
  const link = document.querySelector('.monthly-checkout-link');
  const soon = document.querySelector('.monthly-checkout-soon');
  if (config.monthlyCheckoutUrl) {
    link.href = config.monthlyCheckoutUrl;
    link.hidden = false;
  } else {
    soon.hidden = false;
  }
  document.querySelectorAll('[data-support-email]').forEach((n) => {
    if (!config.supportEmail) {
      n.hidden = true;
      return;
    }
    if (n.classList.contains('support-line')) n.hidden = !!config.monthlyCheckoutUrl;
    n.querySelectorAll('a').forEach((a) => {
      a.href = `mailto:${config.supportEmail}`;
      a.textContent = config.supportEmail;
    });
  });
  $('g-date').value = todayISO();
  $('report-month').value = thisMonth();
  $('receipt-month').value = thisMonth();
  wire();
  renderAll();
  showTab((location.hash || '').slice(1));
  initAnalytics();
  document.documentElement.dataset.ready = 'true';
}

init();
