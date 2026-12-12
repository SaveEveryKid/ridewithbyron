// Shopping tools: Find My Ride matching, payment arithmetic, price-drop alerts, trade-in photos, fleet proposals.
// Everything here works from the Florence catalog as it stands — nothing is generated, and an unknown stays unknown.
import { config } from './config.js';
import { q, now, logError } from './db.js';
import * as inv from './inventory.js';
import * as leads from './leads.js';

// ---------------------------------------------------------------- Find My Ride
const USES = {
  work: { label: 'Farm, property or job site', want: [['Side-by-Sides', 'Ranger'], ['ATVs', 'Sportsman'], ['Side-by-Sides', 'XPEDITION'], ['Side-by-Sides', 'GENERAL']] },
  hunt: { label: 'Hunting', want: [['Side-by-Sides', 'Ranger'], ['ATVs', 'Sportsman'], ['Side-by-Sides', 'GENERAL'], ['Side-by-Sides', 'XPEDITION']] },
  trail: { label: 'Trail riding', want: [['Side-by-Sides', 'RZR'], ['Side-by-Sides', 'GENERAL'], ['Side-by-Sides', 'XPEDITION'], ['ATVs', 'Sportsman'], ['ATVs', 'Scrambler']] },
  family: { label: 'Family and camping', want: [['Side-by-Sides', 'GENERAL'], ['Side-by-Sides', 'XPEDITION'], ['Side-by-Sides', 'Ranger'], ['Side-by-Sides', 'RZR']] },
  youth: { label: 'A young rider', want: [['Side-by-Sides', 'Youth'], ['ATVs', 'Youth']] },
  water: { label: 'On the water', want: [['Pontoons', null], ['Boats', null]] },
  mow: { label: 'Mowing', want: [['Mowers', null]] },
};
const SEATING = { '': 'No preference', 3: '3 across', 4: '4 or more', 6: '6 or more' };
const CABS = { '': 'Open is fine', enclosed: 'Enclosed cab with heat & A/C' };
const BUDGETS = { '': 'Not sure yet', 15000: 'Up to $15,000', 20000: 'Up to $20,000', 30000: 'Up to $30,000', 45000: 'Up to $45,000' };
const TIMING = { now: 'Ready now', month: 'Within a month or two', looking: 'Just looking' };

function parseAnswers(b = {}) {
  const pick = (map, v) => (Object.prototype.hasOwnProperty.call(map, String(v ?? '')) ? String(v ?? '') : '');
  return { use: pick(USES, b.use), seats: Number(pick(SEATING, b.seats)) || 0, cab: pick(CABS, b.cab), budget: Number(pick(BUDGETS, b.budget)) || 0, timing: pick(TIMING, b.timing) };
}

/**
 * Up to three units from the live catalog, each with the reasons it was picked.
 * A requirement is only ever met by evidence: a unit with no published price is never called "within
 * budget", and one with no confirmed seat count is never said to seat anyone. Those units can still be
 * offered — marked plainly as needing Byron to confirm — when confirmed matches run short.
 */
function matchUnits(a, units, n = 3) {
  const use = USES[a.use];
  if (!use) return [];
  const rank = (u) => use.want.findIndex(([t, f]) => u.vtype === t && (f == null || u.family === f));
  const scored = [];
  for (const u of units) {
    const r = rank(u);
    if (r < 0) continue;
    const reasons = [`${u.family ? `${u.make} ${u.family}` : u.vtype} — a fit for ${use.label.toLowerCase()}`];
    const confirm = [];
    let score = 100 - r * 12;
    if (a.seats) {
      const crew = u.features.includes('Crew / 4+ Seats');
      if (u.seats != null) { if (u.seats < a.seats) continue; reasons.push(`Seats ${u.seats} — on the dealership’s listing for this unit`); }
      else if (a.seats === 4 && crew) reasons.push('Crew model — seats four or more');
      else { confirm.push('seat count'); score -= 30; }
    }
    if (a.cab === 'enclosed') {
      if (!u.features.includes('Enclosed Cab')) continue;
      reasons.push(u.features.includes('Heat & A/C') ? 'Enclosed cab with heat & A/C' : 'Enclosed cab');
    }
    if (a.budget) {
      if (u.price != null) { if (u.price > a.budget) continue; reasons.push(`Published price $${u.price.toLocaleString('en-US')} — within your budget`); score += Math.round(10 * u.price / a.budget); }
      else { confirm.push('price'); score -= 40; }
    }
    if (u.thumb) score += 6;
    if (u.condition === 'New') score += 2;
    scored.push({ unit: u, reasons, confirm, score });
  }
  scored.sort((x, y) => y.score - x.score || (y.unit.first_active || '').localeCompare(x.unit.first_active || ''));
  const out = []; const seen = new Set();
  for (const m of scored) {
    const k = `${m.unit.make}|${m.unit.model}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push(m);
    if (out.length === n) break;
  }
  return out;
}
const findMatches = async (a, n = 3) => matchUnits(a, await inv.allPublic(), n);

// ---------------------------------------------------------------- payment arithmetic
/** Standard amortized payment. An illustration of the arithmetic only — never an offer of credit. */
function paymentEstimate({ price, down = 0, apr, months }) {
  const p = Number(price) - Number(down || 0);
  const m = Math.round(Number(months));
  const r = Number(apr) / 1200;
  if (!(p > 0) || !(m > 0) || !(Number(apr) >= 0) || apr === '' || apr == null) return null;
  const pay = r === 0 ? p / m : (p * r) / (1 - (1 + r) ** -m);
  return { financed: Math.round(p * 100) / 100, payment: Math.round(pay * 100) / 100, total: Math.round(pay * m * 100) / 100, months: m };
}

// ---------------------------------------------------------------- price-drop alerts
// Delivery runs through the lead pipeline: when a watched unit's published price falls, Byron is told
// (through Torque, which texts him) and he texts the buyer. Without Torque connected there is no working
// delivery, so the feature stays off.
const alertsEnabled = () => !!config.torque.webhookUrl;
const ALERT_CONSENT = 'Yes — have Byron Green of Shoals Outdoor Sports text me if the published price on this unit drops. Message and data rates may apply. Consent is not a condition of purchase. I can stop this alert at any time.';
const token = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
const stopUrl = (t) => `${config.siteUrl}/alerts/stop?t=${t}`;

async function createAlert({ unit, name, phone, ipHash, userAgent }) {
  const e164 = leads.normalizePhone(phone);
  if (!alertsEnabled()) return { ok: false, error: 'Price alerts aren’t available right now.' };
  if (!unit || unit.price == null) return { ok: false, error: 'This unit has no published price to watch. Ask Byron for today’s price instead.' };
  if (!e164) return { ok: false, error: 'Please enter a valid 10-digit mobile number.' };
  const had = await q.get("SELECT token FROM price_alerts WHERE guid=? AND phone_e164=? AND status='active'", [unit.guid, e164]);
  if (had) return { ok: true, duplicate: true, token: had.token };
  const t = token();
  await q.run('INSERT INTO price_alerts(token,guid,stock_number,vehicle,name,phone_e164,base_price,last_price,status,consent_text,created_at,ip_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    [t, unit.guid, unit.stock_number, unit.title, String(name || '').trim().slice(0, 80) || 'Price alert', e164, unit.price, unit.price, 'active', ALERT_CONSENT, now(), ipHash || null]);
  const saved = await leads.saveLead({ intent: 'alert', name: String(name || '').trim().slice(0, 80) || 'Price alert', phone, phone_e164: e164, email: null, preferred_time: null,
    message: `Watching this unit at $${unit.price.toLocaleString('en-US')}. Asked for a text if the price drops. To stop the alert: ${stopUrl(t)}` }, { unit, ipHash, userAgent, consentText: ALERT_CONSENT });
  return { ok: true, token: t, leadId: saved.duplicate ? null : saved.id };
}
async function stopAlert(t) {
  if (!/^[0-9a-f]{32}$/.test(String(t || ''))) return false;
  const r = await q.run("UPDATE price_alerts SET status='stopped', ended_at=? WHERE token=? AND status='active'", [now(), t]);
  return r.changes > 0 || !!(await q.get('SELECT 1 x FROM price_alerts WHERE token=?', [t]));
}
/** After a sync: one notice to Byron per real drop; alerts on units that left the lot are closed. */
async function runAlerts() {
  if (!alertsEnabled()) return { sent: 0, ended: 0 };
  const rows = await q.all("SELECT * FROM price_alerts WHERE status='active' ORDER BY id LIMIT 200");
  let sent = 0, ended = 0;
  for (const a of rows) {
    const u = await inv.getByGuid(a.guid);
    if (!u || u.status !== 'active') { await q.run("UPDATE price_alerts SET status='ended', ended_at=? WHERE id=?", [now(), a.id]); ended++; continue; }
    if (!(await inv.isPublic(u)) || u.price == null) continue;         // not verified right now, or price withheld: wait
    if (u.price >= a.last_price) { if (u.price > a.last_price) await q.run('UPDATE price_alerts SET last_price=? WHERE id=?', [u.price, a.id]); continue; }
    try {
      const saved = await leads.saveLead({ intent: 'alert', name: a.name, phone: a.phone_e164, phone_e164: a.phone_e164, email: null, preferred_time: null,
        message: `PRICE DROP: was $${a.last_price.toLocaleString('en-US')}, now $${u.price.toLocaleString('en-US')}. This buyer asked for a text when the price dropped — please let them know. Their stop link: ${stopUrl(a.token)}` },
        { unit: u, consentText: a.consent_text, dedupeSalt: `drop-${u.price}` });
      await q.run('UPDATE price_alerts SET last_price=?, notified_at=?, notices=notices+1 WHERE id=?', [u.price, now(), a.id]);
      if (!saved.duplicate) { await leads.deliverLead(saved.id); sent++; }
    } catch (e) { await logError('price-alert', e, `alert ${a.id}`); }
  }
  return { sent, ended };
}

// ---------------------------------------------------------------- trade-in photos (private; needs an R2 bucket bound as TRADE_PHOTOS)
const photosEnabled = () => !!config.tradeBucket;
const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif' };
const PHOTO_MAX = 4, PHOTO_BYTES = 8 * 1024 * 1024;
function checkPhotos(files) {
  const list = files.filter((f) => f && typeof f === 'object' && f.size > 0);
  if (list.length > PHOTO_MAX) return { error: `Please send up to ${PHOTO_MAX} photos.` };
  for (const f of list) {
    if (!PHOTO_TYPES[f.type]) return { error: 'Photos need to be JPG, PNG, WEBP or HEIC.' };
    if (f.size > PHOTO_BYTES) return { error: 'Each photo needs to be under 8 MB.' };
  }
  return { list };
}
async function storePhotos(leadId, list) {
  let n = 0;
  for (const f of list) {
    const key = `trade/${leadId}/${token()}.${PHOTO_TYPES[f.type]}`;
    await config.tradeBucket.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: f.type } });
    await q.run('INSERT INTO lead_files(lead_id,key,type,size,created_at) VALUES(?,?,?,?,?)', [leadId, key, f.type, f.size, now()]);
    n++;
  }
  return n;
}
const leadFiles = (leadId) => q.all('SELECT key,type,size FROM lead_files WHERE lead_id=? ORDER BY id', [leadId]);

// ---------------------------------------------------------------- fleet proposal (admin; confirmed numbers only)
/**
 * Lines come from what Byron typed. A unit line carries the catalog's title and stock number, but its
 * price is only ever the figure he entered as confirmed — a published price is shown to him as a
 * reference and is not copied in. A line without a confirmed price prints as "To be confirmed" and the
 * proposal says its total is incomplete.
 */
async function buildProposal(p = {}) {
  const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
  const amount = (v) => { const s = String(v ?? '').replace(/[$,\s]/g, ''); return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : null; };
  const lines = [];
  for (let i = 1; i <= 8; i++) {
    const stock = txt(p[`s${i}`], 24);
    if (!stock) continue;
    const row = await q.get('SELECT guid FROM units WHERE upper(stock_number)=upper(?) AND status=\'active\'', [stock]);
    const u = row ? await inv.getByGuid(row.guid) : null;
    const qty = Math.min(999, Math.max(1, parseInt(p[`q${i}`], 10) || 1));
    const each = amount(p[`p${i}`]);
    lines.push({ kind: 'unit', stock: u ? u.stock_number : stock, found: !!u, title: u ? u.title : 'Not in the current Florence inventory', color: u ? u.color : null, published: u ? u.price : null, qty, each, total: each == null ? null : Math.round(each * qty * 100) / 100 });
  }
  for (let i = 1; i <= 6; i++) {
    const label = txt(p[`i${i}`], 80);
    if (!label) continue;
    const qty = Math.min(999, Math.max(1, parseInt(p[`iq${i}`], 10) || 1));
    const each = amount(p[`ip${i}`]);
    lines.push({ kind: 'item', title: label, qty, each, total: each == null ? null : Math.round(each * qty * 100) / 100 });
  }
  const open = lines.filter((l) => l.total == null || (l.kind === 'unit' && !l.found)).length;
  const subtotal = Math.round(lines.reduce((s, l) => s + (l.total || 0), 0) * 100) / 100;
  return { org: txt(p.org, 100), contact: txt(p.contact, 100), zip: txt(p.zip, 10), notes: txt(p.notes, 600), valid: txt(p.valid, 40), lines, open, subtotal, complete: lines.length > 0 && open === 0 };
}

export { USES, SEATING, CABS, BUDGETS, TIMING, parseAnswers, matchUnits, findMatches, paymentEstimate, alertsEnabled, ALERT_CONSENT, createAlert, stopAlert, runAlerts, stopUrl,
  photosEnabled, checkPhotos, storePhotos, leadFiles, PHOTO_MAX, buildProposal };
