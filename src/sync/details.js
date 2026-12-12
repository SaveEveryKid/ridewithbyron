// Unit details (specifications, description, price presentation) from the dealership's unit pages.
//
// The inventory search says what is in stock, where, and for how much — but not the specs.
// Those are on each unit's own page. A page is only ever used for the unit it was published
// for: it is fetched by that unit's id, and stored only after the page itself names the same
// unit id / stock number (and VIN when both sides have one) and the Florence store. Nothing
// read here is ever shown on a different machine, even one of the same year/make/model.
//
// A few pages per scheduled run, one at a time with a pause between; a challenge from the
// site ends the job for several hours. Units stay searchable while their page is pending.
import { config } from '../config.js';
import { q, now, getSetting, setSetting, logError } from '../db.js';
import { pageEvidence } from '../evidence.js';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', reg: '®', trade: '™', deg: '°', frac12: '½', frac14: '¼', frac34: '¾', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', times: '×', bull: '•' };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z0-9]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : ''; }
  return ENT[e.toLowerCase()] ?? m;
});
const text = (html) => decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const between = (html, start, ends) => {
  const i = html.indexOf(start);
  if (i < 0) return '';
  let j = html.length;
  for (const e of ends) { const k = html.indexOf(e, i + start.length); if (k > -1 && k < j) j = k; }
  return html.slice(i, j);
};

// Rows that identify one machine. They are shown from the unit's own record, never from a spec table.
// A model's list of available colors is dropped as well: beside one machine it reads as that machine's color.
const IDENTITY_ROW = /^(manufacturer|make|model year|year|model|model name|model code|stock number|stock #|stock|colou?r|(additional|available|other) colou?rs?|colou?r options?|colou?rs|vin|hin|condition|location|category|model type)$/i;
const GUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const dollars = (s) => { const m = /\$\s*([\d,]+(?:\.\d+)?)/.exec(s || ''); const n = m ? Math.round(Number(m[1].replace(/,/g, ''))) : NaN; return Number.isFinite(n) && n > 0 ? n : null; };

/** How many people a seating row says the machine holds; null when it does not say. */
export function seatCount(v) {
  if (!v) return null;
  const m = /(?:person|passenger|seating|rider) capacity\s*[-:]?\s*(\d{1,2})\b/i.exec(v) || /\b(\d{1,2})[\s-]*(?:person|passenger|people|rider|seat)s?\b/i.exec(v) || /^\s*(\d{1,2})\s*$/.exec(v);
  const n = m ? parseInt(m[1], 10) : NaN;
  return n >= 1 && n <= 30 ? n : null;
}

/**
 * Unit page HTML -> { page, identity, price, dealerNote, specs, features, options, headline, description, keySpecs }.
 * `page` is what the page says about which machine it is. Nothing is invented.
 */
export function parseDetails(html) {
  // --- specifications: groups of name/value rows
  const specs = [];
  const specHtml = between(html, 'id="specifications"', ['id="options"', 'id="modelphotos"', 'id="slideshow-dialog"']);
  for (const part of specHtml.split(/<h3[^>]*class="[^"]*group-title[^"]*"[^>]*>/).slice(1)) {
    const group = text(part.slice(0, part.indexOf('</h3>')));
    const rows = [];
    for (const m of part.matchAll(/<span class="spec-title">([\s\S]*?)<\/span>[\s\S]*?<span class="spec-info[^"]*">([\s\S]*?)<\/span>\s*<\/div>/g)) {
      const k = text(m[1]);
      // A value made of several paragraphs keeps them apart.
      const v = /<p[\s>]/i.test(m[2]) ? m[2].split(/<\/p>/i).map(text).filter(Boolean).join(' · ') : text(m[2]);
      if (k && v && k.length < 80 && !IDENTITY_ROW.test(k)) rows.push([k, v.slice(0, 600)]);
    }
    if (group && rows.length) specs.push({ group, rows });
  }
  // --- features: titled bullet lists
  const features = [];
  const featHtml = between(html, 'id="features"', ['id="specifications"', 'id="options"', 'id="modelphotos"']);
  const lis = (h) => [...h.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]).slice(0, 700)).filter(Boolean);
  const featParts = featHtml.split(/<h3[^>]*class="[^"]*feature-title[^"]*"[^>]*>/);
  for (const part of featParts.slice(1)) {
    const items = lis(part);
    if (items.length) features.push({ group: text(part.slice(0, part.indexOf('</h3>'))) || 'Features', items });
  }
  if (!features.length) { const items = lis(featHtml); if (items.length) features.push({ group: 'Features', items }); }
  // --- options / accessories
  const options = lis(between(html, 'id="options"', ['id="modelphotos"', 'id="slideshow-dialog"'])).slice(0, 60);
  // --- description
  const descBlock = between(html, 'class="model-description', ['class="details-specs', 'id="specs-container"']);
  const dm = descBlock.match(/class="description"[^>]*>([\s\S]*?)<\/div>/);
  const description = dm ? dm[1].split(/<br\s*\/?>|<\/p>|\n/i).map(text).filter(Boolean).join('\n').slice(0, 4000) || null : null;
  const hm = descBlock.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/);
  const headline = hm ? text(hm[1]).slice(0, 200) || null : null;

  const flat = specs.flatMap((g) => g.rows);
  const find = (re) => { const r = flat.find(([k]) => re.test(k)); return r ? r[1] : null; };
  const seating = find(/^(seating capacity|person capacity|passenger capacity|maximum capacity|seating)$/i) || find(/person capacity|seating capacity/i);

  // --- which machine this page is: the record the page embeds for its own forms, then the summary rows
  let item = {};
  const im = html.match(/<script[^>]*data-rollick-context[^>]*>([\s\S]*?)<\/script>/);
  if (im) { try { item = JSON.parse(im[1]).item || {}; } catch { item = {}; } }
  const idRows = {};
  const idHtml = between(html, 'class="details-specs', ['id="specs-container"', 'id="specifications"', 'id="features"']);
  for (const m of idHtml.matchAll(/<span class="spec-title">([\s\S]*?)<\/span>[\s\S]*?<span class="spec-info[^"]*">([\s\S]*?)<\/span>/g)) { const k = text(m[1]).toLowerCase(); if (k && !(k in idRows)) idRows[k] = text(m[2]) || null; }
  const lc = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const page = {
    guid: GUID_RE.test(item.DealerInventoryId || '') ? item.DealerInventoryId.toLowerCase() : null,
    dealershipId: GUID_RE.test(item.DealershipId || '') ? item.DealershipId.toLowerCase() : null,
    stock: lc(item.StockNumber) || idRows['stock number'] || null,
    vin: lc(item.Vin) || idRows.vin || idRows.hin || null,
    sold: item.HasDateSold === true,
    hasUnit: !!(im && item.DealerInventoryId) || 'stock number' in idRows,
  };
  const identity = { condition: idRows.condition || null, modelType: idRows['model type'] || null, modelCode: idRows['model code'] || null, color: idRows.color || null };

  // --- price as the dealer presents it: offer, retail/MSRP reference, or withheld ("Get Price")
  const priceHtml = between(html, 'class="model-price', ['class="model-photos', 'id="slideshow-frame"', 'class="model-description']);
  const hidden = /class="price get-price/.test(priceHtml) || item.IsHidePrice === true || item.IsSendPriceOnRequest === true;
  const am = priceHtml.match(/<h3 class="price">([\s\S]*?)<\/h3>/);
  const rm = priceHtml.match(/<div class="msrp">([\s\S]*?)<\/div>/);
  const fm = priceHtml.match(/class="showroom-flag">([\s\S]*?)</);
  const pm = priceHtml.match(/class="estimated-monthly-payment">([\s\S]*?)</);
  const pd = priceHtml.match(/class="monthly-payment-desc">([\s\S]*?)</);
  const xm = priceHtml.match(/class="price-extras[^"]*"[^>]*>([\s\S]*?)<\/div>/);
  const price = {
    hidden,
    amount: hidden ? null : (am ? dollars(text(am[1])) : null),
    reference: hidden || !rm ? null : dollars(text(rm[1])),
    referenceLabel: hidden || !rm ? null : (/msrp/i.test(text(rm[1])) ? 'MSRP' : 'Retail price'),
    flag: fm ? text(fm[1]).slice(0, 40) || null : null,
    payment: !hidden && pm ? [text(pm[1]), pd ? text(pd[1]) : ''].filter(Boolean).join(', ').slice(0, 120) : null,
    note: xm ? text(xm[1]).slice(0, 300) || null : null,
  };
  // The dealer's own line about this unit (e.g. "OPTIONAL ACCESSORIES IN PICTURE NOT INCLUDED IN PRICE").
  const tm = descBlock.match(/class="tagline"[^>]*>([\s\S]*?)<\/div>/);
  const dealerNote = tm ? text(tm[1]).slice(0, 300) || null : null;
  return {
    page, identity, price, dealerNote,
    specs, features, options, headline, description,
    keySpecs: {
      engine: find(/^engine type$/i) || find(/^engine$/i), displacement: find(/displacement/i), horsepower: find(/horsepower|^hp$/i),
      seating, seats: seatCount(seating),
      groundClearance: find(/ground clearance/i), towing: find(/tow(ing)? (capacity|rating)|hitch towing/i), payload: find(/payload/i),
      bedCapacity: find(/(box|bed) capacity/i), length: find(/^length$/i), width: find(/^width$/i), height: find(/^height$/i),
      weight: find(/^weight$|dry weight/i), drive: find(/drive (system|type)|driveline/i), fuelCapacity: find(/fuel capacity/i),
    },
  };
}

/** Bump when the parser or the evidence rules change: older rows stop being read and are re-read over time. */
export const DETAILS_VERSION = 2;

const norm = (v) => String(v || '').replace(/[^a-z0-9]/gi, '').toUpperCase();

/**
 * Does this page belong to this exact machine? Returns a list of problems (empty = verified).
 * The page must name the unit id (in its embedded record or its final address) and the same
 * stock number; a VIN/HIN is compared whenever both sides publish one; the store must be Florence.
 */
export function verifyPage(unit, parsed, finalUrl) {
  const problems = [];
  const g = String(unit.guid).toLowerCase();
  const pg = parsed.page;
  if (!pg.hasUnit) return ['The address no longer shows a unit page (sold, moved or withdrawn)'];
  if (pg.guid && pg.guid !== g) problems.push(`Page belongs to unit ${pg.guid}`);
  else if (!pg.guid && !String(finalUrl || '').toLowerCase().includes(g)) problems.push('Page does not name this unit id');
  if (!pg.stock) problems.push('Page shows no stock number');
  else if (norm(pg.stock) !== norm(unit.stock_number)) problems.push(`Page stock number ${pg.stock} ≠ inventory stock number ${unit.stock_number || '(none)'}`);
  if (pg.vin && unit.vin && norm(pg.vin) !== norm(unit.vin)) problems.push(`Page VIN/HIN ${pg.vin} ≠ inventory VIN/HIN ${unit.vin}`);
  if (pg.dealershipId && pg.dealershipId !== config.source.florenceDealershipId) problems.push(`Page names another store (${pg.dealershipId})`);
  if (pg.sold) problems.push('Page marks the unit as sold');
  return problems;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SAVE = `INSERT INTO unit_details(guid,v,status,attempts,fetched_at,unit_hash,page_stock,page_vin,problem,seats,price_hidden,source_url,summary,data)
  VALUES(@guid,@v,@status,@attempts,@fetched_at,@unit_hash,@page_stock,@page_vin,@problem,@seats,@price_hidden,@source_url,@summary,@data)
  ON CONFLICT(guid) DO UPDATE SET v=excluded.v,status=excluded.status,attempts=excluded.attempts,fetched_at=excluded.fetched_at,unit_hash=excluded.unit_hash,page_stock=excluded.page_stock,page_vin=excluded.page_vin,problem=excluded.problem,seats=excluded.seats,price_hidden=excluded.price_hidden,source_url=excluded.source_url,summary=excluded.summary,data=excluded.data`;

/**
 * Read the pages of a few units whose details are missing, out of date, or due for a retry.
 * Order: never read (or read by an older version) → the unit's record changed since the read
 * (price, photos, stock…) → failed/conflicting reads whose wait is over (2 h, 12 h, then 3 days)
 * → routine re-read after two weeks.
 * @param {{max?:number, fetchImpl?:Function, pauseMs?:number}} opts
 */
export async function runDetails(opts = {}) {
  const max = opts.max ?? config.source.detailsPerRun;
  const fetchImpl = opts.fetchImpl || fetch;
  if (getSetting('sync_paused', false)) return { status: 'skipped', message: 'Synchronization is suspended' };
  const blocked = getSetting('details_blocked_until', null);
  if (blocked && new Date(blocked) > new Date()) return { status: 'skipped', message: `Paused until ${blocked}` };
  const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  const todo = await q.all(`SELECT u.guid, u.source_url, u.stock_number, u.vin, u.content_hash, u.title, u.model, u.model_type, u.vtype, u.make, COALESCE(d.attempts,0) attempts
    FROM units u LEFT JOIN unit_details d ON d.guid=u.guid
    WHERE u.status='active' AND (d.guid IS NULL OR d.v < @v
      OR (d.status='ok' AND (d.unit_hash IS NOT u.content_hash OR d.fetched_at < @old))
      OR (d.status<>'ok' AND (d.unit_hash IS NOT u.content_hash OR d.fetched_at < CASE WHEN d.attempts<=1 THEN @r1 WHEN d.attempts=2 THEN @r2 ELSE @r3 END)))
    ORDER BY CASE WHEN d.guid IS NULL OR d.v < @v THEN 0 WHEN d.unit_hash IS NOT u.content_hash THEN 1 WHEN d.status<>'ok' THEN 2 ELSE 3 END, u.first_active DESC, u.guid
    LIMIT ${Number(max) || 1}`, { v: DETAILS_VERSION, old: ago(14 * 24), r1: ago(2), r2: ago(12), r3: ago(72) });
  let done = 0, conflicts = 0, failed = 0;
  for (const [i, t] of todo.entries()) {
    if (i) await sleep(opts.pauseMs ?? 6000);
    const rowBase = { guid: t.guid, v: DETAILS_VERSION, fetched_at: now(), unit_hash: t.content_hash, source_url: t.source_url, page_stock: null, page_vin: null, problem: null, seats: null, price_hidden: 0, summary: null, data: null };
    try {
      // Only the dealership's own sites are ever fetched, and only the page published for this unit id.
      const url = new URL(t.source_url);
      if (!/(^|\.)shoalsoutdoorsports(florence)?\.com$/.test(url.hostname)) throw new Error(`Unexpected host ${url.hostname}`);
      if (!url.href.toLowerCase().includes(t.guid)) throw new Error('Unit address does not carry the unit id');
      const res = await fetchImpl(url.href, { headers: { 'User-Agent': config.source.userAgent, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
      const body = await res.text();
      if (/Azure WAF|JS Challenge/i.test(body.slice(0, 4000)) || ((res.status === 403 || res.status === 429) && !/specs-container/.test(body))) {
        const until = new Date(Date.now() + 6 * 3600e3).toISOString();
        await setSetting('details_blocked_until', until);
        return { status: 'blocked', message: `The dealership site asked us to stop; details paused until ${until}`, done, conflicts, failed };
      }
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      const d = parseDetails(body);
      const problems = verifyPage(t, d, res.url || url.href);
      if (problems.length) {
        // Not provably this machine's page: keep nothing from it, show nothing from it, tell the admin.
        conflicts++;
        await q.run(SAVE, { ...rowBase, status: 'conflict', attempts: t.attempts + 1, page_stock: d.page.stock, page_vin: d.page.vin, problem: problems.join('; ').slice(0, 500) });
        continue;
      }
      const ev = pageEvidence(d);
      const summary = { seats: d.keySpecs.seats, keySpecs: d.keySpecs, evidence: ev, price: d.price, dealerNote: d.dealerNote, modelCode: d.identity.modelCode };
      const data = { specs: d.specs, features: d.features, options: d.options, headline: d.headline, description: d.description };
      await q.run(SAVE, { ...rowBase, status: 'ok', attempts: 0, page_stock: d.page.stock, page_vin: d.page.vin, seats: d.keySpecs.seats, price_hidden: d.price.hidden ? 1 : 0, summary: JSON.stringify(summary), data: JSON.stringify(data) });
      done++;
    } catch (e) {
      failed++;
      await q.run(SAVE, { ...rowBase, status: 'error', attempts: t.attempts + 1, problem: String(e && e.message || e).slice(0, 300) });
      await logError('details', e, t.source_url);
    }
  }
  return { status: 'ok', done, conflicts, failed, tried: todo.length };
}

/** Ask for one unit's page to be read again on the next run (admin action). Nothing is deleted. */
export const requestRefresh = (guid) => q.run('UPDATE unit_details SET v=0 WHERE guid=?', [guid]);

/** For the dashboard: how many in-stock units have verified details of their own. */
export async function detailsProgress() {
  const r = await q.get(`SELECT COUNT(*) units,
      SUM(CASE WHEN d.v=@v AND d.status='ok' THEN 1 ELSE 0 END) have,
      SUM(CASE WHEN d.v=@v AND d.status='conflict' THEN 1 ELSE 0 END) conflicts,
      SUM(CASE WHEN d.v=@v AND d.status='error' THEN 1 ELSE 0 END) errors
    FROM units u LEFT JOIN unit_details d ON d.guid=u.guid WHERE u.status='active'`, { v: DETAILS_VERSION });
  const n = (x) => (r && r[x]) || 0;
  return { units: n('units'), have: n('have'), conflicts: n('conflicts'), errors: n('errors'), pending: n('units') - n('have') - n('conflicts') - n('errors'), blockedUntil: getSetting('details_blocked_until', null) };
}
