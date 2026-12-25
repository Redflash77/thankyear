// Printable pages for Thankyear Monthly: a receipt for one gift, and the monthly report.
// They reuse the statement letter's layout (css/statement.css), so they print on US Letter the same way.
// SECURITY: all donor and gift text goes in through textContent, never innerHTML.

import { formatMoney, formatDateLong, formatDateShort, cityLine, todayISO } from './format.js';
import { isSafeLogoDataUrl } from './settings.js';
import { buildGiftTable, irsParagraphs, FREE_FOOTER } from './statement.js';

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null && text !== '') node.textContent = String(text);
  return node;
}

function letterhead(doc, article, settings, logo) {
  const orgName = settings.orgName || 'Your Organization Name';
  const ret = el(doc, 'div', 'st-return');
  if (logo && isSafeLogoDataUrl(logo)) {
    const img = el(doc, 'img', 'st-logo');
    img.setAttribute('src', logo);
    img.setAttribute('alt', '');
    ret.appendChild(img);
  }
  const retText = el(doc, 'div', 'st-return-text');
  retText.appendChild(el(doc, 'div', 'st-org', orgName));
  if (settings.street) retText.appendChild(el(doc, 'div', 'st-org-line', settings.street));
  const orgCity = cityLine(settings.city, settings.state, settings.zip);
  if (orgCity) retText.appendChild(el(doc, 'div', 'st-org-line', orgCity));
  ret.appendChild(retText);
  article.appendChild(ret);
  if (settings.ein) {
    const meta = el(doc, 'div', 'st-org-meta');
    meta.appendChild(el(doc, 'div', 'st-ein', `EIN ${settings.ein}`));
    article.appendChild(meta);
  }
  article.appendChild(el(doc, 'div', 'st-rule'));
  return orgName;
}

function footer(doc, article, settings, orgName, free) {
  const f = el(doc, 'footer', 'st-footer');
  f.appendChild(el(doc, 'span', 'st-footer-org', [orgName, settings.ein ? `EIN ${settings.ein}` : ''].filter(Boolean).join(' \u00b7 ')));
  if (free) f.appendChild(el(doc, 'span', 'st-free', FREE_FOOTER));
  article.appendChild(f);
}

function firstNameOf(donor) {
  if (donor.firstName) return donor.firstName;
  const name = String(donor.name || '').trim();
  if (!name || /\b(llc|inc|co|company|corp|foundation|church|ministries|trust)\b\.?$/i.test(name)) return 'Friend';
  return name.split(/\s+/)[0];
}

/** A one-gift "donor" in the shape statement.js expects, so the gift table and IRS wording match the statements. */
export function receiptDonor(donor, gift) {
  const goodsCents = gift.goodsCents || 0;
  const deductibleCents = Math.max(0, gift.amountCents - goodsCents);
  return {
    key: donor.id,
    id: donor.envelope || '',
    name: donor.name,
    firstName: firstNameOf(donor),
    address1: donor.address1,
    address2: donor.address2,
    city: donor.city,
    state: donor.state,
    zip: donor.zip,
    gifts: [{ ...gift, nonCash: false, deductibleCents }],
    totalCents: gift.amountCents,
    goodsCents,
    deductibleCents,
    nonCashCount: 0,
    hasQuidProQuo: goodsCents > 0,
    hasDates: true,
  };
}

/** A receipt letter for one gift. */
export function buildReceipt(doc, donor, gift, settings, opts = {}) {
  const article = el(doc, 'article', 'statement receipt');
  article.setAttribute('data-gift-id', gift.id || '');
  const orgName = letterhead(doc, article, settings, opts.logo);
  const d = receiptDonor(donor, gift);

  const rcpt = el(doc, 'div', 'st-recipient');
  rcpt.setAttribute('aria-label', 'Donor address');
  rcpt.appendChild(el(doc, 'div', 'st-recipient-name', d.name || ''));
  if (d.address1) rcpt.appendChild(el(doc, 'div', null, d.address1));
  if (d.address2) rcpt.appendChild(el(doc, 'div', null, d.address2));
  const donorCity = cityLine(d.city, d.state, d.zip);
  if (donorCity) rcpt.appendChild(el(doc, 'div', null, donorCity));
  article.appendChild(rcpt);

  const info = el(doc, 'dl', 'st-info');
  const addInfo = (label, value) => {
    if (!value) return;
    const row = el(doc, 'div', 'st-info-row');
    row.appendChild(el(doc, 'dt', null, label));
    row.appendChild(el(doc, 'dd', null, value));
    info.appendChild(row);
  };
  addInfo('Date', formatDateLong(opts.today || todayISO()));
  addInfo('Gift received', formatDateLong(gift.date));
  addInfo('Donor ID', d.id);
  article.appendChild(info);

  const body = el(doc, 'div', 'st-body');
  body.appendChild(el(doc, 'p', 'st-salutation', `Dear ${d.firstName},`));
  const msg = el(doc, 'div', 'st-message');
  msg.appendChild(el(doc, 'p', null, `Thank you for your gift of ${formatMoney(gift.amountCents)} to ${orgName}, received on ${formatDateLong(gift.date)}. We are grateful for your generosity.`));
  msg.appendChild(el(doc, 'p', null, 'This letter is your receipt for this gift.'));
  body.appendChild(msg);
  body.appendChild(el(doc, 'h4', 'st-title', 'Gift Receipt'));
  body.appendChild(buildGiftTable(doc, d));
  const irs = el(doc, 'div', 'st-irs');
  irsParagraphs(d, settings).forEach((t) => irs.appendChild(el(doc, 'p', null, t)));
  body.appendChild(irs);
  body.appendChild(el(doc, 'p', 'st-closing-line', 'Please keep this receipt for your tax records.'));
  const sign = el(doc, 'div', 'st-signoff');
  sign.appendChild(el(doc, 'p', 'st-signoff-word', settings.signOff || 'With gratitude,'));
  sign.appendChild(el(doc, 'div', 'st-sigline'));
  if (settings.signerName) sign.appendChild(el(doc, 'p', 'st-signer', settings.signerName));
  if (settings.signerTitle) sign.appendChild(el(doc, 'p', 'st-signer-title', settings.signerTitle));
  if (!settings.signerName && !settings.signerTitle) sign.appendChild(el(doc, 'p', 'st-signer', orgName));
  body.appendChild(sign);
  article.appendChild(body);
  footer(doc, article, settings, orgName, !!opts.free);
  return article;
}

function table(doc, caption, heads, rows) {
  const t = el(doc, 'table', 'st-gifts report-table');
  t.appendChild(el(doc, 'caption', 'report-caption', caption));
  const thead = el(doc, 'thead');
  const hr = el(doc, 'tr');
  heads.forEach((h, i) => {
    const th = el(doc, 'th', i > 0 ? 'num' : null, h);
    th.setAttribute('scope', 'col');
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  t.appendChild(thead);
  const tbody = el(doc, 'tbody');
  for (const r of rows) {
    const tr = el(doc, 'tr');
    r.forEach((v, i) => tr.appendChild(el(doc, 'td', i > 0 ? 'num' : null, v)));
    tbody.appendChild(tr);
  }
  t.appendChild(tbody);
  return t;
}

/** The monthly report as a printable page (the board or finance meeting copy). */
export function buildReportPage(doc, report, settings, opts = {}) {
  const article = el(doc, 'article', 'statement report-page');
  const orgName = letterhead(doc, article, settings, opts.logo);
  const body = el(doc, 'div', 'st-body report-body');
  body.appendChild(el(doc, 'h4', 'st-title', opts.title || 'Giving report'));
  body.appendChild(el(doc, 'p', 'report-range', `${formatDateShort(report.from)} to ${formatDateShort(report.to)} \u00b7 ${report.giftCount} gifts from ${report.donorCount} donors \u00b7 Total ${formatMoney(report.totalCents)}`));
  body.appendChild(table(doc, 'By fund', ['Fund', 'Gifts', 'Total'], report.byFund.map((r) => [r.key, String(r.count), formatMoney(r.totalCents)])));
  body.appendChild(table(doc, 'By payment method', ['Method', 'Gifts', 'Total'], report.byMethod.map((r) => [r.key, String(r.count), formatMoney(r.totalCents)])));
  if (opts.includeDonors !== false) {
    body.appendChild(table(doc, 'By donor', ['Donor', 'Gifts', 'Total'], report.byDonor.map((r) => [r.name, String(r.count), formatMoney(r.totalCents)])));
  }
  if (report.largeGifts.length) {
    body.appendChild(el(doc, 'p', 'report-note', `${report.largeGifts.length} gift${report.largeGifts.length === 1 ? '' : 's'} of $250 or more this period. Each donor needs a written acknowledgment (IRS Publication 1771).`));
  }
  body.appendChild(el(doc, 'p', 'report-note', `Prepared ${formatDateLong(opts.today || todayISO())} from the Thankyear gift log.`));
  article.appendChild(body);
  footer(doc, article, settings, orgName, !!opts.free);
  return article;
}
