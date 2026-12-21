import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeDocument } from './helpers/fake-dom.mjs';
import { buildStatement, fillTemplate, irsParagraphs, FREE_FOOTER } from '../../js/statement.js';
import { processRows } from '../../js/donors.js';
import { parseCSV } from '../../js/csv.js';
import { autoDetect } from '../../js/mapping.js';
import { defaultSettings, IRS_WORDING } from '../../js/settings.js';
import { escapeHtml } from '../../js/format.js';

const XSS = '<img src=x onerror=alert(1)>';

function donorsFrom(csv) {
  const { rows } = parseCSV(csv);
  return processRows(rows.slice(1), autoDetect(rows[0]), { taxYear: 2026 }).donors;
}

const settings = {
  ...defaultSettings(new Date(2026, 11, 20)),
  orgName: 'Grace Church',
  street: '1 Church St',
  city: 'Springfield',
  state: 'IL',
  zip: '62701',
  ein: '12-3456789',
  signerName: 'Pat Morgan',
  signerTitle: 'Treasurer',
};

test('a donor named <img src=x onerror=alert(1)> renders as text, never as an element', () => {
  const csv = `Name,Address,Date,Amount,Fund,Description\n"${XSS}","<script>alert(2)</script>",1/1/2026,300,"<b>Fund</b>",\n"${XSS}",,2/1/2026,,,"<svg onload=alert(3)>"\n`;
  const [donor] = donorsFrom(csv);
  const doc = createFakeDocument();
  const node = buildStatement(doc, donor, { ...settings, orgName: '<i>Org</i>', message: 'Hi {name} {first_name}' }, { free: true });
  // No element was created from the data: only the fixed set of tags statement.js uses.
  const tags = new Set(doc.created.map((e) => e.tagName));
  assert.ok(!tags.has('IMG'), 'no <img> element created (no logo was given)');
  assert.ok(!tags.has('SCRIPT') && !tags.has('SVG') && !tags.has('B') && !tags.has('I'));
  // The text is present literally and escaped in serialized HTML.
  assert.ok(node.textContent.includes(XSS));
  assert.ok(node.textContent.includes('<script>alert(2)</script>'));
  const html = node.serialize();
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;svg onload=alert(3)&gt;'));
});

test('escapeHtml helper escapes markup', () => {
  assert.equal(escapeHtml(XSS), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(escapeHtml(`"'&`), '&quot;&#39;&amp;');
});

test('statement contains letterhead, address, greeting, table, total, IRS wording and signature', () => {
  const [donor] = donorsFrom('First Name,Last Name,Address,City,State,Zip,Date,Amount,Fund,Method,Check #\nMargaret,Ellison,14 Willow Lane,Sampleton,OH,00101,01/04/2026,100,General Fund,Check,2041\nMargaret,Ellison,14 Willow Lane,Sampleton,OH,00101,07/12/2026,"$1,300.00",Building Fund,Check,2133\n');
  const doc = createFakeDocument();
  const node = buildStatement(doc, donor, settings, { free: false });
  const text = node.textContent;
  for (const s of ['Grace Church', '1 Church St', 'Springfield, IL 62701', 'EIN 12-3456789', 'Margaret Ellison', '14 Willow Lane', 'Sampleton, OH 00101',
    'Dear Margaret,', '2026 Contribution Statement', 'Jan 4, 2026', 'General Fund', 'Check #2041', '$100.00', '$1,300.00', 'Total contributions', '$1,400.00',
    IRS_WORDING.religious, 'Please keep this statement for your tax records.', 'With gratitude,', 'Pat Morgan', 'Treasurer', 'December 20, 2026']) {
    assert.ok(text.includes(s), `missing: ${s}`);
  }
  assert.ok(text.includes('Thank you for your generous support of Grace Church in 2026'), 'message placeholders filled');
  assert.ok(text.includes('Your total contributions were $1,400.00'));
  assert.ok(!text.includes(FREE_FOOTER), 'paid statements have no free footer');
});

test('free statements carry the free-version footer', () => {
  const [donor] = donorsFrom('Name,Date,Amount\nAnn Lee,1/1/2026,10\n');
  const node = buildStatement(createFakeDocument(), donor, settings, { free: true });
  assert.ok(node.textContent.includes('Prepared with Thankyear (free version)'));
});

test('salutation falls back to "Dear Friend," for organizations', () => {
  const [donor] = donorsFrom('Name,Date,Amount\nCedar Valley Hardware LLC,1/1/2026,10\n');
  const node = buildStatement(createFakeDocument(), donor, settings, {});
  assert.ok(node.textContent.includes('Dear Friend,'));
});

test('IRS wording: plain nonprofit vs church, and quid pro quo disclosure', () => {
  const [plain] = donorsFrom('Name,Date,Amount\nA,1/1/2026,10\n');
  assert.deepEqual(irsParagraphs(plain, { irsWording: 'none' }), [IRS_WORDING.none]);
  assert.deepEqual(irsParagraphs(plain, { irsWording: 'religious' }), [IRS_WORDING.religious]);

  const [qpq] = donorsFrom('Name,Date,Amount,Description,Goods/Services Value\nCo LLC,9/26/2026,500,Gala dinner for two,120\n');
  const paras = irsParagraphs(qpq, { irsWording: 'religious' });
  assert.match(paras[0], /^Except for the goods or services listed above/);
  assert.match(paras[0], /intangible religious benefits/);
  assert.match(paras[1], /good-faith estimates/);
  const node = buildStatement(createFakeDocument(), qpq, settings, {});
  const text = node.textContent;
  assert.ok(text.includes('Goods/services value'));
  assert.ok(text.includes('Deductible amount'));
  assert.ok(text.includes('Goods or services provided: Gala dinner for two'));
  assert.ok(text.includes('$120.00'));
  assert.ok(text.includes('$380.00'));
});

test('non-cash gifts show their description instead of a dollar value', () => {
  const [d] = donorsFrom('Name,Date,Amount,Description\nRuth D,6/7/2026,,Upright piano\nRuth D,7/1/2026,60,\n');
  const node = buildStatement(createFakeDocument(), d, settings, {});
  const text = node.textContent;
  assert.ok(text.includes('Non-cash: Upright piano'));
  assert.ok(text.includes('Total cash contributions'));
  assert.ok(text.includes('without a dollar value'));
});

test('fillTemplate replaces known placeholders only', () => {
  const out = fillTemplate('Dear {first_name}, {name} gave {total} in {year} to {org_name}. {unknown}', {
    first_name: 'Ann', name: 'Ann Lee', total: '$5.00', year: '2026', org_name: 'Grace',
  });
  assert.equal(out, 'Dear Ann, Ann Lee gave $5.00 in 2026 to Grace. {unknown}');
});

test('only safe logo data URLs are rendered', () => {
  const [donor] = donorsFrom('Name,Date,Amount\nAnn Lee,1/1/2026,10\n');
  const ok = createFakeDocument();
  buildStatement(ok, donor, settings, { logo: 'data:image/png;base64,iVBORw0KGgo=' });
  assert.equal(ok.created.filter((e) => e.tagName === 'IMG').length, 1);
  for (const bad of ['javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz4=', 'https://evil.example/x.png', 'data:text/html,<b>x</b>']) {
    const doc = createFakeDocument();
    buildStatement(doc, donor, settings, { logo: bad });
    assert.equal(doc.created.filter((e) => e.tagName === 'IMG').length, 0, `rejected ${bad}`);
  }
});
