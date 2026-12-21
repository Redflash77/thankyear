// CSV exports built from donor records. Pure functions: they return CSV text.

import { toCSV } from './csv.js';
import { formatMoney, plainMoney, formatDateNumeric, cityLine } from './format.js';

function addressOneLine(d) {
  return [d.address1, d.address2, cityLine(d.city, d.state, d.zip)].filter(Boolean).join(', ');
}

/** One row per donor: for records and for checking totals in a spreadsheet. */
export function buildSummaryCSV(donors) {
  const rows = [['Donor', 'Email', 'Address', 'Gift count', 'Total', 'Deductible total', 'Single gift of $250 or more']];
  for (const d of donors) {
    rows.push([
      d.name,
      d.email,
      addressOneLine(d),
      d.giftCount,
      plainMoney(d.totalCents),
      plainMoney(d.deductibleCents),
      d.hasLargeGift ? 'Yes' : 'No',
    ]);
  }
  return toCSV(rows);
}

/** Text list of gifts, one per line, for mail-merge templates. */
export function giftListText(d) {
  return d.gifts
    .map((g) => {
      const value = g.amountCents == null ? `Non-cash: ${g.description || 'gift'}` : formatMoney(g.amountCents);
      const extra = g.goodsCents > 0 ? ` (goods/services ${formatMoney(g.goodsCents)}, deductible ${formatMoney(g.deductibleCents)})` : '';
      return [formatDateNumeric(g.date), g.fund, value + extra].filter(Boolean).join(' - ');
    })
    .join('\n');
}

/** One row per donor with everything an email or Word mail merge needs. */
export function buildMailMergeCSV(donors, settings) {
  const rows = [[
    'donor_id', 'first_name', 'name', 'email', 'address_line1', 'address_line2', 'city', 'state', 'zip',
    'tax_year', 'gift_count', 'total', 'deductible_total', 'has_250_gift', 'gift_list',
  ]];
  for (const d of donors) {
    rows.push([
      d.id,
      d.firstName || 'Friend',
      d.name,
      d.email,
      d.address1,
      d.address2,
      d.city,
      d.state,
      d.zip,
      String(settings?.taxYear ?? ''),
      d.giftCount,
      formatMoney(d.totalCents),
      formatMoney(d.deductibleCents),
      d.hasLargeGift ? 'yes' : 'no',
      giftListText(d),
    ]);
  }
  return toCSV(rows);
}
