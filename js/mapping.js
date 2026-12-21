// Column mapping: which CSV column holds which piece of information.
// Auto-detection matches header names against synonyms, exact matches first.

export const FIELDS = [
  { key: 'donorId', label: 'Donor ID / envelope #', group: 'donor',
    synonyms: ['donor id', 'donor number', 'id', 'member id', 'member number', 'envelope number', 'envelope', 'envelope id', 'giver id', 'constituent id', 'account number', 'customer id', 'contact id', 'person id', 'household id', 'giver number'] },
  { key: 'firstName', label: 'First name', group: 'donor',
    synonyms: ['first name', 'first', 'given name', 'firstname', 'fname', 'donor first name'] },
  { key: 'lastName', label: 'Last name', group: 'donor',
    synonyms: ['last name', 'last', 'surname', 'family name', 'lastname', 'lname', 'donor last name'] },
  { key: 'name', label: 'Donor name', group: 'donor',
    synonyms: ['donor', 'donor name', 'name', 'full name', 'giver', 'giver name', 'member', 'member name', 'contributor', 'contributor name', 'received from', 'customer', 'customer name', 'payer', 'payer name', 'display name', 'household', 'household name', 'from', 'constituent', 'contact', 'contact name', 'person', 'person name', 'donor full name'] },
  { key: 'email', label: 'Email', group: 'donor',
    synonyms: ['email', 'e mail', 'email address', 'e mail address', 'donor email'] },
  { key: 'address1', label: 'Street address', group: 'address',
    synonyms: ['address', 'street', 'address 1', 'address1', 'address line 1', 'street address', 'mailing address', 'street 1', 'addr', 'addr1', 'home address'] },
  { key: 'address2', label: 'Address line 2', group: 'address',
    synonyms: ['address 2', 'address2', 'address line 2', 'street 2', 'apt', 'apartment', 'suite', 'unit', 'addr2'] },
  { key: 'city', label: 'City', group: 'address', synonyms: ['city', 'town', 'city town'] },
  { key: 'state', label: 'State', group: 'address', synonyms: ['state', 'province', 'st', 'region', 'state province'] },
  { key: 'zip', label: 'ZIP / postal code', group: 'address',
    synonyms: ['zip', 'zip code', 'zipcode', 'postal', 'postal code', 'postcode', 'zip postal code', 'zip postal'] },
  { key: 'date', label: 'Gift date', group: 'gift', required: true,
    synonyms: ['date', 'gift date', 'received', 'date received', 'received date', 'donation date', 'contribution date', 'transaction date', 'deposit date', 'payment date', 'txn date', 'posted date', 'posting date'] },
  { key: 'amount', label: 'Amount', group: 'gift', required: true,
    synonyms: ['amount', 'gift', 'gift amount', 'donation', 'donation amount', 'contribution', 'contribution amount', 'total', 'amount received', 'payment amount', 'gross', 'gross amount', 'sum'] },
  { key: 'fund', label: 'Fund / designation', group: 'gift',
    synonyms: ['fund', 'designation', 'category', 'purpose', 'campaign', 'fund name', 'designated to', 'class', 'item', 'product service', 'giving type', 'fund designation', 'item title'] },
  { key: 'method', label: 'Payment method', group: 'gift',
    synonyms: ['method', 'payment type', 'payment method', 'pay method', 'type', 'tender', 'gift type', 'payment', 'source'] },
  { key: 'checkNumber', label: 'Check #', group: 'gift',
    synonyms: ['check number', 'check', 'check no', 'cheque number', 'check num', 'cheque', 'cheque no'] },
  { key: 'currency', label: 'Currency (rows not in US dollars are left out)', group: 'gift',
    synonyms: ['currency', 'currency code', 'curr', 'iso currency code', 'settlement currency'] },
  { key: 'status', label: 'Status (failed, pending and refunded rows are left out)', group: 'gift',
    synonyms: ['status', 'payment status', 'transaction status', 'donation status', 'gift status', 'charge status'] },
  { key: 'memo', label: 'Memo (not printed)', group: 'gift', synonyms: ['memo', 'note', 'notes', 'comment', 'comments', 'memo description'] },
  { key: 'description', label: 'Description (non-cash gift or goods/services)', group: 'gift',
    synonyms: ['description', 'non cash description', 'noncash description', 'in kind description', 'item description', 'gift description', 'property description', 'goods services description', 'goods and services description'] },
  { key: 'goodsValue', label: 'Goods/services value', group: 'gift',
    synonyms: ['goods services value', 'goods and services value', 'goods services', 'goods and services', 'goods value', 'fmv', 'fair market value', 'benefit value', 'quid pro quo', 'quid pro quo value', 'value received', 'value of goods', 'value of goods and services', 'non deductible', 'nondeductible amount', 'non deductible amount'] },
];

export const FIELD_KEYS = FIELDS.map((f) => f.key);

export function normalizeHeader(h) {
  return String(h ?? '')
    .toLowerCase()
    .replace(/#/g, ' number ')
    .replace(/\bno\.(?=\s|$)/g, ' number ')
    .replace(/\bnbr\b|\bnum\.(?=\s|$)/g, ' number ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Generic words that only count when they are the whole header, never inside a longer one
// ("Transaction ID" is not a donor ID, "Transaction Type" is not a payment method).
const NO_CONTAINS = new Set(['id', 'st', 'num', 'ref', 'from', 'type', 'item', 'class', 'apt', 'unit', 'first', 'last',
  'source', 'payment', 'note', 'sum', 'check', 'member', 'donor', 'contact', 'customer', 'received', 'envelope',
  'gross', 'addr', 'region', 'purpose', 'status', 'person']);

const NORMALIZED = FIELDS.map((f) => ({ key: f.key, synonyms: f.synonyms.map(normalizeHeader) }));

/** An empty mapping: every field set to -1 (not in file). */
export function emptyMapping() {
  return Object.fromEntries(FIELD_KEYS.map((k) => [k, -1]));
}

/**
 * Guess the mapping from header names.
 * @param {string[]} headers
 * @returns {Record<string, number>} field key -> column index, or -1
 */
export function autoDetect(headers) {
  const norm = headers.map(normalizeHeader);
  const candidates = [];
  NORMALIZED.forEach((field, fieldOrder) => {
    norm.forEach((h, col) => {
      if (!h) return;
      field.synonyms.forEach((syn, synOrder) => {
        let score = 0;
        if (h === syn) score = 1000 - synOrder;
        else if (syn.length >= 4 && !NO_CONTAINS.has(syn) && (' ' + h + ' ').includes(' ' + syn + ' ')) score = 100 + syn.length * 2 - synOrder * 0.01;
        if (score > 0) candidates.push({ key: field.key, col, score, fieldOrder });
      });
    });
  });
  candidates.sort((a, b) => b.score - a.score || a.fieldOrder - b.fieldOrder || a.col - b.col);
  const mapping = emptyMapping();
  const usedCols = new Set();
  for (const c of candidates) {
    if (mapping[c.key] !== -1 || usedCols.has(c.col)) continue;
    mapping[c.key] = c.col;
    usedCols.add(c.col);
  }
  return mapping;
}

/** How many header cells look like known field names (used to find the header row). */
export function headerScore(cells) {
  const m = autoDetect(cells);
  return Object.values(m).filter((v) => v >= 0).length;
}

/**
 * Many accounting exports start with a title block. Find the header row among the first rows.
 * @param {string[][]} rows
 */
export function detectHeaderRow(rows, maxScan = 12) {
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, maxScan); i++) {
    const score = headerScore(rows[i]);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return bestScore >= 2 ? best : 0;
}

/** Problems that stop statements being built. Empty array means the mapping is usable. */
export function mappingProblems(mapping, { noDates = false } = {}) {
  const problems = [];
  const has = (k) => mapping[k] != null && mapping[k] >= 0;
  if (!has('name') && !has('firstName') && !has('lastName')) problems.push('Choose the column with the donor name (or first and last name).');
  if (!has('date') && !noDates) problems.push('Choose the column with the gift date. If your file has no dates (for example one yearly total per donor), tick \u201cMy file has no gift dates\u201d below.');
  if (!has('amount') && !has('description')) problems.push('Choose the column with the gift amount.');
  return problems;
}

const TOTAL_LIKE = /^(grand\s+)?totals?\b/i;

/**
 * QuickBooks "Sales by Customer Detail" and "Transaction List by Customer" reports put each
 * donor's name on a row of its own, in a first column with no header, followed by that donor's
 * gifts (name blank) and a "Total for ..." row. When no name column was matched, find such a
 * column so the app can read it as the donor name with "fill down" turned on.
 * @param {string[]} headerRow the raw header cells
 * @param {string[][]} dataRows rows after the header
 * @param {Record<string, number>} mapping current mapping
 * @returns {number} column index, or -1 when the file does not look grouped
 */
export function findGroupedNameColumn(headerRow, dataRows, mapping) {
  const has = (k) => mapping[k] != null && mapping[k] >= 0;
  if (has('name') || has('firstName') || has('lastName') || !has('amount')) return -1;
  const used = new Set(Object.values(mapping).filter((v) => v >= 0));
  const rows = dataRows.slice(0, 2000);
  const cell = (r, c) => String(r[c] ?? '').trim();
  for (let col = 0; col < Math.min(headerRow.length || 1, 3); col++) {
    if (String(headerRow[col] ?? '').trim() || used.has(col)) continue;
    let headings = 0;
    let gifts = 0;
    let totals = 0;
    for (const r of rows) {
      const v = cell(r, col);
      const amount = cell(r, mapping.amount);
      if (v && TOTAL_LIKE.test(v)) totals++;
      else if (v && !amount) headings++;
      else if (!v && amount) gifts++;
    }
    if (headings >= 1 && gifts >= 1 && totals >= 1) return col;
  }
  return -1;
}
