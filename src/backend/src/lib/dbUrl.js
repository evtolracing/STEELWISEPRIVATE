/**
 * How the server connects to the database when many copies of it run at once (2026-12-09, OB-002).
 *
 * In the 10,000-orders-at-once test each server copy had about nine database connections, and 5,854 of
 * 10,000 orders were answered "database busy" once those were taken and the ten-second wait ran out. On
 * Vercel every busy moment starts more copies, and each copy opens its own connections: straight to the
 * database a Supabase project allows 60 to 160 of them in all, through its pooler (Supavisor, port 6543)
 * 200 to 800 depending on its size. So on a serverless host each copy keeps a small, fixed number, waits
 * longer for one to come free instead of failing, and should connect through the pooler.
 *
 * Nothing is changed that the connection string already says: a connection_limit, pool_timeout or
 * pgbouncer setting the owner put there wins. DB_POOL_SIZE and DB_POOL_TIMEOUT_S set the two numbers
 * without editing the connection string.
 */
export const SERVERLESS_POOL_SIZE = 3;
export const SERVERLESS_POOL_TIMEOUT_S = 20;

const parse = (url) => { try { return new URL(url); } catch { return null; } };
const whole = (v, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };

/** What kind of connection a URL is. Never returns any part of the password. */
export function describeDbUrl(url) {
  const u = parse(url);
  if (!u) return { kind: 'unreadable' };
  const host = u.hostname.toLowerCase();
  const port = u.port || '5432';
  const supabase = host.endsWith('.supabase.co') || host.endsWith('.supabase.com');
  const pooler = host.includes('pooler.supabase.com');
  let kind = 'other';
  if (pooler && port === '6543') kind = 'supabase-pooler-transaction';
  else if (pooler) kind = 'supabase-pooler-session';
  else if (supabase) kind = 'supabase-direct';
  return { kind, host, port, connectionLimit: u.searchParams.get('connection_limit'), poolTimeout: u.searchParams.get('pool_timeout'), pgbouncer: u.searchParams.get('pgbouncer') };
}

/** True on a host that starts a new copy of the server for busy moments (Vercel, AWS Lambda). */
export const isServerless = (env = process.env) => Boolean(env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME || env.SERVERLESS === 'true');

/** The connection string the server uses. Returns the URL unchanged when there is nothing to add. */
export function poolUrl(url, env = process.env) {
  const u = parse(url);
  if (!u) return url;
  const p = u.searchParams;
  const serverless = isServerless(env);
  const size = whole(env.DB_POOL_SIZE, 1, 100) ?? (serverless ? SERVERLESS_POOL_SIZE : null);
  const wait = whole(env.DB_POOL_TIMEOUT_S, 1, 300) ?? (serverless ? SERVERLESS_POOL_TIMEOUT_S : null);
  let changed = false;
  if (size !== null && !p.has('connection_limit')) { p.set('connection_limit', String(size)); changed = true; }
  if (wait !== null && !p.has('pool_timeout')) { p.set('pool_timeout', String(wait)); changed = true; }
  // The pooler in transaction mode cannot keep prepared statements between requests; Prisma needs to be told.
  if (describeDbUrl(url).kind === 'supabase-pooler-transaction' && !p.has('pgbouncer')) { p.set('pgbouncer', 'true'); changed = true; }
  return changed ? u.toString() : url;
}

/** The system check: is this connection set up to survive a burst? { ok, detail }. */
export function connectionSetupCheck(url, env = process.env) {
  if (!isServerless(env)) return { ok: true };
  const d = describeDbUrl(url);
  if (d.kind === 'supabase-direct' || d.kind === 'supabase-pooler-session') {
    return { ok: false, detail: `The server runs as many short-lived copies but connects ${d.kind === 'supabase-direct' ? 'straight to the database' : 'through the pooler in session mode (port 5432)'}. A burst of orders runs out of connections. Set DATABASE_URL in Vercel to the Supabase "Transaction pooler" string (port 6543) and keep DIRECT_URL as the direct one for database updates.` };
  }
  return { ok: true };
}
