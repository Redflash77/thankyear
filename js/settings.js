// Organization settings: defaults, loading and saving (browser localStorage only).

import { loadJSON, saveJSON, removeKey } from './storage.js';
import { todayISO } from './format.js';

export const SETTINGS_KEY = 'thankyear.settings';
export const LOGO_KEY = 'thankyear.logo';

export const DEFAULT_MESSAGE =
  'Thank you for your generous support of {org_name} in {year}. Your gifts make our work possible, and we are truly grateful for your faithfulness.\n\n' +
  'This letter is your record of the contributions we received from you during {year}. Your total contributions were {total}.';

export const IRS_WORDING = {
  none: 'No goods or services were provided in exchange for these contributions.',
  religious: 'No goods or services were provided in exchange for these contributions other than intangible religious benefits.',
};

/** Statements are usually prepared for the year that just ended (or is about to). */
export function defaultTaxYear(now = new Date()) {
  return now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1;
}

export function defaultSettings(now = new Date()) {
  return {
    orgName: '',
    street: '',
    city: '',
    state: '',
    zip: '',
    ein: '',
    signerName: '',
    signerTitle: '',
    taxYear: defaultTaxYear(now),
    statementDate: todayISO(now),
    message: DEFAULT_MESSAGE,
    irsWording: 'religious',
    closingLine: 'Please keep this statement for your tax records.',
    signOff: 'With gratitude,',
  };
}

export function loadSettings(now = new Date()) {
  const saved = loadJSON(SETTINGS_KEY, {}) || {};
  const base = defaultSettings(now);
  const out = { ...base };
  for (const k of Object.keys(base)) {
    if (saved[k] != null && typeof saved[k] === typeof base[k]) out[k] = saved[k];
  }
  if (!IRS_WORDING[out.irsWording]) out.irsWording = base.irsWording;
  if (!Number.isInteger(out.taxYear) || out.taxYear < 1990 || out.taxYear > 2200) out.taxYear = base.taxYear;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(out.statementDate)) out.statementDate = base.statementDate;
  return out;
}

export function saveSettings(settings) {
  return saveJSON(SETTINGS_KEY, settings);
}

const LOGO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function isSafeLogoDataUrl(url) {
  return typeof url === 'string' && url.length < 1_500_000 && LOGO_RE.test(url);
}

export function loadLogo() {
  const url = loadJSON(LOGO_KEY, '');
  return isSafeLogoDataUrl(url) ? url : '';
}

/** Returns false when the browser refused to store it (for example, storage full). */
export function saveLogo(dataUrl) {
  if (!dataUrl) {
    removeKey(LOGO_KEY);
    return true;
  }
  return saveJSON(LOGO_KEY, dataUrl);
}
