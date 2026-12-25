import { readFileSync } from 'node:fs';
// End-to-end tests: real Chromium via Playwright, the site served under a sub-path
// (/thankyear/, like a GitHub Pages project site) by tests/serve.mjs.
// Run: node tests/e2e/run.mjs   (Playwright is loaded from the global npm folder if needed;
// nothing is installed). Screenshots go to tests/screenshots/.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { startServer } from '../serve.mjs';
import { config } from '../../js/config.js';

// Analytics is optional (tools/set-analytics.sh). When on, only these hosts may be contacted.
const ANALYTICS_ON = config.analytics.provider === 'cloudflare';
const ANALYTICS_HOSTS = ['https://static.cloudflareinsights.com/', 'https://cloudflareinsights.com/'];

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const SHOTS = join(ROOT, 'tests', 'screenshots');

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try {
    return require('playwright');
  } catch {
    return require(join(execSync('npm root -g').toString().trim(), 'playwright'));
  }
}
const { chromium } = loadPlaywright();

let browser;
let server;
let BASE;

before(async () => {
  await mkdir(SHOTS, { recursive: true });
  ({ server, url: BASE } = await startServer(0, { base: '/thankyear/' }));
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

// Records CSP violations and stubs window.print so tests can count printed statements.
const INIT = () => {
  window.__csp = [];
  window.__prints = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`);
  });
  window.print = () => {
    window.__prints.push(document.querySelectorAll('#print-root .statement').length);
  };
};

async function openPage({ viewport = { width: 1280, height: 900 }, storage = null } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, acceptDownloads: true });
  if (storage) {
    await context.addInitScript((entries) => {
      if (!sessionStorage.getItem('__seeded')) {
        for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
        sessionStorage.setItem('__seeded', '1');
      }
    }, storage);
  }
  await context.addInitScript(INIT);
  if (ANALYTICS_ON) {
    // The sandbox has no internet: answer the beacon and its report endpoint locally.
    await context.route('https://static.cloudflareinsights.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
    await context.route('https://cloudflareinsights.com/**', (r) => r.fulfill({ status: 204, body: '' }));
  }
  const page = await context.newPage();
  const problems = [];
  const origin = new URL(BASE).origin;
  page.on('console', (m) => {
    // Chrome logs the intentional 404 page visits as resource errors; everything else counts.
    if (m.type() === 'error' && !(m.location().url || '').includes('missing-page')) problems.push(`console: ${m.text()} (${m.location().url})`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('dialog', async (d) => {
    problems.push(`dialog: ${d.message()}`);
    await d.dismiss();
  });
  page.on('request', (r) => {
    const u = r.url();
    const analyticsHost = ANALYTICS_ON && ANALYTICS_HOSTS.some((h) => u.startsWith(h));
    if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:') && !analyticsHost) problems.push(`external request: ${u}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('missing-page')) problems.push(`HTTP ${r.status()}: ${r.url()}`);
  });
  return { context, page, problems };
}

const cspViolations = (page) => page.evaluate(() => window.__csp);

async function loadSampleToReview(page, { orgName = 'Grace Example Church' } = {}) {
  await page.goto(BASE + 'app.html');
  await page.fill('#set-orgName', orgName);
  await page.click('#step-1 [data-goto="2"]');
  await page.click('#sample-load');
  await page.waitForSelector('#import-result:not([hidden])');
  await page.click('#to-review');
  await page.waitForSelector('#step-3:not([hidden])');
}

const countPdfPages = (pdf) => (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;

// ---------- Pages load cleanly ----------

const PAGES = ['', 'index.html', 'app.html', 'log.html', 'thanks.html', 'privacy.html', 'terms.html', 'guides/', 'missing-page', 'guides/missing-page'];

test('every page loads with no console errors, no CSP violations and no external requests', async () => {
  const { context, page, problems } = await openPage();
  for (const p of PAGES) {
    const res = await page.goto(BASE + p);
    await page.waitForLoadState('load');
    if (p.includes('missing-page')) assert.equal(res.status(), 404, `${p} should be a 404`);
    else assert.equal(res.status(), 200, `${p} status`);
    assert.deepEqual(await cspViolations(page), [], `CSP violations on ${p || 'landing'}`);
    const h1 = await page.locator('h1').first().textContent();
    assert.ok(h1 && h1.trim().length > 3, `${p} has an h1`);
  }
  // The 404 page keeps its (hash-allowed) styles even in a nested folder.
  await page.goto(BASE + 'guides/missing-page');
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(247, 238, 241)');
  assert.deepEqual(problems, []);
  await context.close();
});

test('landing page: content, SEO tags, sample image and CTA', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE);
  assert.match(await page.title(), /Thankyear/);
  assert.equal(await page.locator('h1').count(), 1);
  assert.ok((await page.locator('h2').count()) >= 6);
  const cta = page.locator('a.btn-primary', { hasText: 'Make your statements free' }).first();
  assert.equal(await cta.getAttribute('href'), 'app.html');
  assert.ok(await page.locator('meta[name="description"]').getAttribute('content'));
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://redflash77.github.io/thankyear/');
  assert.equal(await page.locator('meta[property="og:image"]').getAttribute('content'), 'https://redflash77.github.io/thankyear/og-image.png');
  const ld = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
  assert.equal(ld['@type'], 'SoftwareApplication');
  assert.deepEqual(ld.offers.map((o) => o.price).sort(), ['0', '29']);
  const img = page.locator('.sample-figure img');
  assert.ok(await img.evaluate((i) => i.complete && i.naturalWidth > 1000), 'sample statement image loads');
  assert.equal(await page.locator('a[href^="https://www.irs.gov/Charities-&-Non-Profits"]').count(), 1);
  const text = await page.locator('body').innerText();
  assert.ok(text.includes('haydensbizz89@gmail.com'), 'support email is visible as text');
  assert.ok(!/testimonial|customers love|5 stars|trusted by/i.test(text), 'no unbacked social proof');
  assert.deepEqual(await cspViolations(page), []);
  if (ANALYTICS_ON) {
    const beacon = page.locator('script[src="https://static.cloudflareinsights.com/beacon.min.js"]');
    await beacon.waitFor({ state: 'attached' });
    assert.deepEqual(JSON.parse(await beacon.getAttribute('data-cf-beacon')), { token: config.analytics.token });
  } else {
    assert.equal(await page.locator('script[src*="cloudflareinsights"]').count(), 0, 'no analytics script while analytics is off');
  }
  await page.screenshot({ path: join(SHOTS, 'landing-desktop.png'), fullPage: true });
  assert.deepEqual(problems, []);
  await context.close();
});

// ---------- App flow ----------

test('app: sample data flow end to end shows the right totals', async () => {
  const { context, page, problems } = await openPage();
  await loadSampleToReview(page);
  assert.equal(await page.textContent('#sum-donors'), '14');
  assert.equal(await page.textContent('#sum-gifts'), '41');
  assert.equal(await page.textContent('#sum-total'), '$10,200.00');
  assert.equal(await page.textContent('#sum-large'), '8');
  assert.equal(await page.locator('#donor-list .donor-item').count(), 14);
  assert.equal(await page.textContent('#selected-count'), '14 of 14 selected');
  await page.fill('#donor-search', 'lindq');
  assert.equal(await page.locator('#donor-list .donor-item').count(), 1);
  await page.fill('#donor-search', '');
  await page.locator('.donor-open', { hasText: 'Margaret Ellison' }).click();
  assert.deepEqual(await cspViolations(page), []);
  await page.screenshot({ path: join(SHOTS, 'app-step3.png'), fullPage: true });
  assert.deepEqual(problems, []);
  await context.close();
});

test('app: import step reports the mapping, findings and the sample label', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE + 'app.html');
  await page.click('#step-1 [data-goto="2"]');
  await page.click('#sample-load');
  await page.waitForSelector('#import-result:not([hidden])');
  assert.ok(await page.isVisible('#sample-tag'));
  assert.equal(await page.inputValue('#map-amount'), '9');
  assert.equal(await page.inputValue('#map-date'), '8');
  assert.equal(await page.inputValue('#map-donorId'), '0');
  const findings = await page.locator('#findings').innerText();
  assert.match(findings, /41 gifts from 14 donors in 2026, totaling \$10,200\.00/);
  assert.match(findings, /2 gifts dated outside 2026 left out \(2025: 2\)/);
  assert.equal(await page.locator('#preview-table tbody tr').count(), 8);
  await page.selectOption('#map-amount', '-1');
  await page.selectOption('#map-description', '-1');
  assert.ok(await page.isVisible('#mapping-problems'));
  assert.ok(await page.isDisabled('#to-review'));
  await page.selectOption('#map-amount', '9');
  assert.ok(await page.isEnabled('#to-review'));
  assert.deepEqual(problems, []);
  await context.close();
});

const UPLOAD_CSV = [
  'Name,Street,City,State,Zip,Gift Date,Gift Amount,Designation',
  '"<img src=x onerror=alert(1)>",1 Test Way,Testville,KS,66000,2026-03-01,"$1,000.00",General',
  '"<img src=x onerror=alert(1)>",1 Test Way,Testville,KS,66000,2026-04-01,50,General',
  'Ann Lee,2 Oak St,Testville,KS,66000,03/15/2026,25.50,Missions',
  'Bob Ray,3 Elm St,Testville,KS,66000,Jan 5 2026,(10.00),General',
  'Bob Ray,3 Elm St,Testville,KS,66000,not a date,10,General',
  'Old Gift,4 Pine St,Testville,KS,66000,12/31/2025,99,General',
].join('\n');

test('app: uploading a CSV through the file input; hostile names render as text', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE + 'app.html');
  await page.click('#step-1 [data-goto="2"]');
  await page.setInputFiles('#file-input', { name: 'gifts.csv', mimeType: 'text/csv', buffer: Buffer.from('\ufeff' + UPLOAD_CSV) });
  await page.waitForSelector('#import-result:not([hidden])');
  assert.equal(await page.textContent('#file-name'), 'gifts.csv');
  assert.ok(await page.isHidden('#sample-tag'));
  const findings = await page.locator('#findings').innerText();
  assert.match(findings, /4 gifts from 3 donors in 2026/);
  assert.match(findings, /1 row with a date we could not read, left out \(line 6\)/);
  assert.match(findings, /1 gift dated outside 2026 left out/);
  await page.click('#to-review');
  assert.equal(await page.textContent('#sum-donors'), '3');
  assert.equal(await page.textContent('#sum-total'), '$1,065.50');
  assert.equal(await page.textContent('#sum-large'), '1');
  const hostile = page.locator('.donor-open', { hasText: '<img src=x onerror=alert(1)>' });
  assert.equal(await hostile.count(), 1, 'name shown literally in the list');
  await hostile.click();
  assert.ok((await page.locator('#preview-scale .statement').innerText()).includes('<img src=x onerror=alert(1)>'));
  assert.equal(await page.locator('#preview-scale img, #donor-list img').count(), 0, 'no injected <img> element');
  assert.deepEqual(problems, [], 'no alert dialog, no errors');
  await context.close();
});

test('app: Excel .xlsx workbooks import directly; old .xls gets a clear message', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE + 'app.html');
  await page.click('#step-1 [data-goto="2"]');
  const xlsx = readFileSync(new URL('../fixtures/excel-gifts.xlsx', import.meta.url));
  await page.setInputFiles('#file-input', { name: 'gifts.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx });
  await page.waitForSelector('#import-result:not([hidden])');
  assert.ok(await page.isHidden('#import-error'));
  const result = await page.locator('#import-result').innerText();
  assert.match(result, /Gifts 2026/, 'names the sheet that was read');
  await page.click('#to-review');
  await page.waitForSelector('#step-3:not([hidden])');
  const list = await page.locator('#donor-list').innerText();
  assert.match(list, /Ruth & Tom Okafor/);
  assert.match(list, /\$275\.10/, 'two gifts summed: 25.10 + 250');
  await page.click('#step-3 [data-goto="2"]').catch(() => {});
  await page.goto(BASE + 'app.html');
  await page.click('#step-1 [data-goto="2"]');
  await page.setInputFiles('#file-input', { name: 'gifts.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) });
  const msg = await page.locator('#import-error').innerText();
  assert.match(msg, /\.xlsx/);
  assert.match(msg, /CSV/);
  await page.setInputFiles('#file-input', { name: 'broken.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]) });
  assert.match(await page.locator('#import-error').innerText(), /could not be opened/);
  assert.deepEqual(problems, []);
  await context.close();
});

test('app: statement preview content and settings persistence', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE + 'app.html');
  await page.fill('#set-orgName', 'Grace Example Church');
  await page.fill('#set-street', '10 Chapel Rd');
  await page.fill('#set-city', 'Springfield');
  await page.fill('#set-state', 'IL');
  await page.fill('#set-zip', '62701');
  await page.fill('#set-ein', '123456789');
  await page.locator('#set-ein').blur();
  assert.equal(await page.inputValue('#set-ein'), '12-3456789', 'EIN reformatted');
  await page.fill('#set-signerName', 'Pat Morgan');
  await page.fill('#set-signerTitle', 'Treasurer');
  await page.check('input[name="irsWording"][value="none"]');
  await page.click('#step-1 [data-goto="2"]');
  await page.click('#sample-load');
  await page.click('#to-review');
  await page.locator('.donor-open', { hasText: 'Cedar Valley Hardware LLC' }).click();
  const text = (await page.locator('#preview-scale .statement').innerText()).toUpperCase();
  for (const s of ['Grace Example Church', '10 Chapel Rd', 'Springfield, IL 62701', 'EIN 12-3456789', 'Cedar Valley Hardware LLC', '100 Main Street',
    'Dear Friend,', '2026 Contribution Statement', 'Gala dinner for two', '$750.00', '$630.00', 'Except for the goods or services listed above',
    'Pat Morgan', 'Treasurer', 'Prepared with Thankyear (free version)']) {
    assert.ok(text.includes(s.toUpperCase()), `preview missing: ${s}`);
  }
  assert.ok(!text.includes('INTANGIBLE RELIGIOUS BENEFITS'), 'nonprofit wording chosen');
  await page.waitForTimeout(400); // settings save is debounced
  await page.reload();
  assert.equal(await page.inputValue('#set-orgName'), 'Grace Example Church');
  assert.ok(await page.isChecked('input[name="irsWording"][value="none"]'));
  assert.deepEqual(problems, []);
  await context.close();
});

test('app: logo upload accepts PNG and rejects SVG', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE + 'app.html');
  const png = await readFile(join(ROOT, 'favicon-32.png'));
  await page.setInputFiles('#logo-input', { name: 'logo.png', mimeType: 'image/png', buffer: png });
  await page.waitForSelector('#logo-preview:not([hidden])');
  assert.match(await page.getAttribute('#logo-preview', 'src'), /^data:image\/png;base64,/);
  await page.setInputFiles('#logo-input', { name: 'evil.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>') });
  await page.waitForFunction(() => document.getElementById('logo-status').textContent.length > 0);
  assert.match(await page.textContent('#logo-status'), /SVG logos are not supported/);
  await page.fill('#set-orgName', 'Logo Church');
  await page.click('#step-1 [data-goto="2"]');
  await page.click('#sample-load');
  await page.click('#to-review');
  assert.equal(await page.locator('#preview-scale .st-logo').count(), 1, 'PNG logo kept on the statement');
  assert.deepEqual(problems, []);
  await context.close();
});

test('app: free limit blocks printing and exporting more than 10 and shows the upgrade panel', async () => {
  const { context, page, problems } = await openPage();
  await loadSampleToReview(page);
  assert.ok(await page.isVisible('#license-free'));
  if (config.checkoutUrl) {
    assert.ok(!(await page.isVisible('#license-free .checkout-soon')), 'checkout is configured: no "opens soon" note');
  } else {
    assert.ok(await page.isVisible('#license-free .checkout-soon'), 'checkout not configured yet');
  }
  await page.click('#print-btn');
  assert.ok(await page.isVisible('#upgrade-panel'));
  assert.equal(await page.textContent('#upgrade-count'), '14');
  if (config.checkoutUrl) {
    const buy = page.locator('#upgrade-panel .checkout-link');
    assert.ok(await buy.isVisible(), 'buy button shown once checkout is configured');
    assert.equal(await buy.getAttribute('href'), config.checkoutUrl);
    assert.ok(!(await page.isVisible('#upgrade-panel .checkout-soon')));
  } else {
    assert.ok(await page.isVisible('#upgrade-panel .checkout-soon'));
    assert.ok((await page.locator('#upgrade-panel .support-line').innerText()).includes('haydensbizz89@gmail.com'));
  }
  assert.deepEqual(await page.evaluate(() => window.__prints), [], 'print dialog not opened');
  assert.equal(await page.textContent('#limited-action'), 'Print the first 10 for free');
  await page.click('#limited-action');
  assert.deepEqual(await page.evaluate(() => window.__prints), [10]);
  assert.equal(await page.locator('#print-root .st-free').count(), 10, 'free statements carry the footer');

  await page.click('#export-summary');
  assert.ok(await page.isVisible('#upgrade-panel'));
  assert.equal(await page.textContent('#limited-action'), 'Export the first 10 for free');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#limited-action')]);
  assert.equal(download.suggestedFilename(), 'thankyear-summary-2026.csv');
  const csv = await readFile(await download.path(), 'utf8');
  assert.equal(csv.trim().split('\r\n').length, 11, 'header + 10 donors');

  await page.click('#select-none');
  const boxes = page.locator('#donor-list input[type=checkbox]');
  for (let i = 0; i < 3; i++) await boxes.nth(i).check();
  await page.click('#print-btn');
  assert.deepEqual(await page.evaluate(() => window.__prints), [10, 3], '10 or fewer print without the panel');
  assert.deepEqual(problems, []);
  await context.close();
});

test('app: mail-merge export (unlocked) contains every donor and field', async () => {
  const lic = JSON.stringify({ unlocked: true, code: 'cs_test_abc12345', provider: 'stripe', at: '2026-12-20T00:00:00Z' });
  const { context, page, problems } = await openPage({ storage: { 'thankyear.license': lic } });
  await loadSampleToReview(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-merge')]);
  const csv = await readFile(await download.path(), 'utf8');
  assert.ok(csv.startsWith('\ufeffdonor_id,first_name,name,email,address_line1'));
  assert.match(csv, /1001,Margaret,Margaret Ellison,margaret\.ellison@example\.com,14 Willow Lane/);
  assert.equal(await page.isVisible('#upgrade-panel'), false);
  assert.deepEqual(problems, []);
  await context.close();
});

// ---------- Real-world exports (tests/fixtures) ----------

async function uploadFixture(page, name) {
  await page.goto(BASE + 'app.html');
  await page.click('#step-1 [data-goto="2"]');
  const buffer = await readFile(join(ROOT, 'tests', 'fixtures', name));
  await page.setInputFiles('#file-input', { name, mimeType: 'text/csv', buffer });
  await page.waitForSelector('#import-result:not([hidden])');
  return page.locator('#findings').innerText();
}

test('PayPal download: pending, denied and euro rows are left out with clear warnings; refund noted', async () => {
  const { context, page, problems } = await openPage();
  const findings = await uploadFixture(page, 'paypal-activity.csv');
  assert.match(findings, /4 gifts from 2 donors in 2026, totaling \$1,325\.00/);
  assert.match(findings, /2 rows with a status .*\(Pending: 1, Denied: 1\)/);
  assert.match(findings, /1 gift in another currency \(EUR: 1\)/);
  assert.match(findings, /1 negative amount \(refunds or reversals\)/);
  assert.equal(await page.locator('#findings button', { hasText: 'Fill names' }).count(), 0, 'no fill-down offer for a flat export');
  await page.click('#to-review');
  assert.equal(await page.textContent('#sum-total'), '$1,325.00');
  assert.equal(await page.locator('.donor-item .flag-warn', { hasText: 'Refund' }).count(), 1);
  assert.deepEqual(problems, []);
  await context.close();
});

test('QuickBooks grouped report: names filled down automatically, subtotals skipped, totals right', async () => {
  const { context, page, problems } = await openPage();
  const findings = await uploadFixture(page, 'quickbooks-sales-by-customer-detail.csv');
  assert.match(findings, /7 gifts from 4 donors in 2026, totaling \$2,250\.50/);
  assert.match(findings, /grouped by donor/);
  assert.ok(await page.isChecked('#fill-down'));
  assert.match(await page.textContent('#file-stats'), /header found on line 5/);
  await page.click('#to-review');
  await page.locator('.donor-open', { hasText: 'Allen Smith' }).click();
  const st = await page.locator('#preview-scale .statement').innerText();
  assert.match(st, /\$1,350\.00/);
  assert.ok(!/Check #/.test(st), 'receipt numbers are not printed as check numbers');
  assert.deepEqual(problems, []);
  await context.close();
});

test('a file without dates: the user confirms, statements print without a Date column', async () => {
  const { context, page, problems } = await openPage();
  await uploadFixture(page, 'names-amounts-no-dates.csv');
  assert.ok(await page.isVisible('#mapping-problems'));
  assert.ok(await page.isDisabled('#to-review'));
  await page.check('#no-dates');
  assert.ok(await page.isHidden('#mapping-problems'));
  assert.match(await page.locator('#findings').innerText(), /No date column: every row is counted as a 2026 gift/);
  await page.click('#to-review');
  assert.equal(await page.textContent('#sum-total'), '$3,785.50');
  const heads = await page.locator('#preview-scale .st-gifts thead th').allInnerTexts();
  assert.ok(!heads.map((h) => h.toLowerCase()).includes('date'), `no Date column: ${heads}`);
  assert.deepEqual(problems, []);
  await context.close();
});

test('broken or oversized files fail fast with a friendly message', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE + 'app.html');
  await page.click('#step-1 [data-goto="2"]');
  const cases = [
    ['missing-quote.csv', 'Name,Date,Amount\n"' + 'A'.repeat(10 * 1024 * 1024) + ',1/1/2026,10\n', /quote mark/],
    ['wide.csv', 'Name,Date,Amount' + ','.repeat(5000) + '\nBob,1/1/2026,5\n', /more than 200 columns/],
  ];
  for (const [name, text, re] of cases) {
    const t0 = Date.now();
    await page.setInputFiles('#file-input', { name, mimeType: 'text/csv', buffer: Buffer.from(text) });
    await page.waitForSelector('#import-error:not([hidden])');
    assert.match(await page.textContent('#import-error'), re);
    assert.ok(Date.now() - t0 < 10000, `${name} handled in ${Date.now() - t0} ms`);
  }
  assert.deepEqual(problems, []);
  await context.close();
});

test('privacy: after the app loads, importing, reviewing, printing and exporting make no network requests', async () => {
  const lic = JSON.stringify({ unlocked: true, code: 'cs_test_abc12345', provider: 'stripe', at: '2026-12-20T00:00:00Z' });
  const { context, page, problems } = await openPage({ storage: { 'thankyear.license': lic } });
  await page.goto(BASE + 'app.html');
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true');
  await page.waitForLoadState('networkidle');
  const requests = [];
  page.on('request', (r) => {
    if (!/^(data|blob):/.test(r.url())) requests.push(r.url());
  });
  const rows = ['Name,Address,Date,Amount'];
  for (let i = 0; i < 350; i++) rows.push(`Private Donor ${i},${i} Secret Lane,3/${(i % 28) + 1}/2026,${10 + i}`);
  await page.fill('#set-orgName', 'Privacy Test Church');
  await page.click('#step-1 [data-goto="2"]');
  await page.setInputFiles('#file-input', { name: 'private.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n')) });
  await page.waitForSelector('#import-result:not([hidden])');
  await page.click('#to-review');
  assert.equal(await page.locator('#donor-list .donor-item').count(), 300, 'long lists are paged');
  assert.match(await page.textContent('#list-more'), /Showing 300 of 350 donors/);
  await page.fill('#donor-search', 'Private Donor 349');
  assert.equal(await page.locator('#donor-list .donor-item').count(), 1, 'search still finds donors past the first 300');
  await page.fill('#donor-search', '');
  await page.click('#print-btn');
  assert.deepEqual(await page.evaluate(() => window.__prints), [350]);
  await Promise.all([page.waitForEvent('download'), page.click('#export-summary')]);
  await Promise.all([page.waitForEvent('download'), page.click('#export-merge')]);
  await page.waitForTimeout(300);
  assert.deepEqual(requests, [], 'no requests of any kind (not even same-origin) once the app is loaded');
  assert.deepEqual(problems, []);
  await context.close();
});

// ---------- Unlocking ----------

test('thanks.html?session_id=cs_test_abc12345 unlocks; the app then allows all donors', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE + 'thanks.html?session_id=cs_test_abc12345');
  assert.ok(await page.isVisible('#thanks-ok'));
  assert.equal(await page.textContent('#unlock-code'), 'cs_test_abc12345');
  assert.equal(await page.textContent('#unlock-provider'), 'Stripe checkout');
  assert.ok(!page.url().includes('session_id'), 'code removed from the address bar');
  const lic = JSON.parse(await page.evaluate(() => localStorage.getItem('thankyear.license')));
  assert.equal(lic.unlocked, true);
  assert.equal(lic.code, 'cs_test_abc12345');
  assert.equal(lic.provider, 'stripe');
  assert.ok(!Number.isNaN(Date.parse(lic.at)));
  assert.ok((await page.locator('body').innerText()).includes('haydensbizz89@gmail.com'));
  await page.click('a:has-text("Open Thankyear")');
  await page.waitForURL(/app\.html/);
  await page.fill('#set-orgName', 'Grace Example Church');
  await page.click('#step-1 [data-goto="2"]');
  await page.click('#sample-load');
  await page.click('#to-review');
  assert.ok(await page.isVisible('#license-full'));
  assert.ok(await page.isHidden('#license-free'));
  await page.click('#print-btn');
  assert.ok(await page.isHidden('#upgrade-panel'));
  assert.deepEqual(await page.evaluate(() => window.__prints), [14]);
  assert.equal(await page.locator('#print-root .st-free').count(), 0, 'no free footer when unlocked');
  assert.ok(!(await page.locator('#preview-scale').innerText()).includes('free version'));
  assert.deepEqual(problems, []);
  await context.close();
});

test('thanks.html?license_key=<Gumroad key> unlocks with provider gumroad', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE + 'thanks.html?license_key=abcd1234-ef567890-abcd1234-ef567890');
  assert.ok(await page.isVisible('#thanks-ok'));
  assert.equal(await page.textContent('#unlock-code'), 'ABCD1234-EF567890-ABCD1234-EF567890');
  assert.equal(await page.textContent('#unlock-provider'), 'Gumroad license key');
  const lic = JSON.parse(await page.evaluate(() => localStorage.getItem('thankyear.license')));
  assert.equal(lic.provider, 'gumroad');
  assert.deepEqual(problems, []);
  await context.close();
});

test('thanks.html: a Gumroad buyer can paste the license key into the form', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE + 'thanks.html');
  assert.ok(await page.isVisible('#thanks-enter'));
  assert.ok(await page.isHidden('#thanks-ok'));
  assert.ok(await page.isHidden('#thanks-bad'));
  await page.fill('#key-input', 'not-a-key');
  await page.click('#key-form button[type=submit]');
  assert.match(await page.textContent('#key-msg'), /not in a recognised format/);
  assert.equal(await page.evaluate(() => localStorage.getItem('thankyear.license')), null);
  await page.fill('#key-input', ' 1A2B3C4D-5E6F7A8B-9C0D1E2F-3A4B5C6D ');
  await page.click('#key-form button[type=submit]');
  assert.ok(await page.isVisible('#thanks-ok'));
  const lic = JSON.parse(await page.evaluate(() => localStorage.getItem('thankyear.license')));
  assert.equal(lic.code, '1A2B3C4D-5E6F7A8B-9C0D1E2F-3A4B5C6D');
  assert.equal(lic.provider, 'gumroad');
  assert.deepEqual(problems, []);
  await context.close();
});

test('invalid session id or license key does not unlock', async () => {
  const { context, page, problems } = await openPage();
  for (const bad of ['session_id=cs_test_abc', 'session_id=pi_test_abc12345', 'session_id=%3Cscript%3E', 'license_key=ABCD1234-EF567890']) {
    await page.goto(BASE + 'thanks.html?' + bad);
    assert.ok(await page.isVisible('#thanks-bad'), `error shown for ${bad}`);
    assert.ok(await page.isHidden('#thanks-ok'));
    assert.equal(await page.evaluate(() => localStorage.getItem('thankyear.license')), null);
  }
  await loadSampleToReview(page);
  assert.ok(await page.isVisible('#license-free'));
  await page.click('#print-btn');
  assert.ok(await page.isVisible('#upgrade-panel'));
  assert.deepEqual(problems, []);
  await context.close();
});

test('app: "Enter unlock code" accepts a Gumroad key or a Stripe code and rejects others', async () => {
  const { context, page, problems } = await openPage();
  await loadSampleToReview(page);
  await page.click('#unlock-box summary');
  await page.fill('#unlock-input', 'cs_test_short');
  await page.click('#unlock-form button[type=submit]');
  assert.match(await page.textContent('#unlock-msg'), /not in a recognised format/);
  assert.ok(await page.isVisible('#license-free'));
  await page.fill('#unlock-input', 'ABCD1234-EF567890-ABCD1234-EF567890');
  await page.click('#unlock-form button[type=submit]');
  assert.ok(await page.isVisible('#license-full'));
  assert.ok(await page.isHidden('#unlock-box'));
  await page.click('#print-btn');
  assert.deepEqual(await page.evaluate(() => window.__prints), [14]);
  assert.deepEqual(problems, []);
  await context.close();

  const second = await openPage();
  await loadSampleToReview(second.page);
  await second.page.click('#unlock-box summary');
  await second.page.fill('#unlock-input', 'cs_live_a1B2c3D4e5F6g7H8');
  await second.page.press('#unlock-input', 'Enter');
  assert.ok(await second.page.isVisible('#license-full'));
  const lic = JSON.parse(await second.page.evaluate(() => localStorage.getItem('thankyear.license')));
  assert.equal(lic.provider, 'stripe');
  assert.deepEqual(second.problems, []);
  await second.context.close();
});

// ---------- Layout and printing ----------

test('mobile 375x812: no horizontal overflow on any page or app step; 44px tap targets', async () => {
  const { context, page, problems } = await openPage({ viewport: { width: 375, height: 812 } });
  const check = async (label) => {
    const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    assert.ok(sw <= cw, `${label}: scrollWidth ${sw} > clientWidth ${cw}`);
  };
  for (const p of PAGES) {
    await page.goto(BASE + p);
    await check(p || 'landing');
  }
  await page.goto(BASE);
  await page.screenshot({ path: join(SHOTS, 'landing-mobile.png'), fullPage: true });
  await page.goto(BASE + 'thanks.html?session_id=cs_test_abc12345');
  await check('thanks unlocked');
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + 'app.html');
  await check('app step 1');
  await page.click('#step-1 [data-goto="2"]');
  await page.click('#sample-load');
  await check('app step 2 with sample');
  await page.click('#to-review');
  await check('app step 3');
  await page.click('#print-btn');
  await check('app upgrade panel');
  await page.screenshot({ path: join(SHOTS, 'app-step3-mobile.png'), fullPage: true });
  for (const sel of ['#print-btn', '#export-summary', '.donor-open', '.donor-check', '.stepper-btn', '#limited-action']) {
    const h = await page.locator(sel).first().evaluate((e) => e.getBoundingClientRect().height);
    assert.ok(h >= 44, `${sel} is ${h}px tall`);
  }
  assert.deepEqual(problems, []);
  await context.close();
});

test('print: one statement per US Letter page, app UI hidden, envelope geometry', async () => {
  const { context, page, problems } = await openPage();
  await loadSampleToReview(page);
  await page.click('#print-btn');
  await page.click('#limited-action');
  assert.equal(await page.locator('#print-root .statement').count(), 10);
  await page.emulateMedia({ media: 'print' });
  for (const sel of ['.site-header', 'main', '.site-footer']) {
    assert.equal(await page.locator(sel).first().evaluate((e) => getComputedStyle(e).display), 'none', `${sel} hidden in print`);
  }
  assert.equal(await page.locator('#print-root').evaluate((e) => getComputedStyle(e).display), 'block');
  const breaks = await page.locator('#print-root .statement').evaluateAll((els) => els.map((e) => getComputedStyle(e).breakAfter));
  assert.deepEqual(breaks.slice(0, 9), Array(9).fill('page'));
  const geo = await page.locator('#print-root .statement').first().evaluate((st) => {
    const r = st.getBoundingClientRect();
    const rel = (sel) => {
      const b = st.querySelector(sel).getBoundingClientRect();
      return { top: (b.top - r.top) / 96, left: (b.left - r.left) / 96, bottom: (b.bottom - r.top) / 96 };
    };
    return { width: r.width / 96, ret: rel('.st-return'), rcpt: rel('.st-recipient') };
  });
  assert.equal(geo.width, 8.5);
  assert.ok(Math.abs(geo.rcpt.top - 2.2) < 0.01 && Math.abs(geo.rcpt.left - 0.75) < 0.01, `recipient at ${JSON.stringify(geo.rcpt)}`);
  assert.ok(geo.rcpt.bottom <= 3.15, 'recipient block fits the lower window');
  assert.ok(Math.abs(geo.ret.top - 0.6) < 0.01, 'return address in the upper window');
  await page.locator('#print-root .statement').first().screenshot({ path: join(SHOTS, 'printed-statement.png') });
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  assert.equal(countPdfPages(pdf), 10, 'one page per statement');
  assert.deepEqual(problems, []);
  await context.close();
});

test('print: a weekly giver (52 gifts) continues onto more pages; the next donor starts a new page', async () => {
  const rows = ['Name,Address,Date,Amount,Fund'];
  for (let w = 0; w < 52; w++) {
    const d = new Date(Date.UTC(2026, 0, 4 + w * 7));
    rows.push(`Weekly Giver,5 Long Rd,${d.getUTCMonth() + 1}/${d.getUTCDate()}/2026,40,General Fund`);
  }
  rows.push('Short Giver,6 Short Rd,1/1/2026,10,General Fund');
  const { context, page, problems } = await openPage();
  await page.goto(BASE + 'app.html');
  await page.click('#step-1 [data-goto="2"]');
  await page.fill('#paste-input', rows.join('\n'));
  await page.click('#paste-use');
  await page.click('#to-review');
  assert.equal(await page.textContent('#sum-total'), '$2,090.00');
  await page.click('#print-btn');
  await page.emulateMedia({ media: 'print' });
  const heights = await page.locator('#print-root .statement').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height / 96));
  assert.ok(Math.max(...heights) > 11, 'the weekly giver statement is longer than one page');
  const expected = heights.reduce((n, h) => n + Math.ceil(h / 11 - 0.01), 0);
  // The total prints once (not repeated at the bottom of every page).
  assert.equal(await page.locator('#print-root .statement').first().locator('tfoot').evaluate((e) => getComputedStyle(e).display), 'table-row-group');
  const pdf = await page.pdf({ preferCSSPageSize: true }); // fires afterprint, which empties #print-root
  assert.equal(countPdfPages(pdf), expected, 'each statement starts on a new page, no blank pages');
  assert.deepEqual(problems, []);
  await context.close();
});

// ---------- Thankyear Monthly: gift log ----------

const ORG = JSON.stringify({ orgName: 'Grace Example Church', street: '1 Church Street', city: 'Sampleton', state: 'OH', zip: '00101', taxYear: 2026 });
const MONTHLY_KEY = 'QWER1234-ASDF5678-ZXCV9012-TYUI3456';

async function addLogGift(page, { date = '2026-12-06', donor, amount, fund, method, check }) {
  await page.fill('#g-date', date);
  await page.fill('#g-donor', donor);
  await page.fill('#g-amount', amount);
  if (fund) await page.fill('#g-fund', fund);
  if (method) await page.selectOption('#g-method', method);
  if (check) await page.fill('#g-check', check);
  await page.click('#gift-submit');
}

test('gift log: enter gifts, new donors, deposit total, validation, saved across reloads', async () => {
  const { context, page, problems } = await openPage({ storage: { 'thankyear.settings': ORG } });
  await page.goto(BASE + 'log.html');
  await page.waitForSelector('html[data-ready="true"]');
  await addLogGift(page, { donor: 'Margaret Ellison', amount: '100', check: '2041' });
  await addLogGift(page, { donor: 'Thomas Okonkwo', amount: '1,200', fund: 'Building Fund', method: 'Online' });
  await addLogGift(page, { donor: 'margaret ellison', amount: '25.50', fund: 'General Fund', method: 'Cash' });
  assert.equal(await page.locator('#recent-table tbody tr').count(), 3);
  assert.match(await page.textContent('#today-total'), /Dec 6, 2026: 3 totaling \$1,325\.50/);
  assert.match(await page.textContent('#plan-line'), /up to 10 donors \(2 used\)/, 'a differently-cased name matched the existing donor');
  assert.equal(await page.locator('#recent-table .flag-large').count(), 1, 'the $1,200 gift is flagged $250+');
  await addLogGift(page, { donor: 'Ruth Delacroix', amount: 'abc' });
  assert.match(await page.textContent('#gift-msg'), /Enter the gift amount/);
  assert.match(await page.textContent('#plan-line'), /\(2 used\)/, 'a failed gift does not add the donor');
  await page.fill('#g-donor', '<img src=x onerror=alert(1)>');
  await page.fill('#g-amount', '5');
  await page.click('#gift-submit');
  assert.equal(await page.locator('#recent-table img').count(), 0, 'names render as text');
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal(await page.locator('#recent-table tbody tr').count(), 4, 'saved in this browser');
  assert.equal(await page.isVisible('#backup-alert'), true, 'backup reminder shows when no backup has been saved');
  assert.equal(await page.isVisible('#org-alert'), false);
  await page.screenshot({ path: join(SHOTS, 'log-enter.png'), fullPage: true });
  assert.deepEqual(problems, []);
  assert.deepEqual(await cspViolations(page), []);
  await context.close();
});

test('gift log: the free version holds 10 donors, then shows Thankyear Monthly; a Monthly unlock removes the limit', async () => {
  const { context, page, problems } = await openPage({ storage: { 'thankyear.settings': ORG } });
  await page.goto(BASE + 'log.html');
  await page.waitForSelector('html[data-ready="true"]');
  for (let i = 1; i <= 10; i++) await addLogGift(page, { donor: `Donor ${i}`, amount: '10' });
  assert.match(await page.textContent('#plan-line'), /\(10 used\)/);
  await addLogGift(page, { donor: 'Donor 11', amount: '10' });
  assert.match(await page.textContent('#gift-msg'), /holds 10 donors/);
  assert.equal(await page.isVisible('#monthly-panel'), true);
  if (config.monthlyCheckoutUrl) assert.equal(await page.getAttribute('.monthly-checkout-link', 'href'), config.monthlyCheckoutUrl);
  else assert.equal(await page.isVisible('.monthly-checkout-soon'), true, 'no membership link yet: "Checkout opens soon"');
  assert.match(await page.textContent('#monthly-panel'), /\$15 a month.*\$150 a year/s);
  await addLogGift(page, { donor: 'Donor 3', amount: '20' });
  assert.equal(await page.textContent('#gift-msg'), '', 'existing donors can still get gifts');
  await page.click('#unlock-box summary');
  await page.fill('#unlock-input', MONTHLY_KEY);
  await page.click('#unlock-form button[type="submit"]');
  assert.match(await page.textContent('#plan-line'), /Thankyear Monthly: unlimited donors/);
  await addLogGift(page, { donor: 'Donor 11', amount: '10' });
  assert.equal(await page.textContent('#gift-msg'), '');
  assert.match(await page.textContent('#plan-line'), /11 donors/);
  assert.deepEqual(problems, []);
  await context.close();
});

test('gift log: monthly report and receipts print with the IRS wording; free footer until unlocked', async () => {
  const { context, page, problems } = await openPage({ storage: { 'thankyear.settings': ORG } });
  await page.goto(BASE + 'log.html');
  await page.waitForSelector('html[data-ready="true"]');
  await addLogGift(page, { donor: 'Margaret Ellison', amount: '100' });
  await addLogGift(page, { donor: 'Thomas Okonkwo', amount: '1200', fund: 'Building Fund' });
  await addLogGift(page, { date: '2026-11-29', donor: 'Thomas Okonkwo', amount: '300' });
  await page.click('#tabbtn-report');
  await page.fill('#report-month', '2026-12');
  assert.match(await page.textContent('#report-cards'), /\$1,300\.00.*Total given.*2.*Gifts.*2.*Donors.*1.*Gifts of \$250\+/s);
  await page.click('#report-print');
  assert.deepEqual(await page.evaluate(() => window.__prints), [1]);
  const report = await page.textContent('#print-root');
  assert.match(report, /Giving report, December 2026/);
  assert.match(report, /Building Fund.*\$1,200\.00/s);
  assert.match(report, /Grace Example Church/);
  await page.click('#tabbtn-receipts');
  await page.fill('#receipt-month', '2026-12');
  assert.equal(await page.locator('#receipt-table tbody tr').count(), 1, 'only the $250+ gift by default');
  await page.uncheck('#receipt-large');
  assert.equal(await page.locator('#receipt-table tbody tr').count(), 2);
  await page.check('#receipt-large');
  await page.locator('#receipt-table tbody button').first().click();
  const receipt = await page.textContent('#print-root');
  assert.match(receipt, /Gift Receipt/);
  assert.match(receipt, /Dear Thomas,/);
  assert.match(receipt, /\$1,200\.00/);
  assert.match(receipt, /No goods or services were provided in exchange for these contributions other than intangible religious benefits\./);
  assert.match(receipt, /Prepared with Thankyear \(free version\)/);
  await page.emulateMedia({ media: 'print' });
  await page.screenshot({ path: join(SHOTS, 'log-receipt-print.png'), fullPage: true });
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate((k) => localStorage.setItem('thankyear.license', JSON.stringify({ unlocked: true, code: k, plan: 'monthly' })), MONTHLY_KEY);
  await page.locator('#receipt-table tbody button').first().click();
  assert.doesNotMatch(await page.textContent('#print-root'), /free version/, 'no free footer once unlocked');
  assert.deepEqual(problems, []);
  await context.close();
});

test('gift log: statements open in the statement maker with the log\u2019s donors and totals', async () => {
  const { context, page, problems } = await openPage({ storage: { 'thankyear.settings': ORG } });
  await page.goto(BASE + 'log.html');
  await page.waitForSelector('html[data-ready="true"]');
  await addLogGift(page, { donor: 'Margaret Ellison', amount: '100' });
  await addLogGift(page, { donor: 'Thomas Okonkwo', amount: '1200' });
  await addLogGift(page, { date: '2026-01-04', donor: 'Margaret Ellison', amount: '50' });
  await addLogGift(page, { date: '2025-12-28', donor: 'Margaret Ellison', amount: '999' });
  await page.click('#tabbtn-statements');
  await page.selectOption('#stmt-year', '2026');
  assert.match(await page.textContent('#stmt-help'), /3 gifts from 2 donors in 2026, totaling \$1,350\.00/);
  await page.click('#stmt-open');
  await page.waitForSelector('#step-3:not([hidden])');
  assert.equal(await page.textContent('#sum-total'), '$1,350.00', 'the 2025 gift is left out');
  assert.equal(await page.locator('#donor-list .donor-item').count(), 2);
  assert.match(await page.textContent('#preview-scale'), /2026 Contribution Statement/);
  assert.deepEqual(problems, []);
  await context.close();
});

test('gift log: backup saves and restores; a giving export imports once, repeats skipped', async () => {
  const { context, page, problems } = await openPage({ storage: { 'thankyear.settings': ORG } });
  await page.goto(BASE + 'log.html');
  await page.waitForSelector('html[data-ready="true"]');
  await addLogGift(page, { donor: 'Margaret Ellison', amount: '100', check: '2041' });
  await addLogGift(page, { donor: 'Thomas Okonkwo', amount: '1200' });
  await page.click('#tabbtn-backup');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup-save')]);
  assert.match(download.suggestedFilename(), /^thankyear-gift-log-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const backup = await readFile(await download.path(), 'utf8');
  assert.equal(JSON.parse(backup).gifts.length, 2);
  assert.match(await page.textContent('#last-backup'), /Last backup saved/);
  assert.equal(await page.isVisible('#backup-alert'), false);
  await page.evaluate(() => localStorage.removeItem('thankyear.giftlog'));
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.click('#tabbtn-backup');
  await page.setInputFiles('#restore-input', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
  await page.waitForFunction(() => /Restored/.test(document.getElementById('restore-msg').textContent));
  assert.match(await page.textContent('#restore-msg'), /Restored 2 donors and 2 gifts/);
  const csv = 'Name,Date,Amount,Fund,Check #\nMargaret Ellison,12/06/2026,100.00,General Fund,2041\nPriya Raman,12/13/2026,30.00,General Fund,\n';
  await page.setInputFiles('#import-input', { name: 'giving.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.waitForSelector('#import-preview:not([hidden])');
  assert.match(await page.textContent('#import-preview-text'), /1 new gift totaling \$30\.00; 1 new donor; 1 gift already in the log/);
  await page.click('#import-confirm');
  assert.match(await page.textContent('#import-msg'), /Added 1 gift and 1 new donor/);
  await page.setInputFiles('#import-input', { name: 'giving.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.waitForFunction(() => /No new gifts/.test(document.getElementById('import-msg').textContent));
  await page.setInputFiles('#import-input', { name: 'pc.csv', mimeType: 'text/csv', buffer: await readFile(join(ROOT, 'tests', 'fixtures', 'planning-center-giving.csv')) });
  await page.waitForSelector('#import-preview:not([hidden])');
  await page.setInputFiles('#restore-input', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"kind":"nope"}') });
  await page.waitForFunction(() => /not a Thankyear gift log backup/.test(document.getElementById('restore-msg').textContent));
  assert.deepEqual(problems, []);
  await context.close();
});

test('thanks.html?plan=monthly&license_key=... unlocks Thankyear Monthly', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE + `thanks.html?plan=monthly&license_key=${MONTHLY_KEY}`);
  await page.waitForSelector('#thanks-ok:not([hidden])');
  assert.equal(await page.textContent('#plan-name'), 'Thankyear Monthly');
  assert.equal(await page.isVisible('#monthly-ok'), true);
  assert.equal(new URL(page.url()).search, '', 'the key is removed from the address bar');
  const lic = await page.evaluate(() => JSON.parse(localStorage.getItem('thankyear.license')));
  assert.equal(lic.plan, 'monthly');
  await page.goto(BASE + 'log.html');
  assert.match(await page.textContent('#plan-line'), /Thankyear Monthly: unlimited donors/);
  await page.goto(BASE + `thanks.html?license_key=${MONTHLY_KEY}`);
  assert.equal(await page.textContent('#plan-name'), 'Thankyear Monthly', 'a later year-end link does not downgrade Monthly');
  assert.deepEqual(problems, []);
  await context.close();
});

test('landing page: pricing shows Thankyear Monthly at $15 a month or $150 a year', async () => {
  const { context, page, problems } = await openPage();
  await page.goto(BASE);
  const card = page.locator('#monthly');
  assert.match(await card.textContent(), /Thankyear Monthly/);
  assert.match(await card.textContent(), /\$15\s+a month, or \$150 a year/);
  const buy = card.locator('[data-monthly-checkout]');
  if (config.monthlyCheckoutUrl) {
    assert.equal(await buy.getAttribute('href'), config.monthlyCheckoutUrl);
    assert.equal(await buy.textContent(), 'Start Thankyear Monthly');
  } else {
    assert.equal(await buy.getAttribute('href'), 'log.html');
    assert.match(await buy.textContent(), /Checkout opens soon/);
  }
  assert.deepEqual(problems, []);
  await context.close();
});

test('gift log on a phone: no horizontal overflow on any tab; 44px tabs', async () => {
  const { context, page, problems } = await openPage({ viewport: { width: 375, height: 812 }, storage: { 'thankyear.settings': ORG } });
  await page.goto(BASE + 'log.html');
  await page.waitForSelector('html[data-ready="true"]');
  await addLogGift(page, { donor: 'Margaret Ellison With A Long Name', amount: '1100', fund: 'Building and Grounds Fund' });
  for (const t of ['enter', 'donors', 'report', 'receipts', 'statements', 'backup']) {
    await page.click('#tabbtn-' + t);
    const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    assert.ok(sw <= cw, `${t}: scrollWidth ${sw} > clientWidth ${cw}`);
    const h = await page.locator('#tabbtn-' + t).evaluate((e) => e.getBoundingClientRect().height);
    assert.ok(h >= 44, `tab ${t} is ${h}px tall`);
  }
  await page.click('#tabbtn-enter');
  await page.screenshot({ path: join(SHOTS, 'log-mobile.png'), fullPage: true });
  assert.deepEqual(problems, []);
  await context.close();
});
