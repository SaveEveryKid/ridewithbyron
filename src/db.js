// Thin async layer over Cloudflare D1 (the tests run the same code over a local SQLite shim).
// The schema creates itself on first use, the way Torque CRM's does — there is no migration step.

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS units (
    guid TEXT PRIMARY KEY,
    source_url TEXT NOT NULL,
    status TEXT NOT NULL,
    status_reason TEXT,
    location_name TEXT,
    location_ids TEXT,
    availability TEXT,
    slug TEXT,
    title TEXT, year INTEGER, make TEXT, model TEXT, family TEXT, vtype TEXT,
    condition TEXT, stock_number TEXT, vin TEXT, category TEXT, model_type TEXT, color TEXT,
    price INTEGER, msrp INTEGER, on_sale INTEGER DEFAULT 0, seats INTEGER,
    data TEXT,
    content_hash TEXT,
    first_seen TEXT, first_active TEXT, last_checked TEXT, last_verified TEXT, last_changed TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS units_status ON units(status)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS units_slug ON units(slug) WHERE slug IS NOT NULL`,
  // Presentation overrides live apart from source data so a sync can never clobber them (and vice versa).
  `CREATE TABLE IF NOT EXISTS overrides (guid TEXT PRIMARY KEY, featured INTEGER DEFAULT 0, hidden INTEGER DEFAULT 0, badge TEXT, note TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS sync_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT, finished_at TEXT, trigger TEXT, status TEXT,
    source_count INTEGER, added INTEGER DEFAULT 0, updated INTEGER DEFAULT 0, price_changes INTEGER DEFAULT 0,
    removed INTEGER DEFAULT 0, quarantined INTEGER DEFAULT 0, errors INTEGER DEFAULT 0, message TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS sync_log (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER, at TEXT, level TEXT, guid TEXT, message TEXT)`,
  `CREATE INDEX IF NOT EXISTS sync_log_run ON sync_log(run_id)`,
  `CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL,
    intent TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, phone_e164 TEXT, email TEXT, message TEXT, preferred_time TEXT,
    unit_guid TEXT, vehicle TEXT, stock_number TEXT, vehicle_url TEXT,
    source TEXT, attribution TEXT, page_url TEXT, consent_text TEXT, ip_hash TEXT, user_agent TEXT, dedupe_key TEXT,
    crm_status TEXT DEFAULT 'pending', crm_attempts INTEGER DEFAULT 0, crm_last_error TEXT, crm_next_attempt TEXT, crm_delivered_at TEXT, crm_ref TEXT,
    notify_status TEXT DEFAULT 'pending', handled INTEGER DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS leads_created ON leads(created_at)`,
  `CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, day TEXT, type TEXT, path TEXT, unit_guid TEXT, source TEXT, visitor TEXT)`,
  `CREATE INDEX IF NOT EXISTS events_day ON events(day)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS error_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, scope TEXT, message TEXT, detail TEXT)`,
  `CREATE TABLE IF NOT EXISTS rate (k TEXT PRIMARY KEY, n INTEGER NOT NULL, exp INTEGER NOT NULL)`,
  // Community page: ride videos, topics and replies (one table; a topic has no parent), reports, blocks, video submissions.
  `CREATE TABLE IF NOT EXISTS community_videos (id INTEGER PRIMARY KEY AUTOINCREMENT, youtube_id TEXT NOT NULL, title TEXT, credit TEXT, created_at TEXT, hidden INTEGER DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS community_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, topic_id INTEGER, parent_id INTEGER, title TEXT, author TEXT NOT NULL, body TEXT NOT NULL,
    created_at TEXT NOT NULL, status TEXT NOT NULL, hold_reason TEXT, visitor TEXT, ipk TEXT,
    staff INTEGER DEFAULT 0, approved INTEGER DEFAULT 0, reports INTEGER DEFAULT 0, locked INTEGER DEFAULT 0, last_activity TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS community_posts_topic ON community_posts(topic_id, status)`,
  `CREATE INDEX IF NOT EXISTS community_posts_visitor ON community_posts(visitor)`,
  `CREATE TABLE IF NOT EXISTS community_reports (post_id INTEGER NOT NULL, visitor TEXT NOT NULL, at TEXT, PRIMARY KEY (post_id, visitor))`,
  `CREATE TABLE IF NOT EXISTS community_blocks (who TEXT PRIMARY KEY, at TEXT, note TEXT)`,
  `CREATE TABLE IF NOT EXISTS community_submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT, name TEXT, contact TEXT, url TEXT, note TEXT, status TEXT)`,
  // Specs/features read from dealer unit pages, one row per year|make|model, shared by every unit of that model.
  // What a buyer adds to a quote or visit request, kept beside the lead (a separate table: no change to `leads`).
  `CREATE TABLE IF NOT EXISTS lead_extra (lead_id INTEGER PRIMARY KEY, zip TEXT, trade_in TEXT, unit_status TEXT, visit_day TEXT, visit_window TEXT)`,
  // Price-drop alerts a buyer asked for on one unit (explicit opt-in; one active alert per unit and phone).
  `CREATE TABLE IF NOT EXISTS price_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, guid TEXT NOT NULL, stock_number TEXT, vehicle TEXT,
     name TEXT, phone_e164 TEXT NOT NULL, base_price INTEGER NOT NULL, last_price INTEGER NOT NULL, status TEXT NOT NULL, consent_text TEXT,
     created_at TEXT, notified_at TEXT, ended_at TEXT, notices INTEGER DEFAULT 0, ip_hash TEXT)`,
  `CREATE INDEX IF NOT EXISTS price_alerts_unit ON price_alerts(guid, phone_e164, status)`,
  // Private files sent with a lead (trade-in photos). The file itself lives in the R2 bucket; this is the index.
  `CREATE TABLE IF NOT EXISTS lead_files (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL, key TEXT NOT NULL, type TEXT, size INTEGER, created_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS lead_files_lead ON lead_files(lead_id)`,
  // Legacy (v1): one page per year/make/model, shared across units. No longer read or written — it mixed
  // one unit's stock number, color and equipment into its siblings. Left in place so nothing is destroyed.
  `CREATE TABLE IF NOT EXISTS model_details (k TEXT PRIMARY KEY, ok INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0, fetched_at TEXT, seats INTEGER, source_url TEXT, data TEXT)`,
  // Details from each unit's own dealer page, kept only after the page proves it is that unit (see sync/details.js).
  `CREATE TABLE IF NOT EXISTS unit_details (guid TEXT PRIMARY KEY, v INTEGER NOT NULL, status TEXT NOT NULL, attempts INTEGER DEFAULT 0, fetched_at TEXT,
     unit_hash TEXT, page_stock TEXT, page_vin TEXT, problem TEXT, seats INTEGER, price_hidden INTEGER DEFAULT 0, source_url TEXT, summary TEXT, data TEXT)`,
];

let d1 = null;
let ready = false;
let settings = {};

export const now = () => new Date().toISOString();

/** `@name` placeholders -> positional `?` (D1 has no named parameters). Arrays pass through. */
function compile(sql, params) {
  if (Array.isArray(params) || params == null) return [sql, params || []];
  const values = [];
  const text = sql.replace(/@([a-zA-Z_]\w*)/g, (m, name) => {
    if (!(name in params)) throw new Error(`Missing SQL parameter @${name}`);
    values.push(params[name]);
    return '?';
  });
  return [text, values];
}
const clean = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
function stmt(sql, params) {
  const [text, values] = compile(sql, params);
  const s = d1.prepare(text);
  return values.length ? s.bind(...values.map(clean)) : s;
}

export const q = {
  all: async (sql, params) => (await stmt(sql, params).all()).results || [],
  get: async (sql, params) => (await stmt(sql, params).first()) || undefined,
  run: async (sql, params) => { const r = await stmt(sql, params).run(); return { lastId: r.meta && r.meta.last_row_id, changes: r.meta && r.meta.changes }; },
  /** Many statements in one round trip (and one transaction). Chunked to stay inside D1's limits. */
  batch: async (list) => { for (let i = 0; i < list.length; i += 50) await d1.batch(list.slice(i, i + 50).map(([sql, params]) => stmt(sql, params))); },
};

/** Bind the database for this request, create tables once per isolate, and load the small settings table. */
export async function useDb(database) {
  if (d1 !== database) { d1 = database; ready = false; }
  if (!d1) throw new Error('No database. Create a D1 database named "ridewithbyron" (see the README).');
  if (!ready) { await d1.batch(SCHEMA.map((s) => d1.prepare(s))); ready = true; }
  settings = {};
  for (const r of await q.all('SELECT key, value FROM settings')) { try { settings[r.key] = JSON.parse(r.value); } catch { /* ignore a bad row */ } }
}

/** Settings are read from the per-request snapshot (synchronous, so templates can use them). */
export const getSetting = (key, fallback = null) => (key in settings && settings[key] !== null ? settings[key] : fallback);
export async function setSetting(key, value) {
  settings[key] = value;
  await q.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, JSON.stringify(value)]);
}

export async function logError(scope, err, detail) {
  const message = err && err.message ? err.message : String(err);
  console.error(`[error] ${scope}: ${message}`);
  try {
    await q.batch([
      ['INSERT INTO error_log(at,scope,message,detail) VALUES(?,?,?,?)', [now(), scope, message.slice(0, 500), String(detail || (err && err.stack) || '').slice(0, 2000)]],
      ['DELETE FROM error_log WHERE id < (SELECT MAX(id) FROM error_log) - 300', []],
    ]);
  } catch { /* never throw from the logger */ }
}

/**
 * Fixed-window rate limit kept in D1. Returns true when the caller is over the limit.
 * One statement; good enough for form and sign-in abuse without any extra Cloudflare product.
 */
export async function overLimit(scope, who, limit, windowSeconds) {
  const t = Math.floor(Date.now() / 1000);
  const k = `${scope}:${who}:${Math.floor(t / windowSeconds)}`;
  const r = await q.get('INSERT INTO rate(k,n,exp) VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=n+1 RETURNING n', [k, t + windowSeconds * 2]);
  if (Math.random() < 0.02) await q.run('DELETE FROM rate WHERE exp < ?', [t]).catch(() => {});
  return (r ? r.n : 1) > limit;
}
