// Release 2: direct contact, out-the-door quote requests, lead fields through to Torque, homepage, featured units, visits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeD1 } from './d1-shim.js';
import { config, initConfig } from '../src/config.js';
import { useDb, q, setSetting } from '../src/db.js';
import { runSync } from '../src/sync/engine.js';
import * as inv from '../src/inventory.js';
import * as leads from '../src/leads.js';
import * as sec from '../src/security.js';
import { EXTRA_JS } from '../src/views/extra-assets.js';
import worker from '../src/worker.js';

const fx = (n) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const ENV = { DB: makeD1(), ADMIN_PASSWORD: 'correct horse battery staple', SITE_URL: 'https://www.ridewithbyron.com' };
initConfig(ENV); config.source.challengeBackoffMs = 0;
await useDb(ENV.DB);
const F = config.source.florenceDealershipId;
const tusc = JSON.parse(fx('search-hit-tuscumbia.json'));
const g = (n) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`;
const real = (n) => `https://cdpcdn.dx1app.com/products-private/prod/32547b8e-607e-4727-bb29-832a7148f24c/${F}/00000000-0000-0000-0000-000000000000/m/${g(n)}/6000000001.jpg`;
const hit = (n, stock, make, model, cat, type, price, o = {}) => ({ ...tusc, objectID: g(n), StockNumber: stock, DealershipName: 'Shoals Outdoor Sports - Florence', TagLine: null, Vin: null, Year: 2027, Manufacturer: make, ProductName: model, ProductCategory: cat, ProductType: type, Color: 'Sage Green', Price: price, SalePrice: 0, Msrp: 0, IsUsed: false, Condition: 'New', PhotoUrl: real(n), PhotoLists: [], ShowroomUrl: `https://www.shoalsoutdoorsportsflorence.com/dx1inventory/${g(n)}`, ...o });
// The shape of the live catalog: a run of identical Sportsman 500s that arrived last, and everything else behind them.
const HITS = [
  hit(1, 'R1', 'Polaris', 'Ranger 1000', 'Utility Vehicles', 'Regular Cab', 13999),
  hit(2, 'R2', 'Polaris', 'Ranger Crew XP 1000 NorthStar Ultimate', 'Utility Vehicles', 'Crew Cab', 0, { Msrp: 37399 }),
  hit(3, 'Z1', 'Polaris', 'RZR XP 1000 Sport', 'Utility Vehicles', 'Sport', 21999),
  hit(4, 'B1', 'Bennington', '20 SSX', 'Power Boats Outboard', 'Pontoon Boats', 38390),
  hit(5, 'T1', 'Big Tex', '35SA Utility Trailer', 'Trailers', 'Utility Trailer', 2499),
  hit(6, 'M1', 'Toro', 'TimeCutter 42', 'Lawn Mowers', 'Zero Turn', 3999, { PhotoUrl: 'https://cdpcdn.dx1app.com/products/USA/PO/2027/x.jpg' }),
  ...[7, 8, 9, 10].map((n) => hit(n, `A${n}`, 'Polaris', 'Sportsman 500', 'ATVs', 'ATV: Full-Size Utility', 6799)),
];
const PAGE = fx('florence-instock-boat.html');
const dealer = (hits) => async (u) => (String(u).includes('algolia.net') ? { ok: true, status: 200, json: async () => ({ hits, nbHits: hits.length, nbPages: 1 }) } : { ok: true, status: 200, url: u, text: async () => PAGE });
const sync = async (hits) => { await useDb(ENV.DB); return runSync({ trigger: 'test', fetchImpl: dealer(hits) }); };
const ctx = { waitUntil(p) { ctx.pending.push(p); }, pending: [] };
const call = async (path, init = {}) => worker.fetch(new Request('https://www.ridewithbyron.com' + path, { redirect: 'manual', ...init }), ENV, ctx);
const html = async (path) => (await call(path)).text();
const token = () => sec.sign({ f: 1, t: Date.now() - 5000 }, 3600, 'form');
let ipN = 30;
const post = async (b, { form = false } = {}) => call('/lead', form
  ? { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': `203.0.113.${ipN++}` }, body: new URLSearchParams({ _t: await token(), ...b }) }
  : { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CF-Connecting-IP': `203.0.113.${ipN++}` }, body: JSON.stringify({ _t: await token(), ...b }) });
const content = async (c) => { await setSetting('content', c); await useDb(ENV.DB); };
const hrefs = (h, re) => [...h.matchAll(/<a [^>]*href="([^"]+)"[^>]*>/g)].map((m) => m[1].replace(/&amp;/g, '&')).filter((x) => re.test(x));

test('contact buttons: direct when Byron’s number is saved, honest when it is not', async () => {
  for (let i = 0; i < 4; i++) HITS[6 + i] = { ...HITS[6 + i] };
  assert.equal((await sync(HITS)).status, 'success');
  const u = (await inv.search(inv.parseFilters({ q: 'R1' }))).units.find((x) => x.stock_number === 'R1');

  // no number saved: nothing dials, nothing pretends to
  let page = await html(u.url);
  assert.deepEqual(hrefs(page, /^(tel|sms):/), [], 'no phone number is invented and the store’s main line is never substituted');
  assert.match(page, /Request a Call/); assert.match(page, /Request a Text/);
  assert.ok(!/>Call Byron<|>Text Byron</.test(page), 'a button that opens a form does not say “Call” or “Text Byron”');
  assert.match(page, /class="mbar two-up"/);
  // an unusable number is treated exactly like none
  for (const bad of ['555', '000-000-0000', '1234567890', '(256) 389']) { await content({ byronPhone: bad }); assert.deepEqual(hrefs(await html('/'), /^(tel|sms):/), [], bad); }

  await content({ byronPhone: '256-762-0959' });
  page = await html(u.url);
  assert.ok(hrefs(page, /^tel:/).length >= 2 && hrefs(page, /^tel:/).every((h) => h === 'tel:+12567620959'));
  const sms = hrefs(page, /^sms:/);
  assert.ok(sms.length >= 2 && sms.every((h) => h.startsWith('sms:+12567620959?&body=')));
  assert.equal(decodeURIComponent(sms[0].split('body=')[1]), `Hi Byron, I'm interested in the ${u.title} (Stock #R1). Can you send me the out-the-door price?`, 'the text is pre-filled with the unit, stock number and the ask');
  assert.match(decodeURIComponent(hrefs(await html('/'), /^sms:/)[0]), /send me options and an out-the-door price/);
  assert.ok(!/<span>Request a (Call|Text)<\/span>/.test(page), 'with a number saved, the buttons dial and text');
  assert.match(page, /class="mbar"/);
  assert.ok(!page.includes('389-8150') && !(await html('/contact')).includes('389-8150'), 'the dealership switchboard never appears');

  // the page that already shows the form does not offer buttons that lead back to the same form
  await content({ byronPhone: '' });
  const contact = await html('/contact?intent=quote&unit=' + u.guid);
  const side = contact.slice(contact.indexOf('Faster by phone?'), contact.indexOf('Visit the Florence store'));
  assert.ok(!/data-lead=/.test(side) && !/href="\/contact/.test(side), 'no contact → contact loop');
  assert.match(EXTRA_JS, /main \[data-leadform\]/, 'and with JavaScript, a contact button on a page with the form focuses that form');
  // admin is told
  const login = await call('/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '198.51.100.7' }, body: new URLSearchParams({ password: ENV.ADMIN_PASSWORD }) });
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  assert.match(await (await call('/admin/content', { headers: { Cookie: cookie } })).text(), /No direct phone number is saved/);
  assert.match(await (await call('/admin', { headers: { Cookie: cookie } })).text(), /Your direct phone number isn’t set/);
  const csrf = (await (await call('/admin/content', { headers: { Cookie: cookie } })).text()).match(/name="_csrf" value="([^"]+)"/)[1];
  const save = await call('/admin/content', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie }, body: new URLSearchParams({ _csrf: csrf, byronPhone: '12345', showNoFees: '1' }) });
  assert.match(decodeURIComponent(save.headers.get('Location')), /isn’t a valid 10-digit US number/);
  await useDb(ENV.DB);
  assert.deepEqual(hrefs(await html('/'), /^(tel|sms):/), []);
});

test('out-the-door quote: the right questions, the exact unit, no promise of an automatic price', async () => {
  const u = (await inv.search(inv.parseFilters({ q: 'R1' }))).units.find((x) => x.stock_number === 'R1');
  const page = await html(u.url);
  const cta = page.slice(page.indexOf('<div class="buy-cta">'));
  assert.match(cta, /^<div class="buy-cta"><a class="btn btn-primary wide" href="\/contact\?intent=quote&unit=[0-9a-f-]{36}" data-lead="quote"[^>]*data-stock="R1"><span>Get My Out-the-Door Price<\/span>/, 'primary action on the unit page');
  // the no-JavaScript route keeps the unit and asks the same questions
  const form = await html(`/contact?intent=quote&unit=${u.guid}`);
  assert.match(form, new RegExp(`name="unit" value="${u.guid}"`));
  assert.match(form, /Vehicle: <b data-veh-name>2027 Polaris Ranger 1000<\/b>[\s\S]*Stock #<span data-veh-stock>R1</);
  for (const want of ['First name<input name="name"', 'Mobile phone<input name="phone"', '<label class="f" data-quote >ZIP code<input name="zip"', '<fieldset class="opts" data-quote ><legend>Trade-in?', 'name="trade_in" value="no"', 'name="trade_in" value="yes"', 'name="trade_in" value="unsure"', 'Notes <span', 'name="consent" value="yes" required', '>Get My Out-the-Door Price</button>']) assert.ok(form.includes(want), want);
  assert.match(form, /It’s a request, not an instant or final price/);
  assert.ok(!/instant quote|guaranteed|your price is/i.test(form));
  // required for a quote; not for a plain question
  const need = await post({ name: 'Pat', phone: '256-555-0142', consent: 'yes', intent: 'quote', unit: u.guid });
  assert.equal(need.status, 422);
  assert.deepEqual(Object.keys((await need.json()).errors).sort(), ['trade_in', 'zip']);
  assert.equal((await post({ name: 'Pat', phone: '256-555-0142', consent: 'yes', intent: 'quote', unit: u.guid, zip: 'abc', trade_in: 'no' })).status, 422);
  assert.equal((await post({ name: 'Pat', phone: '256-555-0143', consent: 'yes', intent: 'question' })).status, 200);
  // a failed no-JS submission comes back with the unit, what was typed and the error — nothing lost
  const back = await (await post({ name: 'Pat', phone: '256-555-0142', consent: 'yes', intent: 'quote', unit: u.guid, zip: '3563', trade_in: 'yes', message: 'has a winch?' }, { form: true })).text();
  for (const want of ['Please enter a 5-digit ZIP code.', `name="unit" value="${u.guid}"`, 'value="3563"', 'value="yes" checked', 'has a winch?', 'value="Pat"']) assert.ok(back.includes(want), want);

  const ok = await post({ name: 'Pat', phone: '256-555-0142', consent: 'yes', intent: 'quote', unit: u.guid, zip: '35630-1234', trade_in: 'yes', message: 'Trading a 2019 Sportsman', vehicle: 'A cheaper one', stock: 'FAKE', attribution: JSON.stringify({ gclid: 'abc', utm_campaign: 'rangers' }), page_url: u.url });
  const j = await ok.json();
  assert.deepEqual([ok.status, j.ok, j.title], [200, true, 'Request received']);
  assert.match(j.message, /for the 2027 Polaris Ranger 1000 \(Stock #R1\)\. He’ll work up your out-the-door price for ZIP 35630 and send it to you.*No price is final until Byron confirms it/);
  assert.ok(!/\$\d/.test(j.message), 'no figure is promised');
  await Promise.all(ctx.pending);
  const l = await leads.getLead((await q.get('SELECT MAX(id) id FROM leads')).id);
  assert.deepEqual([l.vehicle, l.stock_number, l.unit_guid, l.vehicle_url, l.zip, l.trade_in, l.unit_status, l.source], ['2027 Polaris Ranger 1000', 'R1', u.guid, 'https://www.ridewithbyron.com' + u.url, '35630', 'yes', 'listed', 'Google Ads'], 'unit taken from the server’s record for that id, never from text the browser sent');
});

test('a unit that sells while the buyer is typing: the request still reaches Byron, marked honestly', async () => {
  const u = (await inv.search(inv.parseFilters({ q: 'Z1' }))).units[0];
  await sync(HITS.filter((h) => h.StockNumber !== 'Z1'));
  const r = await post({ name: 'Sam', phone: '256-555-0150', consent: 'yes', intent: 'quote', unit: u.guid, zip: '35633', trade_in: 'no' });
  const j = await r.json();
  assert.equal(r.status, 200);
  assert.match(j.message, /^Heads up: the 2027 Polaris RZR XP 1000 Sport \(Stock #Z1\) was just sold or is no longer listed\. Byron has your request and will send you the closest matches/);
  const l = await leads.getLead((await q.get('SELECT MAX(id) id FROM leads')).id);
  assert.deepEqual([l.vehicle, l.stock_number, l.unit_status, l.vehicle_url], ['2027 Polaris RZR XP 1000 Sport', 'Z1', 'no longer listed', null]);
  const noJs = await (await post({ name: 'Sam', phone: '256-555-0151', consent: 'yes', intent: 'question', unit: u.guid }, { form: true })).text();
  assert.match(noJs, /was just sold or is no longer listed/);
  assert.equal((await post({ name: 'Sam', phone: '256-555-0152', consent: 'yes', intent: 'question', unit: 'not-a-real-id' })).status, 200, 'a made-up id is simply a general enquiry');
  await sync(HITS);
});

test('visit requests: Central-time days from the published hours, the unit kept, never shown as confirmed', async () => {
  const hours = config.dealership.hours;
  // Saturday 12 Dec 2026, 3:30 PM Central — today is too late, Sunday and Monday are closed
  const days = leads.visitDays(hours, 8, new Date('2026-12-12T21:30:00Z'));
  assert.deepEqual(days.slice(0, 5).map((d) => d.value), ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']);
  assert.deepEqual([days[0].label, days[4].hours], ['Tuesday, Dec 15', '8:30 AM – 3:00 PM']);
  // 11:30 PM Central on a Friday is still Friday there, although it is already Saturday in UTC
  assert.equal(leads.visitDays(hours, 1, new Date('2026-12-12T05:30:00Z'))[0].value, '2026-12-12', 'days are counted in America/Chicago, not UTC');
  assert.equal(leads.visitDays(hours, 1, new Date('2026-12-11T15:00:00Z'))[0].label, 'Today, Friday, Dec 11');
  const u = (await inv.search(inv.parseFilters({ q: 'B1' }))).units[0];
  const form = await html(`/contact?intent=visit&unit=${u.guid}`);
  assert.match(form, /<select name="visit_day"><option value="">Pick a day<\/option><option value="\d{4}-\d\d-\d\d">/);
  assert.match(form, /This is a request — your visit is set once Byron confirms it with you/);
  assert.match(form, />Request This Visit<\/button>/);
  const day = form.match(/<select name="visit_day">.*?<option value="(\d{4}-\d\d-\d\d)"/)[1];
  const page = await (await post({ name: 'Lee', phone: '256-555-0160', consent: 'yes', intent: 'visit', unit: u.guid, visit_day: day, visit_window: 'morning', preferred_time: 'call first' }, { form: true })).text();
  assert.match(page, /<h3>Visit requested<\/h3><p>Byron has your request \([A-Z][a-z]{2}, [A-Z][a-z]{2} \d+, morning \(Central\)\) to see the 2027 Bennington 20 SSX \(Stock #B1\)\. He’ll confirm the day and time with you by text or call — your visit isn’t set until he does\./);
  assert.ok(!/appointment (is )?confirmed|you(’|')re booked|see you (on|at)/i.test(page), 'a form alone never confirms an appointment');
  await Promise.all(ctx.pending);
  const l = await leads.getLead((await q.get('SELECT MAX(id) id FROM leads')).id);
  assert.deepEqual([l.visit_day, l.visit_window, l.stock_number], [day, 'morning', 'B1']);
  assert.match(l.preferred_time, /morning \(Central\) — requested · call first$/);
  const p = leads.torquePayload(l);
  assert.deepEqual(p.inquiry.visit, { requested_day: day, requested_window: 'morning', time_zone: 'America/Chicago', confirmed: false });
});

test('lead delivery: every field reaches a mock Torque receiver, signed, retried, and readable by an older receiver', async () => {
  const realFetch = globalThis.fetch;
  const got = [];
  initConfig({ ...ENV, TORQUE_WEBHOOK_URL: 'https://torque.example/leads/intake', TORQUE_SIGNING_SECRET: 'test-signing-secret' });
  const hmac = async (secret, data) => { const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data)))].map((b) => b.toString(16).padStart(2, '0')).join(''); };
  try {
    let fail = true;
    // the mock receiver: verifies the signature the way Torque does, then acknowledges with a JSON receipt
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://torque.example/leads/intake', 'leads go to Torque only — never to the dealership’s forms');
      if (fail) return new Response('upstream down', { status: 502 });
      const h = init.headers;
      assert.equal(h['X-RWB-Signature'], 'sha256=' + await hmac('test-signing-secret', `${h['X-RWB-Timestamp']}.${init.body}`));
      got.push({ key: h['Idempotency-Key'], body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true, id: 'webLeads/' + got.length }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    await leads.runOutbox();
    assert.equal(got.length, 0);
    assert.ok((await q.all("SELECT crm_status s, crm_attempts a FROM leads")).every((r) => r.s === 'pending' && r.a === 1), 'kept for retry after a failed delivery');
    fail = false;
    await q.run('UPDATE leads SET crm_next_attempt=NULL');
    await leads.runOutbox();
    await leads.runOutbox();
    const n = (await q.get('SELECT COUNT(*) n FROM leads')).n;
    assert.equal(got.length, n, 'each lead delivered once');
    assert.equal(new Set(got.map((x) => x.key)).size, n);
    assert.ok((await q.all('SELECT crm_status s FROM leads')).every((r) => r.s === 'delivered'));

    const quote = got.map((x) => x.body).find((b) => b.inquiry.type === 'quote' && b.vehicle && b.vehicle.stock_number === 'R1');
    assert.deepEqual([quote.event, quote.contact.phone, quote.inquiry.label, quote.inquiry.zip, quote.inquiry.trade_in, quote.inquiry.customer_message], ['lead.created', '+12565550142', 'Get My Out-the-Door Price', '35630', 'yes', 'Trading a 2019 Sportsman']);
    assert.equal(quote.inquiry.message, 'Trading a 2019 Sportsman\nZIP 35630 · Has a trade-in', 'a receiver that only shows the message still sees ZIP and trade-in');
    assert.deepEqual([quote.vehicle.description, quote.vehicle.status, quote.vehicle.location, quote.vehicle.url.includes('/inventory/2027-polaris-ranger-1000-r1')], ['2027 Polaris Ranger 1000', 'listed', 'Shoals Outdoor Sports - Florence', true]);
    assert.deepEqual([quote.attribution.source, quote.attribution.gclid, quote.attribution.utm_campaign, quote.assignment.assigned_to, typeof quote.consent.text], ['Google Ads', 'abc', 'rangers', 'Byron Green', 'string']);
    // everything the receiver relied on before this release is still there, unchanged in name and shape
    for (const k of ['event', 'idempotency_key', 'occurred_at', 'contact', 'inquiry', 'vehicle', 'attribution', 'assignment', 'follow_up_task', 'consent', 'origin']) assert.ok(k in quote, k);
    const sold = got.map((x) => x.body).find((b) => b.vehicle && b.vehicle.stock_number === 'Z1' && b.inquiry.type === 'quote');
    assert.deepEqual([sold.vehicle.status, sold.vehicle.url], ['no longer listed', null]);
    assert.match(sold.inquiry.message, /Unit was no longer listed when this was sent/);
  } finally { globalThis.fetch = realFetch; initConfig(ENV); config.source.challengeBackoffMs = 0; }

  // admin list and export carry the same fields
  const login = await call('/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '198.51.100.8' }, body: new URLSearchParams({ password: ENV.ADMIN_PASSWORD }) });
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  const admin = await (await call('/admin/leads', { headers: { Cookie: cookie } })).text();
  assert.match(admin, /ZIP 35630 · Has a trade-in/); assert.match(admin, /no longer listed/); assert.match(admin, /Visit requests/);
  const csv = await (await call('/admin/leads.csv', { headers: { Cookie: cookie } })).text();
  assert.match(csv.split('\n')[0], /vehicle,stock_number,vehicle_url,unit_status,zip,trade_in/);
  assert.ok(csv.split('\n').some((r) => /R1/.test(r) && /35630/.test(r) && /\byes\b/.test(r) && /listed/.test(r)));
  // analytics events hold no personal information
  await call('/api/event', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.99', 'User-Agent': 'Mozilla/5.0' }, body: JSON.stringify({ type: 'lead_open', path: '/contact', name: 'Pat', phone: '256-555-0142', zip: '35630' }) });
  await Promise.all(ctx.pending);
  const ev = JSON.stringify(await q.all('SELECT * FROM events'));
  assert.ok(!/Pat|5550142|35630/.test(ev));
  assert.ok(!/form\.(name|phone|zip|email)\.value[^;]*beacon|gtag\([^)]*phone/.test(EXTRA_JS), 'the client script sends only the lead type to measurement tags');
});

test('homepage: Byron’s photo, the fee line only while the switch is on, two clear actions', async () => {
  await content({ byronPhone: '256-762-0959', showNoFees: true });
  let home = await html('/');
  const hero = home.slice(home.indexOf('<section class="hero'), home.indexOf('</section>', home.indexOf('<section class="hero')));
  assert.match(hero, /<img class="hero-byron" src="\/img\/byron\.jpg" alt="Byron Green/);
  assert.match(hero, /<h1>Upfront pricing\. <em>No dealer fees\.<\/em><\/h1>\s*<p>I’m Byron Green at Shoals Outdoor Sports in Florence\. Tell me what you need, and I’ll send you options and an out-the-door price\.<\/p>/);
  assert.deepEqual([...hero.slice(hero.indexOf('hero-btns')).matchAll(/<a [^>]*>(?:<svg.*?<\/svg>)?(?:<span>)?([^<]+)/g)].map((m) => m[1]).slice(0, 2), ['Shop Inventory', 'Text Byron']);
  assert.equal((await call('/img/byron.jpg')).status, 200);
  assert.ok(!/doc fee|prep fee|set-?up fee|freight/i.test(home), 'only “no dealer fees” is ever claimed');

  await content({ byronPhone: '', showNoFees: false, heroImage: 'https://example.com/lot.jpg' });
  home = await html('/');
  assert.ok(!/no dealer fees/i.test(home), 'the claim follows the switch everywhere on the page');
  assert.match(home, /<h1>Your next <em>adventure<\/em> starts here\.<\/h1>/);
  assert.match(home, /<img class="hero-photo" src="https:\/\/example\.com\/lot\.jpg"/); assert.ok(!home.includes('class="hero-byron"'), 'the admin’s own photo wins');
  assert.match(home.slice(home.indexOf('hero-btns'), home.indexOf('hero-meta')), /Shop Inventory[\s\S]*Request a Text/);
  await content({});
});

test('featured units: manual picks first, then a spread of categories, models and prices — not four of the same machine', async () => {
  // the Sportsman 500s arrived last, exactly as on the live site
  await q.run("UPDATE units SET first_active='2026-12-01T00:00:00.000Z'");
  await q.run("UPDATE units SET first_active='2026-12-12T00:00:00.000Z' WHERE model='Sportsman 500'");
  let f = await inv.featured(8);
  const models = f.map((u) => u.model);
  assert.equal(new Set(models).size, models.length, 'no model appears twice');
  assert.equal(models.filter((m) => m === 'Sportsman 500').length, 1);
  assert.ok(new Set(f.map((u) => u.vtype)).size >= 5, 'several categories');
  assert.deepEqual(f.slice(0, 5).map((u) => [(u.images[0] || '').includes('products-private'), u.price != null]), Array(5).fill([true, true]), 'real photos and published prices lead');
  assert.ok(f.findIndex((u) => u.stock_number === 'R2') > 4 && f.findIndex((u) => u.stock_number === 'M1') > 4, 'no-price and stock-photo units come after');
  // Byron's picks are honoured, in front, and never duplicated
  const pick = f.find((u) => u.stock_number === 'M1');
  await q.run("INSERT INTO overrides(guid,featured,updated_at) VALUES(?,1,?)", [pick.guid, new Date().toISOString()]);
  f = await inv.featured(8);
  assert.equal(f[0].stock_number, 'M1'); assert.equal(f.filter((u) => u.stock_number === 'M1').length, 1);
  const home = await html('/');
  assert.ok(!/\b1 seats\b/.test(home + await html('/inventory')), '“1 seats” is gone');
});
