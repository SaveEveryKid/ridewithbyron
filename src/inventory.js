// Read-side of the catalog. The single definition of "publicly visible" lives here.
import { config } from './config.js';
import { q } from './db.js';
import { slugify } from './sync/taxonomy.js';
import { DETAILS_VERSION } from './sync/details.js';
import { unitEvidence, LABELS } from './evidence.js';

// Public = verified Florence + in stock on last check + verified recently + not hidden by admin.
const PUBLIC_WHERE = `u.status='active' AND u.last_verified >= @hideCutoff AND COALESCE(o.hidden,0)=0`;
const base = () => ({ hideCutoff: new Date(Date.now() - config.source.hideAfterHours * 3600e3).toISOString() });
// A unit's details come only from its own row in unit_details: its own dealer page, verified against its
// unit id, stock number and VIN, read by the current parser. There is no join by year/make/model — the
// legacy model_details table (which shared one unit's page with its siblings) is never read.
const JOINS = `FROM units u LEFT JOIN overrides o ON o.guid=u.guid LEFT JOIN unit_details d ON d.guid=u.guid AND d.v=${DETAILS_VERSION} AND d.status='ok'`;
const SEATS = 'COALESCE(u.seats, d.seats)';
// The dealer's page for this exact record says "Get Price": no offer is shown, whatever else we hold.
const PRICE = `CASE WHEN d.price_hidden=1 AND d.unit_hash IS u.content_hash THEN NULL ELSE u.price END`;
const COLS = `u.*, ${PRICE} price_eff, ${SEATS} seats_eff, COALESCE(o.featured,0) featured, o.badge, o.note, d.summary dsummary, d.unit_hash dhash`;
const SELECT = `SELECT ${COLS} ${JOINS}`;
const parse = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

function hydrate(row) {
  if (!row) return null;
  const data = parse(row.data, {});
  const details = parse(row.dsummary, null);          // this unit's own verified page (summary), or null
  // Nothing unit-specific is ever taken from another record: specs, features and options start empty
  // and are filled only by loadDetails() from this unit's own page.
  data.specs = []; data.features = []; data.options = [];
  data.keySpecs = { ...((details && details.keySpecs) || {}), ...Object.fromEntries(Object.entries(data.keySpecs || {}).filter(([, v]) => v != null)) };
  if (!data.dealerNote && details && details.dealerNote) data.dealerNote = details.dealerNote;
  const price = row.price_eff ?? null;
  const pageCurrent = !!details && row.dhash === row.content_hash;   // the page was read for the record as it stands now
  const pp = (pageCurrent && details.price) || {};
  // Reference figures, kept apart from the offer: the dealer's "retail price" beside a published price,
  // or the manufacturer's MSRP when the dealer withholds the price. Neither is ever shown as the offer.
  const retail = price != null && row.msrp && row.msrp > price ? row.msrp : null;
  const listMsrp = price == null ? (data.listMsrp ?? (row.price == null ? row.msrp : null) ?? null) : null;
  const u = {
    ...row, data, details, price, retail, listMsrp, msrp: retail,
    seats: row.seats_eff ?? null,
    on_sale: price != null && (row.on_sale || (pp.amount === price && /sale/i.test(pp.flag || ''))) ? 1 : 0,
    payment: price != null && pp.amount === price ? pp.payment || null : null,
    dsummary: undefined, price_eff: undefined, seats_eff: undefined, dhash: undefined,
  };
  const ev = unitEvidence(u);
  const staleCutoff = Date.now() - config.source.staleAfterMinutes * 60000;
  const images = data.images || [];
  return {
    ...u, features: ev.features.map((f) => f.label), evidence: ev,
    images,
    thumb: images[0] ? images[0].replace(/(\.\w+)$/, '_480px$1') : null,
    stale: !row.last_verified || new Date(row.last_verified).getTime() < staleCutoff,
    url: `/inventory/${row.slug}`,
    isNewArrival: row.first_active && Date.now() - new Date(row.first_active).getTime() < 14 * 86400e3,
  };
}

/** Add the full spec tables / description from the unit's own page (unit pages only — lists don't need them). */
async function loadDetails(u) {
  if (!u) return u;
  const r = await q.get('SELECT v,status,problem,fetched_at,data FROM unit_details WHERE guid=?', [u.guid]);
  u.detailState = !r || r.v !== DETAILS_VERSION ? 'pending' : r.status;   // ok | conflict | error | pending
  if (r && r.v === DETAILS_VERSION && r.status === 'ok') {
    const d = parse(r.data, {});
    u.data.specs = d.specs || []; u.data.features = d.features || []; u.data.options = d.options || [];
    u.data.headline = d.headline || null;
    if (!u.data.description) u.data.description = d.description || null;
    u.detailsAt = r.fetched_at;
  }
  return u;
}

const SORTS = {
  featured: 'featured DESC, u.first_active DESC, u.year DESC',
  newest: 'u.first_active DESC, u.year DESC',
  'price-asc': `CASE WHEN (${PRICE}) IS NULL THEN 1 ELSE 0 END, ${PRICE} ASC`,
  'price-desc': `CASE WHEN (${PRICE}) IS NULL THEN 1 ELSE 0 END, ${PRICE} DESC`,
  'year-desc': 'u.year DESC, u.title ASC',
  'year-asc': 'u.year ASC, u.title ASC',
};

/** Normalize untrusted query-string filters. */
function parseFilters(q = {}) {
  const str = (v, max = 60) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const int = (v) => { const n = parseInt(str(v, 9).replace(/[^\d]/g, ''), 10); return Number.isFinite(n) ? n : null; };
  return {
    q: str(q.q, 80), make: str(q.make), family: str(q.family), model: str(q.model, 80), type: str(q.type),
    condition: ['New', 'Used'].includes(str(q.condition)) ? str(q.condition) : '',
    year: int(q.year), minPrice: int(q.minPrice), maxPrice: int(q.maxPrice), seats: int(q.seats),
    feature: str(q.feature), sale: q.sale === '1',
    sort: SORTS[str(q.sort)] ? str(q.sort) : 'featured',
    page: Math.max(1, int(q.page) || 1),
  };
}

// Equipment labels: one rule set (evidence.js) for badges, the Features filter and its counts.
const unitFeatures = (u) => (u.features ? u.features : unitEvidence(u).features.map((f) => f.label));

async function search(filters, { pageSize = 24 } = {}) {
  const f = filters;
  const where = [PUBLIC_WHERE];
  const p = base();
  const eq = (col, key, val) => { if (val) { where.push(`lower(${col}) = lower(@${key})`); p[key] = val; } };
  eq('u.make', 'make', f.make); eq('u.family', 'family', f.family); eq('u.vtype', 'type', f.type);
  eq('u.condition', 'condition', f.condition); eq('u.model', 'model', f.model);
  if (f.year) { where.push('u.year=@year'); p.year = f.year; }
  if (f.minPrice != null) { where.push(`${PRICE} >= @minPrice`); p.minPrice = f.minPrice; }
  if (f.maxPrice != null) { where.push(`${PRICE} <= @maxPrice`); p.maxPrice = f.maxPrice; }
  if (f.seats) { where.push(`${SEATS} = @seats`); p.seats = f.seats; }   // exact: 6 means six, not six-or-more
  if (f.sale) where.push('u.on_sale=1');
  if (f.q) {
    f.q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6).forEach((tok, i) => {
      where.push(`lower(u.title || ' ' || COALESCE(u.stock_number,'') || ' ' || COALESCE(u.color,'') || ' ' || COALESCE(u.vtype,'') || ' ' || COALESCE(u.category,'')) LIKE @q${i} ESCAPE '\\'`);
      p[`q${i}`] = `%${tok.replace(/[\\%_]/g, '\\$&')}%`;
    });
  }
  let rows = (await q.all(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${SORTS[f.sort]}`, p)).map(hydrate);
  if (f.feature && LABELS.includes(f.feature)) rows = rows.filter((u) => u.features.includes(f.feature));
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(f.page, pages);
  return { units: rows.slice((page - 1) * pageSize, page * pageSize), total, page, pages };
}

/** Facet values + counts from what is actually in stock at Florence right now. */
async function facets() {
  const rows = await q.all(`SELECT u.make,u.family,u.vtype,u.condition,u.year,${SEATS} seats,${PRICE} price,u.model,u.model_type,json_extract(u.data,'$.dealerNote') dealerNote,json_extract(d.summary,'$.evidence') ev ${JOINS} WHERE ${PUBLIC_WHERE}`, base());
  // Feature counts use the very same evidence rules as the badges and the filter.
  const featN = new Map();
  for (const r of rows) for (const f of unitEvidence({ ...r, details: { evidence: parse(r.ev, {}) } }).features) featN.set(f.label, (featN.get(f.label) || 0) + 1);
  const count = (key) => {
    const m = new Map();
    for (const r of rows) if (r[key] != null && r[key] !== '') m.set(r[key], (m.get(r[key]) || 0) + 1);
    return [...m.entries()].map(([value, n]) => ({ value, n }));
  };
  const by = (a, b) => b.n - a.n || String(a.value).localeCompare(String(b.value));
  const prices = rows.map((r) => r.price).filter((x) => x != null);
  return {
    total: rows.length,
    makes: count('make').sort(by), families: count('family').sort(by), types: count('vtype').sort(by),
    conditions: count('condition').sort(by), years: count('year').sort((a, b) => b.value - a.value),
    seats: count('seats').sort((a, b) => a.value - b.value),
    features: LABELS.filter((l) => featN.get(l)).map((value) => ({ value, n: featN.get(value) })),
    priceMin: prices.length ? Math.min(...prices) : null, priceMax: prices.length ? Math.max(...prices) : null,
    polarisFamilies: (() => {
      const m = new Map();
      for (const r of rows) if (/polaris/i.test(r.make || '') && r.family) m.set(r.family, (m.get(r.family) || 0) + 1);
      return [...m.entries()].map(([value, n]) => ({ value, n })).sort(by);
    })(),
  };
}

const getBySlug = async (slug) => loadDetails(hydrate(await q.get(`${SELECT} WHERE u.slug=?`, [slug])));
const getByGuid = async (guid) => loadDetails(hydrate(await q.get(`${SELECT} WHERE u.guid=?`, [guid])));
const isPublic = async (u) => !!u && u.status === 'active' && !u.hidden &&
  (await q.get(`SELECT 1 ok FROM units u LEFT JOIN overrides o ON o.guid=u.guid WHERE u.guid=@g AND ${PUBLIC_WHERE}`, { g: u.guid, ...base() })) !== undefined;

const list = async (whereExtra, order, limit, params = {}) =>
  (await q.all(`${SELECT} WHERE ${PUBLIC_WHERE} ${whereExtra ? 'AND ' + whereExtra : ''} ORDER BY ${order} LIMIT ${Number(limit)}`, { ...base(), ...params })).map(hydrate);

/**
 * Featured units. Byron's own picks always come first, in the order he made them. The rest are chosen
 * to show the range of what is in stock: different categories, different models, different price points —
 * never several copies of one machine — preferring units with real photos and a published price.
 */
const featured = async (n = 8) => {
  const picked = await list('o.featured=1', 'o.updated_at DESC', n);
  if (picked.length >= n) return picked;
  const pool = await list('1=1', `CASE WHEN u.data LIKE '%products-private%' THEN 0 ELSE 1 END, CASE WHEN (${PRICE}) IS NULL THEN 1 ELSE 0 END, u.first_active DESC, u.guid`, 400);
  const out = [...picked];
  const seen = { guid: new Set(out.map((u) => u.guid)), model: new Set(out.map((u) => `${u.make}|${u.model}`.toLowerCase())) };
  const count = (key, val) => out.filter((u) => u[key] === val).length;
  const band = (u) => (u.price == null ? 'x' : u.price < 8000 ? 'a' : u.price < 16000 ? 'b' : u.price < 28000 ? 'c' : 'd');
  while (out.length < n) {
    let best = null, bestScore = -Infinity;
    for (const [i, u] of pool.entries()) {
      if (seen.guid.has(u.guid) || seen.model.has(`${u.make}|${u.model}`.toLowerCase())) continue;   // one of each model
      const real = (u.images[0] || '').includes('products-private') ? 1 : 0;
      const score = real * 6 + (u.price != null ? 4 : 0)
        - count('vtype', u.vtype) * 5 - count('family', u.family) * 2 - out.filter((x) => band(x) === band(u)).length * 2
        - i / 1000;                                                                                // otherwise: newest first
      if (score > bestScore) { best = u; bestScore = score; }
    }
    if (!best) break;
    out.push(best); seen.guid.add(best.guid); seen.model.add(`${best.make}|${best.model}`.toLowerCase());
  }
  return out;
};
const latest = (n = 8) => list('', 'u.first_active DESC, u.year DESC', n);
const related = (u, n = 4) => list('u.guid != @g AND (u.family = @fam OR (u.make = @make AND u.vtype = @vt) OR u.vtype = @vt2)',
  'CASE WHEN u.family=@fam2 THEN 0 WHEN u.make=@make2 THEN 1 ELSE 2 END, ABS(COALESCE(u.price,0)-@price), u.guid', n,
  { g: u.guid, fam: u.family || '', make: u.make || '', vt: u.vtype || '', vt2: u.vtype || '', fam2: u.family || '', make2: u.make || '', price: u.price || 0 });
/** Lightweight list for the sitemap (no JSON payloads). */
const publicUrls = async () => q.all(`SELECT u.slug, u.last_changed, u.last_verified FROM units u LEFT JOIN overrides o ON o.guid=u.guid WHERE ${PUBLIC_WHERE} ORDER BY u.first_active DESC LIMIT 5000`, base());
const allPublic = () => list('', 'u.first_active DESC', 5000);

export { search, facets, parseFilters, getBySlug, getByGuid, isPublic, featured, latest, related, allPublic, publicUrls, unitFeatures, slugify, SORTS };
