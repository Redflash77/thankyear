// Thankyear site configuration.
// Edit these values before deploying. See README.md, section "Configure".
export const config = {
  // Which hosted checkout sells the unlock: 'gumroad', 'stripe', or '' (not chosen yet).
  // Both work with the same honor-system unlock (README.md, "Payments and unlocking"):
  //  - Gumroad: turn on "Generate a unique license key per sale" for the product and put a
  //    link to https://YOUR-DOMAIN/thanks.html in the product's post-purchase content.
  //    Buyers paste their license key there (or use thanks.html?license_key=KEY).
  //  - Stripe Payment Link: set the after-payment redirect to
  //    https://YOUR-DOMAIN/thanks.html?session_id={CHECKOUT_SESSION_ID}
  checkoutProvider: '',

  // The product / payment link URL. Leave '' until checkout is live:
  // the app then shows "Checkout opens soon" instead of a buy button.
  checkoutUrl: '',

  // Shown on buttons and in the upgrade panel.
  priceLabel: '$29',

  // Thankyear Monthly (the gift log): a Gumroad membership with monthly and yearly options.
  // Leave monthlyCheckoutUrl '' until the membership exists: the site then says "Checkout opens soon".
  // In the membership's post-purchase content, link to https://YOUR-DOMAIN/thanks.html?plan=monthly
  // so the buyer's license key unlocks the Monthly plan.
  monthlyCheckoutUrl: '',
  monthlyPriceLabel: '$15 a month',
  yearlyPriceLabel: '$150 a year',

  // Support / refund contact. Leave '' to hide every email line.
  supportEmail: 'haydensbizz89@gmail.com',

  // Free version: how many donors can be printed or exported at a time.
  freeDonorLimit: 10,

  // Optional cookieless analytics. Off by default (provider: null).
  // Supported: { provider: 'goatcounter', code: 'yourcode' }
  //            { provider: 'cloudflare', token: 'your-beacon-token' }
  // Enabling one also requires adding its hosts to the Content-Security-Policy
  // in every HTML page and in _headers (README.md explains exactly which).
  analytics: { provider: null },
};
