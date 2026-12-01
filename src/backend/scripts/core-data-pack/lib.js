/**
 * Shared pieces of the core business data pack builder (scripts/build-core-data-pack.js).
 *
 *   - the database connection, which refuses anything but a local database with "qa" in its name;
 *   - the change log: a trigger on every table that writes each insert, update and delete to "_cb_log" with
 *     the number of the step that was running, so the pack is exactly what the application itself wrote;
 *   - the step queue: every action of the 90 days has the business time it stands for. Steps run in that order,
 *     so document numbers, stock history and the journal all rise with time;
 *   - a small API client that signs in as the pack's own staff.
 */
import pg from 'pg';

export const DB_URL = process.env.DATABASE_URL || '';
export function assertQaDatabase(url = DB_URL) {
  let u;
  try { u = new URL(url); } catch { throw new Error('DATABASE_URL is not set'); }
  const name = u.pathname.replace(/^\//, '');
  if (!['localhost', '127.0.0.1', '::1'].includes(u.hostname) || !/qa/i.test(name)) {
    throw new Error(`Refusing to run: DATABASE_URL must be a local database with "qa" in its name (got ${u.hostname}/${name}).`);
  }
  return name;
}

let pool = null;
export function db() {
  if (!pool) { assertQaDatabase(); pool = new pg.Pool({ connectionString: DB_URL, max: 4 }); }
  return pool;
}
export const q = async (sql, params = []) => (await db().query(sql, params)).rows;
export const q1 = async (sql, params = []) => (await q(sql, params))[0] || null;
export const closeDb = async () => { if (pool) await pool.end(); pool = null; };

// ── deterministic random ──────────────────────────────────────────────────────────────────────────────
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    shuffle: (arr) => { const out = [...arr]; for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; } return out; },
  };
}

// ── business time ─────────────────────────────────────────────────────────────────────────────────────
// Every step stands for a moment in the last 90 days, on a weekday, between 6:30 and 17:30 in Michigan.
export const ZONE = 'America/Detroit';
const zoneParts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' }).formatToParts(d).map((p) => [p.type, p.value]));
/** The UTC moment of a wall-clock time in Michigan. */
export function zoned(y, m, d, hh = 0, mm = 0, ss = 0) {
  let guess = new Date(Date.UTC(y, m - 1, d, hh + 5, mm, ss));
  const p = zoneParts(guess);
  const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  guess = new Date(guess.getTime() + (Date.UTC(y, m - 1, d, hh, mm, ss) - shown));
  return guess;
}
export const localDay = (d) => { const p = zoneParts(d); return { y: +p.year, m: +p.month, d: +p.day, hour: +p.hour, minute: +p.minute, weekday: p.weekday }; };
const isWeekend = (date) => ['Sat', 'Sun'].includes(zoneParts(date).weekday);
export const OPEN = 6.5; export const CLOSE = 17.5;

export function clock(now = new Date()) {
  const today = localDay(now);
  /** `daysAgo` calendar days back at hh:mm local; a weekend day becomes the Friday before. */
  function day(daysAgo, hh = 9, mm = 0, ss = 0) {
    let t = zoned(today.y, today.m, today.d - daysAgo, hh, mm, ss);
    while (isWeekend(t)) t = new Date(t.getTime() - 86_400_000);
    return t;
  }
  /** `hours` of working time after `from` (6:30 to 17:30, weekdays). */
  function after(from, hours) {
    let t = new Date(from.getTime());
    let left = hours * 3_600_000;
    for (let guard = 0; guard < 400; guard++) {
      const p = localDay(t);
      const open = zoned(p.y, p.m, p.d, Math.floor(OPEN), (OPEN % 1) * 60);
      const close = zoned(p.y, p.m, p.d, Math.floor(CLOSE), (CLOSE % 1) * 60);
      if (isWeekend(t) || t >= close) { t = zoned(p.y, p.m, p.d + 1, Math.floor(OPEN), (OPEN % 1) * 60); continue; }
      if (t < open) t = open;
      const room = close.getTime() - t.getTime();
      if (left <= room) return new Date(t.getTime() + left);
      left -= room;
      t = zoned(p.y, p.m, p.d + 1, Math.floor(OPEN), (OPEN % 1) * 60);
    }
    return t;
  }
  /** Whole working days later, at hh:mm. */
  function daysAfter(from, days, hh = 9, mm = 0) {
    let p = localDay(from); let t = from; let left = days;
    while (left > 0) { t = zoned(p.y, p.m, p.d + 1, hh, mm); p = localDay(t); if (!isWeekend(t)) left -= 1; }
    return zoned(p.y, p.m, p.d, hh, mm);
  }
  return { now, day, after, daysAfter };
}

// ── the change log ────────────────────────────────────────────────────────────────────────────────────
const SKIP_TABLES = new Set(['_prisma_migrations', '_cb_log', '_cb_step', '_cb_steps', 'RequestKey', 'RateWindow']);
export async function installCapture() {
  await q(`CREATE TABLE IF NOT EXISTS "_cb_log" (seq bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT clock_timestamp(), step int, tbl text NOT NULL, op text NOT NULL, new jsonb, old jsonb)`);
  await q(`CREATE TABLE IF NOT EXISTS "_cb_step" (one boolean PRIMARY KEY DEFAULT true, cur int)`);
  await q(`INSERT INTO "_cb_step" (one, cur) VALUES (true, NULL) ON CONFLICT (one) DO NOTHING`);
  await q(`CREATE TABLE IF NOT EXISTS "_cb_steps" (id int PRIMARY KEY, label text, target timestamptz NOT NULL, real_start timestamptz NOT NULL, real_end timestamptz, ok boolean, pack boolean NOT NULL DEFAULT true, note text)`);
  await q(`CREATE OR REPLACE FUNCTION _cb_capture() RETURNS trigger AS $f$
    BEGIN
      INSERT INTO "_cb_log" (step, tbl, op, new, old)
      VALUES ((SELECT cur FROM "_cb_step"), TG_TABLE_NAME, TG_OP,
              CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
              CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END);
      RETURN NULL;
    END $f$ LANGUAGE plpgsql`);
  const tables = await q(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`);
  for (const { tablename } of tables) {
    if (SKIP_TABLES.has(tablename)) continue;
    await q(`DROP TRIGGER IF EXISTS "_cb_capture" ON "${tablename}"`);
    await q(`CREATE TRIGGER "_cb_capture" AFTER INSERT OR UPDATE OR DELETE ON "${tablename}" FOR EACH ROW EXECUTE FUNCTION _cb_capture()`);
  }
}

// ── the step queue ────────────────────────────────────────────────────────────────────────────────────
export function stepQueue({ now, log = console.log }) {
  const waiting = [];
  let made = 0; let nextId = 1;
  const latest = new Date(now.getTime() - 5 * 60_000);
  const stats = { ran: 0, failed: 0, future: 0, failures: [] };
  /** Plans `fn` for the business moment `when`. A moment later than now is the future: it never runs. */
  function at(when, label, fn, { pack = true } = {}) {
    if (!(when instanceof Date) || Number.isNaN(when.getTime())) throw new Error(`step "${label}" has no time`);
    if (when > latest) { stats.future += 1; return false; }
    waiting.push({ when, order: made++, label, fn, pack });
    return true;
  }
  async function run() {
    let last = 0;
    while (waiting.length) {
      waiting.sort((a, b) => a.when - b.when || a.order - b.order);
      const s = waiting.shift();
      const id = nextId++;
      // Two steps never stand for the same moment: the journal and the stock history keep their order.
      const target = new Date(Math.max(s.when.getTime(), last + 1000));
      last = target.getTime();
      await q(`UPDATE "_cb_step" SET cur = $1`, [id]);
      const row = await q1(`INSERT INTO "_cb_steps" (id, label, target, real_start, pack) VALUES ($1, $2, $3, clock_timestamp(), $4) RETURNING real_start`, [id, s.label, target, s.pack]);
      let ok = true; let note = null;
      try { await s.fn({ id, target, realStart: row.real_start }); } catch (e) {
        ok = false; note = String(e?.message || e).slice(0, 500);
        stats.failed += 1; stats.failures.push(`${s.label}: ${note}`);
        if (stats.failures.length <= 40) log(`  ✗ ${s.label}: ${note}`);
      }
      stats.ran += 1;
      await q(`UPDATE "_cb_steps" SET real_end = clock_timestamp(), ok = $2, note = $3 WHERE id = $1`, [id, ok, note]);
      if (stats.ran % 250 === 0) log(`  … ${stats.ran} steps run, ${waiting.length} waiting, at ${target.toISOString().slice(0, 16)}`);
    }
    await q(`UPDATE "_cb_step" SET cur = NULL`);
    return stats;
  }
  return { at, run, stats, latest };
}

// ── the API client ────────────────────────────────────────────────────────────────────────────────────
export class ApiError extends Error {
  constructor(status, body, what) { super(`${what} → ${status} ${JSON.stringify(body).slice(0, 300)}`); this.status = status; this.body = body; }
}
export function apiClient(base) {
  const tokens = new Map();
  async function raw(method, url, body, token) {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 300) }; }
    return { status: res.status, body: json };
  }
  async function login(email, password) {
    const r = await raw('POST', '/api/auth/login', { email, password });
    if (r.status !== 200 || !r.body?.token) throw new ApiError(r.status, r.body, `sign in ${email}`);
    tokens.set(email, r.body.token);
    return r.body.user;
  }
  /**
   * One call as one of `who` (an email, or several to try in turn: when the first is refused for lack of rights,
   * the next one makes the call, the way a clerk asks the branch manager).
   */
  async function call(who, method, url, body, { allow = [] } = {}) {
    const chain = Array.isArray(who) ? who : [who];
    let r = null;
    for (const email of chain) {
      if (!tokens.has(email)) throw new Error(`not signed in: ${email}`);
      r = await raw(method, url, body, tokens.get(email));
      if (r.status !== 403) break;
    }
    if ((r.status < 200 || r.status >= 300) && !allow.includes(r.status)) throw new ApiError(r.status, r.body, `${method} ${url}`);
    return r;
  }
  return {
    raw, login, call, tokens,
    get: (who, url, opts) => call(who, 'GET', url, undefined, opts),
    post: (who, url, body = {}, opts) => call(who, 'POST', url, body, opts),
    put: (who, url, body = {}, opts) => call(who, 'PUT', url, body, opts),
    patch: (who, url, body = {}, opts) => call(who, 'PATCH', url, body, opts),
  };
}

export const money = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
export const num = (v) => (v == null ? 0 : Number(v));
