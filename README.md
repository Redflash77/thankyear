# Thankyear

Year-end giving statements for churches and nonprofits. A treasurer uploads a CSV of the year's gifts and gets a year-end contribution statement letter for every donor (with the acknowledgment wording IRS guidance describes), ready to print for #10 double-window envelopes or to email. Everything runs in the browser: donor data never leaves the computer.

- Free: every feature, up to 10 donors per print or export, small "Prepared with Thankyear (free version)" footer.
- Thankyear Full: $29 one-time per organization, unlimited donors, no footer.

Plain HTML, CSS and JavaScript (ES modules). No framework, no build step, no runtime dependencies, no external network requests.

## Structure

```
index.html        Landing page (SEO tags, JSON-LD, sample statement image)
app.html          The tool: 1 Organization, 2 Import gifts, 3 Review and print
log.html          Gift log (Thankyear Monthly): enter gifts, donors, monthly report, receipts, statements, backup/import
thanks.html       Post-purchase unlock page (Stripe ?session_id= or Gumroad license key)
privacy.html      Privacy policy (draft, founder to review)
terms.html        Terms of use (draft, founder to review)
404.html          Self-contained not-found page (inline style allowed by hash, see below)
guides/index.html Placeholder list for future SEO articles
robots.txt, sitemap.xml, favicon.svg, favicon-32.png, apple-touch-icon.png, og-image.png
_headers          Security headers for Cloudflare Pages / Netlify
.nojekyll         Tells GitHub Pages to serve files as-is
css/site.css      Shared design tokens, header/footer, marketing pages
css/app.css       App UI
css/log.css       Gift log page (tabs, forms, report tables)
css/statement.css The statement letter (screen preview and print)
js/config.js      Settings you edit (checkout, price, support email, analytics)
js/csv.js         RFC 4180 CSV parser/writer (quotes, embedded newlines, BOM, , ; tab |)
js/parse.js       Amount, date (incl. Excel serials) and EIN parsing
js/mapping.js     Column auto-detection from header synonyms
js/donors.js      Gifts -> donors: grouping, tax-year filter, totals, $250 flag, quid pro quo
js/statement.js   Builds one statement letter as DOM (textContent only)
js/exports.js     Summary CSV and mail-merge CSV
js/license.js     Honor-system unlock and the free limit
js/settings.js    Organization settings in localStorage
js/logo.js        Logo checks (PNG/JPEG/WebP only, 1 MB, file signature sniffing)
js/storage.js     localStorage wrapper that never throws
js/format.js      Money/date formatting
js/sample-data.js Fictional sample: 14 donors, 43 rows ("Sampleton, OH", example.com emails)
js/app.js         UI wiring for app.html
js/giftlog.js     Gift log data: donors, gifts, reports, statement CSV, import, backup (localStorage)
js/receipt.js     Builds one gift receipt and the monthly report page as DOM
js/log.js         UI wiring for log.html
js/site.js        Marketing pages: checkout/support links, footer year, analytics
js/thanks.js      thanks.html logic
js/analytics.js   Optional cookieless analytics loader (off by default)
tests/serve.mjs   Tiny static server (also used by the tests)
tests/unit/       node:test unit tests
tests/e2e/run.mjs Playwright end-to-end tests
tests/screenshots Screenshots written by the e2e run
tools/            Dev-only: render-assets.mjs (favicons, sample image, OG image)
```

## Run locally

Any static server works. From this folder:

```
node tests/serve.mjs          # http://127.0.0.1:8080/
# or
python3 -m http.server 8080   # http://localhost:8080/
```

Opening the HTML files directly with `file://` does not work, because browsers block ES modules there.

## Tests

```
npm test            # both suites
npm run test:unit   # node --test tests/unit/*.test.mjs
npm run test:e2e    # node tests/e2e/run.mjs
```

No `npm install` is needed. The unit tests use Node's built-in runner (Node 20+). Note: `node --test tests/unit` (a bare directory) does not work on Node 22, so the script uses an explicit glob.

The e2e suite needs Playwright with Chromium. It uses `require('playwright')` and falls back to the global install (`npm root -g`). It serves the site under `/thankyear/` to prove every URL is relative (GitHub Pages project sites live under a sub-path), and covers: every page loads with no console errors, CSP violations or external requests; the sample-data flow and totals; CSV upload through the file input; hostile donor names rendered as text; Excel workbook rejection; preview content and settings persistence; logo upload (PNG accepted, SVG rejected); the free limit and upgrade panel for print and export; unlocking via Stripe `session_id`, Gumroad `license_key`, the thanks-page form and the in-app field; invalid codes not unlocking; no horizontal overflow at 375x812 on every page; print layout (UI hidden, one statement per Letter page, envelope geometry, multi-page statements). Screenshots go to `tests/screenshots/`.

To regenerate the images (favicons, `img/sample-statement.png`, `og-image.png`): `npm run assets`.

## Configure (`js/config.js`)

| Setting | What it does |
|---|---|
| `checkoutProvider` | `'gumroad'`, `'stripe'` or `''` (not chosen yet). Informational; both unlock flows always work. |
| `checkoutUrl` | Gumroad product URL or Stripe Payment Link. Empty = the app shows "Checkout opens soon" (plus the support email line) instead of a buy button. |
| `priceLabel` | Shown on buttons and in the upgrade panel (`$29`). The landing page and terms also mention $29 in their text. |
| `monthlyCheckoutUrl` | Gumroad membership URL for Thankyear Monthly. Empty = the landing page and gift log show "Checkout opens soon". Set with `tools/set-checkout.sh --monthly <URL>`. The membership's post-purchase content must link to `thanks.html?plan=monthly`. |
| `monthlyPriceLabel`, `yearlyPriceLabel` | `$15 a month`, `$150 a year`. The terms describe the subscription without naming a price. |
| `supportEmail` | Support and refund address (currently `haydensbizz89@gmail.com`). Empty hides every email line. **The address is also written as plain text in the HTML pages** (footers, privacy, terms, thanks, app) so it shows without JavaScript and in viewers where `mailto:` links fail. If it changes, search and replace it in all `*.html` files too. |
| `freeDonorLimit` | Free version limit per print/export (10). |
| `analytics` | `{ provider: null }` = off. See below. |

### Analytics (optional, off)

Supported: `{ provider: 'goatcounter', code: 'yourcode' }` or `{ provider: 'cloudflare', token: '32-hex-token' }`. Because the site's Content-Security-Policy blocks all third-party hosts, enabling one also requires editing the CSP in **every HTML page's `<meta>` tag and in `_headers`**:

- GoatCounter: add `https://gc.zgo.at` to `script-src`, and `https://yourcode.goatcounter.com` to `connect-src` and `img-src`.
- Cloudflare Web Analytics: add `https://static.cloudflareinsights.com` to `script-src` and `https://cloudflareinsights.com` to `connect-src`. (On Cloudflare Pages you can instead turn on Web Analytics in the dashboard, which injects the script; the CSP still needs those hosts.)

Then update the Analytics section of `privacy.html` to name the provider. For Cloudflare, `tools/set-analytics.sh <token>` (in the project root) does all of this, runs the tests and deploys; `--dry-run` tests it on a temp copy. `thanks.html` never loads analytics, because its URL can carry a license key or checkout session id, so its CSP stays strict. Analytics never receive donor data; the app has no code path that sends it.

## Payments and unlocking

Both providers use the same honor-system unlock. The unlock is stored in the browser's localStorage under `thankyear.license` as `{ unlocked: true, code, provider: 'stripe' | 'gumroad', plan: 'yearend' | 'monthly', at }`. `thanks.html?plan=monthly` saves the Monthly plan; a later year-end unlock never downgrades it. The buyer can type the same code into "Already purchased? Enter your unlock code" in the app on any other computer.

### Gumroad (planned primary)

1. Create the product at $29. In the product settings turn on **"Generate a unique license key per sale"**.
2. In the product's post-purchase content (the receipt / "content" page), add: "To unlock Thankyear, open https://YOUR-SITE/thanks.html and paste your license key." Gumroad keys look like `ABCD1234-EF567890-ABCD1234-EF567890`.
3. Optional: link `https://YOUR-SITE/thanks.html?license_key=` if you can insert the key into the link; otherwise buyers paste it.
4. Set `checkoutProvider: 'gumroad'` and `checkoutUrl` to the product URL in `js/config.js`.

### Stripe (alternative)

1. Create a Payment Link for $29.
2. In the link's "After payment" settings, redirect to `https://YOUR-SITE/thanks.html?session_id={CHECKOUT_SESSION_ID}` (Stripe fills in the ID, `cs_live_...`).
3. Set `checkoutProvider: 'stripe'` and `checkoutUrl` to the Payment Link URL.

### Honest limitation and upgrade path

There is no server, and the app makes no network requests, so **it cannot verify with Stripe or Gumroad that a code was paid for**. Any code with the right shape unlocks the app in that browser (Stripe: `/^cs_(live|test)_[A-Za-z0-9]{8,}$/`; Gumroad: four groups of 8 letters/digits). This is deliberate for a $29 product sold to churches, and it is stated in `js/license.js`.

Upgrade path when it matters: a small serverless function (for example a free Cloudflare Worker) that receives the code, verifies it with the provider (Stripe: retrieve the Checkout Session and check `payment_status === 'paid'`; Gumroad: `POST https://api.gumroad.com/v2/licenses/verify` with the product ID and key), and returns a signed token. The app would store the token instead of the raw code, and `connect-src` in the CSP would add the Worker's host. This needs a provider API key kept as a Worker secret, never in this repository.

## Deploy

The site is the contents of this folder. Nothing to build. `tests/` and `tools/` are harmless if deployed, but you can leave them out.

### GitHub Pages

1. Put these files at the root of a repository (or in `/docs`), commit and push.
2. Repository Settings > Pages > Source: "Deploy from a branch", choose the branch and folder.
3. The site appears at `https://USER.github.io/REPO/`. All URLs are relative, so the sub-path works.
4. GitHub Pages ignores `_headers`. The CSP `<meta>` tag in each page still applies, but `frame-ancestors` and `X-Frame-Options` can't be set there (browsers ignore `frame-ancestors` in a meta tag), so clickjacking protection needs Cloudflare Pages, Netlify, or a custom domain behind Cloudflare.

### Cloudflare Pages

1. Create a Pages project connected to the repository (or upload the folder with "Direct upload").
2. Framework preset: None. Build command: empty. Output directory: `/` (or the folder holding these files).
3. `_headers` is applied automatically (CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`). `404.html` is served for missing pages.

### Site base URL

The site's address is `https://redflash77.github.io/thankyear/` (GitHub Pages). If it moves (for example to a custom domain), replace it (keep the trailing slash) in:

- `index.html`: canonical, `og:url`, `og:image`, `twitter:image`, and the JSON-LD `url` and `image`
- `app.html`, `privacy.html`, `terms.html`, `guides/index.html`: canonical links
- `404.html`: its links use the root path `/thankyear/` (it is served at any folder depth, so relative links would break); on a custom domain change them to `/`
- `sitemap.xml` (every `<loc>`) and `robots.txt` (`Sitemap:` line)

Quick check: `grep -rn "redflash77.github.io" --include=*.html --include=*.xml --include=*.txt .`

## Security notes

- Strict CSP on every page: `default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'`. No inline scripts or style attributes. `frame-ancestors 'none'` is in `_headers` only.
- The landing page's JSON-LD `<script type="application/ld+json">` is a data block, not executed, so the CSP doesn't apply to it.
- **404 page:** it is served for missing URLs at any folder depth, so relative stylesheet paths would break. Its styles are inline, allowed only by their exact SHA-256 hash in its CSP meta tag and in `_headers`. If you edit that `<style>` block, recompute the hash: `python3 -c "import hashlib,base64,re;s=re.search(r'<style>(.*?)</style>',open('404.html').read(),re.S).group(1);print(base64.b64encode(hashlib.sha256(s.encode()).digest()).decode())"` and update both places. The e2e test fails if they don't match.
- All file data is rendered with `textContent`; `innerHTML` is never used with user data (unit- and e2e-tested with a donor named `<img src=x onerror=alert(1)>`).
- CSV exports prefix cells starting with `=`, `+`, `-` or `@` with `'` to stop spreadsheet formula injection (numbers and money are left alone).
- Logos: PNG/JPEG/WebP only (checked by file signature), max 1 MB, no SVG. Stored logos are re-checked against `data:image/(png|jpeg|webp);base64,...` before use, so a tampered localStorage value can't become a `javascript:` or SVG source.
- Input limits (js/app.js): 25 MB per file or paste, 200,000 rows, 200 columns, 10,000 characters per cell. The parser stops as soon as a limit is passed and the user gets a plain-language message (a giant cell usually means a missing closing quote). The review list renders 300 donors at a time; search finds the rest; Select all/none and printing cover every donor.
- Stored license: only `unlocked`, `code` and `at` are read back, and the provider is derived from the code, so tampered JSON can't inject text.
- Clickjacking: on GitHub Pages the site can be framed (no `frame-ancestors`/`X-Frame-Options`). Assessed as low risk: there is no login, no server, and no action that affects anything outside the visitor's own browser; a framing page can't read the frame's contents. Use Cloudflare Pages or Netlify (which apply `_headers`) if this ever changes.
- Shared origin: every GitHub Pages project of the same account shares the origin `redflash77.github.io`, and so shares localStorage. Don't host untrusted pages under that account; Thankyear treats its stored values as untrusted anyway (validated on load, rendered as text).

## Statement layout

US Letter, 0.75 in margins (from the statement's own padding; `@page` margin is 0, which also stops browsers printing URL/date headers). Return address 0.6 in from the top and donor address 2.2 in from the top, both 0.75 in from the left, to show through a standard #10 double-window envelope when the letter is folded in thirds. Envelope window positions vary by brand, so test one sheet with your envelopes first. Long statements continue onto further pages with the table headings repeated; the total prints once, after the last gift.

## Known limitations

- Honor-system unlock (above).
- Dates like `03/04/2026` are read as US month/day. Dotted dates (`31.12.2026`) are read as day.month.year, and month names (`4 Mar 2026`) work; day-first dates with slashes are not supported.
- Amounts with a decimal comma (`1.234,50`) are detected per file from the amount column.
- Statements are in US dollars. Rows marked with another currency (a Currency column, or `€`, `£`, `C$`... in the amount) are left out with a warning. Rows whose Status says pending, failed, denied, refunded, reversed, etc. are left out with a warning. Negative amounts (refunds) are subtracted and reported; donors whose total ends at $0 or less are unselected.
- Partial refunds recorded only in a separate column (such as Stripe's "Amount Refunded") are not read; export refunds as rows or adjust the amount.
- QuickBooks "by customer" reports (donor name in an unlabeled first column above their gifts, "Total for ..." rows) are detected and filled down automatically. A file without any date column can be used after the user ticks "My file has no gift dates"; every row then counts in the tax year and statements print without a Date column.
- `.xlsx` / `.xlsm` files are read in the browser by `js/xlsx.js` (first visible sheet; ZIP read with the built-in DecompressionStream, no library). Old `.xls`, password-protected workbooks, `.ods` and `.numbers` get a "save as .xlsx or CSV" message.
- Printing is tested in Chromium. Firefox should work; Safari's support for repeating margins on multi-page statements is weaker.
- The app does not send email; it exports PDF (via the print dialog) and a mail-merge CSV.
- Gift data is not saved between sessions (by design, for privacy).

## Founder checklist before launch

- Review `privacy.html` and `terms.html`, then remove their "Draft" notes.
- Set `checkoutProvider` and `checkoutUrl` once the Gumroad product (or Stripe link) exists, and configure the post-purchase link/redirect as above.
- ~~Replace the placeholder base URL~~ Done: https://redflash77.github.io/thankyear/
- Optional: analytics (above).
