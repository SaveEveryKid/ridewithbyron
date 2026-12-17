// Release 1 regression tests: unit-specific data stays on its own unit, labels need evidence,
// prices are never inferred, and a bad read changes nothing.
//
// Fixtures: real dealer unit pages captured 2026-12-12 (R11955, R11969, A2351, A2323), one real
// search record, and small synthetic pages built in the dealer's markup for cases no live unit shows.
// No count, price or stock number from these fixtures appears anywhere in production code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeD1 } from './d1-shim.js';
import { config, initConfig } from '../src/config.js';
import { useDb, q, getSetting, setSetting } from '../src/db.js';
import { runSync } from '../src/sync/engine.js';
import { parseDetails, runDetails, verifyPage, detailsProgress, requestRefresh, seatCount, DETAILS_VERSION } from '../src/sync/details.js';
import { unitEvidence } from '../src/evidence.js';
import * as inv from '../src/inventory.js';
import * as leads from '../src/leads.js';
import * as sec from '../src/security.js';
import { report } from '../src/reconcile.js';
import { reconcileAdmin } from '../src/views/admin.js';
import worker from '../src/worker.js';

const fx = (n) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const ENV = { DB: makeD1(), ADMIN_PASSWORD: 'correct horse battery staple', SITE_URL: 'https://www.ridewithbyron.com' };
initConfig(ENV);
config.source.challengeBackoffMs = 0;
await useDb(ENV.DB);

const F = config.source.florenceDealershipId;
const TUSC_ID = '06fcbe5c-a659-49e3-93ff-b006014cc892';
const tusc = JSON.parse(fx('search-hit-tuscumbia.json'));
const SITE = 'https://www.shoalsoutdoorsportsflorence.com';
const hit = (id, stock, extra = {}) => {
  const h = JSON.parse(JSON.stringify(tusc).replaceAll(TUSC_ID, F));
  return { ...h, objectID: id, StockNumber: stock, DealershipName: 'Shoals Outdoor Sports - Florence', TagLine: null, Vin: null, Price: 0, SalePrice: 0, Msrp: 0, IsUsed: false, Condition: 'New', ShowroomUrl: `${SITE}/dx1inventory/${id}`, ...extra };
};
// The real machines from the regression report
const G55 = '412e7661-6e05-411f-ba04-b51b0104f4e7', G09 = '9dc65306-0000-4000-8000-000000000009', G69 = 'c59ebacd-5c3e-4efb-8426-b51d0175dc79';
const GSAGE = '9344f222-633f-4b47-ba82-b51b016d8aa4', GGRAY = 'd28957b5-8abd-4858-9d85-b4f90123b4bc';
const ranger = (o = {}) => ({ Year: 2027, Manufacturer: 'Polaris', ProductName: 'Ranger 1000', ProductCategory: 'Utility Vehicles', ProductType: 'Regular Cab', Color: 'Sage Green', ...o });
const R11955 = hit(G55, 'R11955', ranger({ Vin: '3NSTAA99XVH276747', Price: 13999, Msrp: 14499, TagLine: 'OPTIONAL ACCESSORIES IN PICTURE NOT INCLUDED IN PRICE' }));
const R11809 = hit(G09, 'R11809', ranger({ Vin: '3NSTAA990VH270001', Price: 13999, Msrp: 14499 }));
const R11969 = hit(G69, 'R11969', { Year: 2027, Manufacturer: 'Polaris', ProductName: 'Ranger Crew XD 1500 NorthStar Ultimate', ProductCategory: 'Utility Vehicles', ProductType: 'Crew Cab', Color: 'Steely Blue', Vin: '3NSX6W1RXVM309460', Msrp: 50499 });
const sportsman = (id, stock, color, vin) => hit(id, stock, { Year: 2027, Manufacturer: 'Polaris', ProductName: 'Sportsman 500', ProductCategory: 'ATVs', ProductType: 'ATV: Full-Size Utility', Color: color, Vin: vin, Price: 6799, Msrp: 6999 });
const A2351 = sportsman(GSAGE, 'A2351', 'Sage Green', '3NESBA50XVN326938'), A2323 = sportsman(GGRAY, 'A2323', 'Stealth Gray', '3NESBA504VN325297');
const REAL_PAGES = { [G55]: 'unit-r11955-ranger-1000.html', [G69]: 'unit-r11969-crew-xd-get-price.html', [GSAGE]: 'unit-a2351-sportsman-sage.html', [GGRAY]: 'unit-a2323-sportsman-gray.html' };

/** A unit page in the dealer's markup, for cases the live inventory doesn't currently show. */
const pageFor = ({ guid, stock, vin = '', store = F, rows = [], tagline = '', description = '', options = [], sold = false, price = '<h3 class="price">$9,999</h3>' }) => `<html><body>
<div class="model-price col-md-4"><div class="advertised-price">${price}</div></div><div class="model-photos"></div>
<div class="model-description col-xs-12"><div class="tagline">${tagline}</div><div class="description"><p>${description}</p></div></div>
<script type="application/json" data-rollick-context>${JSON.stringify({ item: { DealerInventoryId: guid, DealershipId: store, StockNumber: stock, Vin: vin, IsHidePrice: false, HasDateSold: sold } })}</script>
<div class="details-specs"><div><span class="spec-title">Stock Number</span><span class="spec-info">${stock}</span></div></div>
<div id="specs-container"><div id="features"></div><div id="specifications"><h3 class="group-title">Operational</h3>
${rows.map(([k, v]) => `<div class="col-xs-12"><div class="th"><span class="spec-title">${k}</span></div><div class="td"><span class="spec-info">${v}</span></div></div>`).join('\n')}
</div><div id="options">${options.length ? `<ul>${options.map((o) => `<li>${o}</li>`).join('')}</ul>` : ''}</div><div id="modelphotos"></div></div></body></html>`;

// The dealer's inventory page, carrying a search key that is good for another hour.
const SEARCH_PAGE = fx('florence-instock-boat.html').replace(/"apiKey":"[^"]+"/, `"apiKey":"${btoa(`${'0'.repeat(64)}validUntil=${Math.floor(Date.now() / 1000) + 3600}`)}"`);
let extraPages = {};                    // guid -> html, for synthetic units
const net = { searchPages: 0, unitPages: [] };
/** Stand-in for the dealer: the search page, the search API, and one page per unit id. */
const dealer = (hits, { nbHits, pages = {} } = {}) => async (u) => {
  u = String(u);
  if (u.includes('algolia.net')) return { ok: true, status: 200, json: async () => ({ hits, nbHits: nbHits ?? hits.length, nbPages: 1 }) };
  const g = (u.match(/[0-9a-f]{8}-[0-9a-f-]{27}/) || [])[0];
  if (!g) { net.searchPages++; return { ok: true, status: 200, url: u, text: async () => SEARCH_PAGE }; }
  net.unitPages.push(g);
  const all = { ...extraPages, ...pages };
  const html = g in all ? all[g] : (REAL_PAGES[g] ? fx(REAL_PAGES[g]) : null);
  return html == null ? { status: 404, url: u, text: async () => 'Not found' } : { status: 200, url: u, text: async () => html };
};
const sync = async (hits, o) => { await useDb(ENV.DB); return runSync({ trigger: 'test', fetchImpl: dealer(hits, o) }); };
const details = async (hits, o) => runDetails({ max: 50, pauseMs: 0, fetchImpl: dealer(hits, o) });
const ctx = { waitUntil(p) { ctx.pending.push(p); }, pending: [] };
const call = async (path, init = {}) => worker.fetch(new Request('https://www.ridewithbyron.com' + path, { redirect: 'manual', ...init }), ENV, ctx);
const html = async (path) => (await call(path)).text();
const total = async (f) => (await inv.search(inv.parseFilters(f))).total;
const stocksFor = async (f) => (await inv.search(inv.parseFilters(f), { pageSize: 500 })).units.map((u) => u.stock_number).sort();
const section = (h, a, b) => { const i = h.indexOf(a); return i < 0 ? '' : h.slice(i, h.indexOf(b, i) + b.length); };
const jsonLd = (h) => [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const snapshot = async () => JSON.stringify(await q.all('SELECT guid,status,price,stock_number,last_verified,last_changed,content_hash FROM units ORDER BY guid'));

const ALL = [R11955, R11809, R11969, A2351, A2323, tusc];

test('reproduction: a contaminated cache row from the old shared-by-model design is never read', async () => {
  // Exactly what production held: the Ranger 1000 "model" row was unit R11809's page.
  await q.run(`INSERT INTO model_details(k,ok,attempts,fetched_at,seats,source_url,data) VALUES(?,1,1,?,3,?,?)`, ['2027|polaris|ranger 1000', new Date().toISOString(), `${SITE}/dx1inventory/${G09}`,
    JSON.stringify({ guid: G09, shared: true, specs: [{ group: 'General Information', rows: [['Model Code', 'R27TAA99A1'], ['Stock Number', 'R11809'], ['Color', 'Sage Green']] }],
      features: [{ group: 'Capability', items: ['Its 61 HP engine helps you and your crew get the job done.', 'Tow 2,500 lb. by connecting your trailer to the standard 2" receiver.'] }], options: [], keySpecs: { seats: 3 }, description: 'Make your days count.' })]);
  assert.equal((await sync(ALL)).status, 'success');
  const u = await inv.getByGuid(G55);
  assert.deepEqual([u.stock_number, u.data.specs.length, u.data.features.length, u.seats, u.detailState], ['R11955', 0, 0, null, 'pending']);
  assert.deepEqual(u.features, [], 'no "Crew / 4+ Seats", no "Trailer Included" from borrowed marketing copy');
  const page = section(await html(u.url), '<div class="unit">', '</aside>');   // the unit itself (related units below have their own cards)
  assert.ok(!page.includes('R11809'), 'the donor unit’s stock number is gone from R11955’s page');
  assert.match(page, /Full specifications for this exact unit are being confirmed/);
  assert.equal(await total({ family: 'Ranger', feature: 'Trailer Included' }), 0);
  assert.deepEqual(await stocksFor({ family: 'Ranger', feature: 'Crew / 4+ Seats' }), ['R11969'], 'only the explicit Crew configuration');
  assert.equal(await total({ q: 'R11955' }), 1, 'the unit stays searchable while its own page is pending');
  assert.equal((await q.get('SELECT COUNT(*) n FROM model_details')).n, 1, 'legacy data is left in place, not destroyed');
});

test('each unit gets only its own page, verified by unit id, stock number and VIN', async () => {
  // R11809's address answers with R11955's page (the old bug in miniature): it must be refused.
  const r = await details(ALL, { pages: { [G09]: fx('unit-r11955-ranger-1000.html') } });
  assert.deepEqual([r.status, r.done, r.conflicts, r.failed], ['ok', 4, 1, 0]);
  assert.ok(!net.unitPages.includes(tusc.objectID.toLowerCase()), 'no page is read for a unit that is not a verified Florence unit');
  const donor = await q.get('SELECT status, problem, data, summary FROM unit_details WHERE guid=?', [G09]);
  assert.equal(donor.status, 'conflict');
  assert.match(donor.problem, /Page belongs to unit 412e7661.*Page stock number R11955 ≠ inventory stock number R11809.*VIN/);
  assert.deepEqual([donor.data, donor.summary], [null, null], 'nothing from a mismatched page is kept');
  const d = await inv.getByGuid(G09);
  assert.deepEqual([d.data.specs.length, d.seats, d.detailState], [0, null, 'conflict']);
  assert.match(await html(d.url), /being double-checked/);

  const u = await inv.getByGuid(G55);
  assert.deepEqual([u.seats, u.details.modelCode, u.detailState, u.price, u.retail, u.on_sale], [3, 'R27TAA99A1', 'ok', 13999, 14499, 1]);
  assert.ok(u.data.specs.length >= 7 && u.data.specs.flatMap((g) => g.rows).every(([k]) => !/^(stock number|color|vin|model code|model|manufacturer|model year)$/i.test(k)), 'identity rows are not imported with the spec table');
  assert.deepEqual(u.features, [], 'a three-seat regular cab: no Crew, no Trailer, whatever the brochure copy says');
  const page = await html(u.url);
  const kv = section(page, '<dl class="kv">', '</dl>');
  for (const want of ['R11955', 'Sage Green', 'R27TAA99A1', '3NSTAA99XVH276747', '<dt>Seating</dt><dd>3</dd>']) assert.ok(kv.includes(want), want + ' in ' + kv);
  assert.ok(!section(page, '<div class="unit">', '</aside>').includes('R11809'));
  assert.ok(!/Crew \/ 4\+ Seats|Trailer Included/.test(section(page, '<div class="unit">', '<aside class="buy">')));
  assert.match(page, /OPTIONAL ACCESSORIES IN PICTURE NOT INCLUDED IN PRICE/, 'the dealer’s exclusion is shown');
  assert.match(page, /\$13,999/); assert.match(page, /\$500 below the dealer’s retail price of \$14,499/);
  assert.match(page, /About the Ranger 1000 line<\/h2><p[^>]*>The manufacturer’s description of this model line\. It is not a list of what is installed on this unit/);
  const ld = jsonLd(page).find((x) => x.sku);
  assert.deepEqual([ld.sku, ld.color, ld.vehicleIdentificationNumber, ld.offers.price], ['R11955', 'Sage Green', '3NSTAA99XVH276747', 13999]);

  // two machines of the same model: different stock, color, model code, VIN — nothing crosses over
  const [sage, gray] = [await inv.getByGuid(GSAGE), await inv.getByGuid(GGRAY)];
  assert.deepEqual([sage.details.modelCode, gray.details.modelCode], ['A27SBA50B1', 'A27SBA50B8']);
  const sageKv = section(await html(sage.url), '<dl class="kv">', '</dl>'), grayKv = section(await html(gray.url), '<dl class="kv">', '</dl>');
  for (const s of ['A2351', 'Sage Green', 'A27SBA50B1', '3NESBA50XVN326938']) { assert.ok(sageKv.includes(s)); assert.ok(!grayKv.includes(s)); }
  for (const s of ['A2323', 'Stealth Gray', 'A27SBA50B8', '3NESBA504VN325297']) { assert.ok(grayKv.includes(s)); assert.ok(!sageKv.includes(s)); }
  const sageSpecs = section(await html(sage.url), '<h2>Specifications</h2>', '</section>');
  assert.match(sageSpecs, /for this exact unit \(stock #A2351\)/); assert.ok(!/A2323|Stealth Gray/.test(sageSpecs));
  assert.match((await html('/inventory?q=sportsman')), /<li>1 seat<\/li>|<li>Sage Green<\/li>/);

  assert.equal((await details(ALL)).tried, 0, 'nothing is read twice; the mismatched page waits for its retry time');
  assert.deepEqual(await detailsProgress(), { units: 5, have: 4, conflicts: 1, errors: 0, pending: 0, blockedUntil: null });
});

test('a withheld price is never replaced by MSRP, a payment, zero or anything else', async () => {
  const u = await inv.getByGuid(G69);
  assert.deepEqual([u.price, u.retail, u.listMsrp, u.payment, u.on_sale], [null, null, 50499, null, 0]);
  const page = await html(u.url);
  const buy = section(page, '<aside class="buy">', '</aside>');
  assert.match(buy, /Get Today’s Price/);
  assert.match(buy, /Manufacturer’s MSRP \$50,499 — a list price, not today’s selling price/);
  assert.ok(!/class="price">\$|class="was"|below/.test(buy), 'no number is presented as an offer or a saving');
  assert.equal(jsonLd(page).find((x) => x.sku).offers, undefined, 'structured data carries no offer');
  const list = await html('/inventory?q=R11969');
  assert.match(list, /Get Today’s Price/); assert.ok(!list.includes('50,499'), 'cards never show MSRP');
  assert.deepEqual(await stocksFor({ maxPrice: '60000', family: 'Ranger' }), ['R11809', 'R11955'], 'an unknown price is not “within budget”');
  assert.equal(inv.SORTS['price-asc'].includes('NULL THEN 1'), true);

  // The search record carries a number but the dealer's own page for that record says "Get Price": withheld.
  await sync([R11955, R11809, { ...R11969, Price: 45999 }, A2351, A2323]);
  assert.equal((await inv.getByGuid(G69)).price, 45999, 'until its page has been re-read for the changed record');
  const again = await details(ALL);
  assert.deepEqual([again.tried, again.done], [1, 1], 'a changed unit is re-read — and only that unit');
  const held = await inv.getByGuid(G69);
  assert.deepEqual([held.price, held.listMsrp], [null, 50499]);
  assert.ok(!(await html(held.url)).includes('45,999'));
  assert.deepEqual((await report()).priceDifferences.map((x) => [x.stock, x.inventoryPrice, x.pagePrice]), [['R11969', 45999, 'withheld (Get Price)']]);
  await sync(ALL); await details(ALL);

  // the exact unit travels with the enquiry
  const t = await sec.sign({ f: 1, t: Date.now() - 5000 }, 3600, 'form');
  const res = await call('/lead', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CF-Connecting-IP': '203.0.113.20' }, body: JSON.stringify({ _t: t, name: 'Test Buyer', phone: '256-555-0101', consent: 'yes', intent: 'quote', zip: '35630', trade_in: 'no', unit: G69, vehicle: 'something else', stock: 'R00000' }) });
  assert.equal(res.status, 200);
  await Promise.all(ctx.pending);
  const p = leads.torquePayload(await q.get('SELECT * FROM leads ORDER BY id DESC LIMIT 1'));
  assert.deepEqual([p.vehicle.stock_number, p.vehicle.description, p.vehicle.source_guid, p.vehicle.url.endsWith(held.url)], ['R11969', '2027 Polaris Ranger Crew XD 1500 NorthStar Ultimate', G69, true], 'unit looked up by id on the server, not taken from the browser');
  assert.ok(!JSON.stringify(p).includes('50499'), 'no price is sent for a unit whose price is withheld');
});

test('labels need evidence: crew, trailer, cab, climate, winch, steering', async () => {
  const xd = await inv.getByGuid(G69);
  assert.deepEqual(xd.features, ['Power Steering', 'Enclosed Cab', 'Heat & A/C', 'Winch', 'Ride Command', 'Crew / 4+ Seats']);
  assert.deepEqual(xd.evidence.features.find((f) => f.label === 'Crew / 4+ Seats').why, 'Verified seating: 6');
  assert.match(xd.evidence.features.find((f) => f.label === 'Winch').why, /^Specification “Towing Capacity”/);
  assert.ok(!xd.features.includes('Trailer Included'), '“from round bales to horse trailers” is not a trailer');

  const g = (n) => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const sxs = (n, stock, name, type, o = {}) => hit(g(n), stock, { Year: 2026, Manufacturer: 'Polaris', ProductName: name, ProductCategory: 'Utility Vehicles', ProductType: type, Price: 20000, ...o });
  const boat = (n, stock, o = {}) => hit(g(n), stock, { Year: 2026, Manufacturer: 'Bennington', ProductName: '20 SSX', ProductCategory: 'Power Boats Outboard', ProductType: 'Pontoon Boats', Price: 30000, ...o });
  const cases = [
    [sxs(1, 'X1', 'Ranger Crew 1000', 'Crew Cab'), { rows: [['Seating', '<p>3 person capacity</p>']] }],                       // name says crew, page says 3
    [sxs(2, 'X2', 'General XP 4 1000', 'Sport Utility'), null],                                                              // crew by configuration, no page yet
    [sxs(3, 'X3', 'Ranger 1000 EPS', 'Regular Cab'), { rows: [['Winch', 'Winch ready'], ['Heater', 'Optional accessory'], ['Roof', 'N/A'], ['Cab', 'Open cab'], ['Seating', '3'], ['Towing Capacity', '2,500 lb.']], description: 'Tow 2,500 lb. by connecting your trailer to the receiver. Room for you and your crew. Works with available cab system and Ride Command compatible audio.' }],
    [sxs(4, 'X4', 'RZR Trail S 1000', 'Sport', { TagLine: 'TRAILER AVAILABLE - SOLD SEPARATELY' }), { tagline: 'TRAILER AVAILABLE - SOLD SEPARATELY', rows: [['Seating', 'Person capacity - 2']] }],
    [sxs(5, 'X5', 'Ranger SP 570', 'Regular Cab', { TagLine: 'TRAILER NOT INCLUDED' }), { tagline: 'TRAILER NOT INCLUDED', options: ['Trailer hitch receiver', 'Winch - optional'] }],
    [sxs(6, 'X6', 'Ranger 570 Full-Size', 'Regular Cab', { TagLine: 'PRICE INCLUDES 6X12 UTILITY TRAILER' }), { tagline: 'PRICE INCLUDES 6X12 UTILITY TRAILER', options: ['Polaris HD 4500 lb. Winch', 'Poly Sport Roof'], rows: [['Steering', 'Electronic Power Steering'], ['HVAC', 'Heat and Air Conditioning'], ['Cab', 'Full cab with crank-down windows']] }],
    [boat(7, 'B7', { TagLine: 'ALL BOAT PRICES INCLUDE BOAT, MOTOR, AND TRAILER! NO ADDITIONAL FEES!!!' }), { tagline: 'ALL BOAT PRICES INCLUDE BOAT, MOTOR, AND TRAILER! NO ADDITIONAL FEES!!!', description: 'MERCURY 60 ELPT CT 4S<br>20FT MARINE MASTER TRAILER', rows: [['Person Capacity', '10']] }],
    [boat(8, 'B8'), { description: 'Tows easily behind a half-ton truck. Trailer sold separately.', rows: [['Maximum Capacity', '13 persons']] }],
    [hit(g(9), 'T9', { Year: 2026, Manufacturer: 'Big Tex', ProductName: '35SA Utility Trailer', ProductCategory: 'Trailers', ProductType: 'Utility Trailer', Price: 2500, TagLine: 'TRAILER INCLUDED IN OUR SPRING SALE' }), { tagline: 'TRAILER INCLUDED IN OUR SPRING SALE' }],
    [boat(10, 'B10'), { rows: [['Person Capacity', '8']] }], [boat(11, 'B11'), { rows: [['Person Capacity', '9']] }], [boat(12, 'B12'), { rows: [['Seating Capacity', '6']] }],
  ];
  extraPages = Object.fromEntries(cases.filter(([, p]) => p).map(([h, p]) => [h.objectID, pageFor({ guid: h.objectID, stock: h.StockNumber, ...p })]));
  const hits = [...ALL, ...cases.map(([h]) => h)];
  assert.equal((await sync(hits)).status, 'success');
  assert.deepEqual(await stocksFor({ feature: 'Crew / 4+ Seats' }), ['R11969', 'X1', 'X2'], 'before pages are read: explicit crew configurations only');
  const r = await details(hits);
  assert.deepEqual([r.done, r.conflicts, r.failed], [11, 0, 1], 'X2 has no page yet (404): it is retried later and stays listed');
  const feats = async (n) => (await inv.getByGuid(g(n))).features;

  assert.deepEqual(await stocksFor({ feature: 'Crew / 4+ Seats' }), ['R11969', 'X2'], 'verified three-seater dropped; XP 4 kept on its configuration');
  assert.deepEqual(await stocksFor({ feature: 'Crew / 4+ Seats', seats: '3' }), [], 'the regression: “3 seats” + “Crew / 4+ Seats” can never both be true');
  assert.deepEqual(await feats(3), ['Power Steering'], 'EPS is in the model name; “ready”, “optional”, “N/A”, towing copy and “your crew” establish nothing');
  assert.deepEqual(await feats(4), [], 'trailer available / sold separately');
  assert.deepEqual(await feats(5), [], 'trailer not included; hitch receiver; optional winch');
  assert.deepEqual(await feats(6), ['Power Steering', 'Enclosed Cab', 'Heat & A/C', 'Winch', 'Roof', 'Trailer Included'], 'confirmed inclusions are kept');
  assert.deepEqual(await feats(7), ['Trailer Included'], 'a true boat-motor-trailer package');
  assert.deepEqual(await feats(8), [], 'trailer sold separately');
  assert.deepEqual(await feats(9), [], 'a trailer for sale does not “include a trailer”');
  assert.deepEqual(await stocksFor({ feature: 'Trailer Included' }), ['B7', 'X6']);

  // badges, filter results and the counts beside the filter are one rule set
  const fac = await inv.facets();
  for (const f of fac.features) assert.equal(f.n, await total({ feature: f.value }), `count for ${f.value}`);
  assert.deepEqual(fac.features.map((f) => f.value).sort(), ['Crew / 4+ Seats', 'Enclosed Cab', 'Heat & A/C', 'Power Steering', 'Ride Command', 'Roof', 'Trailer Included', 'Winch']);
  const listing = await html('/inventory?feature=Trailer+Included');
  assert.match(listing, /Trailer Included \(2\)/);
  const flags = (await report()).equipmentFlags.map((x) => [x.stock, x.flag]);
  assert.deepEqual(flags, [['X1', 'Named as a crew model but its page says 3 seats']], 'contradictions go to the admin, not the shopper');

  // exact seat counts — six means six
  assert.deepEqual(fac.seats.map((s) => s.value), [1, 2, 3, 6, 8, 9, 10, 13]);
  assert.deepEqual(await stocksFor({ seats: '6' }), ['B12', 'R11969']);
  assert.deepEqual([await stocksFor({ seats: '8' }), await stocksFor({ seats: '9' }), await stocksFor({ seats: '10' }), await stocksFor({ seats: '13' })], [['B10'], ['B11'], ['B7'], ['B8']]);
  const inventory = await html('/inventory');
  assert.match(inventory, /13 seats/); assert.ok(!/6\+ seats|6\+ Seats/.test(inventory));
  assert.deepEqual([seatCount('3 person capacity · 3-person bench seat'), seatCount('Person capacity - 6 · Type - 6-person'), seatCount('13 persons'), seatCount('Saddle seat'), seatCount('2,500 lb.')], [3, 6, 13, null, null]);
  // unit rules alone (no database): marketing copy passed as a "dealer note" still establishes nothing
  assert.deepEqual(unitEvidence({ make: 'Polaris', model: 'Ranger 1000', model_type: 'Regular Cab', vtype: 'Side-by-Sides', seats: null, dealerNote: 'Helps you and your crew get the job done by connecting your trailer to the standard 2" receiver' }).features, []);
});

test('a partial, empty, failed, duplicate-corrupted or suspicious read leaves the last good snapshot untouched', async () => {
  const good = (await q.all("SELECT guid FROM units WHERE status='active'")).length;
  await q.run("UPDATE units SET last_verified='2026-12-12T10:00:00.000Z' WHERE status='active'");
  const before = await snapshot();
  const hits = [R11955, R11809, R11969, A2351, A2323];
  // (A sudden collapse of the catalog is refused too — covered in site.test.js, which has enough units to trip that guard.)
  const bad = [
    ['partial', () => sync(hits, { nbHits: 900 }), /incomplete read/],
    ['empty', () => sync([]), /zero units/],
    ['one id, two machines', () => sync([...hits, { ...R11955, StockNumber: 'R99999', Price: 1 }]), /twice with different data/],
    ['record without an id', () => sync([...hits, { ...R11955, objectID: '' }]), /without a unit id/],
    ['outage', async () => { await useDb(ENV.DB); return runSync({ trigger: 'test', fetchImpl: async () => { throw new Error('network down'); } }); }, /network down/],
    ['challenge', async () => { await useDb(ENV.DB); return runSync({ trigger: 'test', fetchImpl: async () => ({ ok: false, status: 403, text: async () => '<title>Azure WAF</title>' }) }); }, /challenge/i],
  ];
  for (const [name, run, why] of bad) {
    await setSetting('sync_blocked_until', null); await setSetting('search_config', null);
    const r = await run();
    assert.ok(['failed', 'blocked'].includes(r.status), `${name}: ${r.status}`);
    assert.match(r.message, why, name);
    assert.equal(await snapshot(), before, `${name}: no unit changed and none was marked verified`);
  }
  await setSetting('sync_blocked_until', null);
  assert.equal((await q.all("SELECT guid FROM units WHERE status='active'")).length, good);
  assert.equal(getSetting('last_successful_sync'), (await q.get("SELECT finished_at f FROM sync_runs WHERE status='success' ORDER BY id DESC LIMIT 1")).f, 'the “last verified” clock was not advanced by any of them');
});

test('a complete read removes sold and transferred units, applies price changes, and is safe to repeat', async () => {
  // A2323 sold; R11809 moved to Tuscumbia; R11955 repriced; the very same record listed twice is harmless.
  const moved = { ...R11809, DealershipName: 'Shoals Outdoor Sports - Tuscumbia', PhotoUrl: null, PhotoLists: [] };
  const next = [{ ...R11955, Price: 13499 }, { ...R11955, Price: 13499 }, moved, R11969, A2351];
  const r1 = await sync(next);
  assert.deepEqual([r1.status, r1.removed, r1.price_changes], ['success', 14, 1]);
  assert.deepEqual(await stocksFor({}), ['A2351', 'R11955', 'R11969']);
  assert.deepEqual((await q.all('SELECT stock_number s, status FROM units WHERE stock_number IN (?,?) ORDER BY 1', ['A2323', 'R11809'])).map((x) => `${x.s}:${x.status}`), ['A2323:removed', 'R11809:other_location']);
  const soldUrl = (await q.get('SELECT slug FROM units WHERE guid=?', [GGRAY])).slug;
  assert.ok([301, 302].includes((await call('/inventory/' + soldUrl)).status), 'a sold unit’s address redirects; it is not shown');
  const u1 = await inv.getByGuid(G55);
  assert.deepEqual([u1.price, u1.retail, u1.seats, u1.payment], [13499, 14499, 3, null], 'new price shown at once; verified specs kept; the old page’s payment estimate is not carried onto the new price');

  const stamp = await snapshot();
  const pageBefore = section(await html(u1.url), '<dl class="kv">', '</dl>');
  await new Promise((r) => setTimeout(r, 5));
  const r2 = await sync(next);
  assert.deepEqual([r2.status, r2.added, r2.updated, r2.removed, r2.price_changes], ['success', 0, 0, 0, 0], 'second sync: nothing changes');
  const after = JSON.parse(await snapshot()), was = JSON.parse(stamp);
  assert.deepEqual(after.map((x) => [x.guid, x.status, x.price, x.content_hash, x.last_changed]), was.map((x) => [x.guid, x.status, x.price, x.content_hash, x.last_changed]));
  assert.ok(after.filter((x) => x.status === 'active').every((x, i) => x.last_verified > was.filter((y) => y.status === 'active')[i].last_verified), 'in-stock units are re-verified');
  assert.equal(after.find((x) => x.guid === GGRAY).last_verified, was.find((x) => x.guid === GGRAY).last_verified, 'a sold unit is not');
  assert.equal(section(await html(u1.url), '<dl class="kv">', '</dl>'), pageBefore, 'and the page does not revert');
  assert.equal((await q.get("SELECT COUNT(*) n FROM unit_details WHERE status='ok'")).n >= 3, true, 'details are untouched by a sync');

  // overrides, slugs and the legacy table survive; a returning unit keeps its address
  await q.run("INSERT INTO overrides(guid,hidden,note,updated_at) VALUES(?,1,'demo unit',?)", [GSAGE, new Date().toISOString()]);
  await sync([...next, A2323]);
  assert.deepEqual(await stocksFor({}), ['A2323', 'R11955', 'R11969'], 'admin hide survives; the unit that came back is listed again');
  assert.equal((await q.get('SELECT slug FROM units WHERE guid=?', [GGRAY])).slug, soldUrl);
});

test('the saved search setup is only reused for the page it came from', async () => {
  await setSetting('search_config', null);
  net.searchPages = 0;
  const hits = [R11955, R11969, A2351, A2323];
  await sync(hits); await sync(hits);
  assert.equal(net.searchPages, 1, 'same source: the key is reused while valid');
  assert.equal(getSetting('search_config').source, `${SITE}/Inventory/All-Inventory-In-Stock`);
  initConfig({ ...ENV, SOURCE_BASE_URL: 'https://www.shoalsoutdoorsports.com' });
  await sync(hits);
  assert.equal(net.searchPages, 2, 'another dealer site: its own page is read, the other site’s key is not applied');
  assert.equal(getSetting('search_config').source, 'https://www.shoalsoutdoorsports.com/Inventory/All-Inventory-In-Stock');
  initConfig({ ...ENV, SOURCE_BASE_URL: 'https://inventory.example.com' });
  assert.equal(config.source.baseUrl, SITE, 'a host that is not the dealership is never accepted as the source');
  initConfig({ ...ENV, SOURCE_BASE_URL: SITE }); config.source.challengeBackoffMs = 0;
});

test('detail reads: retry policy, refresh on request, version change, challenge, foreign hosts', async () => {
  await q.run('DELETE FROM unit_details');
  const hits = [R11955, R11969, A2351, A2323];
  // the unit's address now lands on the dealer's home page (sold between sync and read)
  const gone = await details(hits, { pages: { [G55]: '<html><body><h1>Shoals Outdoor Sports</h1></body></html>', [G69]: null } });
  assert.deepEqual([gone.done, gone.conflicts, gone.failed], [2, 1, 1]);
  assert.match((await q.get('SELECT problem FROM unit_details WHERE guid=?', [G55])).problem, /no longer shows a unit page/);
  net.unitPages = [];
  await details(hits);
  assert.deepEqual(net.unitPages, [], 'failures are not hammered');
  await q.run("UPDATE unit_details SET fetched_at=? WHERE status<>'ok'", [new Date(Date.now() - 3 * 3600e3).toISOString()]);
  const retry = await details(hits);
  assert.deepEqual([retry.tried, retry.done], [2, 2], 'retried after the wait, and only the failed ones');
  // admin asks for one unit again; a parser/rules version change re-reads everything progressively
  await requestRefresh(GSAGE);
  assert.equal((await inv.getByGuid(GSAGE)).detailState, 'pending', 'a row from another version is not read');
  net.unitPages = [];
  await details(hits);
  assert.deepEqual(net.unitPages, [GSAGE]);
  await q.run('UPDATE unit_details SET v=?', [DETAILS_VERSION - 1]);
  assert.equal((await inv.getByGuid(G55)).data.specs.length, 0);
  assert.equal((await runDetails({ max: 2, pauseMs: 0, fetchImpl: dealer(hits) })).done, 2, 'a few per run');
  assert.equal((await detailsProgress()).pending, 2, 'the rest stay listed and wait their turn');
  assert.equal(await total({}), 3);
  // a challenge stops the job; a foreign address is never fetched
  const blocked = await runDetails({ max: 5, pauseMs: 0, fetchImpl: async () => ({ status: 403, text: async () => '<title>Azure WAF</title>' }) });
  assert.equal(blocked.status, 'blocked');
  await useDb(ENV.DB);
  assert.equal((await details(hits)).status, 'skipped');
  await setSetting('details_blocked_until', null);
  await q.run("UPDATE units SET source_url='https://evil.example/dx1inventory/' || guid");
  net.unitPages = [];
  const foreign = await details(hits);
  assert.deepEqual([net.unitPages.length, foreign.done, foreign.failed], [0, 0, 2]);
  await q.run("UPDATE units SET source_url=? || '/dx1inventory/' || guid", [SITE]);
  await sync([...hits, R11809]);
  // identity checks one by one
  const d = parseDetails(fx('unit-r11955-ranger-1000.html'));
  const unit = { guid: G55, stock_number: 'R11955', vin: '3NSTAA99XVH276747' };
  assert.deepEqual(verifyPage(unit, d, `${SITE}/x-${G55}`), []);
  assert.match(verifyPage({ ...unit, vin: '3NSTAA990VH270001' }, d, '')[0], /VIN/);
  assert.match(verifyPage(unit, { ...d, page: { ...d.page, dealershipId: TUSC_ID } }, '')[0], /another store/);
  assert.match(verifyPage(unit, { ...d, page: { ...d.page, sold: true } }, '')[0], /sold/);
  assert.match(verifyPage(unit, { ...d, page: { ...d.page, guid: null } }, `${SITE}/somewhere-else`)[0], /does not name this unit id/);
  const old = parseDetails(fx('unit-page-ranger.html'));   // an older page with no embedded record: address + stock row must both match
  assert.deepEqual(verifyPage({ guid: G09, stock_number: 'R20713A', vin: null }, old, `${SITE}/Used-${G09}`), []);
  assert.equal(verifyPage({ guid: G09, stock_number: 'R20713A', vin: null }, old, `${SITE}/Used-other`).length, 1);
  assert.equal(parseDetails(fx('unit-page-ranger.html')).price.hidden, true);
  assert.deepEqual(Object.values(parseDetails(fx('unit-page-pontoon.html')).price).slice(0, 4), [false, 38390, 44190, 'Retail price']);
});

test('reconciliation report: read-only, separates intentional hides from stale listings, explains every difference', async () => {
  await q.run("UPDATE unit_details SET fetched_at=? WHERE status<>'ok'", [new Date(Date.now() - 3 * 3600e3).toISOString()]);   // the retry wait is over
  await details([R11955, R11969, A2351, A2323, R11809]);
  await q.run("UPDATE units SET last_verified=? WHERE guid=?", [new Date(Date.now() - (config.source.hideAfterHours + 6) * 3600e3).toISOString(), GGRAY]);   // not re-verified past the limit
  await q.run("UPDATE units SET stock_number='R11955' WHERE guid=?", [G09]);                                                  // one stock number on two units
  const settingsBefore = JSON.stringify(await q.all('SELECT * FROM settings ORDER BY key'));
  const before = await snapshot();
  const r = await report();
  assert.deepEqual([r.source.mode, r.source.host], ['dealer inventory search', 'www.shoalsoutdoorsportsflorence.com']);
  assert.deepEqual([r.counts.verifiedFlorenceInStock, r.counts.public, r.counts.hiddenByAdmin, r.counts.expiredNotShown], [5, 3, 1, 1]);
  assert.deepEqual([r.hiddenByAdmin.map((x) => x.stock), r.expired.map((x) => x.stock)], [['A2351'], ['A2323']]);
  assert.deepEqual(r.stockConflicts.map((x) => [x.stock, x.units.length]), [['R11955', 2]]);
  assert.equal(r.pageConflicts.length + r.pageErrors.length, 1, 'R11809 has no page of its own in this fixture set');
  assert.deepEqual(r.legacySharedDetails.ofWhichBorrowedFromAnotherUnit, 1, 'R11955 was showing R11809’s page before the repair');
  assert.equal(r.comparison.status, 'not run');

  // live comparison, mocked: the main site lists both stores; one Florence unit is new there, one of ours is gone
  const NEW = 'ffffffff-0000-4000-8000-000000000001';
  const reference = [R11955, { ...R11969, Price: 47999 }, A2351, A2323, tusc, hit(NEW, 'R12000', ranger({ Price: 15999 }))];
  let asked = '';
  const main = async (u, init) => { if (!String(u).includes('algolia')) asked = String(u); return dealer(reference)(u, init); };
  const c = (await report({ compare: true, fetchImpl: main })).comparison;
  assert.equal(asked, 'https://www.shoalsoutdoorsports.com/Inventory/All-Inventory-In-Stock?dealership=Shoals-Outdoor-Sports-Florence');
  assert.deepEqual([c.status, c.referenceRecords, c.referenceFlorence, c.referenceOtherStores, c.inBoth, c.equivalent], ['complete', 6, 5, 1, 4, false]);
  assert.deepEqual(c.missingFromSite.map((x) => x.stock), ['R12000']); assert.match(c.missingFromSite[0].reason, /Not in the last synchronized read/);
  assert.deepEqual(c.extraOnSite.map((x) => x.guid), [G09]); assert.match(c.extraOnSite[0].reason, /Not in the main site’s read/);
  assert.deepEqual(c.priceDifferences.map((x) => [x.stock, x.price, x.reference]), [['R11969', null, 47999]]);
  const same = (await report({ compare: true, fetchImpl: dealer([R11955, R11969, A2351, A2323, { ...R11809, StockNumber: 'R11955' }, tusc]) })).comparison;
  assert.deepEqual([same.equivalent, same.missingFromSite.length, same.extraOnSite.length], [true, 0, 0], 'same unit ids, stock numbers and prices = equivalent, whatever the other store lists');
  const down = (await report({ compare: true, fetchImpl: async () => { throw new Error('refused'); } })).comparison;
  assert.deepEqual([down.status, /refused/.test(down.note)], ['unverified', true], 'no live access = reported as unverified, never as a match');
  assert.equal(await snapshot(), before, 'no unit was touched');
  assert.equal(JSON.stringify(await q.all('SELECT * FROM settings ORDER BY key')), settingsBefore, 'no setting — including the saved search setup — was touched');

  const page = reconcileAdmin('csrf', await report({ compare: true, fetchImpl: main }));
  for (const want of ['Differences found', 'R12000', 'Hidden by you (1)', 'One stock number on two units (1)', 'Compare with the main dealer site now']) assert.ok(page.includes(want), want);
  assert.equal((await call('/admin/reconcile')).status, 303, 'admin only: sent to sign-in');
  assert.equal((await call('/admin/reconcile.json')).status, 303);
});
