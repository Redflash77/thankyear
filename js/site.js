// Shared behaviour for marketing pages (landing, legal, guides): checkout and
// support-email links from config.js, the footer year, and optional analytics.

import { config } from './config.js';
import { initAnalytics } from './analytics.js';

function setupCheckoutLinks() {
  document.querySelectorAll('[data-checkout]').forEach((a) => {
    if (config.checkoutUrl) {
      a.setAttribute('href', config.checkoutUrl);
      a.setAttribute('target', '_self');
      a.textContent = `Unlock unlimited for ${config.priceLabel}`;
    } else {
      // No checkout yet: send people to the free app, which explains the upgrade.
      a.setAttribute('href', 'app.html');
      a.textContent = 'Checkout opens soon \u2013 start free';
    }
  });
  document.querySelectorAll('[data-price]').forEach((n) => {
    n.textContent = config.priceLabel;
  });
}

function setupSupportEmail() {
  document.querySelectorAll('[data-support-email]').forEach((n) => {
    if (!config.supportEmail) {
      n.hidden = true;
      return;
    }
    const link = n.matches('a') ? n : n.querySelector('a');
    if (link) {
      link.setAttribute('href', `mailto:${config.supportEmail}`);
      if (!link.textContent.trim() || link.hasAttribute('data-email-text')) link.textContent = config.supportEmail;
    }
    n.hidden = false;
  });
}

function setupYear() {
  const y = String(new Date().getFullYear());
  document.querySelectorAll('[data-year]').forEach((n) => {
    n.textContent = y;
  });
}

setupCheckoutLinks();
setupSupportEmail();
setupYear();
initAnalytics();
