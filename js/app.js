// Thankyear app: wires the three steps together.
// Privacy: imported gift data lives only in this page's memory. Only organization settings,
// the logo and the unlock are kept, in this browser's localStorage. Statements made from the
// Thankyear Monthly gift log read it from the same browser storage (giftlog.js). No network requests.
// Security: all file data is rendered with textContent (never innerHTML).

import { config } from './config.js';
import { parseCSV } from './csv.js';
import { readXlsx, isZip } from './xlsx.js';
import { FIELDS, autoDetect, detectHeaderRow, mappingProblems, findGroupedNameColumn } from './mapping.js';
import { processRows } from './donors.js';
import { parseAmount, parseDate, normalizeEIN } from './parse.js';
import { formatMoney, formatDateShort, plural, cityLine } from './format.js';
import { buildStatement } from './statement.js';
import { loadSettings, saveSettings, loadLogo, saveLogo, DEFAULT_MESSAGE } from './settings.js';
import { readLogoFile } from './logo.js';
import { isUnlocked, saveLicense, isValidUnlockCode, applyFreeLimit, LICENSE_KEY } from './license.js';
import { buildSummaryCSV, buildMailMergeCSV } from './exports.js';
import { SAMPLE_CSV, SAMPLE_FILENAME } from './sample-data.js';
import { initAnalytics } from './analytics.js';
import { loadLog, toStatementCSV } from './giftlog.js';

const $ = (id) => document.getElementById(id);
const LIMIT = Number.isFinite(config.freeDonorLimit) ? config.freeDonorLimit : 10;

// Input limits: generous for any church or small nonprofit, small enough that a wrong or broken
// file gets a clear message instead of freezing the tab.
const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_ROWS = 200000; // gift rows
const MAX_COLUMNS = 200;
const MAX_CELL_LENGTH = 10000; // characters in one cell
const MAX_LISTED_DONORS = 300; // donor list shows this many at a time; search finds the rest

const state = {
  step: 1,
  settings: loadSettings(),
  logo: loadLogo(),
  unlocked: isUnlocked(),
  source: null, // { name, isSample }
  parsed: null, // { rows, lines, delimiter }
  headerIndex: 0,
  headers: [],
  mapping: {},
  fillDown: false,
  grouped: false, // read as a QuickBooks-style report grouped by donor
  noDates: false, // the user confirmed the file has no gift dates
  problems: [],
  result: null,
  deselected: new Set(),
  previewKey: null,
  query: '',
  pendingAction: null,
};

// ---------- small helpers ----------

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null && text !== '') n.textContent = String(text);
  return n;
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

function columnLetter(i) {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Shorten text from the file for display (a cell can be very long). */
function short(value, max = 80) {
  const s = String(value ?? '');
  return s.length > max ? s.slice(0, max - 1) + '\u2026' : s;
}

function lineList(lines, max = 8) {
  const shown = lines.slice(0, max).join(', ');
  return lines.length > max ? `${shown} and ${lines.length - max} more` : shown;
}

function effectiveSettings() {
  const s = { ...state.settings };
  const ein = normalizeEIN(s.ein);
  s.ein = ein == null ? String(s.ein || '').trim() : ein;
  return s;
}

// ---------- Step navigation ----------

function canGoTo(step) {
  if (step <= 2) return true;
  return !!(state.result && state.result.donors.length);
}

function goTo(step, { focus = true } = {}) {
  if (!canGoTo(step)) return;
  state.step = step;
  for (let i = 1; i <= 3; i++) {
    $('step-' + i).hidden = i !== step;
  }
  if (step === 3) renderReview();
  updateStepper();
  if (focus) {
    window.scrollTo({ top: 0, behavior: 'auto' });
    $('step-' + step + '-title').focus({ preventScroll: true });
  }
}

function updateStepper() {
  document.querySelectorAll('.stepper-btn').forEach((b) => {
    const n = Number(b.dataset.goto);
    if (n === state.step) b.setAttribute('aria-current', 'step');
    else b.removeAttribute('aria-current');
    b.classList.toggle('is-done', n < state.step && (n === 1 || canGoTo(n + 1)));
    b.disabled = !canGoTo(n);
  });
  $('to-review').disabled = !canGoTo(3);
}

// ---------- Step 1: settings ----------

let saveTimer = null;
function persistSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const ok = saveSettings(state.settings);
    $('save-status').textContent = ok ? 'Saved in this browser.' : 'Could not save (browser storage is off). Your changes still apply until you close this tab.';
  }, 300);
}

function fillSettingsForm() {
  document.querySelectorAll('[data-setting]').forEach((input) => {
    const key = input.dataset.setting;
    const value = state.settings[key];
    if (input.type === 'radio') input.checked = input.value === value;
    else input.value = value ?? '';
  });
  validateEIN(false);
  renderLogo();
}

function validateEIN(reformat) {
  const input = $('set-ein');
  const raw = input.value.trim();
  const normalized = normalizeEIN(raw);
  const bad = raw !== '' && normalized == null;
  $('ein-error').hidden = !bad;
  if (bad) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
  if (reformat && normalized && normalized !== raw) {
    input.value = normalized;
    state.settings.ein = normalized;
    persistSettings();
  }
}

function onSettingInput(e) {
  const input = e.target;
  const key = input.dataset.setting;
  if (!key) return;
  if (input.type === 'radio' && !input.checked) return;
  let value = input.value;
  if (key === 'taxYear') {
    const n = parseInt(value, 10);
    if (!Number.isInteger(n) || n < 1990 || n > 2200) return;
    value = n;
  }
  state.settings[key] = value;
  if (key === 'ein') validateEIN(false);
  persistSettings();
  if (key === 'taxYear' && state.parsed) {
    recompute();
    renderImport();
  }
  if (state.step === 3) renderReview();
}

function renderLogo() {
  const img = $('logo-preview');
  if (state.logo) {
    img.src = state.logo;
    img.hidden = false;
    $('logo-remove').hidden = false;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    $('logo-remove').hidden = true;
  }
}

async function onLogoChosen(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const status = $('logo-status');
  status.textContent = '';
  try {
    const res = await readLogoFile(file);
    if (res.error) {
      status.textContent = res.error;
      return;
    }
    state.logo = res.dataUrl;
    if (!saveLogo(res.dataUrl)) status.textContent = 'This browser could not store the logo, so it will be used only until you close this tab.';
    renderLogo();
    if (state.step === 3) renderPreview();
  } catch {
    status.textContent = 'That image could not be read. Please try another file.';
  }
}

// ---------- Step 2: import ----------

function showImportError(message) {
  const box = $('import-error');
  box.textContent = message;
  box.hidden = !message;
}

function decodeFileBytes(buffer) {
  const bytes = new Uint8Array(buffer);
  // ZIP signature: .xlsx (read below) or .ods / .numbers (not supported), not text.
  if (isZip(bytes)) return { zip: true };
  // Old .xls, or a password-protected workbook (OLE2 compound file).
  if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return { excel: true };
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    return { text: new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes) };
  }
  let text = new TextDecoder('utf-8').decode(bytes);
  if (text.includes('\uFFFD')) {
    // Probably an older Windows export (Windows-1252), e.g. names with accents.
    try {
      text = new TextDecoder('windows-1252').decode(bytes);
    } catch {
      /* keep utf-8 */
    }
  }
  return { text };
}

const EXCEL_MESSAGE = 'Thankyear reads .xlsx workbooks and CSV files, but not this kind of file (an older .xls, a password-protected workbook, or a Numbers or OpenDocument file). In Excel choose File \u203a Save As (or Save a Copy) \u203a "Excel Workbook (.xlsx)" or "CSV UTF-8 (Comma delimited)", then upload that file. In Google Sheets choose File \u203a Download \u203a Microsoft Excel (.xlsx).';

const XLSX_ERRORS = {
  corrupt: () => 'That workbook could not be opened. It may be damaged, or still open and locked in Excel. Save it again as .xlsx (or as CSV UTF-8) and try once more.',
  unsupported: () => 'This browser cannot open Excel workbooks directly. Please update your browser, or in Excel choose File \u203a Save As \u203a "CSV UTF-8 (Comma delimited)" and upload the CSV file.',
  toobig: () => 'That workbook is too large to open here. Please copy only the year you need into a new workbook, or save it as CSV.',
  nosheet: () => 'We could not find a worksheet in that workbook. Check that it has a sheet with your gifts on it.',
};

async function handleFile(file) {
  if (!file) return;
  showImportError('');
  if (/\.(xlsb|xls|ods|numbers)$/i.test(file.name)) {
    showImportError(EXCEL_MESSAGE);
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    showImportError('That file is larger than 25 MB. Please export only the year you need.');
    return;
  }
  try {
    const buffer = await file.arrayBuffer();
    const decoded = decodeFileBytes(buffer);
    if (decoded.excel) {
      showImportError(EXCEL_MESSAGE);
      return;
    }
    if (decoded.zip) {
      await loadWorkbook(buffer, file.name);
      return;
    }
    loadText(decoded.text, file.name, false);
  } catch {
    showImportError('That file could not be read. Please check it is a CSV file and try again.');
  }
}

const PARSE_ERRORS = {
  rows: () => `This file has more than ${MAX_ROWS.toLocaleString('en-US')} rows. Thankyear works with up to ${MAX_ROWS.toLocaleString('en-US')} gifts at a time: export one year only, or split the file.`,
  columns: (line) => `Line ${line} has more than ${MAX_COLUMNS} columns, so this doesn\u2019t look like a list of gifts. Check that you chose the right file, or delete the columns you don\u2019t need.`,
  cell: (line) => `The value that starts on line ${line} is longer than ${MAX_CELL_LENGTH.toLocaleString('en-US')} characters. This usually means a quote mark (") is missing its closing partner. Fix that line in your spreadsheet and export the CSV again.`,
};

async function loadWorkbook(buffer, name) {
  const book = await readXlsx(buffer, { maxRows: MAX_ROWS + 20, maxColumns: MAX_COLUMNS, maxCellLength: MAX_CELL_LENGTH });
  if (book.error) {
    const kind = book.error.kind;
    if (PARSE_ERRORS[kind]) showImportError(PARSE_ERRORS[kind](book.error.line).replace(/^Line /, 'Row ').replace(/ on line /, ' on row ').replace(/export the CSV again/, 'try again'));
    else if (!/\.(xlsx|xlsm)$/i.test(name)) showImportError(EXCEL_MESSAGE);
    else showImportError((XLSX_ERRORS[kind] || XLSX_ERRORS.corrupt)());
    return false;
  }
  const label = book.sheetCount > 1 ? `${name} (sheet \u201c${book.sheetName}\u201d)` : name;
  return loadParsed({ rows: book.rows, lines: book.lines }, label, false);
}

function loadText(text, name, isSample) {
  showImportError('');
  if (text.length > MAX_FILE_BYTES) {
    showImportError('That is more than 25 MB of text. Please use only the year you need.');
    return false;
  }
  const parsed = parseCSV(text, { maxRows: MAX_ROWS + 20, maxColumns: MAX_COLUMNS, maxCellLength: MAX_CELL_LENGTH });
  if (parsed.error) {
    showImportError(PARSE_ERRORS[parsed.error.kind](parsed.error.line));
    return false;
  }
  return loadParsed(parsed, name, isSample);
}

function loadParsed(parsed, name, isSample) {
  showImportError('');
  if (parsed.rows.length < 2) {
    showImportError('We could not find a header row followed by at least one gift. Check that the file has column names in its first row.');
    return false;
  }
  state.source = { name: short(name, 120), isSample };
  state.parsed = parsed;
  state.headerIndex = detectHeaderRow(parsed.rows);
  const headerRow = parsed.rows[state.headerIndex];
  const width = Math.max(...parsed.rows.slice(state.headerIndex, state.headerIndex + 50).map((r) => r.length));
  state.headers = Array.from({ length: width }, (_, i) => String(headerRow[i] ?? '').trim() || `Column ${columnLetter(i)}`);
  state.mapping = autoDetect(state.headers);
  // QuickBooks "by customer" reports: names sit in an unlabeled first column above each donor's gifts.
  const groupedCol = findGroupedNameColumn(headerRow, parsed.rows.slice(state.headerIndex + 1), state.mapping);
  state.grouped = groupedCol >= 0;
  if (state.grouped) {
    state.mapping.name = groupedCol;
    state.headers[groupedCol] = `${state.headers[groupedCol]} (donor names)`;
  }
  state.fillDown = state.grouped;
  $('fill-down').checked = state.grouped;
  state.noDates = false;
  $('no-dates').checked = false;
  state.deselected = new Set();
  state.previewKey = null;
  state.query = '';
  $('donor-search').value = '';
  recompute();
  buildMappingGrid();
  renderImport();
  return true;
}

function recompute() {
  if (!state.parsed) return;
  const dataRows = state.parsed.rows.slice(state.headerIndex + 1);
  const lines = state.parsed.lines.slice(state.headerIndex + 1);
  const noDates = state.noDates && !(state.mapping.date >= 0);
  state.problems = mappingProblems(state.mapping, { noDates });
  state.result = state.problems.length
    ? null
    : processRows(dataRows, state.mapping, { taxYear: state.settings.taxYear, fillDown: state.fillDown, noDates, lines });
  // A donor whose refunds bring the total to $0 or less should not get a statement by default.
  if (state.result) {
    for (const d of state.result.donors) if (d.totalCents <= 0 && !d.nonCashCount) state.deselected.add(d.key);
  }
  $('no-dates-line').hidden = state.mapping.date >= 0;
  updateStepper();
}

function sampleValue(col) {
  if (col < 0 || !state.parsed) return '';
  const rows = state.parsed.rows.slice(state.headerIndex + 1, state.headerIndex + 30);
  for (const r of rows) {
    const v = String(r[col] ?? '').trim();
    if (v) return v;
  }
  return '';
}

function buildMappingGrid() {
  const grid = $('mapping-grid');
  clear(grid);
  const groups = { donor: 'Donor', address: 'Mailing address', gift: 'Gift' };
  let lastGroup = null;
  for (const f of FIELDS) {
    if (f.group !== lastGroup) {
      grid.appendChild(el('div', 'map-group-title', groups[f.group]));
      lastGroup = f.group;
    }
    const wrap = el('div', 'map-field');
    const id = 'map-' + f.key;
    const label = el('label', null, f.label);
    label.htmlFor = id;
    if (f.required || f.key === 'name') {
      label.appendChild(document.createTextNode(' '));
      label.appendChild(el('span', 'req', f.key === 'name' ? '(or first/last)' : 'required'));
    }
    const select = el('select');
    select.id = id;
    select.dataset.field = f.key;
    const none = el('option', null, '\u2014 Not in my file \u2014');
    none.value = '-1';
    select.appendChild(none);
    state.headers.forEach((h, i) => {
      const opt = el('option', null, `${columnLetter(i)}: ${short(h, 60)}`);
      opt.value = String(i);
      select.appendChild(opt);
    });
    select.value = String(state.mapping[f.key] ?? -1);
    const sample = el('span', 'map-sample');
    sample.id = id + '-sample';
    wrap.appendChild(label);
    wrap.appendChild(select);
    wrap.appendChild(sample);
    grid.appendChild(wrap);
  }
  updateMappingSamples();
}

function updateMappingSamples() {
  for (const f of FIELDS) {
    const col = state.mapping[f.key] ?? -1;
    const sample = $('map-' + f.key + '-sample');
    const select = $('map-' + f.key);
    if (!sample || !select) continue;
    const v = sampleValue(col);
    sample.textContent = col >= 0 ? (v ? `e.g. ${short(v, 60)}` : '(empty in the first rows)') : '';
    select.parentElement.classList.toggle('is-mapped', col >= 0);
  }
}

function onMappingChange(e) {
  const select = e.target.closest('select[data-field]');
  if (!select) return;
  const key = select.dataset.field;
  const col = Number(select.value);
  // One column feeds one field: clear any other field using it.
  if (col >= 0) {
    for (const k of Object.keys(state.mapping)) {
      if (k !== key && state.mapping[k] === col) {
        state.mapping[k] = -1;
        const other = $('map-' + k);
        if (other) other.value = '-1';
      }
    }
  }
  state.mapping[key] = col;
  updateMappingSamples();
  recompute();
  renderImport();
}

function addFinding(list, kind, text, action) {
  const li = el('li', kind);
  li.appendChild(el('span', 'findings-text', text));
  if (action) li.appendChild(action);
  list.appendChild(li);
}

function renderImport() {
  const has = !!state.parsed;
  $('import-result').hidden = !has;
  if (!has) return;
  $('file-name').textContent = state.source.name;
  $('sample-tag').hidden = !state.source.isSample;
  const dataCount = state.parsed.rows.length - state.headerIndex - 1;
  const delimName = { ',': 'commas', ';': 'semicolons', '\t': 'tabs', '|': 'pipes' }[state.parsed.delimiter] || 'commas';
  $('file-stats').textContent = `${plural(dataCount, 'row')} \u00b7 ${plural(state.headers.length, 'column')} \u00b7 separated by ${delimName}` + (state.headerIndex > 0 ? ` \u00b7 header found on line ${state.parsed.lines[state.headerIndex]}` : '');

  const probBox = $('mapping-problems');
  clear(probBox);
  if (state.problems.length) {
    state.problems.forEach((p) => probBox.appendChild(el('p', null, p)));
    probBox.hidden = false;
  } else {
    probBox.hidden = true;
  }

  renderFindings();
  renderPreviewTable();
  updateStepper();
}

function countList(counts) {
  return Object.entries(counts)
    .sort((x, y) => y[1] - x[1])
    .map(([k, n]) => `${short(k, 30)}: ${n}`)
    .join(', ');
}

function renderFindings() {
  const list = $('findings');
  clear(list);
  const r = state.result;
  const year = state.settings.taxYear;
  if (!r) {
    addFinding(list, 'error', 'Match the required columns above to see your donors.');
    return;
  }
  const w = r.warnings;
  if (r.donors.length) {
    addFinding(list, 'ok', `${plural(r.summary.giftCount, 'gift')} from ${plural(r.summary.donorCount, 'donor')} in ${year}, totaling ${formatMoney(r.summary.grandTotalCents)}.`);
  } else {
    const otherYears = Object.entries(r.yearCounts).filter(([y]) => Number(y) !== Number(year)).sort((a, b) => b[1] - a[1]);
    let action = null;
    if (otherYears.length) {
      const [bestYear] = otherYears[0];
      action = el('button', 'btn btn-secondary btn-sm', `Use ${bestYear} instead`);
      action.type = 'button';
      action.addEventListener('click', () => {
        state.settings.taxYear = Number(bestYear);
        $('set-taxYear').value = bestYear;
        persistSettings();
        recompute();
        renderImport();
      });
    }
    const found = otherYears.map(([y, n]) => `${y}: ${n}`).join(', ');
    addFinding(list, 'error', `No gifts dated in ${year} were found.` + (found ? ` Your file has gifts in ${found}.` : ''), action);
  }
  if (state.grouped) {
    addFinding(list, 'info', 'Read as a report grouped by donor (like QuickBooks \u201cSales by Customer Detail\u201d): each gift takes the donor name from the heading row above it, and \u201cTotal\u201d rows are skipped. Compare a few donor totals with your report.');
  }
  if (r.noDates) {
    addFinding(list, 'warn', `No date column: every row is counted as a ${year} gift, and statements list amounts without dates. Make sure this file holds only ${year} gifts.`);
  }
  if (r.decimalComma) addFinding(list, 'info', 'Amounts were read with a decimal comma (1.234,50 means 1,234.50).');
  if (w.outsideYear) {
    const years = Object.entries(r.yearCounts).filter(([y]) => Number(y) !== Number(year)).map(([y, n]) => `${y}: ${n}`).join(', ');
    addFinding(list, 'info', `${plural(w.outsideYear, 'gift')} dated outside ${year} left out (${years}).`);
  }
  if (w.excludedStatus.length) {
    addFinding(list, 'warn', `${plural(w.excludedStatus.length, 'row')} with a status that means the money wasn\u2019t received or was returned (${countList(w.statusCounts)}), left out (line ${lineList(w.excludedStatus)}).`);
  }
  if (w.otherCurrency.length) {
    addFinding(list, 'warn', `${plural(w.otherCurrency.length, 'gift')} in another currency (${countList(w.currencyCounts)}), left out (line ${lineList(w.otherCurrency)}). Statements are in US dollars: if these gifts belong on them, enter them in dollars in your file.`);
  }
  if (w.negative.length) {
    addFinding(list, 'warn', `${plural(w.negative.length, 'negative amount')} (refunds or reversals) subtracted from donor totals (line ${lineList(w.negative)}). Check those donors\u2019 statements.`);
  }
  const notPositive = r.donors.filter((d) => d.totalCents <= 0 && !d.nonCashCount);
  if (notPositive.length) {
    const names = notPositive.slice(0, 5).map((d) => short(d.name, 40)).join(', ') + (notPositive.length > 5 ? ` and ${notPositive.length - 5} more` : '');
    addFinding(list, 'warn', `${plural(notPositive.length, 'donor')} with a total of $0.00 or less after refunds (${names}). They are unselected in step 3.`);
  }
  if (w.badAmount.length) addFinding(list, 'warn', `${plural(w.badAmount.length, 'row')} with an amount we could not read, left out (line ${lineList(w.badAmount)}).`);
  if (w.missingAmount.length) addFinding(list, 'warn', `${plural(w.missingAmount.length, 'row')} with no amount and no description, left out (line ${lineList(w.missingAmount)}).`);
  if (w.badDate.length) addFinding(list, 'warn', `${plural(w.badDate.length, 'row')} with a date we could not read, left out (line ${lineList(w.badDate)}). Dates like 01/31/2026, 2026-01-31, 31.01.2026 or Jan 31, 2026 work.`);
  if (w.missingDate.length) addFinding(list, 'warn', `${plural(w.missingDate.length, 'row')} with no date, left out (line ${lineList(w.missingDate)}).`);
  if (w.noName.length) {
    let action = null;
    // Only offer to fill names down when the file has donor heading rows. In a flat export
    // (PayPal, for example) a nameless row is a transfer or fee, not the previous donor's gift.
    if (!state.fillDown && w.headingRows > 0) {
      action = el('button', 'btn btn-secondary btn-sm', 'Fill names from the row above');
      action.type = 'button';
      action.addEventListener('click', () => {
        state.fillDown = true;
        $('fill-down').checked = true;
        recompute();
        renderImport();
      });
    }
    addFinding(list, 'warn', `${plural(w.noName.length, 'row')} with no donor name, left out (line ${lineList(w.noName)}).`, action);
  }
  if (w.badGoodsValue.length) addFinding(list, 'warn', `${plural(w.badGoodsValue.length, 'row')} with a goods/services value we could not read; treated as none (line ${lineList(w.badGoodsValue)}).`);
  if (w.goodsNoDescription.length) {
    addFinding(list, 'warn', `${plural(w.goodsNoDescription.length, 'gift')} with a goods/services value but no description (line ${lineList(w.goodsNoDescription)}). The acknowledgment must describe what the donor received: add it in a Description column.`);
  }
  if (r.possibleDuplicates.length) {
    const shown = r.possibleDuplicates.slice(0, 5).map((g) => g.map((n) => `\u201c${short(n, 40)}\u201d`).join(' and ')).join('; ');
    const more = r.possibleDuplicates.length > 5 ? ` (and ${r.possibleDuplicates.length - 5} more)` : '';
    addFinding(list, 'warn', `Possibly the same donor listed separately: ${shown}${more}. If so, make the name and address match in your file.`);
  }
  if (w.skippedTotals) addFinding(list, 'info', `${plural(w.skippedTotals, 'total row')} skipped.`);
  if (w.headingRows) addFinding(list, 'info', `${plural(w.headingRows, 'row')} with a name but no date or amount skipped (treated as headings).`);
  if (r.donors.length) {
    const noAddress = r.donors.filter((d) => !d.address1).length;
    if (noAddress) addFinding(list, 'info', `${plural(noAddress, 'donor')} with no street address. Their statements print without a mailing address.`);
  }
}

function renderPreviewTable() {
  const table = $('preview-table');
  clear(table);
  const thead = el('thead');
  const tr = el('tr');
  ['Line', 'Donor', 'Date', 'Amount', 'Fund', 'Address'].forEach((h) => {
    const th = el('th', h === 'Amount' ? 'num' : null, h);
    th.scope = 'col';
    tr.appendChild(th);
  });
  thead.appendChild(tr);
  table.appendChild(thead);
  const tbody = el('tbody');
  const get = (row, key) => {
    const c = state.mapping[key];
    return c >= 0 ? String(row[c] ?? '').trim() : '';
  };
  const rows = state.parsed.rows.slice(state.headerIndex + 1, state.headerIndex + 9);
  const lines = state.parsed.lines.slice(state.headerIndex + 1, state.headerIndex + 9);
  rows.forEach((row, i) => {
    const r = el('tr');
    r.appendChild(el('td', 'muted', String(lines[i])));
    const name = get(row, 'name') || [get(row, 'firstName'), get(row, 'lastName')].filter(Boolean).join(' ');
    r.appendChild(el('td', name ? null : 'bad', name ? short(name) : '(no name)'));
    const rawDate = get(row, 'date');
    const date = parseDate(rawDate);
    const noDates = state.result && state.result.noDates;
    r.appendChild(el('td', date || noDates ? null : 'bad', date ? formatDateShort(date) : noDates ? '\u2014' : rawDate ? `unreadable: ${short(rawDate, 40)}` : '(no date)'));
    const rawAmount = get(row, 'amount');
    const amount = parseAmount(rawAmount, { decimalComma: !!(state.result && state.result.decimalComma) });
    const desc = get(row, 'description');
    let amountText;
    let amountClass = 'num';
    if (amount != null) amountText = formatMoney(Math.round(amount * 100));
    else if (!rawAmount && desc) amountText = `Non-cash: ${short(desc)}`;
    else {
      amountText = rawAmount ? `unreadable: ${short(rawAmount, 40)}` : '(no amount)';
      amountClass = 'num bad';
    }
    r.appendChild(el('td', amountClass, amountText));
    r.appendChild(el('td', null, short(get(row, 'fund'))));
    r.appendChild(el('td', null, short([get(row, 'address1'), cityLine(get(row, 'city'), get(row, 'state'), get(row, 'zip'))].filter(Boolean).join(', '), 120)));
    tbody.appendChild(r);
  });
  table.appendChild(tbody);
}

// ---------- Step 3: review ----------

function donors() {
  return state.result ? state.result.donors : [];
}

function selectedDonors() {
  return donors().filter((d) => !state.deselected.has(d.key));
}

function matchesQuery(d, q) {
  if (!q) return true;
  const hay = [d.name, d.email, d.id, d.address1, d.city, d.zip].join(' ').toLowerCase();
  return hay.includes(q);
}

function visibleDonors() {
  const q = state.query.trim().toLowerCase();
  return donors().filter((d) => matchesQuery(d, q));
}

function renderReview() {
  const r = state.result;
  if (!r) return;
  $('sum-donors').textContent = r.summary.donorCount.toLocaleString('en-US');
  $('sum-gifts').textContent = r.summary.giftCount.toLocaleString('en-US');
  $('sum-total').textContent = formatMoney(r.summary.grandTotalCents);
  $('sum-large').textContent = r.summary.largeGiftDonorCount.toLocaleString('en-US');
  $('org-missing').hidden = !!state.settings.orgName.trim();
  renderLicense();
  renderDonorList();
  if (!state.previewKey || !donors().some((d) => d.key === state.previewKey)) {
    state.previewKey = donors()[0] ? donors()[0].key : null;
  }
  renderPreview();
}

function renderLicense() {
  state.unlocked = isUnlocked();
  $('license-free').hidden = state.unlocked;
  $('license-full').hidden = !state.unlocked;
  $('unlock-box').hidden = state.unlocked;
  if (state.unlocked) $('upgrade-panel').hidden = true;
  document.querySelectorAll('.checkout-link').forEach((a) => {
    a.hidden = !config.checkoutUrl;
    if (config.checkoutUrl) {
      a.href = config.checkoutUrl;
      a.target = '_self';
      a.textContent = a.closest('#upgrade-panel') ? `Unlock for ${config.priceLabel}` : `Unlock unlimited for ${config.priceLabel}`;
    }
  });
  document.querySelectorAll('.checkout-soon').forEach((n) => {
    n.hidden = !!config.checkoutUrl;
  });
  document.querySelectorAll('.support-line').forEach((p) => {
    p.hidden = !!config.checkoutUrl || !config.supportEmail;
  });
}

function updateSelectionUI() {
  const sel = selectedDonors().length;
  const total = donors().length;
  $('selected-count').textContent = `${sel} of ${total} selected`;
  const printBtn = $('print-btn');
  printBtn.textContent = sel === 1 ? 'Print 1 statement' : `Print ${sel.toLocaleString('en-US')} statements`;
  printBtn.disabled = sel === 0;
  $('export-summary').disabled = sel === 0;
  $('export-merge').disabled = sel === 0;
}

function renderDonorList() {
  const list = $('donor-list');
  clear(list);
  const visible = visibleDonors();
  $('list-empty').hidden = visible.length > 0;
  // Rendering thousands of rows makes typing in the search box slow; show a page and let search find the rest.
  const shown = visible.slice(0, MAX_LISTED_DONORS);
  const more = $('list-more');
  more.hidden = visible.length <= shown.length;
  more.textContent = `Showing ${shown.length.toLocaleString('en-US')} of ${visible.length.toLocaleString('en-US')} donors. Search to find the others. Select all and Select none apply to all ${visible.length.toLocaleString('en-US')}.`;
  const frag = document.createDocumentFragment();
  shown.forEach((d, i) => {
    const li = el('li', 'donor-item' + (d.key === state.previewKey ? ' is-active' : ''));
    li.dataset.key = d.key;
    const check = el('label', 'donor-check');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = !state.deselected.has(d.key);
    box.dataset.key = d.key;
    box.id = 'donor-check-' + i;
    check.appendChild(box);
    check.appendChild(el('span', 'visually-hidden', `Include ${d.name}`));
    li.appendChild(check);

    const open = el('button', 'donor-open');
    open.type = 'button';
    open.dataset.key = d.key;
    open.setAttribute('aria-label', `Preview statement for ${d.name}`);
    if (d.key === state.previewKey) open.setAttribute('aria-current', 'true');
    open.appendChild(el('span', 'donor-name', d.name));
    const meta = el('span', 'donor-meta');
    meta.appendChild(el('span', null, `${plural(d.giftCount, 'gift')} \u00b7 ${formatMoney(d.totalCents)}`));
    if (d.hasLargeGift) meta.appendChild(el('span', 'flag flag-large', '$250+ gift'));
    if (d.hasQuidProQuo) meta.appendChild(el('span', 'flag flag-info', 'Goods/services'));
    if (d.nonCashCount) meta.appendChild(el('span', 'flag flag-info', 'Non-cash'));
    if (d.hasNegative) meta.appendChild(el('span', 'flag flag-warn', 'Refund'));
    if (!d.address1) meta.appendChild(el('span', 'flag', 'No address'));
    open.appendChild(meta);
    li.appendChild(open);
    frag.appendChild(li);
  });
  list.appendChild(frag);
  updateSelectionUI();
}

function renderPreview() {
  const box = $('preview-scale');
  clear(box);
  const d = donors().find((x) => x.key === state.previewKey);
  $('preview-title').textContent = d ? `Preview: ${d.name}` : 'Preview';
  if (!d) return;
  box.appendChild(buildStatement(document, d, effectiveSettings(), { free: !state.unlocked, logo: state.logo }));
  fitPreview();
}

function fitPreview() {
  const frame = $('preview-frame');
  const sizer = $('preview-sizer');
  const box = $('preview-scale');
  const st = box.firstElementChild;
  if (!st || frame.offsetParent === null) return;
  const styles = getComputedStyle(frame);
  const avail = frame.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight);
  const natural = st.offsetWidth || 816;
  const scale = Math.min(1, avail / natural);
  box.style.transform = `scale(${scale})`;
  sizer.style.height = `${Math.ceil(st.offsetHeight * scale)}px`;
}

function setPreview(key, { scroll = false } = {}) {
  state.previewKey = key;
  document.querySelectorAll('.donor-item').forEach((li) => {
    const active = li.dataset.key === key;
    li.classList.toggle('is-active', active);
    const btn = li.querySelector('.donor-open');
    if (active) btn.setAttribute('aria-current', 'true');
    else btn.removeAttribute('aria-current');
  });
  renderPreview();
  if (scroll && window.matchMedia('(max-width: 980px)').matches) {
    $('preview-panel').scrollIntoView({ block: 'start' });
  }
}

// ---------- Printing, exports and the free limit ----------

function fillPrintRoot(list) {
  const root = $('print-root');
  clear(root);
  const settings = effectiveSettings();
  const frag = document.createDocumentFragment();
  for (const d of list) frag.appendChild(buildStatement(document, d, settings, { free: !state.unlocked, logo: state.logo }));
  root.appendChild(frag);
  document.body.classList.toggle('has-print', list.length > 0);
}

function limitedSelection() {
  return applyFreeLimit(selectedDonors(), { unlocked: isUnlocked(), limit: LIMIT });
}

const ACTION_LABELS = {
  print: (n) => `Print the first ${n} for free`,
  summary: (n) => `Export the first ${n} for free`,
  merge: (n) => `Export the first ${n} for free`,
};

function showUpgrade(action, count) {
  state.pendingAction = action;
  $('upgrade-count').textContent = count.toLocaleString('en-US');
  $('limited-action').textContent = ACTION_LABELS[action](LIMIT);
  renderLicense();
  const panel = $('upgrade-panel');
  panel.hidden = false;
  panel.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  panel.focus({ preventScroll: true });
}

function runAction(action, { allowLimited = false } = {}) {
  const sel = selectedDonors();
  if (!sel.length) {
    toast('Select at least one donor first.');
    return;
  }
  const { allowed, limited } = limitedSelection();
  if (limited && !allowLimited) {
    showUpgrade(action, sel.length);
    return;
  }
  if (action === 'print') {
    fillPrintRoot(allowed);
    window.print();
  } else if (action === 'summary') {
    download(`thankyear-summary-${state.settings.taxYear}.csv`, buildSummaryCSV(allowed));
    toast(`Exported ${plural(allowed.length, 'donor')}.`);
  } else if (action === 'merge') {
    download(`thankyear-mail-merge-${state.settings.taxYear}.csv`, buildMailMergeCSV(allowed, effectiveSettings()));
    toast(`Exported ${plural(allowed.length, 'donor')}.`);
  }
}

function download(filename, text) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = filename;
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1000);
}

function onUnlockSubmit(e) {
  e.preventDefault();
  const input = $('unlock-input');
  const msg = $('unlock-msg');
  const code = input.value.trim();
  msg.classList.remove('is-error', 'is-ok');
  if (!isValidUnlockCode(code)) {
    msg.textContent = 'That code is not in a recognised format. Paste the Gumroad license key from your receipt (like ABCD1234-EF567890-ABCD1234-EF567890) or the code from your thank-you page.';
    msg.classList.add('is-error');
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  input.removeAttribute('aria-invalid');
  saveLicense(code);
  state.unlocked = true;
  msg.textContent = '';
  $('upgrade-panel').hidden = true;
  renderReview();
  toast('Unlocked. Thank you for supporting Thankyear!');
}

// ---------- Event wiring ----------

function wire() {
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-goto]');
    if (go && !go.disabled) goTo(Number(go.dataset.goto));
  });

  // Step 1
  const s1 = $('step-1');
  s1.addEventListener('input', onSettingInput);
  s1.addEventListener('change', onSettingInput);
  $('set-ein').addEventListener('blur', () => validateEIN(true));
  $('message-reset').addEventListener('click', () => {
    state.settings.message = DEFAULT_MESSAGE;
    $('set-message').value = DEFAULT_MESSAGE;
    persistSettings();
  });
  $('logo-input').addEventListener('change', onLogoChosen);
  $('logo-remove').addEventListener('click', () => {
    state.logo = '';
    saveLogo('');
    $('logo-status').textContent = '';
    renderLogo();
  });

  // Step 2
  $('file-input').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    handleFile(f);
    e.target.value = '';
  });
  const dz = $('dropzone');
  ['dragenter', 'dragover'].forEach((t) =>
    dz.addEventListener(t, (e) => {
      e.preventDefault();
      dz.classList.add('is-over');
    }),
  );
  ['dragleave', 'drop'].forEach((t) => dz.addEventListener(t, () => dz.classList.remove('is-over')));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    handleFile(f);
  });
  // Dropping a file anywhere else should not navigate away from the app.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  $('paste-use').addEventListener('click', () => {
    const text = $('paste-input').value;
    if (!text.trim()) {
      showImportError('Paste your rows into the box first (including the header row).');
      return;
    }
    loadText(text, 'Pasted data', false);
  });
  $('sample-load').addEventListener('click', () => loadText(SAMPLE_CSV, SAMPLE_FILENAME, true));
  $('sample-download').addEventListener('click', () => download(SAMPLE_FILENAME, SAMPLE_CSV));
  $('mapping-grid').addEventListener('change', onMappingChange);
  $('fill-down').addEventListener('change', (e) => {
    state.fillDown = e.target.checked;
    recompute();
    renderImport();
  });
  $('no-dates').addEventListener('change', (e) => {
    state.noDates = e.target.checked;
    recompute();
    renderImport();
  });

  // Step 3
  $('donor-search').addEventListener('input', (e) => {
    state.query = e.target.value;
    renderDonorList();
  });
  $('select-all').addEventListener('click', () => {
    visibleDonors().forEach((d) => state.deselected.delete(d.key));
    renderDonorList();
  });
  $('select-none').addEventListener('click', () => {
    visibleDonors().forEach((d) => state.deselected.add(d.key));
    renderDonorList();
  });
  $('donor-list').addEventListener('change', (e) => {
    const box = e.target.closest('input[type=checkbox][data-key]');
    if (!box) return;
    if (box.checked) state.deselected.delete(box.dataset.key);
    else state.deselected.add(box.dataset.key);
    updateSelectionUI();
  });
  $('donor-list').addEventListener('click', (e) => {
    const btn = e.target.closest('.donor-open');
    if (btn) setPreview(btn.dataset.key, { scroll: true });
  });
  $('print-btn').addEventListener('click', () => runAction('print'));
  $('export-summary').addEventListener('click', () => runAction('summary'));
  $('export-merge').addEventListener('click', () => runAction('merge'));
  $('limited-action').addEventListener('click', () => {
    const action = state.pendingAction || 'print';
    $('upgrade-panel').hidden = true;
    runAction(action, { allowLimited: true });
  });
  $('upgrade-close').addEventListener('click', () => {
    $('upgrade-panel').hidden = true;
    $('print-btn').focus();
  });
  $('unlock-form').addEventListener('submit', onUnlockSubmit);

  // Ctrl+P / browser menu printing: print the current (limited) selection.
  window.addEventListener('beforeprint', () => {
    if (!$('print-root').firstChild && state.step === 3 && state.result) fillPrintRoot(limitedSelection().allowed);
  });
  window.addEventListener('afterprint', () => {
    clear($('print-root'));
    document.body.classList.remove('has-print');
  });

  // Unlocked in another tab (thanks.html)?
  window.addEventListener('storage', (e) => {
    if (e.key === LICENSE_KEY && state.step === 3) renderReview();
  });

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => fitPreview()).observe($('preview-frame'));
  } else {
    window.addEventListener('resize', fitPreview);
  }
}

// Thankyear Monthly: statements straight from the gift log (log.html), which is kept in this browser.
function loadFromGiftLog(year) {
  const log = loadLog();
  const gifts = log.gifts.filter((g) => g.date.startsWith(String(year) + '-'));
  if (!gifts.length) {
    goTo(2, { focus: false });
    showImportError(`The gift log in this browser has no gifts in ${year}. Enter gifts on the Gift log page, or import a spreadsheet here.`);
    return;
  }
  state.settings.taxYear = year;
  $('set-taxYear').value = String(year);
  persistSettings();
  if (loadText(toStatementCSV(log, year), `Gift log, ${year}`, false)) goTo(state.settings.orgName ? 3 : 1, { focus: false });
}

function init() {
  document.querySelectorAll('[data-free-limit]').forEach((n) => {
    n.textContent = String(LIMIT);
  });
  document.querySelectorAll('[data-price]').forEach((n) => {
    n.textContent = config.priceLabel;
  });
  document.querySelectorAll('[data-support-email]').forEach((n) => {
    if (!config.supportEmail) {
      n.hidden = true;
      n.classList.add('no-email');
      return;
    }
    n.querySelectorAll('a').forEach((a) => {
      a.href = `mailto:${config.supportEmail}`;
      a.textContent = config.supportEmail;
    });
  });
  fillSettingsForm();
  wire();
  updateStepper();
  if (location.hash === '#sample') {
    loadText(SAMPLE_CSV, SAMPLE_FILENAME, true);
    goTo(3, { focus: false });
  } else if (/^#log(-\d{4})?$/.test(location.hash)) {
    loadFromGiftLog(Number(location.hash.slice(5)) || state.settings.taxYear);
  }
  initAnalytics();
  document.documentElement.dataset.ready = 'true';
}

init();
