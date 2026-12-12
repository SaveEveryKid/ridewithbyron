// Lead capture -> local outbox -> Torque CRM (+ optional instant notification).
// Leads go to Byron only. Nothing here posts to the dealership's general inquiry forms.
import { config } from './config.js';
import { q, now, logError } from './db.js';

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function hmacHex(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

const INTENTS = {
  quote: 'Get My Out-the-Door Price', availability: 'Check Availability', visit: 'Schedule a Visit',
  financing: 'Ask About Financing', question: 'Ask Byron', text: 'Request a Text',
  walkaround: 'Request a Video Walkaround', matches: 'Text Me My Matches', trade: 'Trade-In Evaluation',
  fleet: 'Fleet / Multi-Unit Quote', alert: 'Price-Drop Alert',
};
// What the general contact form offers. The rest have their own pages (Find My Ride, trade-in, fleet, alerts).
const FORM_INTENTS = ['quote', 'availability', 'visit', 'walkaround', 'financing', 'question', 'text'];
const CONSENT_TEXT = 'By submitting, I agree that Byron Green of Shoals Outdoor Sports may contact me by phone, text or email about my inquiry. Message and data rates may apply. Consent is not a condition of purchase. Reply STOP to opt out of texts.';

const TRADE = { no: 'No trade-in', yes: 'Has a trade-in', unsure: 'Not sure yet' };
const VISIT_WINDOWS = { morning: 'Morning', midday: 'Midday', afternoon: 'Afternoon' };

// ---- visit requests: the dealership's open days, in its own time zone (America/Chicago)
const TZ = 'America/Chicago';
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** Which weekdays the published hours say are open: [['Tuesday – Friday','8:30 AM – 6:00 PM'],…] -> { 2:'8:30 AM – 6:00 PM', … } */
function openDays(hours) {
  const open = {};
  for (const [days, time] of hours || []) {
    if (/closed/i.test(time || '')) continue;
    const names = String(days).toLowerCase().split(/\s*[–—-]\s*|\s+to\s+/).map((d) => DAYS.findIndex((x) => x.startsWith(d.trim().slice(0, 3)))).filter((i) => i >= 0);
    if (names.length === 2) for (let i = names[0]; ; i = (i + 1) % 7) { open[i] = time; if (i === names[1]) break; }
    else for (const i of names) open[i] = time;
  }
  return open;
}
/** The next open days a buyer can ask for, as Central-time dates. Requests only: Byron confirms each one. */
function visitDays(hours, n = 8, from = new Date()) {
  const open = openDays(hours);
  const out = [];
  const part = (d, o) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...o }).format(d);
  for (let i = 0; i < 21 && out.length < n; i++) {
    const d = new Date(from.getTime() + i * 86400e3);
    const dow = DAYS.indexOf(part(d, { weekday: 'long' }).toLowerCase());
    if (!(dow in open)) continue;
    // today only while the store is still open for a couple of hours (before 2 PM Central)
    if (i === 0 && Number(part(d, { hour: 'numeric', hour12: false })) >= 14) continue;
    out.push({ value: part(d, { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/(\d+)\/(\d+)\/(\d+)/, '$3-$1-$2'), label: `${i === 0 ? 'Today, ' : i === 1 ? 'Tomorrow, ' : ''}${part(d, { weekday: 'long', month: 'short', day: 'numeric' })}`, hours: open[dow] });
  }
  return out;
}

const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');

function normalizePhone(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  const ten = d.length === 11 && d[0] === '1' ? d.slice(1) : d;
  if (ten.length !== 10 || /^[01]/.test(ten) || /^(\d)\1{9}$/.test(ten)) return null;
  return '+1' + ten;
}

/** Classify the original traffic source from first-touch attribution captured in the browser. */
function classifySource(a = {}) {
  const src = (a.utm_source || '').toLowerCase();
  const med = (a.utm_medium || '').toLowerCase();
  const ref = (a.referrer || '').toLowerCase();
  const paid = /cpc|ppc|paid|ads?$|display|retarget/.test(med);
  if (/marketplace/.test(src) || /marketplace/.test(med) || /facebook\.com\/marketplace/.test(ref) || /marketplace/.test(a.utm_campaign || '')) return 'Facebook Marketplace';
  if (a.gclid || a.gbraid || a.wbraid || (/google|adwords/.test(src) && paid)) return 'Google Ads';
  if (/instagram|^ig$/.test(src) || /instagram\.com/.test(ref)) return 'Instagram';
  if (a.fbclid && paid) return 'Facebook Ads';
  if (/facebook|^fb$|meta/.test(src)) return paid || a.fbclid ? 'Facebook Ads' : 'Facebook (organic)';
  if (a.fbclid) return 'Facebook Ads';
  if (/facebook\.com|fb\.com/.test(ref)) return 'Facebook (organic)';
  if (/google\./.test(ref) || (src === 'google' && med === 'organic')) return 'Organic Google search';
  if (/bing\.|duckduckgo\.|yahoo\./.test(ref)) return 'Organic search (other)';
  if (src) return `Campaign: ${src}`.slice(0, 60);
  if (ref && !ref.includes(new URL(config.siteUrl).hostname.replace(/^www\./, ''))) return 'Referral';
  return 'Direct';
}

function sanitizeAttribution(raw) {
  let a = raw;
  if (typeof raw === 'string') { try { a = JSON.parse(raw); } catch { a = {}; } }
  if (!a || typeof a !== 'object') a = {};
  const out = {};
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'referrer', 'landing_page', 'first_seen']) {
    if (a[k]) out[k] = clean(String(a[k]), 300);
  }
  return out;
}

function validateLead(body) {
  const errors = {};
  const name = clean(body.name, 80);
  const phoneRaw = clean(body.phone, 30);
  const email = clean(body.email, 120).toLowerCase();
  const intent = INTENTS[body.intent] ? body.intent : 'question';
  if (name.length < 2) errors.name = 'Please enter your name.';
  const phone = normalizePhone(phoneRaw);
  if (!phone) errors.phone = 'Please enter a valid 10-digit phone number.';
  if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) errors.email = 'That email address doesn’t look right.';
  if (body.consent !== 'yes' && body.consent !== 'on') errors.consent = 'Please check the box so Byron can contact you.';
  // An out-the-door price depends on where the buyer registers it and whether there is a trade.
  const zipRaw = clean(body.zip, 12);
  const zip = /^\d{5}(-\d{4})?$/.test(zipRaw) ? zipRaw.slice(0, 5) : null;
  const trade_in = TRADE[body.trade_in] ? body.trade_in : null;
  if (zipRaw && !zip) errors.zip = 'Please enter a 5-digit ZIP code.';
  if (intent === 'quote') {
    if (!zipRaw) errors.zip = 'Your ZIP code lets Byron work out tax and registration.';
    if (!trade_in) errors.trade_in = 'Let Byron know whether you have a trade-in.';
  }
  // A visit is a request for a day and part of the day; it is never confirmed by the form itself.
  const day = /^\d{4}-\d{2}-\d{2}$/.test(clean(body.visit_day, 10)) ? clean(body.visit_day, 10) : null;
  const win = VISIT_WINDOWS[body.visit_window] ? body.visit_window : null;
  let preferred = clean(body.preferred_time, 80) || null;
  if (intent === 'visit' && day) {
    const label = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(day + 'T12:00:00Z'));
    preferred = [`${label}${win ? ', ' + VISIT_WINDOWS[win].toLowerCase() : ''} (Central) — requested`, preferred].filter(Boolean).join(' · ').slice(0, 120);
  }
  return {
    errors, ok: Object.keys(errors).length === 0,
    lead: { intent, name, phone: phoneRaw, phone_e164: phone, email: email || null, message: clean(body.message, 1500) || null, preferred_time: preferred },
    extra: { zip, trade_in, visit_day: intent === 'visit' ? day : null, visit_window: intent === 'visit' ? win : null },
  };
}

async function saveLead(lead, ctx) {
  const dedupe = (await sha256(lead.phone_e164 || lead.email || lead.name)).slice(0, 24);
  // Collapse accidental double-submits (same person, same unit, same intent within 10 minutes).
  const recent = await q.get("SELECT id FROM leads WHERE dedupe_key=? AND intent=? AND COALESCE(unit_guid,'')=? AND created_at > ?",
    [dedupe, lead.intent, ctx.unit ? ctx.unit.guid : '', new Date(Date.now() - 600e3).toISOString()]);
  if (recent && !ctx.dedupeSalt) return { id: recent.id, duplicate: true };
  const attribution = sanitizeAttribution(ctx.attribution);
  const info = await q.run(`INSERT INTO leads (created_at,intent,name,phone,phone_e164,email,message,preferred_time,unit_guid,vehicle,stock_number,vehicle_url,source,attribution,page_url,consent_text,ip_hash,user_agent,dedupe_key,crm_status)
    VALUES (@created_at,@intent,@name,@phone,@phone_e164,@email,@message,@preferred_time,@unit_guid,@vehicle,@stock_number,@vehicle_url,@source,@attribution,@page_url,@consent_text,@ip_hash,@user_agent,@dedupe_key,@crm_status)`, {
    ...lead, created_at: now(),
    // The unit is always the server's own record for the id the form carried — never text sent by the browser.
    unit_guid: ctx.unit ? ctx.unit.guid : null,
    vehicle: ctx.unit ? ctx.unit.title : (clean(ctx.vehicleText, 120) || null),
    stock_number: ctx.unit ? ctx.unit.stock_number : null,
    vehicle_url: ctx.unit && ctx.unit.slug && !ctx.unitGone ? config.siteUrl + ctx.unit.url : null,
    source: classifySource(attribution), attribution: JSON.stringify(attribution),
    page_url: clean(ctx.pageUrl, 300) || null, consent_text: ctx.consentText || CONSENT_TEXT,
    ip_hash: ctx.ipHash || null, user_agent: clean(ctx.userAgent, 200) || null,
    dedupe_key: dedupe, crm_status: config.torque.webhookUrl ? 'pending' : 'not_configured',
  });
  const x = ctx.extra || {};
  const unitStatus = ctx.unit ? (ctx.unitGone ? 'no longer listed' : 'listed') : null;
  if (x.zip || x.trade_in || x.visit_day || unitStatus) {
    await q.run('INSERT OR REPLACE INTO lead_extra(lead_id,zip,trade_in,unit_status,visit_day,visit_window) VALUES(?,?,?,?,?,?)', [info.lastId, x.zip || null, x.trade_in || null, unitStatus, x.visit_day || null, x.visit_window || null]);
  }
  return { id: info.lastId, duplicate: false };
}

/** A lead with everything that travels with it. */
const LEAD_SQL = 'SELECT l.*, x.zip, x.trade_in, x.unit_status, x.visit_day, x.visit_window FROM leads l LEFT JOIN lead_extra x ON x.lead_id=l.id';
const getLead = (id) => q.get(`${LEAD_SQL} WHERE l.id=?`, [id]);

/** What the buyer is told after sending. A form never confirms a price or an appointment — Byron does. */
function confirmation(lead, extra, unit, unitGone) {
  const which = unit ? `the ${unit.title} (Stock #${unit.stock_number})` : '';
  if (unit && unitGone) return { title: 'Request received', message: `Heads up: ${which} was just sold or is no longer listed. Byron has your request and will send you the closest matches still available.` };
  if (lead.intent === 'quote') return { title: 'Request received', message: `Byron has your request${which ? ' for ' + which : ''}. He’ll work up your out-the-door price${extra.zip ? ' for ZIP ' + extra.zip : ''} and send it to you, usually the same business day. No price is final until Byron confirms it with you.` };
  if (lead.intent === 'visit') return { title: 'Visit requested', message: `Byron has your request${lead.preferred_time ? ' (' + lead.preferred_time.replace(/ — requested.*/, '') + ')' : ''}${which ? ' to see ' + which : ''}. He’ll confirm the day and time with you by text or call — your visit isn’t set until he does.` };
  if (lead.intent === 'walkaround') return { title: 'Walkaround requested', message: `Byron has your request${which ? ' for a video of ' + which : ''}. He’ll film it on the lot and text it to you — usually the same business day, during store hours.` };
  if (lead.intent === 'matches') return { title: 'On the way', message: 'Byron has your matches and will text them to you himself, usually the same business day.' };
  if (lead.intent === 'trade') return { title: 'Trade-in received', message: 'Byron has your trade details. He’ll look it over and get back to you with a real number — nothing is an offer until he confirms it with you.' };
  if (lead.intent === 'fleet') return { title: 'Request received', message: 'Byron has your fleet request and will follow up personally with availability and an itemized proposal.' };
  return { title: 'Message sent', message: `It went straight to Byron${which ? ', and he knows you’re asking about ' + which : ''}. He’ll reach out personally, usually the same business day.` };
}

/** The payload contract Torque receives. Documented in docs/TORQUE-INTEGRATION.md. */
function torquePayload(l) {
  return {
    event: 'lead.created',
    idempotency_key: `rwb-lead-${l.id}`,
    occurred_at: l.created_at,
    contact: { name: l.name, phone: l.phone_e164, phone_display: l.phone, email: l.email, dedupe_key: l.dedupe_key, match_on: ['phone', 'email'] },
    // `message` also carries ZIP / trade-in / unit status in words, so a receiver that only shows the
    // message loses nothing; the same facts follow as fields for receivers that read them.
    inquiry: {
      type: l.intent, label: INTENTS[l.intent] || l.intent,
      message: [l.message, [l.zip ? `ZIP ${l.zip}` : '', l.trade_in ? TRADE[l.trade_in] : '', l.unit_status === 'no longer listed' ? 'Unit was no longer listed when this was sent' : ''].filter(Boolean).join(' · ')].filter(Boolean).join('\n') || null,
      customer_message: l.message, preferred_time: l.preferred_time, zip: l.zip || null, trade_in: l.trade_in || null,
      visit: l.visit_day ? { requested_day: l.visit_day, requested_window: l.visit_window || null, time_zone: TZ, confirmed: false } : null,
    },
    vehicle: l.vehicle ? { description: l.vehicle, stock_number: l.stock_number, url: l.vehicle_url, source_guid: l.unit_guid, location: 'Shoals Outdoor Sports - Florence', status: l.unit_status || null } : null,
    attribution: { source: l.source, ...JSON.parse(l.attribution || '{}') },
    assignment: { assigned_to: config.torque.assignee, notify_immediately: true },
    follow_up_task: { create: true, title: `Follow up: ${l.name} — ${INTENTS[l.intent] || l.intent}${l.vehicle ? ' — ' + l.vehicle : ''}`, due_in_minutes: l.intent === 'visit' ? 60 : 15 },
    consent: { text: l.consent_text, captured_at: l.created_at },
    origin: { site: 'RideWithByron.com', page: l.page_url, lead_id: l.id },
  };
}

async function postJson(url, payload, headers = {}) {
  const body = JSON.stringify(payload);
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'RideWithByron/1.0', ...headers }, body, signal: AbortSignal.timeout(15000) });
  const text = await res.text().catch(() => '');
  if (!res.ok) throw new Error(`HTTP ${res.status} ${text.slice(0, 200)}`);
  return text;
}

async function deliverLead(id) {
  const l = await getLead(id);
  if (!l) return;
  // Instant notification (optional), independent of CRM state
  if (config.notifyWebhookUrl && l.notify_status !== 'sent') {
    try {
      await postJson(config.notifyWebhookUrl, { text: `New ${INTENTS[l.intent] || l.intent} lead: ${l.name} ${l.phone}${l.vehicle ? ' — ' + l.vehicle + ' #' + (l.stock_number || '') : ''} (${l.source})`, lead_id: l.id });
      await q.run("UPDATE leads SET notify_status='sent' WHERE id=?", [id]);
    } catch (e) { await q.run("UPDATE leads SET notify_status='failed' WHERE id=?", [id]); await logError('notify', e); }
  }
  if (!config.torque.webhookUrl || l.crm_status === 'delivered') return;
  const payload = torquePayload(l);
  const raw = JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000).toString();
  const headers = { 'Idempotency-Key': payload.idempotency_key, 'X-RWB-Timestamp': ts };
  if (config.torque.apiKey) headers.Authorization = `Bearer ${config.torque.apiKey}`;
  if (config.torque.signingSecret) headers['X-RWB-Signature'] = 'sha256=' + await hmacHex(config.torque.signingSecret, `${ts}.${raw}`);
  try {
    const text = await postJson(config.torque.webhookUrl, payload, headers);
    // Only a real receipt counts. A web page or an empty "200 OK" from the wrong address must never
    // be mistaken for Torque accepting the lead.
    let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ }
    if (!j || typeof j !== 'object' || !(j.ok === true || j.id || j.contact_id || j.lead_id)) throw new Error('Torque did not confirm the lead (unexpected reply — check TORQUE_WEBHOOK_URL)');
    const ref = String(j.id || j.contact_id || j.lead_id || '').slice(0, 80) || null;
    // Torque also reports whether it could text the alert to Byron's phone.
    const alert = typeof j.alert === 'string' && j.alert !== 'sent' && j.alert !== 'off' ? `Delivered to Torque. Text alert: ${j.alert}`.slice(0, 300) : null;
    await q.run("UPDATE leads SET crm_status='delivered', crm_delivered_at=?, crm_attempts=crm_attempts+1, crm_last_error=?, crm_ref=? WHERE id=?", [now(), alert, ref, id]);
  } catch (e) {
    const attempts = l.crm_attempts + 1;
    const delayMin = Math.min(360, 2 ** attempts); // 2,4,8 … capped at 6h; retried for ~3 days
    await q.run('UPDATE leads SET crm_status=?, crm_attempts=?, crm_last_error=?, crm_next_attempt=? WHERE id=?',
      [attempts >= 20 ? 'failed' : 'pending', attempts, e.message.slice(0, 300), new Date(Date.now() + delayMin * 60000).toISOString(), id]);
    await logError('torque-delivery', e, `lead ${id}`);
  }
}

/** Called from the scheduled trigger: (re)deliver anything still waiting. */
async function runOutbox() {
  if (!config.torque.webhookUrl) return;
  // Leads captured before Torque was configured get delivered once it is.
  await q.run("UPDATE leads SET crm_status='pending' WHERE crm_status='not_configured'");
  const due = await q.all("SELECT id FROM leads WHERE crm_status='pending' AND (crm_next_attempt IS NULL OR crm_next_attempt <= ?) ORDER BY id LIMIT 10", [now()]);
  for (const r of due) await deliverLead(r.id).catch((e) => logError('outbox', e));
}

export { FORM_INTENTS, confirmation, TRADE, VISIT_WINDOWS, visitDays, getLead, LEAD_SQL, INTENTS, CONSENT_TEXT, validateLead, saveLead, deliverLead, runOutbox, classifySource, sanitizeAttribution, normalizePhone, torquePayload };
