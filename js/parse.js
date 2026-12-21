// Parsing of money amounts and dates as they appear in real exports.
// Every function returns null when the input cannot be read with confidence.

const CURRENCY = /US\$|C\$|A\$|USD|CAD|EUR|GBP|AUD|[$€£¥₹]/gi;

/** Strip currency marks, spaces and the sign. Returns {s, negative} or null for empty input. */
function cleanAmount(input) {
  let s = String(input).trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(CURRENCY, '').replace(/[\s\u00a0\u202f']/g, '');
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.endsWith('-')) {
    negative = !negative;
    s = s.slice(0, -1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  return { s, negative };
}

/**
 * Parse an amount such as "$1,234.50", "1234.5", "(25.00)", "-25", "25-", "€12,50".
 * With { decimalComma: true } (European files) "1.234,50" and "1.000" mean 1234.50 and 1000.
 * @returns {number|null}
 */
export function parseAmount(input, { decimalComma = false } = {}) {
  if (input == null) return null;
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  const c = cleanAmount(input);
  if (!c) return null;
  const { s, negative } = c;
  if (!s || s.length > 30 || !/\d/.test(s)) return null;

  let normalized = null;
  if (/^\d+$/.test(s)) {
    normalized = s; // 1234
  } else if (decimalComma) {
    if (/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(s)) normalized = s.replace(/\./g, '').replace(',', '.'); // 1.234,50 / 1.000
    else if (/^\d*,\d{1,2}$/.test(s)) normalized = s.replace(',', '.'); // 12,50
    else if (/^\d*\.\d{1,2}$/.test(s)) normalized = s; // 12.50 written the US way
  } else if (/^\d*\.\d+$/.test(s) || /^\d+\.$/.test(s)) {
    normalized = s; // 1234.5, .50, 25.
  } else if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) {
    normalized = s.replace(/,/g, ''); // 1,234.50
  } else if (/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(s)) {
    normalized = s.replace(/\./g, '').replace(',', '.'); // 1.234,50
  } else if (/^\d+,\d{1,2}$/.test(s)) {
    normalized = s.replace(',', '.'); // 12,50
  }
  if (normalized == null) return null;
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  const result = negative ? -value : value;
  return Object.is(result, -0) ? 0 : result;
}

/**
 * Decide whether a column of amounts uses a decimal comma (1.234,50) rather than a decimal
 * point (1,234.50). Values that fit both readings ("1234", "12") don't count either way.
 */
export function detectDecimalComma(values) {
  let comma = 0;
  let point = 0;
  for (const v of values) {
    const c = v == null ? null : cleanAmount(v);
    if (!c || !c.s) continue;
    const s = c.s;
    if (/^\d+,\d{1,2}$/.test(s) || /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) comma++;
    else if (/^\d+\.\d{1,2}$/.test(s) || /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) point++;
  }
  return comma > point;
}

const CURRENCY_MARKS = [
  [/C\$|\bCAD\b/i, 'CAD'],
  [/A\$|\bAUD\b/i, 'AUD'],
  [/NZ\$|\bNZD\b/i, 'NZD'],
  [/MX\$|\bMXN\b/i, 'MXN'],
  [/€|\bEUR\b/i, 'EUR'],
  [/£|\bGBP\b/i, 'GBP'],
  [/¥|\bJPY\b/i, 'JPY'],
  [/₹|\bINR\b/i, 'INR'],
  [/US\$|\bUSD\b|\$/i, 'USD'],
];

/** The currency written in an amount ("€50" -> "EUR", "$50" -> "USD"), or null when none is shown. */
export function currencyOfAmount(input) {
  const s = String(input ?? '');
  for (const [re, code] of CURRENCY_MARKS) if (re.test(s)) return code;
  return null;
}

/** Normalize a currency column value: "usd", "US$", "$", "US Dollar" -> "USD". Empty -> null. */
export function normalizeCurrency(input) {
  const s = String(input ?? '').trim();
  if (!s) return null;
  if (/^(usd|us\$|\$|u\.s\.? dollars?|us dollars?|dollars?)$/i.test(s)) return 'USD';
  const mark = currencyOfAmount(s);
  if (mark) return mark;
  return s.toUpperCase().slice(0, 12);
}

/** Convert a dollar amount to integer cents (avoids floating point drift in totals). */
export function toCents(amount) {
  if (amount == null || !Number.isFinite(amount)) return null;
  return Math.round(amount * 100);
}

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

function pad(n) {
  return String(n).padStart(2, '0');
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function makeISO(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  if (d > daysInMonth(y, m)) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

function expandYear(y) {
  if (y.length === 4) return Number(y);
  const n = Number(y);
  return n < 70 ? 2000 + n : 1900 + n;
}

/** Excel stores dates as days since 1899-12-30 (1900 date system). */
export function excelSerialToISO(serial) {
  const n = Math.floor(Number(serial));
  // 18264 = 1950-01-01, 73050 = 2099-12-31. Outside that it is probably not a date.
  if (!Number.isFinite(n) || n < 18264 || n > 73050) return null;
  const ms = Date.UTC(1899, 11, 30) + n * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Parse a date: 2026-01-05, 2026/1/5, 01/05/2026, 1/5/26, 1-5-2026, "Jan 5, 2026",
 * "January 5 2026", "5 Jan 2026", "05-Jan-2026", 31.12.2026, or an Excel serial number (46027).
 * Slash and dash numeric dates are read as US month/day/year; dotted dates as day.month.year.
 * @returns {string|null} ISO date YYYY-MM-DD
 */
export function parseDate(input) {
  if (input == null) return null;
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return makeISO(input.getFullYear(), input.getMonth() + 1, input.getDate());
  }
  if (typeof input === 'number') return excelSerialToISO(input);
  const s = String(input).trim().replace(/\s+/g, ' ');
  if (!s || s.length > 40) return null;
  let m;

  // ISO and year-first: 2026-01-05, 2026/01/05, optional time part.
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/))) {
    return makeISO(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  // US numeric: 01/05/2026, 1/5/26, 1-5-2026, optional time part.
  if ((m = s.match(/^(\d{1,2})([/-])(\d{1,2})\2(\d{4}|\d{2})(?: .*)?$/))) {
    return makeISO(expandYear(m[4]), Number(m[1]), Number(m[3]));
  }
  // European dotted dates are day first: 31.12.2026, 5.1.26 (optional time part).
  if ((m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?: .*)?$/))) {
    return makeISO(expandYear(m[3]), Number(m[2]), Number(m[1]));
  }
  // Month name first: Jan 5, 2026 / January 5th 2026 / Sept. 5, 2026
  if ((m = s.match(/^([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/))) {
    const month = MONTHS[m[1].toLowerCase()];
    return month ? makeISO(Number(m[3]), month, Number(m[2])) : null;
  }
  // Day first with month name: 5 Jan 2026 / 05-Jan-2026 / 5-Jan-26
  if ((m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3,9})\.?[ ,-]+(\d{4}|\d{2})$/))) {
    const month = MONTHS[m[2].toLowerCase()];
    return month ? makeISO(expandYear(m[3]), month, Number(m[1])) : null;
  }
  // Excel serial number exported as text: 46027 or 46027.5
  if (/^\d{5}(\.\d+)?$/.test(s)) return excelSerialToISO(Number(s));
  return null;
}

/** Year of an ISO date string. */
export function yearOf(iso) {
  return iso ? Number(iso.slice(0, 4)) : null;
}

/** EIN format check: NN-NNNNNNN (9 digits also accepted and formatted). */
export function normalizeEIN(input) {
  const s = String(input ?? '').trim();
  if (!s) return '';
  const digits = s.replace(/[\s-]/g, '');
  if (!/^\d{9}$/.test(digits)) return null;
  return `${digits.slice(0, 2)}-${digits.slice(2)}`;
}
