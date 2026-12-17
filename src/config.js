// Central configuration. Everything comes from the Worker's variables and secrets
// (Cloudflare dashboard → the Worker → Settings → Variables and Secrets). Nothing secret is in code.

const base = () => ({
  siteUrl: 'https://www.ridewithbyron.com',
  isProd: true,
  adminPassword: '',     // secret ADMIN_PASSWORD
  source: {
    // The Florence store's own DX1 website (its pages carry the inventory search setup).
    baseUrl: 'https://www.shoalsoutdoorsportsflorence.com',
    searchConfigPath: '/Inventory/All-Inventory-In-Stock',
    // The main dealer site lists both stores; its Florence view is the reference the catalog is checked against.
    referenceBaseUrl: 'https://www.shoalsoutdoorsports.com',
    referencePath: '/Inventory/All-Inventory-In-Stock?dealership=Shoals-Outdoor-Sports-Florence',
    detailsPerRun: 2,             // unit pages read per scheduled run (one at a time, paused between)
    // Authoritative location identifiers used by the source system (see docs/INVENTORY-SOURCE.md):
    florenceLocationName: 'Shoals Outdoor Sports - Florence',
    florenceDealershipId: '12a621fc-062f-42aa-ae9d-b00b0115f412',
    userAgent: 'RideWithByronInventorySync/1.0 (+https://www.ridewithbyron.com/about-this-site)',
    intervalMinutes: 30,          // must match the cron in wrangler.jsonc
    staleAfterMinutes: 180,       // show "being re-verified" after this
    hideAfterHours: 168,          // hide unverified units after this (7 days); until then they show with the re-verifying notice
    challengeBackoffMs: 20000,
    challengeCooldownMinutes: 45,
    enabled: true,
    feedUrl: '', feedToken: '',   // authorized dealer feed, if one is ever issued
  },
  torque: { webhookUrl: '', apiKey: '', signingSecret: '', assignee: 'Byron Green' },
  notifyWebhookUrl: '',
  analytics: { ga4: '', googleAds: '', googleAdsLeadLabel: '', metaPixel: '' },
  // Cloudflare Turnstile (the invisible "are you human" check on community posts); optional.
  turnstile: { siteKey: '', secret: '' },
  // The community page (ride videos + discussion). Set COMMUNITY_ENABLED=false to take it off the site; nothing is deleted.
  communityEnabled: true,
  tradeBucket: null,
  dealership: {
    name: 'Shoals Outdoor Sports',
    locationName: 'Shoals Outdoor Sports — Florence',
    street: '3516 Florence Blvd',
    city: 'Florence', region: 'AL', zip: '35634',
    mapsUrl: 'https://www.google.com/maps/dir/?api=1&destination=3516+Florence+Blvd+Florence+AL+35634',
    // As published on the Florence dealership site (2026-11-11). Editable in Admin → Content.
    hours: [['Tuesday – Friday', '8:30 AM – 6:00 PM'], ['Saturday', '8:30 AM – 3:00 PM'], ['Sunday – Monday', 'Closed']],
  },
});

export const config = base();

/** Apply the Worker's environment. Called at the start of every request / scheduled run. */
export function initConfig(env = {}, requestUrl) {
  const s = (k, d = '') => (typeof env[k] === 'string' && env[k].trim() ? env[k].trim() : d);
  const fresh = base();
  Object.assign(config, fresh);
  // SITE_URL if set; otherwise whatever address the site is being served from (workers.dev before the domain is attached).
  config.siteUrl = s('SITE_URL', requestUrl ? new URL(requestUrl).origin : fresh.siteUrl).replace(/\/$/, '');
  config.isProd = !/^http:\/\/(localhost|127\.0\.0\.1)/.test(config.siteUrl);
  config.adminPassword = s('ADMIN_PASSWORD');
  const src = config.source;
  // Only the dealership's own two sites can ever be the source; anything else is ignored.
  const wanted = s('SOURCE_BASE_URL', src.baseUrl).replace(/\/$/, '');
  if (/^https:\/\/www\.shoalsoutdoorsports(florence)?\.com$/.test(wanted)) src.baseUrl = wanted;
  const per = parseInt(s('DETAILS_PER_RUN', ''), 10);
  if (per >= 0 && per <= 20) src.detailsPerRun = per;
  src.florenceLocationName = s('SOURCE_FLORENCE_NAME', src.florenceLocationName);
  src.florenceDealershipId = s('SOURCE_FLORENCE_DEALERSHIP_ID', src.florenceDealershipId).toLowerCase();
  src.enabled = s('SYNC_ENABLED', 'true') !== 'false';
  src.feedUrl = s('INVENTORY_FEED_URL');
  src.feedToken = s('INVENTORY_FEED_TOKEN');
  config.torque = { webhookUrl: s('TORQUE_WEBHOOK_URL'), apiKey: s('TORQUE_API_KEY'), signingSecret: s('TORQUE_SIGNING_SECRET'), assignee: s('TORQUE_ASSIGNEE', 'Byron Green') };
  config.notifyWebhookUrl = s('NOTIFY_WEBHOOK_URL');
  config.turnstile = { siteKey: s('TURNSTILE_SITE_KEY'), secret: s('TURNSTILE_SECRET') };
  config.communityEnabled = s('COMMUNITY_ENABLED', 'true') !== 'false';
  // Private storage for trade-in photos: an R2 bucket bound as TRADE_PHOTOS. Without it the photo field is not offered.
  config.tradeBucket = env.TRADE_PHOTOS && typeof env.TRADE_PHOTOS.put === 'function' ? env.TRADE_PHOTOS : null;
  // GOOGLE_TAG_ID is the "Google tag" Google Ads hands out during setup (looks like GTM-XXXXXXX or GT-XXXXXXX).
  const tag = s('GOOGLE_TAG_ID');
  config.analytics = { ga4: s('GA4_MEASUREMENT_ID'), googleAds: s('GOOGLE_ADS_ID'), googleAdsLeadLabel: s('GOOGLE_ADS_LEAD_LABEL'), metaPixel: s('META_PIXEL_ID'), googleTag: /^(GTM|GT|G|AW)-[A-Z0-9]{4,16}$/.test(tag) ? tag : '' };
  return config;
}
