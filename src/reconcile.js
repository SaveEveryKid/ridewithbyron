// Read-only reconciliation of the catalog. Changes nothing: no unit, override, setting or saved search
// setup is written. With { compare: true } it also reads the main dealer site's Florence view once
// (the same public search the dealer's own inventory page performs) and compares it unit id by unit id.
import { config } from './config.js';
import { q, getSetting } from './db.js';
import { DETAILS_VERSION, detailsProgress } from './sync/details.js';
import { unitEvidence } from './evidence.js';
import * as search from './sync/search.js';

const parse = (s, f) => { try { return s ? JSON.parse(s) : f; } catch { return f; } };
const brief = (u) => ({ guid: u.guid, stock: u.stock_number ?? u.stockNumber ?? null, title: u.title, price: u.price ?? null });

export async function report(opts = {}) {
  const t = Date.now();
  const hideCut = new Date(t - config.source.hideAfterHours * 3600e3).toISOString();
  const staleCut = new Date(t - config.source.staleAfterMinutes * 60000).toISOString();
  const units = await q.all(`SELECT u.guid,u.title,u.stock_number,u.vin,u.price,u.msrp,u.status,u.status_reason,u.make,u.model,u.model_type,u.vtype,u.last_verified,u.content_hash,
      COALESCE(o.hidden,0) hidden, json_extract(u.data,'$.dealerNote') dealerNote,
      d.v dv, d.status dstatus, d.problem, d.page_stock, d.unit_hash dhash, d.seats dseats, d.price_hidden, json_extract(d.summary,'$.evidence') ev, json_extract(d.summary,'$.price.amount') page_price
    FROM units u LEFT JOIN overrides o ON o.guid=u.guid LEFT JOIN unit_details d ON d.guid=u.guid`);
  const active = units.filter((u) => u.status === 'active');
  const expired = active.filter((u) => !u.last_verified || u.last_verified < hideCut);
  const live = active.filter((u) => !expired.includes(u));
  const hiddenByAdmin = live.filter((u) => u.hidden);
  const lastRun = await q.get('SELECT started_at,status,source_count,message FROM sync_runs ORDER BY id DESC LIMIT 1');
  const feed = !!config.source.feedUrl;

  // one stock number on more than one in-stock unit
  const byStock = new Map();
  for (const u of active) if (u.stock_number) { const k = u.stock_number.toUpperCase(); byStock.set(k, [...(byStock.get(k) || []), u]); }
  const stockConflicts = [...byStock.values()].filter((l) => l.length > 1).map((l) => ({ stock: l[0].stock_number, units: l.map(brief) }));

  const cur = (u) => u.dv === DETAILS_VERSION;
  const pageConflicts = active.filter((u) => cur(u) && u.dstatus === 'conflict').map((u) => ({ ...brief(u), pageStock: u.page_stock, problem: u.problem }));
  const pageErrors = active.filter((u) => cur(u) && u.dstatus === 'error').map((u) => ({ ...brief(u), problem: u.problem }));
  // the unit's own page (read for the record as it stands) disagrees with the inventory record about the offer
  const priceDifferences = active.filter((u) => cur(u) && u.dstatus === 'ok' && u.dhash === u.content_hash && ((u.price_hidden ? null : u.page_price ?? null) !== (u.price ?? null)))
    .map((u) => ({ ...brief(u), inventoryPrice: u.price ?? null, pagePrice: u.price_hidden ? 'withheld (Get Price)' : u.page_price ?? null, shown: u.price_hidden ? 'Get Today’s Price' : u.price ?? 'Get Today’s Price' }));
  const equipmentFlags = [];
  for (const u of active) {
    const ok = cur(u) && u.dstatus === 'ok';
    const ev = unitEvidence({ ...u, seats: ok ? u.dseats : null, details: { evidence: ok ? parse(u.ev, {}) : {} } });
    for (const f of ev.flags) equipmentFlags.push({ ...brief(u), flag: f });
  }
  // Before this repair, a unit showed the page of whichever sibling was read for its year/make/model.
  let legacy = null;
  try {
    legacy = await q.get(`SELECT COUNT(*) units, SUM(CASE WHEN json_extract(m.data,'$.guid') IS NOT u.guid THEN 1 ELSE 0 END) borrowed
      FROM units u JOIN model_details m ON m.k = lower(COALESCE(u.year,'') || '|' || COALESCE(u.make,'') || '|' || COALESCE(u.model,'')) AND m.ok=1 WHERE u.status='active'`);
  } catch { /* table absent on a fresh database */ }

  const out = {
    generatedAt: new Date(t).toISOString(),
    source: { mode: feed ? 'authorized feed' : 'dealer inventory search', host: feed ? '(feed)' : new URL(config.source.baseUrl).hostname, lastSuccessfulSync: getSetting('last_successful_sync', null), lastRun: lastRun || null },
    counts: {
      sourceRecordsLastRun: lastRun ? lastRun.source_count : null,
      verifiedFlorenceInStock: active.length, public: live.length - hiddenByAdmin.length,
      hiddenByAdmin: hiddenByAdmin.length, staleButShown: live.filter((u) => !u.hidden && u.last_verified < staleCut).length, expiredNotShown: expired.length,
      quarantined: units.filter((u) => u.status === 'quarantined').length, otherLocation: units.filter((u) => u.status === 'other_location').length, removed: units.filter((u) => u.status === 'removed').length,
    },
    hiddenByAdmin: hiddenByAdmin.map(brief), expired: expired.map((u) => ({ ...brief(u), lastVerified: u.last_verified })),
    stockConflicts, details: await detailsProgress(), pageConflicts, pageErrors, priceDifferences, equipmentFlags,
    legacySharedDetails: legacy ? { unitsThatHadSharedDetails: legacy.units || 0, ofWhichBorrowedFromAnotherUnit: legacy.borrowed || 0, note: 'Legacy table; no longer read.' } : null,
    comparison: { status: 'not run', note: 'Live comparison with the main dealer site has not been run for this report.' },
  };

  if (opts.compare) {
    const pageUrl = config.source.referenceBaseUrl + config.source.referencePath;
    try {
      const all = await search.fetchAll(opts.fetchImpl, { pageUrl, cache: false });
      const ids = new Map();
      const duplicateIds = [];
      for (const u of all) { if (ids.has(u.guid)) duplicateIds.push(u.guid); else ids.set(u.guid, u); }
      const cls = [...ids.values()].map((u) => ({ u, c: search.classifySearchUnit(u) }));
      const flo = new Map(cls.filter((x) => x.c.status === 'active').map((x) => [x.u.guid, x.u]));
      const mine = new Map(active.map((u) => [u.guid, u]));
      const known = new Map(units.map((u) => [u.guid, u]));
      const missing = [...flo.values()].filter((u) => !mine.has(u.guid)).map((u) => { const k = known.get(u.guid); return { ...brief(u), reason: k ? `Held as “${k.status}”: ${k.status_reason || 'no reason recorded'}` : 'Not in the last synchronized read (new since then, or absent from the Florence site’s search)' }; });
      const extra = active.filter((u) => !flo.has(u.guid)).map((u) => { const r = ids.get(u.guid); return { ...brief(u), reason: r ? `Main site lists it at “${r.evidence.locationName || 'unknown store'}”` : 'Not in the main site’s read (sold/transferred since the last sync, or absent from that site)' }; });
      const both = active.filter((u) => flo.has(u.guid));
      out.comparison = {
        status: 'complete', reference: pageUrl, readAt: new Date().toISOString(),
        referenceRecords: all.length, referenceUniqueIds: ids.size, referenceFlorence: flo.size, referenceOtherStores: cls.filter((x) => x.c.status === 'other_location').length,
        referenceUnverifiable: cls.filter((x) => !['active', 'other_location'].includes(x.c.status)).length, duplicateIds,
        siteVerifiedFlorence: active.length, inBoth: both.length, missingFromSite: missing, extraOnSite: extra,
        stockDifferences: both.filter((u) => (flo.get(u.guid).stockNumber || '') !== (u.stock_number || '')).map((u) => ({ ...brief(u), reference: flo.get(u.guid).stockNumber })),
        priceDifferences: both.filter((u) => (flo.get(u.guid).price ?? null) !== (u.price ?? null)).map((u) => ({ ...brief(u), reference: flo.get(u.guid).price ?? null })),
        equivalent: !missing.length && !extra.length,
      };
      out.comparison.equivalent = out.comparison.equivalent && !out.comparison.stockDifferences.length && !out.comparison.priceDifferences.length;
    } catch (e) {
      out.comparison = { status: 'unverified', reference: pageUrl, note: `Live comparison could not be completed: ${String(e && e.message || e).slice(0, 300)}` };
    }
  }
  return out;
}
