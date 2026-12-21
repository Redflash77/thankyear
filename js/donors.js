// Turn mapped CSV rows into gifts, then group gifts into donors with totals.

import { parseAmount, parseDate, toCents, yearOf, detectDecimalComma, currencyOfAmount, normalizeCurrency } from './parse.js';

export const LARGE_GIFT_CENTS = 25000; // IRS written acknowledgment threshold: single gift of $250 or more

const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'rev', 'reverend', 'pastor', 'fr', 'father', 'sr', 'sister', 'br', 'brother', 'prof', 'hon', 'deacon', 'elder']);
const ORG_WORDS = /\b(llc|inc|incorporated|corp|corporation|co|company|ltd|foundation|trust|church|ministries|ministry|fund|association|club|society|group|partners|bank|school|estate of|dba|pllc|lp|llp|hardware|store|shop|bakery|farm|farms)\b/i;

/** Lowercase, strip punctuation and extra spaces: used for grouping keys. */
export function normalizeName(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const STREET_ABBR = { street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', lane: 'ln', boulevard: 'blvd', court: 'ct', place: 'pl', circle: 'cir', parkway: 'pkwy', highway: 'hwy', terrace: 'ter', north: 'n', south: 's', east: 'e', west: 'w', apartment: 'apt', suite: 'ste' };

export function normalizeStreet(s) {
  return normalizeName(s)
    .split(' ')
    .map((w) => STREET_ABBR[w] || w)
    .join(' ');
}

export function looksLikeOrganization(name) {
  return ORG_WORDS.test(String(name ?? ''));
}

/**
 * Best guess at the salutation name. "Smith, John" -> "John"; "Dr. Jane Doe" -> "Jane";
 * "John & Mary Smith" -> "John & Mary"; organizations -> "".
 */
export function deriveFirstName(fullName) {
  let name = String(fullName ?? '').trim().replace(/\s+/g, ' ');
  if (!name || looksLikeOrganization(name)) return '';
  if (/^the\b/i.test(name)) return '';
  if (name.includes(',')) {
    const [last, rest] = name.split(',', 2).map((x) => x.trim());
    if (rest && !/^(jr|sr|ii|iii|iv)\.?$/i.test(rest)) name = rest + ' ' + last;
  }
  const words = name.split(' ').filter((w) => !TITLES.has(w.toLowerCase().replace(/\./g, '')));
  while (words.length && (words[0] === '&' || words[0].toLowerCase() === 'and')) words.shift(); // "Mr. and Mrs. ..."
  if (!words.length) return '';
  const joinIdx = words.findIndex((w) => w === '&' || w.toLowerCase() === 'and');
  if (joinIdx > 0 && words.length > joinIdx + 1) {
    // Couple: keep everything before the shared surname.
    return words.length > joinIdx + 2 ? words.slice(0, -1).join(' ') : words.join(' ');
  }
  return words[0];
}

/** Name tokens in sorted order, so "Smith, John" and "John Smith" compare equal. */
export function nameTokensKey(name) {
  return normalizeName(name).split(' ').filter(Boolean).sort().join(' ');
}

// Payment states that mean the money was not (or is no longer) received.
export const EXCLUDED_STATUS = /\b(pending|processing|in progress|denied|declined|failed|failure|refused|rejected|reversed|refunded|cancell?ed|voided?|incomplete|unclaimed|expired|held|on hold|returned|disputed|bounced|nsf|error|uncleared|unpaid|not paid|chargeback)\b/i;

// Subtotal rows: "Total", "TOTAL:", "Grand Total", "Totals 2026", "Total for Smith, John".
const TOTAL_WORD = /^(grand\s+)?totals?\b[^a-z]*$/i;
const TOTAL_FOR = /^(grand\s+)?totals?\s+for\b/i;

/**
 * Is this label a subtotal row? "Total X" (QuickBooks Desktop) only counts when X is the donor
 * heading above it, so a donor actually named "Total Wine & More" is not mistaken for a total.
 */
export function isTotalLabel(label, heading = '') {
  const s = String(label ?? '').trim();
  if (!s || !/^(grand\s+)?total/i.test(s)) return false;
  if (TOTAL_WORD.test(s) || TOTAL_FOR.test(s)) return true;
  const m = /^totals?\s+(.+)$/i.exec(s);
  return !!(m && heading && normalizeName(m[1]) === normalizeName(heading));
}

/** QuickBooks items look like "Donations:Building Fund"; print just "Building Fund". */
export function tidyFund(s) {
  const m = /^[^:]+:(\S.*)$/.exec(s);
  return m ? tidyFund(m[1]) : s;
}

function cleanName(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

function lastWord(name) {
  const w = String(name ?? '').trim().split(/\s+/);
  return w[w.length - 1] || '';
}

/**
 * Read data rows into gifts using the mapping.
 * @param {string[][]} dataRows rows after the header
 * @param {Record<string, number>} mapping field -> column index (-1 if absent)
 * @param {{taxYear:number, fillDown?:boolean, noDates?:boolean, decimalComma?:boolean, lines?:number[]}} options
 *   noDates: the file has no date column; every row counts as a gift in taxYear (the user confirmed this).
 *   decimalComma: read amounts as 1.234,50; detected from the amount column when not given.
 */
export function processRows(dataRows, mapping, options = {}) {
  const taxYear = Number(options.taxYear);
  const lines = options.lines || dataRows.map((_, i) => i + 2);
  const noDates = !!options.noDates && !(mapping.date >= 0);
  const warnings = {
    badAmount: [], missingAmount: [], badDate: [], missingDate: [], noName: [],
    badGoodsValue: [], outsideYear: 0, skippedTotals: 0, headingRows: 0,
    excludedStatus: [], statusCounts: {}, otherCurrency: [], currencyCounts: {},
    negative: [], goodsNoDescription: [],
  };
  const yearCounts = {};
  const gifts = [];
  let carried = null;
  const col = (key) => (mapping[key] != null && mapping[key] >= 0 ? mapping[key] : -1);
  const decimalComma = options.decimalComma != null
    ? !!options.decimalComma
    : col('amount') >= 0 && detectDecimalComma(dataRows.slice(0, 5000).map((r) => r[col('amount')]));
  const amountOpts = { decimalComma };

  dataRows.forEach((row, i) => {
    const line = lines[i];
    const get = (key) => {
      const c = col(key);
      if (c < 0) return '';
      return String(row[c] ?? '').trim();
    };
    let ident = {
      id: get('donorId'),
      firstName: cleanName(get('firstName')),
      lastName: cleanName(get('lastName')),
      name: cleanName(get('name')),
      email: get('email'),
      address1: get('address1'),
      address2: get('address2'),
      city: get('city'),
      state: get('state'),
      zip: get('zip'),
    };
    if (!ident.name) ident.name = [ident.firstName, ident.lastName].filter(Boolean).join(' ');
    const rawDate = noDates ? '' : get('date');
    const rawAmount = get('amount');
    const description = get('description');
    const rawGoods = get('goodsValue');

    const heading = carried ? carried.name : '';
    if (isTotalLabel(ident.name, heading) || isTotalLabel(String(row[0] ?? ''), heading)) {
      warnings.skippedTotals++;
      carried = null; // a row after a subtotal never belongs to the donor above it
      return;
    }
    if (!ident.name) {
      if (options.fillDown && carried && (rawDate || rawAmount)) {
        ident = { ...carried, ...Object.fromEntries(Object.entries(ident).filter(([, v]) => v)) };
        ident.name = carried.name;
      } else if (!rawDate && !rawAmount && !description) {
        return; // blank-looking row
      } else {
        warnings.noName.push(line);
        return;
      }
    } else if (!rawDate && !rawAmount && !description) {
      // A name with nothing else: a group heading in reports like QuickBooks "by customer".
      warnings.headingRows++;
      carried = ident;
      return;
    }
    carried = ident;

    let date = null;
    if (!noDates) {
      if (!rawDate) {
        warnings.missingDate.push(line);
        return;
      }
      date = parseDate(rawDate);
      if (!date) {
        warnings.badDate.push(line);
        return;
      }
    }

    let amountCents = null;
    let nonCash = false;
    if (rawAmount) {
      const amount = parseAmount(rawAmount, amountOpts);
      if (amount == null) {
        warnings.badAmount.push(line);
        return;
      }
      amountCents = toCents(amount);
    } else if (description) {
      nonCash = true;
    } else {
      warnings.missingAmount.push(line);
      return;
    }

    let goodsCents = 0;
    if (rawGoods) {
      const g = parseAmount(rawGoods, amountOpts);
      if (g == null) warnings.badGoodsValue.push(line);
      else goodsCents = Math.max(0, toCents(g));
    }

    const y = noDates ? taxYear : yearOf(date);
    yearCounts[y] = (yearCounts[y] || 0) + 1;
    if (Number.isFinite(taxYear) && y !== taxYear) {
      warnings.outsideYear++;
      return;
    }

    // Failed, pending, refunded... rows: the organization did not keep this money.
    const status = get('status');
    if (status && EXCLUDED_STATUS.test(status)) {
      warnings.excludedStatus.push(line);
      const label = status.slice(0, 30);
      warnings.statusCounts[label] = (warnings.statusCounts[label] || 0) + 1;
      return;
    }

    // Statements are in US dollars. A euro gift must not be printed as the same number of dollars.
    const currency = normalizeCurrency(get('currency')) || currencyOfAmount(rawAmount) || currencyOfAmount(rawGoods);
    if (currency && currency !== 'USD') {
      warnings.otherCurrency.push(line);
      warnings.currencyCounts[currency] = (warnings.currencyCounts[currency] || 0) + 1;
      return;
    }

    if (amountCents != null && amountCents < 0) warnings.negative.push(line);
    if (goodsCents > 0 && !description) warnings.goodsNoDescription.push(line);

    gifts.push({
      line,
      ...ident,
      date,
      amountCents,
      nonCash,
      goodsCents,
      deductibleCents: deductible(amountCents, goodsCents),
      fund: tidyFund(get('fund')),
      method: get('method'),
      checkNumber: get('checkNumber'),
      memo: get('memo'),
      description,
    });
  });

  const donors = groupDonors(gifts);
  return {
    gifts, donors, warnings, yearCounts, decimalComma, noDates,
    summary: summarize(donors),
    possibleDuplicates: findPossibleDuplicates(donors),
  };
}

/**
 * Donors listed separately whose names hold the same words ("Smith, John" and "John Smith"),
 * where at least one has no street address, so the app cannot tell whether they are one person.
 * @returns {string[][]} groups of donor names
 */
export function findPossibleDuplicates(donors) {
  const byTokens = new Map();
  for (const d of donors) {
    if (d.id) continue;
    const k = nameTokensKey(d.name);
    if (!k) continue;
    if (!byTokens.has(k)) byTokens.set(k, []);
    byTokens.get(k).push(d);
  }
  const out = [];
  for (const list of byTokens.values()) {
    if (list.length < 2) continue;
    const streets = new Set(list.map((d) => normalizeStreet(d.address1)));
    // Two people with the same name at different addresses are expected; only flag unclear cases.
    if (list.some((d) => !d.address1) || streets.size < list.length) out.push(list.map((d) => d.name));
  }
  return out;
}

/** Deductible part of a gift: amount minus the value of goods or services received. */
export function deductible(amountCents, goodsCents = 0) {
  if (amountCents == null) return null;
  if (amountCents < 0) return amountCents; // refunds and reversals reduce the total as-is
  return Math.max(0, amountCents - (goodsCents || 0));
}

/**
 * Group gifts by donor ID when present, otherwise by normalized name + street.
 * Rows that have a name but no street join the only donor with that name, if exactly one exists.
 */
export function groupDonors(gifts) {
  const groups = new Map();
  const byName = new Map();
  const keyFor = (g) => {
    if (g.id) return 'id:' + normalizeName(g.id);
    if (g.address1) return 'n:' + nameTokensKey(g.name) + '|' + normalizeStreet(g.address1);
    return null;
  };
  const add = (key, g) => {
    if (!groups.has(key)) {
      groups.set(key, []);
      const nk = normalizeName(g.name);
      if (!byName.has(nk)) byName.set(nk, new Set());
      byName.get(nk).add(key);
    }
    groups.get(key).push(g);
  };
  const pending = [];
  for (const g of gifts) {
    const key = keyFor(g);
    if (key) add(key, g);
    else pending.push(g);
  }
  for (const g of pending) {
    const nk = normalizeName(g.name);
    const matches = byName.get(nk);
    if (matches && matches.size === 1) add([...matches][0], g);
    else add('n:' + nk + '|', g);
  }

  const donors = [];
  for (const [key, list] of groups) donors.push(makeDonor(key, list));
  donors.sort((a, b) => a.sortKey.localeCompare(b.sortKey, 'en', { sensitivity: 'base' }) || a.key.localeCompare(b.key));
  return donors;
}

/** The tidiest spelling of a donor's name: prefer "John Smith" over "JOHN SMITH" or "john smith". */
function bestName(gifts) {
  const names = gifts.map((g) => g.name).filter(Boolean);
  const mixed = names.find((n) => n !== n.toUpperCase() && n !== n.toLowerCase());
  return mixed || names[0] || '';
}

function firstFilled(list, field) {
  for (const g of list) if (g[field]) return g[field];
  return '';
}

function makeDonor(key, list) {
  const gifts = [...list].sort((a, b) => ((a.date || '') < (b.date || '') ? -1 : (a.date || '') > (b.date || '') ? 1 : a.line - b.line));
  const name = bestName(gifts);
  const firstNameRaw = firstFilled(gifts, 'firstName');
  const lastName = firstFilled(gifts, 'lastName');
  // A first-name column holding "John & Mary" is used as-is; otherwise derive from the full name.
  const firstName = firstNameRaw || deriveFirstName(name);
  let totalCents = 0;
  let deductibleCents = 0;
  let goodsCents = 0;
  let largestCents = null;
  let nonCashCount = 0;
  for (const g of gifts) {
    if (g.amountCents == null) {
      nonCashCount++;
      continue;
    }
    totalCents += g.amountCents;
    deductibleCents += g.deductibleCents;
    goodsCents += g.goodsCents;
    if (largestCents == null || g.amountCents > largestCents) largestCents = g.amountCents;
  }
  const sortName = lastName || (looksLikeOrganization(name) ? name : lastWord(name));
  return {
    key,
    id: firstFilled(gifts, 'id'),
    name,
    firstName,
    lastName,
    email: firstFilled(gifts, 'email'),
    address1: firstFilled(gifts, 'address1'),
    address2: firstFilled(gifts, 'address2'),
    city: firstFilled(gifts, 'city'),
    state: firstFilled(gifts, 'state'),
    zip: firstFilled(gifts, 'zip'),
    gifts,
    giftCount: gifts.length,
    totalCents,
    deductibleCents,
    goodsCents,
    largestCents,
    nonCashCount,
    hasLargeGift: gifts.some((g) => g.amountCents != null && g.amountCents >= LARGE_GIFT_CENTS),
    hasQuidProQuo: gifts.some((g) => g.goodsCents > 0),
    hasNegative: gifts.some((g) => g.amountCents != null && g.amountCents < 0),
    hasDates: gifts.some((g) => !!g.date),
    sortKey: (sortName + ' ' + name).toLowerCase(),
  };
}

export function summarize(donors) {
  let giftCount = 0;
  let grandTotalCents = 0;
  let deductibleTotalCents = 0;
  let largeGiftDonorCount = 0;
  for (const d of donors) {
    giftCount += d.giftCount;
    grandTotalCents += d.totalCents;
    deductibleTotalCents += d.deductibleCents;
    if (d.hasLargeGift) largeGiftDonorCount++;
  }
  return { donorCount: donors.length, giftCount, grandTotalCents, deductibleTotalCents, largeGiftDonorCount };
}
