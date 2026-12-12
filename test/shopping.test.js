// Release 3: Find My Ride, compare, saved units, walkaround, trade-in (private photos), payment arithmetic,
// price-drop alerts, fleet requests and proposals, buyer guides. Integrations are mocked — no real leads are sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeD1 } from './d1-shim.js';
import { config, initConfig } from '../src/config.js';
import { useDb, q, setSetting } from '../src/db.js';
import { runSync } from '../src/sync/engine.js';
import * as inv from '../src/inventory.js';
import * as sec from '../src/security.js';
import * as shop from '../src/shop.js';
import { GUIDES } from '../src/guides.js';
import { SHOP_JS } from '../src/views/shop-assets.js';
import worker from '../src/worker.js';

const fx = (n) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
// A stand-in for the private R2 bucket.
const bucket = { store: new Map(), async put(k, v, o) { this.store.set(k, { v, o }); }, async get(k) { const x = this.store.get(k); return x ? { body: x.v } : null; } };
const BASE = { DB: makeD1(), ADMIN_PASSWORD: 'correct horse battery staple', SITE_URL: 'https://www.ridewithbyron.com' };
let ENV = { ...BASE };
const use = async (extra = {}) => { ENV = { ...BASE, ...extra }; initConfig(ENV); config.source.challengeBackoffMs = 0; await useDb(ENV.DB); };
await use();
const F = config.source.florenceDealershipId;
const tusc = JSON.parse(fx('search-hit-tuscumbia.json'));
const g = (n) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hit = (n, stock, make, model, cat, type, price, o = {}) => ({ ...tusc, objectID: g(n), StockNumber: stock, DealershipName: 'Shoals Outdoor Sports - Florence', DealershipId: F, TagLine: null, Vin: null, Year: 2027, Manufacturer: make, ProductName: model, ProductCategory: cat, ProductType: type, Color: 'Blue', Price: price, SalePrice: 0, Msrp: 0, IsUsed: false, Condition: 'New', PhotoUrl: `https://cdpcdn.dx1app.com/products-private/prod/32547b8e-607e-4727-bb29-832a7148f24c/${F}/00000000-0000-0000-0000-000000000000/m/${g(n)}/6000000001.jpg`, PhotoLists: [], ShowroomUrl: `https://www.shoalsoutdoorsportsflorence.com/dx1inventory/${g(n)}`, ...o });
const HITS = [
  hit(1, 'R1', 'Polaris', 'Ranger 1000', 'Utility Vehicles', 'Regular Cab', 13999),
  hit(2, 'R2', 'Polaris', 'Ranger Crew XP 1000 NorthStar Ultimate', 'Utility Vehicles', 'Crew Cab', 0, { Msrp: 37399 }),   // price withheld
  hit(3, 'R3', 'Polaris', 'Ranger XP 1000 Premium', 'Utility Vehicles', 'Regular Cab', 21499),
  hit(4, 'R4', 'Polaris', 'Ranger Crew XP 1000 NorthStar Premium', 'Utility Vehicles', 'Crew Cab', 33999),
  hit(5, 'Z1', 'Polaris', 'RZR XP 1000 Sport', 'Utility Vehicles', 'Sport', 21999),
  hit(6, 'A1', 'Polaris', 'Sportsman 570', 'ATVs', 'ATV: Full-Size Utility', 8499),
  hit(7, 'T1', 'Big Tex', '35SA Utility Trailer', 'Trailers', 'Utility Trailer', 2499),
];
const PAGE = fx('florence-instock-boat.html');
const dealer = (hits) => async (u) => (String(u).includes('algolia.net') ? { ok: true, status: 200, json: async () => ({ hits, nbHits: hits.length, nbPages: 1 }) } : { ok: true, status: 200, url: u, text: async () => PAGE });
const sync = async (hits) => { await useDb(ENV.DB); return runSync({ trigger: 'test', fetchImpl: dealer(hits) }); };
const ctx = { waitUntil(p) { ctx.pending.push(p); }, pending: [] };
const call = async (path, init = {}) => worker.fetch(new Request('https://www.ridewithbyron.com' + path, { redirect: 'manual', ...init }), ENV, ctx);
const html = async (path) => (await call(path)).text();
const token = () => sec.sign({ f: 1, t: Date.now() - 5000 }, 3600, 'form');
let ipN = 1;
const post = async (path, b) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': `198.51.100.${ipN++}` }, body: new URLSearchParams({ _t: await token(), ...b }) });
const who = { name: 'Test Buyer', phone: '256-555-0142', consent: 'yes' };
const unit = async (stock) => inv.getByGuid((await q.get('SELECT guid FROM units WHERE stock_number=?', [stock])).guid);
const lastLead = () => q.get('SELECT * FROM leads ORDER BY id DESC LIMIT 1');
const count = async (t) => (await q.get(`SELECT COUNT(*) n FROM ${t}`)).n;

test('Find My Ride: matches come from the catalog, with reasons, before any contact details', async () => {
  assert.equal((await sync(HITS)).status, 'success');
  const page = await html('/find-my-ride');
  assert.match(page, /What will you mostly use it for\?/);
  assert.ok(!/name="phone"/.test(page.split('<main')[1].split('</main>')[0]), 'no contact fields before results');

  const all = await inv.allPublic();
  const m = shop.matchUnits(shop.parseAnswers({ use: 'work', budget: '20000' }), all);
  assert.ok(m.length >= 1 && m.length <= 3);
  for (const x of m) {
    if (x.unit.price == null) { assert.ok(x.confirm.includes('price')); assert.ok(!x.reasons.some((r) => /within your budget/.test(r)), 'an unknown price is never presented as within budget'); }
    else { assert.ok(x.unit.price <= 20000); assert.ok(x.reasons.some((r) => /within your budget/.test(r))); }
  }
  assert.ok(m.some((x) => x.unit.stock_number === 'R1'));
  assert.ok(!m.some((x) => x.unit.stock_number === 'R3'), 'over budget is left out');
  assert.ok(m.findIndex((x) => x.unit.price == null) !== 0, 'a unit with a published in-budget price outranks one with no price');
  assert.equal(new Set(m.map((x) => x.unit.model)).size, m.length, 'three different models, not three of the same');

  // enclosed cab is met by evidence only; seat counts are never guessed
  const cab = shop.matchUnits(shop.parseAnswers({ use: 'work', cab: 'enclosed' }), all);
  assert.ok(cab.length && cab.every((x) => /NorthStar/.test(x.unit.title)));
  const six = shop.matchUnits(shop.parseAnswers({ use: 'work', seats: '6' }), all);
  assert.ok(six.every((x) => x.confirm.includes('seat count') && !x.reasons.some((r) => /^Seats/.test(r))), 'no unit is said to seat six without the listing saying so');
  assert.deepEqual(shop.matchUnits(shop.parseAnswers({ use: 'nonsense' }), all), []);

  const res = await html('/find-my-ride?use=work&budget=20000');
  assert.match(res, /Your <span>matches<\/span>/); assert.match(res, /Stock #R1/); assert.match(res, /Text Me My Matches/);
  assert.match(res, /isn’t counted as inside your budget/);
  assert.match(res, /<meta name="robots" content="noindex/);
});

test('Text Me My Matches: opt-in, list rebuilt on the server, delivered to Byron', async () => {
  const before = await count('leads');
  let r = await post('/find-my-ride', { use: 'work', budget: '20000', name: 'Test Buyer', phone: '256-555-0142' });
  assert.equal(r.status, 422, 'no consent, no lead'); assert.equal(await count('leads'), before);
  r = await post('/find-my-ride', { use: 'work', budget: '20000', ...who, guids: 'made-up', message: '' });
  assert.equal(r.status, 200); assert.match(await r.text(), /Byron has your matches/);
  const l = await lastLead();
  assert.equal(l.intent, 'matches'); assert.match(l.message, /FIND MY RIDE — Farm, property or job site · Up to \$20,000/); assert.match(l.message, /#R1 Polaris Ranger 1000|#R1 2027 Polaris Ranger 1000/);
  assert.match(l.message, /price not published|\$13,999/);
});

test('compare and saved: two or three live units, unknowns labeled, sold units dropped', async () => {
  const a = await unit('R1'), b = await unit('R2'), c = await unit('Z1');
  const page = await html(`/compare?u=${a.guid},${b.guid},${c.guid},${g(6)}`);
  assert.match(page, /class="cmp"/); assert.equal((page.match(/>Remove</g) || []).length, 3, 'three at most');
  assert.match(page, /\$13,999/); assert.match(page, /Get Today’s Price/); assert.ok(!page.split('class="cmp"')[1].split('</table>')[0].includes('37,399'), 'MSRP is never shown as the price to compare');
  assert.match(page, /Not confirmed here/);
  assert.match(await html(`/compare?u=${a.guid}`), /Add one or two more/);
  assert.match(await html(`/compare?u=${a.guid},${g(999)}`), /sold or is no longer listed/);
  assert.match(await html('/compare?u=<script>'), /Pick two or three units/);
  const saved = await html(`/saved?u=${a.guid},${c.guid}`);
  assert.match(saved, /Stock #R1/); assert.match(saved, /Stock #Z1/); assert.match(saved, /no account/);
  // favorites and compare lists live in the browser only
  assert.match(SHOP_JS, /localStorage/); assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(SHOP_JS), 'the tools script sends nothing anywhere');
  new Function(SHOP_JS.replace(/^\(function/, 'return (function').replace(/\)\(\);$/, ')'));   // parses
  const home = await html('/');
  assert.match(home, /data-save="/); assert.match(home, /src="\/s\.js\?v=/);
  assert.equal((await call('/s.js')).headers.get('Content-Type'), 'text/javascript; charset=utf-8');
});

test('unit page tools: walkaround request, payment estimate labeled, alert only when it can be delivered', async () => {
  const a = await unit('R1'), b = await unit('R2');
  let page = await html(a.url);
  assert.match(page, /data-lead="walkaround"/); assert.match(page, /Estimate a monthly payment/);
  assert.match(page, /name="pay_price" inputmode="decimal" value="13999"/);
  assert.match(page, /name="pay_apr" inputmode="decimal" placeholder="Your rate">/, 'no rate is suggested');
  assert.match(page, /not an offer of credit/);
  assert.ok(!/Text me if the price drops/.test(page), 'alerts are off until there is a working delivery channel');
  page = await html(b.url);
  assert.match(page, /name="pay_price" inputmode="decimal" value=""/, 'a withheld price is not pre-filled — not with MSRP either');
  assert.deepEqual(shop.paymentEstimate({ price: 12000, down: 2000, apr: 0, months: 50 }), { financed: 10000, payment: 200, total: 10000, months: 50 });
  assert.equal(shop.paymentEstimate({ price: 10000, down: 0, apr: 6, months: 60 }).payment, 193.33);
  assert.equal(shop.paymentEstimate({ price: 10000, apr: '', months: 60 }), null); assert.equal(shop.paymentEstimate({ price: 0, apr: 5, months: 60 }), null);
  const r = await call('/lead', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CF-Connecting-IP': '198.51.100.200' }, body: JSON.stringify({ _t: await token(), intent: 'walkaround', unit: a.guid, ...who }) });
  assert.match((await r.json()).message, /film it on the lot/);
  assert.equal((await lastLead()).intent, 'walkaround');
});

test('price-drop alerts: explicit opt-in, one per unit and phone, notice on a real drop, unsubscribe', async () => {
  const a0 = await unit('R1');
  // not configured: refused, nothing stored
  let r = await post('/alerts', { unit: a0.guid, ...who });
  assert.equal(r.status, 422); assert.equal(await count('price_alerts'), 0);

  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: JSON.parse(init.body) }); return new Response(JSON.stringify({ ok: true, id: 'mock-' + sent.length }), { status: 200 }); };
  try {
    await use({ TORQUE_WEBHOOK_URL: 'https://torque.invalid/hook' });
    assert.match(await html(a0.url), /Text me if the price drops/);
    assert.ok(!/Text me if the price drops/.test(await html((await unit('R2')).url)), 'no alert on a unit with no published price');
    r = await post('/alerts', { unit: a0.guid, name: 'Test Buyer', phone: '256-555-0142' });
    assert.equal(r.status, 422, 'the box must be checked'); assert.equal(await count('price_alerts'), 0);
    r = await post('/alerts', { unit: (await unit('R2')).guid, ...who });
    assert.equal(r.status, 422); assert.equal(await count('price_alerts'), 0);
    r = await post('/alerts', { unit: a0.guid, ...who });
    assert.equal(r.status, 200);
    const page = await r.text();
    const tok = page.match(/\/alerts\/stop\?t=([0-9a-f]{32})/)[1];
    r = await post('/alerts', { unit: a0.guid, ...who, phone: '(256) 555-0142' });
    assert.match(await r.text(), /already had an alert/); assert.equal(await count('price_alerts'), 1, 'duplicates collapse');
    await Promise.all(ctx.pending.splice(0));
    assert.equal(sent.filter((s) => s.body.inquiry.type === 'alert').length, 1);

    // nothing changes -> nothing sent
    assert.deepEqual(await shop.runAlerts(), { sent: 0, ended: 0 });
    // the dealer lowers the price
    const drop = HITS.map((h) => (h.StockNumber === 'R1' ? { ...h, Price: 12999 } : h));
    assert.equal((await sync(drop)).status, 'success');
    assert.deepEqual(await shop.runAlerts(), { sent: 1, ended: 0 });
    const notice = sent[sent.length - 1].body;
    assert.match(notice.inquiry.message, /PRICE DROP: was \$13,999, now \$12,999/); assert.equal(notice.vehicle.stock_number, 'R1'); assert.equal(notice.contact.phone, '+12565550142');
    assert.match(notice.inquiry.message, new RegExp(tok), 'the stop link travels with the notice');
    assert.match(notice.consent.text, /if the published price on this unit drops/);
    assert.deepEqual(await shop.runAlerts(), { sent: 0, ended: 0 }, 'one notice per drop');

    // unsubscribe: the link shows a confirmation, the button stops it
    assert.match(await html(`/alerts/stop?t=${tok}`), /Stop This Alert/);
    assert.equal((await q.get('SELECT status FROM price_alerts WHERE token=?', [tok])).status, 'active', 'opening the link alone changes nothing');
    assert.match(await (await post('/alerts/stop', { t: tok })).text(), /That alert is off/);
    assert.equal((await q.get('SELECT status FROM price_alerts WHERE token=?', [tok])).status, 'stopped');
    assert.equal((await sync(HITS.map((h) => (h.StockNumber === 'R1' ? { ...h, Price: 11999 } : h)))).status, 'success');
    assert.deepEqual(await shop.runAlerts(), { sent: 0, ended: 0 }, 'a stopped alert stays quiet');
    assert.match(await html('/alerts/stop?t=nope'), /isn’t valid/);

    // a watched unit that sells closes its alert
    r = await post('/alerts', { unit: (await unit('A1')).guid, ...who });
    assert.equal(r.status, 200);
    assert.equal((await sync(HITS.filter((h) => h.StockNumber !== 'A1'))).status, 'success');
    assert.equal((await shop.runAlerts()).ended, 1);
  } finally { globalThis.fetch = realFetch; await use(); await Promise.all(ctx.pending.splice(0)); }
});

test('trade-in: details reach Byron; photos only with private storage, and only admins can open them', async () => {
  let page = await html('/trade-in');
  assert.ok(!/type="file"/.test(page), 'no upload field without storage'); assert.match(page, /ask you for a few photos by text/);
  let r = await post('/trade-in', { ...who, t_year: '2019', t_make: '', t_model: 'Ranger XP 1000' });
  assert.equal(r.status, 422);
  r = await post('/trade-in', { ...who, t_year: '2019', t_make: 'Polaris', t_model: 'Ranger XP 1000', t_use: '240 hrs', t_condition: 'good', t_owe: 'no', message: 'New tires' });
  assert.equal(r.status, 200); assert.match(await r.text(), /Trade-in received/);
  let l = await lastLead();
  assert.equal(l.intent, 'trade'); assert.match(l.message, /TRADE-IN — 2019 Polaris Ranger XP 1000 · 240 hrs · Condition: Good · Loan: Paid off\nNew tires/);
  assert.equal((await q.get('SELECT trade_in FROM lead_extra WHERE lead_id=?', [l.id])).trade_in, 'yes');

  await use({ TRADE_PHOTOS: bucket });
  const a = await unit('R1');
  page = await html(`/trade-in?unit=${a.guid}`);
  assert.match(page, /type="file" name="photos"/); assert.match(page, /enctype="multipart\/form-data"/); assert.match(page, /Trading toward: <b>[^<]*Ranger 1000/);
  const form = async (files) => { const fd = new FormData(); for (const [k, v] of Object.entries({ _t: await token(), ...who, phone: '256-555-0177', unit: a.guid, t_year: '2020', t_make: 'Honda', t_model: 'Pioneer 1000' })) fd.set(k, v); for (const f of files) fd.append('photos', f); return call('/trade-in', { method: 'POST', headers: { 'CF-Connecting-IP': `198.51.100.${ipN++}` }, body: fd }); };
  r = await form([new File(['x'], 'a.exe', { type: 'application/octet-stream' })]);
  assert.equal(r.status, 422); assert.match(await r.text(), /JPG, PNG, WEBP or HEIC/); assert.equal(bucket.store.size, 0);
  r = await form(Array.from({ length: 5 }, (_, i) => new File(['x'], `${i}.jpg`, { type: 'image/jpeg' })));
  assert.equal(r.status, 422);
  r = await form([new File([new Uint8Array([255, 216, 255, 1, 2])], 'front.jpg', { type: 'image/jpeg' }), new File(['png'], 'side.png', { type: 'image/png' })]);
  assert.equal(r.status, 200);
  l = await lastLead();
  assert.match(l.message, /2 photos attached/); assert.equal(l.stock_number, 'R1');
  const keys = [...bucket.store.keys()];
  assert.equal(keys.length, 2); assert.ok(keys.every((k) => k.startsWith(`trade/${l.id}/`) && !/front|side/.test(k)), 'stored under random names');
  // private: no public address serves them; the admin address needs a session
  assert.equal((await call(`/${keys[0]}`)).status, 404);
  r = await call(`/admin/file?k=${encodeURIComponent(keys[0])}`);
  assert.ok([302, 303].includes(r.status) && /\/admin\/login/.test(r.headers.get('Location')), 'signed-out visitors are sent to the login page');
  const login = await call('/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '198.51.100.250' }, body: new URLSearchParams({ password: ENV.ADMIN_PASSWORD }) });
  const cookie = (login.headers.get('Set-Cookie') || '').split(';')[0];
  r = await call(`/admin/file?k=${encodeURIComponent(keys[0])}`, { headers: { Cookie: cookie } });
  assert.equal(r.status, 200); assert.equal(r.headers.get('Content-Type'), 'image/jpeg'); assert.equal(r.headers.get('Cache-Control'), 'no-store');
  assert.equal((await call('/admin/file?k=trade/1/unknown.jpg', { headers: { Cookie: cookie } })).status, 404);
  assert.match(await (await call('/admin/leads', { headers: { Cookie: cookie } })).text(), /\/admin\/file\?k=trade%2F/);

  // fleet proposal: confirmed numbers only
  const pr = async (qs) => (await call(`/admin/proposal/print?${qs}`, { headers: { Cookie: cookie } })).text();
  let doc = await pr('org=Lauderdale+County&s1=R1&q1=2&p1=13500&s2=R2&q2=1&i1=Delivery&ip1=250');
  assert.match(doc, /\$13,500\.00/); assert.match(doc, /\$27,000\.00/); assert.match(doc, /To be confirmed/); assert.match(doc, /Not a complete total/); assert.match(doc, /Subtotal of confirmed lines<\/th><th class="n">\$27,250\.00/);
  assert.ok(!doc.includes('13,999') && !doc.includes('37,399'), 'published price and MSRP are never copied into a proposal');
  doc = await pr('org=Lauderdale+County&s1=R1&q1=2&p1=13500&i1=Delivery&ip1=250');
  assert.match(doc, /<th colspan="3" class="n">Total<\/th><th class="n">\$27,250\.00/); assert.ok(!/Not a complete total/.test(doc));
  doc = await pr('s1=NOPE1&p1=100');
  assert.match(doc, /Not in the current Florence inventory/); assert.match(doc, /Not a complete total/);
  assert.match(await (await call('/admin/proposal?s1=R1', { headers: { Cookie: cookie } })).text(), /Published price: \$13,999 \(reference only\)/);
  assert.ok([302, 303].includes((await call('/admin/proposal/print?s1=R1')).status));
  await use();
});

test('fleet page: request routes to Byron with the organization’s details', async () => {
  assert.match(await html('/fleet'), /Request a Fleet Proposal/);
  let r = await post('/fleet', { ...who, phone: '256-555-0188', f_org: '', f_qty: '0', f_use: '' });
  assert.equal(r.status, 422);
  const before = await count('leads');
  r = await post('/fleet', { ...who, phone: '256-555-0188', email: 'buyer@example.com', f_org: 'Shoals Farm Co-op', f_qty: '4', f_use: 'Fence crews', f_acc: 'Roofs, winches', zip: '35630', f_when: 'quarter' });
  assert.equal(r.status, 200); assert.match(await r.text(), /itemized proposal/);
  assert.equal(await count('leads'), before + 1);
  const l = await lastLead();
  assert.equal(l.intent, 'fleet'); assert.equal(l.message, 'FLEET — Shoals Farm Co-op · 4 units · Use: Fence crews · Accessories: Roofs, winches · Timeline: Within 3 months');
  assert.equal((await q.get('SELECT zip FROM lead_extra WHERE lead_id=?', [l.id])).zip, '35630');
  // honeypot: a bot gets a quiet thank-you and nothing is stored
  r = await post('/fleet', { ...who, company: 'Spam Inc', f_org: 'X', f_qty: '1', f_use: 'x' });
  assert.equal(r.status, 200); assert.equal(await count('leads'), before + 1);
});

test('buyer guides: live units, figures only from the dealer’s listings, unknowns labeled', async () => {
  const index = await html('/guides');
  for (const gd of GUIDES) assert.match(index, new RegExp(`/guides/${gd.slug}"`));
  assert.equal(GUIDES.length, 7);
  let page = await html('/guides/ranger-1000-vs-ranger-xp-1000');
  assert.match(page, /In stock in Florence right now/); assert.match(page, /Stock #R1/); assert.match(page, /Stock #R3/);
  assert.match(page, /Not confirmed here/); assert.match(page, /have not been checked against the manufacturer/);
  const tbl = page.split('class="cmp"')[1].split('</table>')[0];
  assert.match(tbl, /\$13,999/); assert.match(tbl, /1 of 1 with a published price/);
  page = await html('/guides/northstar-premium-vs-ultimate');
  assert.match(page, /None published — ask Byron/, 'a side with only withheld prices shows no number');
  assert.ok(!page.split('class="cmp"')[1].split('</table>')[0].includes('37,399'));
  // no figures are written into the guide text itself
  for (const gd of GUIDES) for (const [, p] of gd.sections) assert.ok(!/\b\d{2,}\s?(hp|lb|lbs|cc|in\.|mph|gal)\b/i.test(p), `${gd.slug}: no hard-coded spec`);
  const otd = async () => (await html('/guides/out-the-door-pricing')).split('<main')[1].split('<footer class="foot"')[0];
  await setSetting('content', { showNoFees: true }); await useDb(ENV.DB);
  assert.match(await otd(), /with no dealer fees/);
  await setSetting('content', { showNoFees: false }); await useDb(ENV.DB);
  assert.ok(!/dealer fees/i.test(await otd()), 'the no-fees line follows the admin switch');
  assert.ok(!/From customers/.test(page), 'no testimonials unless approved ones are saved');
  assert.equal((await call('/guides/nope')).status, 404);
  const map = await html('/sitemap.xml');
  assert.match(map, /\/guides\/what-size-trailer</); assert.match(map, /\/find-my-ride</); assert.ok(!/\/compare|\/saved|\/alerts/.test(map));
});
