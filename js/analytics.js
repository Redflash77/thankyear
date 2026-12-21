// Optional, cookieless page-view analytics. Does nothing unless config.analytics.provider is set.
// Thankyear never sends donor data anywhere; analytics (if enabled) only counts page views.
// Enabling a provider requires adding its hosts to the Content-Security-Policy (see README.md).

import { config } from './config.js';

export function initAnalytics(cfg = config.analytics) {
  if (!cfg || !cfg.provider || typeof document === 'undefined') return false;
  const s = document.createElement('script');
  s.defer = true;
  if (cfg.provider === 'goatcounter' && /^[a-z0-9-]+$/i.test(cfg.code || '')) {
    s.src = 'https://gc.zgo.at/count.js';
    s.setAttribute('data-goatcounter', `https://${cfg.code}.goatcounter.com/count`);
  } else if (cfg.provider === 'cloudflare' && /^[a-f0-9]{32}$/i.test(cfg.token || '')) {
    s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    s.setAttribute('data-cf-beacon', JSON.stringify({ token: cfg.token }));
  } else {
    return false;
  }
  document.head.appendChild(s);
  return true;
}
