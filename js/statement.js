// Builds the year-end contribution statement letter for one donor as DOM nodes.
// SECURITY: every piece of user or CSV data goes in through textContent / text nodes.
// innerHTML is never used, so a donor named "<img src=x onerror=...>" prints as text.

import { formatMoney, formatDateLong, formatDateShort, cityLine } from './format.js';
import { IRS_WORDING, isSafeLogoDataUrl } from './settings.js';

export const FREE_FOOTER = 'Prepared with Thankyear (free version)';

/** Replace {first_name}, {name}, {year}, {total}, {org_name} placeholders. Unknown ones are left alone. */
export function fillTemplate(template, vars) {
  return String(template ?? '').replace(/\{(first_name|name|year|total|org_name)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''));
}

export function templateVars(donor, settings) {
  return {
    first_name: donor.firstName || 'Friend',
    name: donor.name || '',
    year: String(settings.taxYear ?? ''),
    total: formatMoney(donor.totalCents || 0),
    org_name: settings.orgName || 'our organization',
  };
}

/** The IRS goods-or-services statement for this donor. Returns an array of sentences. */
export function irsParagraphs(donor, settings) {
  const religious = settings.irsWording === 'religious';
  const out = [];
  if (donor.hasQuidProQuo) {
    out.push(
      'Except for the goods or services listed above, no goods or services were provided in exchange for these contributions' +
        (religious ? ' other than intangible religious benefits.' : '.'),
    );
    out.push(
      'The amount of a contribution that is deductible for federal income tax purposes is limited to the amount contributed minus the value of the goods or services provided. The values shown are our good-faith estimates.',
    );
  } else {
    out.push(IRS_WORDING[religious ? 'religious' : 'none']);
  }
  if (donor.nonCashCount > 0) {
    out.push('Non-cash gifts are described above without a dollar value. Determining the value of donated property is the donor\u2019s responsibility.');
  }
  return out;
}

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null && text !== '') node.textContent = String(text);
  return node;
}

/** Append text with single line breaks kept as <br>. */
function appendLines(doc, parent, text) {
  const lines = String(text).split('\n');
  lines.forEach((line, i) => {
    if (i > 0) parent.appendChild(doc.createElement('br'));
    parent.appendChild(doc.createTextNode(line));
  });
}

function methodText(g) {
  const method = g.method || '';
  if (g.checkNumber) {
    const label = method || 'Check';
    return /#|no\.?\s*\d/i.test(label) ? label : `${label} #${g.checkNumber}`;
  }
  return method;
}

/**
 * @param {Document} doc
 * @param {object} donor   from donors.js
 * @param {object} settings from settings.js
 * @param {{free?: boolean, logo?: string}} opts
 * @returns {HTMLElement}
 */
export function buildStatement(doc, donor, settings, opts = {}) {
  const free = !!opts.free;
  const article = el(doc, 'article', 'statement');
  article.setAttribute('data-donor-key', donor.key || '');
  const orgName = settings.orgName || 'Your Organization Name';

  // Letterhead and return address (positioned for the upper window of a #10 double-window envelope).
  const ret = el(doc, 'div', 'st-return');
  if (opts.logo && isSafeLogoDataUrl(opts.logo)) {
    const img = el(doc, 'img', 'st-logo');
    img.setAttribute('src', opts.logo);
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

  // Recipient (positioned for the lower window).
  const rcpt = el(doc, 'div', 'st-recipient');
  rcpt.setAttribute('aria-label', 'Donor address');
  rcpt.appendChild(el(doc, 'div', 'st-recipient-name', donor.name || ''));
  if (donor.address1) rcpt.appendChild(el(doc, 'div', null, donor.address1));
  if (donor.address2) rcpt.appendChild(el(doc, 'div', null, donor.address2));
  const donorCity = cityLine(donor.city, donor.state, donor.zip);
  if (donorCity) rcpt.appendChild(el(doc, 'div', null, donorCity));
  article.appendChild(rcpt);

  // Statement details on the right.
  const info = el(doc, 'dl', 'st-info');
  const addInfo = (label, value) => {
    if (!value) return;
    const row = el(doc, 'div', 'st-info-row');
    row.appendChild(el(doc, 'dt', null, label));
    row.appendChild(el(doc, 'dd', null, value));
    info.appendChild(row);
  };
  addInfo('Date', formatDateLong(settings.statementDate));
  addInfo('Tax year', String(settings.taxYear ?? ''));
  addInfo('Donor ID', donor.id);
  article.appendChild(info);

  // Letter body.
  const body = el(doc, 'div', 'st-body');
  const vars = templateVars(donor, settings);
  body.appendChild(el(doc, 'p', 'st-salutation', `Dear ${donor.firstName || 'Friend'},`));
  const message = fillTemplate(settings.message ?? '', vars).trim();
  if (message) {
    const msg = el(doc, 'div', 'st-message');
    message.split(/\n\s*\n/).forEach((para) => {
      const p = el(doc, 'p');
      appendLines(doc, p, para.trim());
      msg.appendChild(p);
    });
    body.appendChild(msg);
  }

  // h4: in the app this letter sits under the preview's own h3 heading.
  body.appendChild(el(doc, 'h4', 'st-title', `${settings.taxYear} Contribution Statement`));
  body.appendChild(buildGiftTable(doc, donor));

  const irs = el(doc, 'div', 'st-irs');
  irsParagraphs(donor, settings).forEach((t) => irs.appendChild(el(doc, 'p', null, t)));
  body.appendChild(irs);

  if (settings.closingLine) body.appendChild(el(doc, 'p', 'st-closing-line', settings.closingLine));

  const sign = el(doc, 'div', 'st-signoff');
  sign.appendChild(el(doc, 'p', 'st-signoff-word', settings.signOff || 'With gratitude,'));
  sign.appendChild(el(doc, 'div', 'st-sigline'));
  if (settings.signerName) sign.appendChild(el(doc, 'p', 'st-signer', settings.signerName));
  if (settings.signerTitle) sign.appendChild(el(doc, 'p', 'st-signer-title', settings.signerTitle));
  if (!settings.signerName && !settings.signerTitle) sign.appendChild(el(doc, 'p', 'st-signer', orgName));
  body.appendChild(sign);
  article.appendChild(body);

  const footer = el(doc, 'footer', 'st-footer');
  footer.appendChild(el(doc, 'span', 'st-footer-org', [orgName, settings.ein ? `EIN ${settings.ein}` : ''].filter(Boolean).join(' \u00b7 ')));
  if (free) footer.appendChild(el(doc, 'span', 'st-free', FREE_FOOTER));
  article.appendChild(footer);
  return article;
}

export function buildGiftTable(doc, donor) {
  const qpq = !!donor.hasQuidProQuo;
  // Files without a date column (yearly totals) print no Date column rather than an empty one.
  const dated = donor.hasDates !== false && donor.gifts.some((g) => g.date);
  const table = el(doc, 'table', 'st-gifts' + (qpq ? ' st-gifts-qpq' : ''));
  const caption = el(doc, 'caption', 'st-visually-hidden', `Contributions from ${donor.name || 'donor'}`);
  table.appendChild(caption);
  const thead = el(doc, 'thead');
  const hr = el(doc, 'tr');
  const heads = dated ? ['Date', 'Fund', 'Method', 'Amount'] : ['Fund', 'Method', 'Amount'];
  const firstNum = heads.indexOf('Amount');
  if (qpq) heads.push('Goods/services value', 'Deductible amount');
  heads.forEach((h, i) => {
    const th = el(doc, 'th', i >= firstNum ? 'num' : null, h);
    th.setAttribute('scope', 'col');
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = el(doc, 'tbody');
  for (const g of donor.gifts) {
    const tr = el(doc, 'tr');
    if (dated) tr.appendChild(el(doc, 'td', 'st-date', formatDateShort(g.date)));
    const fundCell = el(doc, 'td', 'st-fund', g.fund || (g.nonCash ? 'Non-cash gift' : ''));
    if (g.goodsCents > 0 && g.description) {
      fundCell.appendChild(el(doc, 'span', 'st-goods-desc', `Goods or services provided: ${g.description}`));
    }
    tr.appendChild(fundCell);
    tr.appendChild(el(doc, 'td', 'st-method', methodText(g)));
    if (g.amountCents == null) {
      const td = el(doc, 'td', 'st-noncash');
      td.setAttribute('colspan', qpq ? '3' : '1');
      td.textContent = g.description ? `Non-cash: ${g.description}` : 'Non-cash gift';
      tr.appendChild(td);
    } else {
      tr.appendChild(el(doc, 'td', 'num', formatMoney(g.amountCents)));
      if (qpq) {
        tr.appendChild(el(doc, 'td', 'num', g.goodsCents ? formatMoney(g.goodsCents) : '\u2014'));
        tr.appendChild(el(doc, 'td', 'num', formatMoney(g.deductibleCents)));
      }
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);

  const tfoot = el(doc, 'tfoot');
  const fr = el(doc, 'tr');
  const label = el(doc, 'th', 'st-total-label', donor.nonCashCount ? 'Total cash contributions' : 'Total contributions');
  label.setAttribute('scope', 'row');
  label.setAttribute('colspan', String(firstNum));
  fr.appendChild(label);
  fr.appendChild(el(doc, 'td', 'num st-total', formatMoney(donor.totalCents)));
  if (qpq) {
    fr.appendChild(el(doc, 'td', 'num st-total', formatMoney(donor.goodsCents)));
    fr.appendChild(el(doc, 'td', 'num st-total', formatMoney(donor.deductibleCents)));
  }
  tfoot.appendChild(fr);
  table.appendChild(tfoot);
  return table;
}
