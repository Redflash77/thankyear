// Renders the site's image assets with Playwright (dev tool, not part of the site):
//   favicon-32.png, apple-touch-icon.png, img/sample-statement.png, og-image.png
// Usage (from the app folder): node tools/render-assets.mjs
// Playwright must be available globally (`npm root -g`); nothing is installed.

import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { startServer } from '../tests/serve.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try {
    return require('playwright');
  } catch {
    const globalRoot = execSync('npm root -g').toString().trim();
    return require(join(globalRoot, 'playwright'));
  }
}

const { chromium } = loadPlaywright();
const { server, url } = await startServer(0);
const browser = await chromium.launch();

try {
  // Favicons from the SVG mark.
  for (const [size, file] of [[32, 'favicon-32.png'], [180, 'apple-touch-icon.png']]) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const pad = size >= 180 ? 16 : 0;
    await page.setContent(`<html><body style="margin:0;background:${pad ? '#ffffff' : 'transparent'}"><img src="${url}favicon.svg" style="display:block;width:${size - pad * 2}px;height:${size - pad * 2}px;margin:${pad}px"></body></html>`);
    await page.waitForLoadState('load');
    await page.screenshot({ path: join(ROOT, file), omitBackground: !pad });
    await page.close();
    console.log('wrote', file);
  }

  // Sample statement: a real render from the app with the built-in sample data.
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 1400 }, deviceScaleFactor: 1.3 });
  const page = await ctx.newPage();
  await page.goto(url + 'app.html');
  await page.evaluate(async () => {
    const { SAMPLE_CSV, SAMPLE_ORG } = await import('./js/sample-data.js');
    const { defaultSettings } = await import('./js/settings.js');
    const { parseCSV } = await import('./js/csv.js');
    const { autoDetect } = await import('./js/mapping.js');
    const { processRows } = await import('./js/donors.js');
    const { buildStatement } = await import('./js/statement.js');
    const settings = { ...defaultSettings(new Date(2027, 0, 12)), ...SAMPLE_ORG, taxYear: 2026, statementDate: '2027-01-12' };
    const parsed = parseCSV(SAMPLE_CSV);
    const mapping = autoDetect(parsed.rows[0]);
    const { donors } = processRows(parsed.rows.slice(1), mapping, { taxYear: 2026, lines: parsed.lines.slice(1) });
    const donor = donors.find((d) => d.name === 'Margaret Ellison');
    document.body.textContent = '';
    document.body.className = '';
    const st = buildStatement(document, donor, settings, { free: false });
    st.id = 'render-target';
    document.body.appendChild(st);
  });
  await page.locator('#render-target').screenshot({ path: join(ROOT, 'img/sample-statement.png') });
  console.log('wrote img/sample-statement.png');
  await ctx.close();

  // Open Graph image (1200x630).
  const og = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await og.goto(url + 'tools/og-image.html');
  await og.waitForLoadState('networkidle');
  await og.screenshot({ path: join(ROOT, 'og-image.png') });
  console.log('wrote og-image.png');
} finally {
  await browser.close();
  server.close();
}
