// Evidence rules for equipment labels — the single definition used for badges on cards and
// unit pages, for the "Features" filter, and for the counts beside it.
//
// A label is shown only when one of these establishes it for that exact machine:
//   1. the unit's own configuration name (e.g. a "NorthStar" trim is a factory cab with heat and A/C);
//   2. a row of the specification table on the unit's own, identity-verified dealer page;
//   3. the dealer's own statement about the unit (its note, price note, option list, comments).
// Manufacturer marketing copy is never evidence: "you and your crew", "connect your trailer",
// "available heated seats" describe a model line, not what is on this machine. Anything that
// reads as optional, available, compatible, "ready" or sold separately is rejected.
// When nothing establishes a label, the unit simply does not carry it: unknown beats wrong.

const LABELS = ['Power Steering', 'Enclosed Cab', 'Heat & A/C', 'Winch', 'Ride Command', 'Roof', 'Crew / 4+ Seats', 'Trailer Included'];

// A clause containing any of these does not establish equipment.
const NEG = /\b(optional|options?\b(?! included)|available|accessor(?:y|ies)|sold separately|not included|n\/a|none|ready|compatible|prep(?:ped)?|pre-?wired|upgrade|add(?:-| )on|extra cost|additional (?:cost|charge)|capable|capability|capacity|not (?:equipped|installed)|without|w\/o)\b|^\s*no\b/i;
const clauses = (v) => String(v || '').split(/\s·\s|[;!\n]|\.(?=\s|$)|,\s/).map((c) => c.trim()).filter(Boolean);
const sentences = (v) => String(v || '').split(/\s·\s|[;!\n]|\.(?=\s|$)/).map((c) => c.trim()).filter(Boolean);

// Specification rows. `key`+`val`: the row is about the feature and its value confirms it.
// `any`: a value in any row that plainly names the installed feature.
const SPEC_RULES = {
  'Power Steering': { key: /steering/i, val: /\b(eps|electronic power steering|power steering)\b/i, any: /\b(electronic power steering|high-output eps)\b/i },
  'Winch': { key: /\bwinch\b/i, val: /\d|\bwinch\b|\bstandard\b|\byes\b/i, any: /\b[\d,]+[\s-]*lb\.?\s+(?:[\w-]+\s+){0,3}winch\b|\bwinch with\b/i },
  'Heat & A/C': { key: /\b(hvac|climate|air condition\w*|heat\w*)\b/i, val: /\bhvac\b|air condition|\bstandard\b|\byes\b|heat\w*\s*(?:and|&|\/)\s*(?:a\/c|air)/i, any: /\bhvac\b|heat(?:ing|er)?\s*(?:and|&|\/)\s*(?:a\/c|air condition\w*)/i },
  'Ride Command': { key: /ride command/i, val: /\S/, any: /ride command/i },
  'Roof': { key: /^roof(?: type)?$/i, val: /\S/, any: /\b(?:poly|sport|aluminum|hard|premium|bimini)\s+(?:sport\s+)?(?:roof|top)\b/i },
  'Enclosed Cab': { key: /^cab(?: type| system)?$/i, val: /\b(full|fully|enclosed)\b/i, any: /\b(?:fully[- ])?enclosed cab\b|\bfull cab\b/i },
};

// The dealer saying, in so many words, that a trailer comes with this unit.
const TRAILER_YES = [
  /\binclud(?:es?|ed|ing)\b[^.;!\n]*\btrailers?\b/i,
  /\btrailers?\s+(?:is\s+|are\s+)?included\b/i,
  /\b(?:comes|sold|packaged)\s+with\s+(?:a\s+|an\s+|the\s+|[\w.'-]+\s+){0,3}trailer\b/i,
  /\bw\/\s?(?:[\w.'-]+\s+){0,2}trailer\b/i,
];
const TRAILER_NO = /not includ|sold separately|optional|available|extra|additional (?:cost|charge)|separately|trailers?\s+(?:is\s+|are\s+)?(?:not|extra|optional|available|sold)|\btow|\bhaul|\bhitch|\breceiver|\bconnect|\bcapacity/i;
// A line of the dealer's own equipment list that simply names a trailer ("20FT MARINE MASTER TRAILER").
const TRAILER_LINE = /^(?:\d+\s*(?:ft|foot|')\.?\s*)?[\w .'"/&-]{0,40}\btrailer$/i;

/**
 * Evidence found on one unit's own verified page. Stored with the page so lists and filters
 * never have to open full spec tables.  -> { 'Winch': 'Specification “Winch”: …', … }
 */
export function pageEvidence(d) {
  const found = {};
  const put = (label, why) => { if (!(label in found)) found[label] = why.slice(0, 200); };
  for (const g of d.specs || []) {
    for (const [k, v] of g.rows) {
      for (const [label, r] of Object.entries(SPEC_RULES)) {
        for (const c of clauses(v)) {
          if (NEG.test(c)) continue;
          if ((r.key.test(k) && r.val.test(c)) || r.any.test(c)) put(label, `Specification “${k}”: ${c}`);
        }
      }
    }
  }
  // Options listed on the unit by the dealer (installed on this machine).
  for (const o of d.options || []) {
    if (NEG.test(o)) continue;
    if (/\bwinch\b/i.test(o)) put('Winch', `Dealer option: ${o}`);
    if (/\b(?:roof|top)\b/i.test(o) && !/roof rack|soft top/i.test(o)) put('Roof', `Dealer option: ${o}`);
    if (/\btrailer$/i.test(o.trim())) put('Trailer Included', `Dealer option: ${o}`);
  }
  const t = trailerStatement([d.dealerNote, d.price && d.price.note, d.description]);
  if (t) put('Trailer Included', t);
  return found;
}

/** The dealer's explicit statement that a trailer is part of this unit, or null. */
function trailerStatement(texts, { lines = true } = {}) {
  for (const raw of texts) {
    for (const s of sentences(raw)) {
      if (TRAILER_NO.test(s)) continue;
      if (TRAILER_YES.some((re) => re.test(s))) return `Dealer statement: ${s}`;
      if (lines && s.length <= 60 && TRAILER_LINE.test(s)) return `Dealer equipment list: ${s}`;
    }
  }
  return null;
}

const BOATISH = /^(Boats|Pontoons|Personal Watercraft)$/;
// Model names that spell out a multi-row cab: "Crew", "XP 4", "PRO XP 4", "MAX".
const CREW_NAME = /\bcrew\b|\b(?:xp|pro|pro xp|pro r|pro s|turbo r|turbo|trail|adv|xc)\s+[456]\b|\bmax\b/i;

/**
 * Everything established about one unit.
 * @param u a unit row: { make, model, model_type, vtype, seats, dealerNote | data.dealerNote, details: { evidence } }
 * @returns {{ features: {label:string, why:string}[], flags: string[] }}
 *   flags = contradictions an administrator should look at (the label is withheld when one applies).
 */
export function unitEvidence(u) {
  const found = {};
  const flags = [];
  const put = (label, why) => { if (!(label in found)) found[label] = why; };
  const model = `${u.model || ''}`;
  const page = (u.details && u.details.evidence) || {};
  const seats = u.seats ?? null;
  const isTrailer = u.vtype === 'Trailers';

  // 1. configuration name
  if (/polaris/i.test(u.make || '') && /\bnorthstar\b/i.test(model)) { put('Enclosed Cab', 'NorthStar trim (factory enclosed cab)'); put('Heat & A/C', 'NorthStar trim (factory heat and air conditioning)'); }
  if (/\bEPS\b/.test(model) || /\bpower steering\b/i.test(model)) put('Power Steering', `Model name: ${model}`);
  if (/ride command/i.test(model)) put('Ride Command', `Model name: ${model}`);

  // 2 + 3. the unit's own page, and the dealer's note carried with the inventory record
  for (const [label, why] of Object.entries(page)) if (label !== 'Trailer Included') put(label, why);
  if (!isTrailer) {
    // Lists and counts carry the dealer's note; statements on the unit's page were weighed when it was read.
    const note = u.dealerNote ?? (u.data && u.data.dealerNote) ?? null;
    const boat = BOATISH.test(u.vtype || '');
    const t = page['Trailer Included'] || trailerStatement([note], { lines: boat });
    // An equipment-list line only counts on a boat package; on anything else it must be a full statement.
    if (t && (boat || !/^Dealer equipment list/.test(t))) put('Trailer Included', t);
  }

  // Crew: verified seating decides; the configuration name stands in only when seating is not published.
  if (u.vtype === 'Side-by-Sides') {
    const named = CREW_NAME.test(model) || /\bcrew\b/i.test(u.model_type || '');
    const regular = /regular cab/i.test(u.model_type || '') && !/\bcrew\b/i.test(model);
    if (seats != null) {
      if (seats >= 4) { put('Crew / 4+ Seats', `Verified seating: ${seats}`); if (regular) flags.push(`Listed as Regular Cab but its page says ${seats} seats`); }
      else if (named) flags.push(`Named as a crew model but its page says ${seats} seats`);
    } else if (named && !regular) put('Crew / 4+ Seats', `Crew configuration: ${[u.model, u.model_type].filter(Boolean).join(' · ')}`);
    else if (named && regular) flags.push('Model name says crew but it is listed as Regular Cab; seating not yet verified');
  }
  return { features: LABELS.filter((l) => l in found).map((label) => ({ label, why: found[label] })), flags };
}

export const unitFeatures = (u) => unitEvidence(u).features.map((f) => f.label);
export { LABELS };
