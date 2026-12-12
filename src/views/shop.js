// Pages for the shopping tools: Find My Ride, compare, saved units, trade-in, fleet, price alerts, buyer guides.
import { config } from '../config.js';
import * as inv from '../inventory.js';
import * as shop from '../shop.js';
import { GUIDES } from '../guides.js';
import { CONSENT_TEXT } from '../leads.js';
import * as ui from './ui.js';

const { esc, money, layout, card, leadBtn, content } = ui;
const UNK = '<span class="unk">Not confirmed here</span>';
const head = (eyebrow, h1, lede) => `<div class="page-head"><div class="wrap"><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(h1)}</h1>${lede ? `<p class="lede">${lede}</p>` : ''}</div></div>`;
const err = (errors, k) => (errors && errors[k] ? `<span class="err">${esc(errors[k])}</span>` : '');
const done = (d) => `<div class="block" style="margin-top:0"><div class="done" role="status"><h3>${esc(d.title)}</h3><p>${esc(d.message)}</p><p style="margin-top:14px"><a class="btn btn-primary" href="/inventory">Keep shopping</a></p></div></div>`;

/** Name, mobile, consent and the spam controls every form on the site shares. */
function contactFields({ errors = {}, values = {}, email = false, consent = CONSENT_TEXT } = {}) {
  return `<input type="hidden" name="_t" value="${ui.reqState.formToken}"><input type="hidden" name="attribution" value=""><input type="hidden" name="page_url" value="">
<div class="two"><label class="f">First name<input name="name" autocomplete="given-name" required maxlength="80" value="${esc(values.name)}">${err(errors, 'name')}</label>
<label class="f">Mobile phone<input name="phone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="30" value="${esc(values.phone)}">${err(errors, 'phone')}</label></div>
${email ? `<label class="f">Email <span style="text-transform:none;letter-spacing:0">(optional)</span><input name="email" type="email" autocomplete="email" maxlength="120" value="${esc(values.email)}">${err(errors, 'email')}</label>` : ''}
<div class="hp" aria-hidden="true"><label>Company<input name="company" tabindex="-1" autocomplete="off"></label></div>
<label class="check"><input type="checkbox" name="consent" value="yes" required><span>${esc(consent)} See our <a href="/privacy">privacy notice</a>.${errors.consent ? '<br>' + err(errors, 'consent') : ''}</span></label>`;
}
const radios = (name, map, cur, legend) => `<fieldset class="q"><legend>${esc(legend)}</legend><div class="row">${Object.entries(map).map(([k, v]) => `<label><input type="radio" name="${name}" value="${esc(k)}"${String(cur || '') === String(k) ? ' checked' : ''}>${esc(typeof v === 'string' ? v : v.label)}</label>`).join('')}</div></fieldset>`;

// ---------------------------------------------------------------- Find My Ride
function findMyRide({ answers = null, matches = [], errors = {}, values = {}, sent = null } = {}) {
  const a = answers || { use: '', seats: 0, cab: '', budget: 0, timing: '' };
  const asked = !!a.use;
  const hidden = ['use', 'seats', 'cab', 'budget', 'timing'].map((k) => `<input type="hidden" name="${k}" value="${esc(a[k] || '')}">`).join('');
  const results = !asked ? '' : matches.length ? `<section class="sec" id="matches" style="padding-top:8px"><div class="sec-head"><div><span class="eyebrow">In stock in Florence now</span><h2>Your <span>matches</span></h2><div class="slash"></div></div></div>
<div class="match">${matches.map((m) => `<div>${card(m.unit)}<ul class="why-list">${m.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>${m.confirm.length ? `<p class="ask">Ask Byron to confirm: ${esc(m.confirm.join(' and '))}. ${m.confirm.includes('price') ? 'This unit has no published price, so it isn’t counted as inside your budget.' : ''}</p>` : ''}</div>`).join('')}</div>
${sent ? done(sent) : `<div class="block" style="max-width:640px"><h2>Text me my matches</h2><p class="muted" style="margin:6px 0 14px">Optional. Byron will text these to you himself, with availability. You’ve already seen them above — no contact details needed to browse.</p>
<form class="form" method="post" action="/find-my-ride#matches" data-attr novalidate>${hidden}${contactFields({ errors, values })}<div class="err" role="alert">${esc(errors.form || '')}</div><button class="btn btn-primary btn-block" type="submit">Text Me My Matches</button></form></div>`}</section>`
    : `<div class="empty" id="matches" style="margin:10px 0 30px">Nothing in the Florence inventory matches all of that right now. Loosen an answer above, or ${leadBtn('question', 'ask Byron', '', {})} — he knows what’s coming in.</div>`;
  return layout({
    path: '/find-my-ride', canonical: '/find-my-ride', noindex: asked,
    title: 'Find My Ride | Match a Side-by-Side, ATV or Boat in Florence, AL', description: 'Answer five quick questions and see up to three units in stock at Shoals Outdoor Sports in Florence, AL that fit how you ride — before you share any contact details.',
    body: `${head('Five quick questions', 'Find My Ride', 'Tell me how you’ll use it. You’ll see up to three units in stock in Florence that fit — no contact details needed.')}
<div class="wrap sec"><form method="get" action="/find-my-ride#matches" class="block" style="margin-top:0">
${radios('use', shop.USES, a.use, '1. What will you mostly use it for?')}${errors.use ? `<p class="err">${esc(errors.use)}</p>` : ''}
${radios('seats', shop.SEATING, a.seats || '', '2. How many seats do you need?')}
${radios('cab', shop.CABS, a.cab, '3. Cab')}
${radios('budget', shop.BUDGETS, a.budget || '', '4. Budget for the machine')}
${radios('timing', shop.TIMING, a.timing, '5. When are you looking to buy?')}
<button class="btn btn-primary" type="submit">Show My Matches</button>
<p class="fine" style="margin-top:10px">Matches come only from units in stock at the Florence store. A unit is said to fit a budget only when its price is published, and to seat a number only when the dealership’s listing says so.</p>
</form>${results}</div>`,
  });
}

// ---------------------------------------------------------------- compare / saved
const SPEC_ROWS = [['engine', 'Engine'], ['horsepower', 'Horsepower'], ['displacement', 'Displacement'], ['drive', 'Drive'], ['towing', 'Towing'], ['payload', 'Payload'], ['bedCapacity', 'Bed capacity'], ['groundClearance', 'Ground clearance'], ['length', 'Length'], ['width', 'Width'], ['weight', 'Weight'], ['fuelCapacity', 'Fuel capacity']];
function compare(units, missing = 0) {
  const ids = units.map((u) => u.guid);
  const row = (label, f) => `<tr><th scope="row">${esc(label)}</th>${units.map((u) => `<td>${f(u)}</td>`).join('')}</tr>`;
  const ks = (u) => (u.data && u.data.keySpecs) || {};
  const table = units.length < 2 ? '' : `<div class="cmp-wrap" tabindex="0" role="region" aria-label="Comparison table"><table class="cmp" style="--n:${units.length}"><thead><tr><th scope="row"><span class="sr">Unit</span></th>${units.map((u) => `<td>${u.thumb ? `<a href="${u.url}"><img src="${esc(u.thumb)}" alt="${esc(u.title)}" loading="lazy" width="240" height="180"></a>` : ''}<a href="${u.url}"><b>${esc(u.title)}</b></a><br><a class="small" href="/compare${ids.length > 1 ? '?u=' + ids.filter((g) => g !== u.guid).join(',') : ''}">Remove</a></td>`).join('')}</tr></thead><tbody>
${row('Price', (u) => ui.priceHtml(u))}
${row('Condition', (u) => esc(u.condition === 'Used' ? 'Pre-owned' : 'New'))}
${row('Stock #', (u) => esc(u.stock_number))}
${row('Year', (u) => esc(u.year || '') || UNK)}
${row('Color', (u) => esc(u.color || '') || UNK)}
${row('Seating', (u) => (u.seats ? `${u.seats}` : UNK))}
${row('Confirmed on this unit', (u) => (u.features.length ? `<ul>${u.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : '<span class="unk">Nothing confirmed yet — ask Byron</span>'))}
${SPEC_ROWS.filter(([k]) => units.some((u) => ks(u)[k])).map(([k, label]) => row(label, (u) => (ks(u)[k] ? esc(String(ks(u)[k]).slice(0, 90)) : UNK))).join('')}
${row('Next step', (u) => leadBtn('quote', 'Get My Price', 'btn btn-primary btn-sm', { unit: u, title: 'Get My Out-the-Door Price' }))}
</tbody></table></div><p class="fine" style="margin-top:10px">Each column comes from the dealership’s listing for that exact stock number. “Not confirmed here” means the listing doesn’t state it — it doesn’t mean the unit lacks it.</p>`;
  return layout({
    path: '/compare', noindex: true, title: 'Compare Units | RideWithByron', description: 'Compare up to three units in stock in Florence side by side.',
    body: `${head('Side by side', 'Compare units', 'Up to three at a time, from what’s in stock in Florence.')}
<div class="wrap sec">${missing ? `<div class="notice">${missing === 1 ? 'One unit you picked has' : `${missing} units you picked have`} sold or is no longer listed, so it isn’t shown.</div>` : ''}
${table || `<div class="empty">${units.length === 1 ? `You’ve picked <b>${esc(units[0].title)}</b>. Add one or two more with the <b>Compare</b> button on any unit.` : 'Pick two or three units with the <b>Compare</b> button on any listing, then come back here.'}<p style="margin-top:14px"><a class="btn btn-primary" href="/inventory">Shop inventory</a></p></div>`}</div>`,
  });
}
function saved(units, missing = 0) {
  return layout({
    path: '/saved', noindex: true, title: 'Saved Units | RideWithByron', description: 'Units you saved on this device.',
    body: `${head('On this device', 'Saved units', 'Saved in this browser only — no account, nothing sent anywhere.')}
<div class="wrap sec">${missing ? `<div class="notice">${missing === 1 ? 'One saved unit has' : `${missing} saved units have`} sold or is no longer listed.</div>` : ''}
${units.length ? `<div class="grid four">${units.map((u) => card(u)).join('')}</div>` : '<div class="empty">Nothing saved yet. Tap <b>Save</b> on any unit to keep it here.<p style="margin-top:14px"><a class="btn btn-primary" href="/inventory">Shop inventory</a></p></div>'}</div>`,
  });
}

// ---------------------------------------------------------------- unit-page tools
function unitTools(u) {
  const alerts = shop.alertsEnabled() && u.price != null;
  return `<div class="tools"><button type="button" class="tool-btn" data-save="${u.guid}" aria-pressed="false" hidden><span>Save</span></button><button type="button" class="tool-btn" data-compare="${u.guid}" aria-pressed="false" hidden><span>Compare</span></button>${leadBtn('walkaround', 'Video Walkaround', 'tool-btn', { unit: u, title: 'Request a Video Walkaround' })}<a class="tool-btn" href="/trade-in?unit=${u.guid}">Value My Trade</a></div>
<details class="tool" data-pay><summary>Estimate a monthly payment</summary><div>
<div class="two"><label class="f">Price<input name="pay_price" inputmode="decimal" value="${u.price != null ? u.price : ''}"${u.price == null ? ' placeholder="Ask Byron for today’s price"' : ''}></label><label class="f">Down payment<input name="pay_down" inputmode="decimal" value="0"></label></div>
<div class="two"><label class="f">Interest rate (APR %)<input name="pay_apr" inputmode="decimal" placeholder="Your rate"></label><label class="f">Term (months)<select name="pay_months">${[36, 48, 60, 72, 84].map((m) => `<option${m === 60 ? ' selected' : ''}>${m}</option>`).join('')}</select></label></div>
<p data-pay-out aria-live="polite" style="margin:0">Enter a price, a rate and a term to see an estimate.</p>
<p class="fine">Estimate only — arithmetic on the numbers you enter. It is not an offer of credit or a quoted rate, and it leaves out tax, title and registration. Your rate and term are set by the lender on approved credit. ${u.price == null ? 'This unit has no published price; the manufacturer’s MSRP is not the selling price.' : ''}</p></div></details>
${alerts ? `<details class="tool"><summary>Text me if the price drops</summary><div><form class="form" method="post" action="/alerts" data-attr novalidate><input type="hidden" name="unit" value="${u.guid}">
${contactFields({ consent: shop.ALERT_CONSENT })}<button class="btn btn-ghost btn-block" type="submit">Watch This Price</button><p class="fine">Watching ${money(u.price)} on stock #${esc(u.stock_number)}. One alert per unit; stop it any time.</p></form></div></details>` : ''}`;
}
const cardTools = (u) => `<div class="tools"><button type="button" class="tool-btn" data-save="${u.guid}" aria-pressed="false" hidden><span>Save</span></button><button type="button" class="tool-btn" data-compare="${u.guid}" aria-pressed="false" hidden><span>Compare</span></button></div>`;

// ---------------------------------------------------------------- price alerts
function alertResult({ ok, error, duplicate, token, unit }) {
  return layout({
    path: '/alerts', noindex: true, title: 'Price Alert | RideWithByron', description: '',
    body: `${head('Price alert', ok ? 'You’re watching this price' : 'Price alert not set')}<div class="wrap sec"><div class="block" style="margin-top:0;max-width:640px">
${ok ? `<p>${duplicate ? 'You already had an alert on this unit — it’s still active.' : 'Done.'} If the published price on ${unit ? `the <b>${esc(unit.title)}</b> (Stock #${esc(unit.stock_number)})` : 'this unit'} drops, Byron will text you. He sends these himself, during store hours.</p>
<p>To stop this alert at any time: <a href="/alerts/stop?t=${token}">stop this alert</a>. Keep this link — it’s also included when Byron texts you.</p>` : `<div class="notice">${esc(error)}</div>`}
${unit ? `<p style="margin-top:14px"><a class="btn btn-primary" href="${unit.url}">Back to the unit</a></p>` : '<p style="margin-top:14px"><a class="btn btn-primary" href="/inventory">Shop inventory</a></p>'}</div></div>`,
  });
}
function alertStop({ token, stopped = false, bad = false }) {
  return layout({
    path: '/alerts/stop', noindex: true, title: 'Stop Price Alert | RideWithByron', description: '',
    body: `${head('Price alert', stopped ? 'Alert stopped' : 'Stop this price alert?')}<div class="wrap sec"><div class="block" style="margin-top:0;max-width:640px">
${bad ? '<div class="notice">That link isn’t valid. If you’re still getting texts you don’t want, reply STOP or tell Byron directly.</div>'
    : stopped ? '<p>That alert is off. You won’t be contacted about price changes on that unit.</p>'
      : `<form method="post" action="/alerts/stop"><input type="hidden" name="t" value="${esc(token)}"><p>You’ll no longer be told about price changes on that unit.</p><button class="btn btn-primary" type="submit">Stop This Alert</button></form>`}</div></div>`,
  });
}

// ---------------------------------------------------------------- trade-in
const CONDITIONS = { excellent: 'Excellent', good: 'Good', fair: 'Fair', rough: 'Needs work' };
const OWE = { no: 'Paid off', yes: 'Still owe on it', unsure: 'Not sure' };
function tradeIn({ unit = null, errors = {}, values = {}, sent = null } = {}) {
  const photos = shop.photosEnabled();
  return layout({
    path: '/trade-in', canonical: '/trade-in', noindex: !!unit || !!sent,
    title: 'Value My Trade | Byron Green, Shoals Outdoor Sports Florence, AL', description: 'Tell Byron Green about your side-by-side, ATV, boat or mower and get a real trade-in evaluation from Shoals Outdoor Sports in Florence, AL.',
    body: `${head('Trade-in evaluation', 'Value my trade', 'Tell Byron what you have. He’ll look it over and come back with a real number — not an automated guess.')}
<div class="wrap sec"><div style="max-width:720px">${sent ? done(sent) : `<form class="form block" style="margin-top:0" method="post" action="/trade-in" data-attr novalidate${photos ? ' enctype="multipart/form-data"' : ''}>
${unit ? `<input type="hidden" name="unit" value="${unit.guid}"><div class="veh">Trading toward: <b>${esc(unit.title)}</b> <span class="muted">· Stock #${esc(unit.stock_number)}</span></div>` : ''}
<div class="two"><label class="f">Year<input name="t_year" inputmode="numeric" maxlength="4" value="${esc(values.t_year)}">${err(errors, 't_year')}</label><label class="f">Make<input name="t_make" maxlength="40" value="${esc(values.t_make)}">${err(errors, 't_make')}</label></div>
<label class="f">Model and trim<input name="t_model" maxlength="80" value="${esc(values.t_model)}">${err(errors, 't_model')}</label>
<div class="two"><label class="f">Hours or miles<input name="t_use" maxlength="40" placeholder="e.g. 240 hrs / 1,900 mi" value="${esc(values.t_use)}"></label><label class="f">Condition<select name="t_condition"><option value="">Choose</option>${Object.entries(CONDITIONS).map(([k, v]) => `<option value="${k}"${values.t_condition === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label></div>
<fieldset class="opts"><legend>Loan on it?</legend><div class="row">${Object.entries(OWE).map(([k, v]) => `<label><input type="radio" name="t_owe" value="${k}"${values.t_owe === k ? ' checked' : ''}>${v}</label>`).join('')}</div></fieldset>
<label class="f">Accessories, damage, anything else <span style="text-transform:none;letter-spacing:0">(optional)</span><textarea name="message" maxlength="1000">${esc(values.message)}</textarea></label>
${photos ? `<label class="f">Photos <span style="text-transform:none;letter-spacing:0">(optional, up to ${shop.PHOTO_MAX})</span><input type="file" name="photos" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple>${err(errors, 'photos')}</label><p class="fine">Photos are private: only Byron can open them. They are never shown on this site.</p>`
    : '<p class="fine">Byron will ask you for a few photos by text after he gets this.</p>'}
${contactFields({ errors, values, email: true })}<div class="err" role="alert">${esc(errors.form || '')}</div>
<button class="btn btn-primary btn-block" type="submit">Send My Trade to Byron</button>
<p class="fine" style="text-align:center">A trade value is confirmed by the dealership after seeing the machine. Nothing here is an offer.</p></form>`}</div></div>`,
  });
}

// ---------------------------------------------------------------- fleet
const FLEET_WHEN = { now: 'As soon as possible', quarter: 'Within 3 months', year: 'This year', budget: 'Budgeting for later' };
function fleet({ errors = {}, values = {}, sent = null } = {}) {
  return layout({
    path: '/fleet', canonical: '/fleet', noindex: !!sent,
    title: 'Fleet & Multi-Unit Sales | Byron Green, Shoals Outdoor Sports Florence, AL', description: 'Side-by-sides, ATVs, mowers and trailers for farms, businesses, municipalities and organizations. Request an itemized fleet proposal from Byron Green in Florence, AL.',
    body: `${head('Farms · businesses · agencies · organizations', 'Fleet and multi-unit sales', 'Buying more than one, or buying for an organization? Tell Byron what you need. He’ll check what’s on the Florence lot and send an itemized proposal.')}
<div class="wrap sec split"><div>${sent ? done(sent) : `<form class="form block" style="margin-top:0" method="post" action="/fleet" data-attr novalidate>
<label class="f">Organization<input name="f_org" maxlength="100" autocomplete="organization" required value="${esc(values.f_org)}">${err(errors, 'f_org')}</label>
<div class="two"><label class="f">How many units?<input name="f_qty" inputmode="numeric" maxlength="4" required value="${esc(values.f_qty)}">${err(errors, 'f_qty')}</label><label class="f">Delivery ZIP<input name="zip" inputmode="numeric" maxlength="10" autocomplete="postal-code" value="${esc(values.zip)}">${err(errors, 'zip')}</label></div>
<label class="f">What will they be used for?<textarea name="f_use" maxlength="600" required placeholder="e.g. grounds crew, 2 crew machines and 1 with a dump bed">${esc(values.f_use)}</textarea>${err(errors, 'f_use')}</label>
<label class="f">Accessories or upfitting <span style="text-transform:none;letter-spacing:0">(optional)</span><input name="f_acc" maxlength="300" placeholder="Roofs, windshields, winches, light bars…" value="${esc(values.f_acc)}"></label>
<label class="f">Timeline<select name="f_when"><option value="">Choose</option>${Object.entries(FLEET_WHEN).map(([k, v]) => `<option value="${k}"${values.f_when === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
${contactFields({ errors, values, email: true })}<div class="err" role="alert">${esc(errors.form || '')}</div>
<button class="btn btn-primary btn-block" type="submit">Request a Fleet Proposal</button>
<p class="fine" style="text-align:center">Goes straight to Byron Green — not a call center.</p></form>`}</div>
<div><div class="contact-card"><h2>What you’ll get</h2><ul style="margin:10px 0 0;padding-left:18px;color:#d9dee6;line-height:1.7"><li>Units checked against what’s actually in stock in Florence</li><li>An itemized, printable proposal — each line a confirmed number</li><li>One contact from first call to delivery</li></ul>
<p class="muted small" style="margin-top:12px">Proposals list only figures Byron has confirmed with the dealership. Anything still open is marked “to be confirmed”, never estimated.</p></div></div></div>`,
  });
}

// ---------------------------------------------------------------- buyer guides
function guidesIndex() {
  return layout({
    path: '/guides', canonical: '/guides', title: 'Buyer Guides | Side-by-Sides, ATVs & Trailers | RideWithByron', description: 'Plain-language buyer guides from Byron Green: Ranger comparisons, NorthStar trims, youth models, farm use, trailer sizing, budgeting and out-the-door pricing.',
    body: `${head('Plain answers', 'Buyer guides', 'Short guides for the questions Byron hears most, each tied to what’s in stock in Florence today.')}
<div class="wrap sec"><div class="linkcards">${GUIDES.map((g) => `<a href="/guides/${g.slug}"><b>${esc(g.title)}</b><span>${esc(g.intro.slice(0, 120))}…</span></a>`).join('')}</div></div>`,
  });
}
async function guide(g) {
  const all = await inv.allPublic();
  const c = content();
  const sides = [];
  for (const s of g.sides) {
    const units = all.filter(s.match);
    const priced = units.filter((u) => u.price != null).map((u) => u.price).sort((x, y) => x - y);
    const seats = [...new Set(units.map((u) => u.seats).filter(Boolean))].sort((x, y) => x - y);
    const rep = units.find((u) => u.details && Object.values((u.data && u.data.keySpecs) || {}).some(Boolean)) || null;
    sides.push({ ...s, units, priced, seats, rep });
  }
  const ks = (s) => (s.rep && s.rep.data.keySpecs) || {};
  const specRows = SPEC_ROWS.filter(([k]) => sides.some((s) => ks(s)[k]));
  const row = (label, f) => `<tr><th scope="row">${esc(label)}</th>${sides.map((s) => `<td>${f(s)}</td>`).join('')}</tr>`;
  const live = !sides.length ? '' : `<h2>In stock in Florence right now</h2>
<div class="cmp-wrap" tabindex="0" role="region" aria-label="Live inventory comparison"><table class="cmp" style="--n:${sides.length}"><thead><tr><th scope="row"><span class="sr">Measure</span></th>${sides.map((s) => `<td><b>${esc(s.label)}</b></td>`).join('')}</tr></thead><tbody>
${row('In stock', (s) => `${s.units.length}`)}
${row('Published prices', (s) => (s.priced.length ? `${money(s.priced[0])}${s.priced.length > 1 && s.priced[s.priced.length - 1] !== s.priced[0] ? ' – ' + money(s.priced[s.priced.length - 1]) : ''}<br><span class="small muted">${s.priced.length} of ${s.units.length} with a published price</span>` : s.units.length ? '<span class="unk">None published — ask Byron</span>' : '—'))}
${row('Seating listed', (s) => (s.seats.length ? esc(s.seats.join(', ')) : s.units.length ? UNK : '—'))}
${specRows.map(([k, label]) => row(label, (s) => (ks(s)[k] ? `${esc(String(ks(s)[k]).slice(0, 90))}<br><span class="small muted">stock #${esc(s.rep.stock_number)}</span>` : s.units.length ? UNK : '—'))).join('')}
</tbody></table></div>
<p class="fine" style="margin-top:10px">Counts and prices are live. Specification figures are quoted from the dealership’s listing for the stock number shown and can differ by trim and model year. They have not been checked against the manufacturer’s published specifications here — where the listing is silent, this page says “Not confirmed here”. Ask Byron to confirm anything that matters to your decision.</p>
${sides.filter((s) => s.units.length).map((s) => `<h3 style="margin:26px 0 12px">${esc(s.label)} <span class="muted small">· ${s.units.length} in stock</span></h3><div class="grid four">${s.units.slice(0, 4).map((u) => card(u)).join('')}</div>`).join('')}
${sides.every((s) => !s.units.length) ? '<div class="empty">None of these are on the Florence lot today. Ask Byron — he knows what’s on the way.</div>' : ''}`;
  const fees = g.slug === 'out-the-door-pricing' && c.showNoFees ? '<h2>Dealer fees</h2><p>Shoals Outdoor Sports gives its best price up front, with no dealer fees. Byron will show you every line.</p>' : '';
  const stories = (c.testimonials || []).length ? `<h2>From customers</h2><div class="grid">${c.testimonials.slice(0, 3).map((x) => `<blockquote class="quote"><p>“${esc(x.quote)}”</p><footer>— ${esc(x.name)}${x.detail ? ', ' + esc(x.detail) : ''}</footer></blockquote>`).join('')}</div>` : '';
  return layout({
    path: `/guides/${g.slug}`, canonical: `/guides/${g.slug}`, title: `${g.title} | Buyer Guide | RideWithByron`, description: g.description,
    head: ui.jsonLd({ '@context': 'https://schema.org', '@type': 'Article', headline: g.title, description: g.description, author: { '@type': 'Person', name: 'Byron Green' }, mainEntityOfPage: `${config.siteUrl}/guides/${g.slug}` }),
    body: `${head('Buyer guide', g.title, esc(g.intro))}
<div class="wrap sec"><div class="crumbs"><a href="/">Home</a> / <a href="/guides">Buyer guides</a></div>
<div class="prose" style="max-width:none">${g.sections.map(([h, p]) => `<h2>${esc(h)}</h2><p style="max-width:72ch">${esc(p)}</p>`).join('')}${fees}${live}${stories}</div>
<div class="block" style="max-width:640px"><h2>Want a straight answer for your situation?</h2><div class="btns" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap">${leadBtn('question', 'Ask Byron', 'btn btn-primary')}<a class="btn btn-ghost" href="/find-my-ride">Find My Ride</a>${leadBtn('quote', 'Get My Out-the-Door Price', 'btn btn-ghost')}</div></div></div>`,
  });
}

// ---------------------------------------------------------------- fleet proposal (admin)
const pq = (p) => new URLSearchParams(Object.entries(p).filter(([, v]) => v !== '' && v != null)).toString();
function proposalForm(p, built) {
  const v = (k) => esc(p[k] || '');
  const unitRows = Array.from({ length: 8 }, (_, i) => i + 1).map((i) => {
    const l = built.lines.find((x) => x.kind === 'unit' && p[`s${i}`] && x.stock.toUpperCase() === String(p[`s${i}`]).trim().toUpperCase());
    return `<tr><td><input name="s${i}" value="${v(`s${i}`)}" placeholder="Stock #" style="max-width:130px"></td><td>${l ? (l.found ? `${esc(l.title)}${l.color ? ' · ' + esc(l.color) : ''}<br><span class="small muted">Published price: ${l.published != null ? money(l.published) : 'none'} (reference only)</span>` : '<span class="pill bad">not in current inventory</span>') : ''}</td><td><input name="q${i}" value="${v(`q${i}`) || ''}" placeholder="1" inputmode="numeric" style="max-width:70px"></td><td><input name="p${i}" value="${v(`p${i}`)}" placeholder="Confirmed each" inputmode="decimal" style="max-width:150px"></td></tr>`;
  }).join('');
  const itemRows = Array.from({ length: 6 }, (_, i) => i + 1).map((i) => `<tr><td colspan="2"><input name="i${i}" value="${v(`i${i}`)}" placeholder="Accessory, freight, tax, title, delivery…"></td><td><input name="iq${i}" value="${v(`iq${i}`)}" placeholder="1" inputmode="numeric" style="max-width:70px"></td><td><input name="ip${i}" value="${v(`ip${i}`)}" placeholder="Confirmed each" inputmode="decimal" style="max-width:150px"></td></tr>`).join('');
  return `<h2 style="margin-top:0">Fleet proposal</h2>
<p class="muted">Type stock numbers and the prices you have <b>confirmed</b>. Published prices are shown beside each unit for reference and are never copied in. A line without a confirmed price prints as “To be confirmed”. Nothing is saved here — bookmark the page address to keep a draft.</p>
<form method="get" action="/admin/proposal" class="form">
<div class="two"><label class="f">Organization<input name="org" value="${v('org')}"></label><label class="f">Contact<input name="contact" value="${v('contact')}"></label></div>
<div class="two"><label class="f">Delivery ZIP<input name="zip" value="${v('zip')}"></label><label class="f">Good through<input name="valid" value="${v('valid')}" placeholder="e.g. Jan 15"></label></div>
<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Stock #</th><th>Unit</th><th>Qty</th><th>Confirmed price (each)</th></tr></thead><tbody>${unitRows}<tr><th colspan="4">Other lines</th></tr>${itemRows}</tbody></table></div>
<label class="f">Notes on the proposal<textarea name="notes" maxlength="600">${v('notes')}</textarea></label>
<div class="inline"><button class="btn btn-primary" type="submit">Update</button>${built.lines.length ? `<a class="btn btn-ghost" target="_blank" href="/admin/proposal/print?${esc(pq(p))}">Open printable proposal</a>` : ''}</div>
${built.lines.length ? `<p class="${built.complete ? 'muted' : 'err'}" style="margin-top:10px">${built.complete ? `All ${built.lines.length} lines confirmed — total ${money(built.subtotal)}.` : `${built.open} of ${built.lines.length} lines still need a confirmed price or a unit that is in stock. The printed proposal will say so and won’t show a grand total.`}</p>` : ''}
</form>`;
}
function proposalPrint(b) {
  const D = config.dealership;
  const m = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const tbc = '<i>To be confirmed</i>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Proposal — ${esc(b.org || 'Fleet')}</title>
<style>body{font:15px/1.5 system-ui,Segoe UI,Arial,sans-serif;color:#111;max-width:820px;margin:28px auto;padding:0 20px}h1{font-size:24px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:18px 0}th,td{border-bottom:1px solid #ccc;padding:8px 6px;text-align:left;vertical-align:top}td.n,th.n{text-align:right;white-space:nowrap}.muted{color:#555;font-size:13px}.top{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap}.warn{border:1px solid #b45309;padding:8px 10px;margin:12px 0}@media print{.noprint{display:none}body{margin:0}}</style></head><body>
<p class="noprint"><button onclick="print()">Print</button></p>
<div class="top"><div><h1>Proposal</h1><div>Prepared for <b>${esc(b.org || '—')}</b>${b.contact ? ' · ' + esc(b.contact) : ''}</div>${b.zip ? `<div class="muted">Delivery ZIP ${esc(b.zip)}</div>` : ''}</div>
<div style="text-align:right"><b>Byron Green</b><br>${esc(D.locationName)}<br>${esc(D.street)}, ${esc(D.city)}, ${D.region} ${D.zip}${ui.directPhone() ? '<br>' + esc(ui.fmtPhone(ui.directPhone())) : ''}<br><span class="muted">${new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', dateStyle: 'long' }).format(new Date())}</span></div></div>
<table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Each</th><th class="n">Line total</th></tr></thead><tbody>
${b.lines.map((l) => `<tr><td>${esc(l.title)}${l.kind === 'unit' ? `<br><span class="muted">Stock #${esc(l.stock)}${l.color ? ' · ' + esc(l.color) : ''}${l.found ? '' : ' · availability to be confirmed'}</span>` : ''}</td><td class="n">${l.qty}</td><td class="n">${l.each == null ? tbc : m(l.each)}</td><td class="n">${l.total == null ? tbc : m(l.total)}</td></tr>`).join('')}
<tr><th colspan="3" class="n">${b.complete ? 'Total' : 'Subtotal of confirmed lines'}</th><th class="n">${m(b.subtotal)}</th></tr></tbody></table>
${b.complete ? '' : `<div class="warn"><b>Not a complete total.</b> ${b.open} line${b.open === 1 ? ' is' : 's are'} still to be confirmed and ${b.open === 1 ? 'is' : 'are'} not included above.</div>`}
${b.notes ? `<p>${esc(b.notes)}</p>` : ''}
<p class="muted">${b.valid ? `Figures good through ${esc(b.valid)}. ` : ''}Units are subject to prior sale. Every figure shown was confirmed by Byron Green with Shoals Outdoor Sports; lines marked “to be confirmed” are not offers. Items not listed (including tax, title and registration, unless shown as a line) are not included. All sales are completed through Shoals Outdoor Sports.</p>
</body></html>`;
}

export { findMyRide, compare, saved, unitTools, cardTools, alertResult, alertStop, tradeIn, fleet, guidesIndex, guide, proposalForm, proposalPrint, CONDITIONS, OWE, FLEET_WHEN };
