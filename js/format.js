// Display formatting. Dates are ISO strings (YYYY-MM-DD) and money is integer cents,
// so nothing here depends on the computer's time zone.

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

/** 123450 -> "$1,234.50"; negative -> "-$25.00" */
export function formatMoney(cents) {
  if (cents == null || !Number.isFinite(cents)) return '';
  return usd.format(cents / 100);
}

/** 123450 -> "1234.50" (for spreadsheets) */
export function plainMoney(cents) {
  if (cents == null || !Number.isFinite(cents)) return '';
  const neg = cents < 0;
  const abs = Math.abs(cents);
  return (neg ? '-' : '') + Math.floor(abs / 100) + '.' + String(abs % 100).padStart(2, '0');
}

function parts(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

/** "2026-01-05" -> "January 5, 2026" */
export function formatDateLong(iso) {
  const p = parts(iso);
  return p ? `${MONTH_NAMES[p.m - 1]} ${p.d}, ${p.y}` : '';
}

/** "2026-01-05" -> "Jan 5, 2026" */
export function formatDateShort(iso) {
  const p = parts(iso);
  return p ? `${MONTH_SHORT[p.m - 1]} ${p.d}, ${p.y}` : '';
}

/** "2026-01-05" -> "01/05/2026" */
export function formatDateNumeric(iso) {
  const p = parts(iso);
  return p ? `${String(p.m).padStart(2, '0')}/${String(p.d).padStart(2, '0')}/${p.y}` : '';
}

/** Today's date in the user's local time zone, as YYYY-MM-DD. */
export function todayISO(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** City, ST 12345 */
export function cityLine(city, state, zip) {
  const c = (city || '').trim();
  const s = (state || '').trim();
  const z = (zip || '').trim();
  const right = [s, z].filter(Boolean).join(' ');
  return [c, right].filter(Boolean).join(c && right ? ', ' : '');
}

/** Plural helper: plural(3, 'donor') -> "3 donors" */
export function plural(n, word, pluralWord = word + 's') {
  return `${n.toLocaleString('en-US')} ${n === 1 ? word : pluralWord}`;
}

/** Escape text for HTML contexts. The app builds DOM with textContent; this exists for any string-template use. */
export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
