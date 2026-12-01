/**
 * What the assistant may look up, and how (owner, 2026-12-01: "full function and query ability").
 *
 * The assistant reads records only through the app's own API, as the person who asked. Each lookup is a
 * GET sent to the same Express app, through a private address on this machine (127.0.0.1, opened on first
 * use), with that person's sign-in token, branch and role preview,
 * so every rule that guards a screen guards the assistant too: the role matrix and the gate
 * (middleware/apiGate.js), branch limits, stock cost and invoice amount guards. A refusal comes back as a
 * refusal, and the model is told to say so. GET never changes a record, so nothing here can write.
 *
 * Pure parts (checkLookupPath, compactResult, routeList) are tested in test/aiAssistantTools.test.js.
 */
import http from 'node:http';

/** At most this many records of one list go to the model, and at most this many characters per lookup. */
export const MAX_ROWS = 40;
export const DEFAULT_ROWS = 20;
export const MAX_CHARS = 14_000;

// Addresses the assistant never calls, even though they answer GET: itself, sign-in, health and
// scheduler addresses, partner APIs, and anything that sends a file or a stream instead of records.
const BLOCKED_PREFIXES = ['/api/ai', '/api/v1/ai', '/api/auth', '/api/health', '/api/internal', '/api/v1/partner', '/api/v1/events'];
const BLOCKED_WORDS = /\/(download|file|files|export|exports|pdf|print|label|labels|stream|tts|preview\.png|image|images|attachment|attachments)(\/|$)|\.(pdf|csv|png|jpe?g|zip|xlsx?)$/i;
const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

/** null when the address may be looked up, otherwise the reason it may not. */
export function checkLookupPath(path) {
  if (typeof path !== 'string' || !path.trim()) return 'An address is required, such as /api/orders.';
  const p = path.trim();
  if (!p.startsWith('/api/')) return 'Only addresses that start with /api/ can be looked up.';
  if (p.includes('?') || p.includes('#')) return 'Put filters in params, not in the address.';
  if (/\.\.|\/\/|\\|%2e|%2f|%5c|%00|[\s<>"'`]/i.test(p)) return 'That address is not valid.';
  if (p.length > 200) return 'That address is too long.';
  if (BLOCKED_PREFIXES.some((b) => under(p, b))) return 'The assistant does not look up that address.';
  if (BLOCKED_WORDS.test(p)) return 'Files, exports and streams are opened on their screens, not read by the assistant.';
  return null;
}

/** Query parameters the model asked for, as plain strings. Objects and long values are dropped. */
export function cleanParams(params) {
  const out = {};
  if (!params || typeof params !== 'object' || Array.isArray(params)) return out;
  for (const [k, v] of Object.entries(params).slice(0, 12)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k)) continue;
    if (['string', 'number', 'boolean'].includes(typeof v) && String(v).length <= 120) out[k] = String(v);
  }
  return out;
}

const UUIDISH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOISE_KEYS = new Set(['updatedAt', 'passwordHash', 'password', 'token', 'secret', 'apiKey', 'clientSecret', 'tokenHash', 'refreshToken']);

/** One value made small enough for the model: no nulls, short strings, shallow nesting, short lists. */
function shrink(value, depth = 0) {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') return value.length > 200 ? `${value.slice(0, 200)}…` : value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    if (depth >= 3) return `[${value.length} items]`;
    const items = value.slice(0, 10).map((v) => shrink(v, depth + 1)).filter((v) => v !== undefined);
    return value.length > 10 ? [...items, `…and ${value.length - 10} more`] : items;
  }
  if (depth >= 4) return '{…}';
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (NOISE_KEYS.has(k)) continue;
    // Links to other records by internal id are noise to a reader; the record's own id is kept so it can be opened.
    if (k !== 'id' && /Id$/.test(k) && typeof v === 'string' && UUIDISH.test(v)) continue;
    const s = shrink(v, depth + 1);
    if (s !== undefined && !(typeof s === 'object' && !Array.isArray(s) && Object.keys(s).length === 0)) out[k] = s;
  }
  return out;
}

/** The list inside an answer: the answer itself, or its `data`, `items`, `rows` or first list field. */
function listOf(body) {
  if (Array.isArray(body)) return { key: null, rows: body };
  if (body && typeof body === 'object') {
    for (const k of ['data', 'items', 'rows', 'results', 'records']) if (Array.isArray(body[k])) return { key: k, rows: body[k] };
    const first = Object.entries(body).find(([, v]) => Array.isArray(v) && v.length && typeof v[0] === 'object');
    if (first) return { key: first[0], rows: first[1] };
  }
  return null;
}

/**
 * The answer of one lookup, cut down for the model.
 * `match` keeps only the records whose text contains it (any letter case); `limit` caps the records shown.
 * `total` is the count the server reported (X-Total-Count), when it gave one.
 */
export function compactResult(body, { match, limit, total: headerTotal } = {}) {
  // The full count: the X-Total-Count header, or the count a list carries in its body (meta.total).
  const inBody = body && typeof body === 'object' && !Array.isArray(body) ? [body.meta?.total, body.pagination?.total, body.total].find((t) => Number.isFinite(Number(t)) && t !== null && t !== '') : undefined;
  const total = headerTotal ?? inBody;
  const max = Math.min(MAX_ROWS, Math.max(1, Number.parseInt(limit, 10) || DEFAULT_ROWS));
  const list = listOf(body);
  let out;
  if (list) {
    const needle = typeof match === 'string' && match.trim() ? match.trim().toLowerCase() : null;
    const kept = needle ? list.rows.filter((r) => JSON.stringify(r).toLowerCase().includes(needle)) : list.rows;
    const rest = list.key && !Array.isArray(body) ? shrink(Object.fromEntries(Object.entries(body).filter(([k]) => k !== list.key))) : undefined;
    out = {
      ...(total !== undefined && total !== null && !needle ? { totalRecords: Number(total) } : {}),
      recordsReturnedByServer: list.rows.length,
      ...(needle ? { matching: kept.length, match } : {}),
      ...(total === undefined || total === null ? { note: 'The server gave no total; this may be one page of a longer list. Use a status or search filter, or a summary address, before saying how many there are.' } : {}),
      shown: Math.min(kept.length, max),
      records: kept.slice(0, max).map((r) => shrink(r)),
      ...(rest && Object.keys(rest).length ? { other: rest } : {}),
    };
  } else {
    out = shrink(body) ?? {};
  }
  let text = JSON.stringify(out);
  // Still too long: show fewer records until it fits, and say so.
  while (text.length > MAX_CHARS && out.records?.length > 1) {
    out.records = out.records.slice(0, Math.max(1, Math.floor(out.records.length / 2)));
    out.shown = out.records.length;
    out.note = 'Cut to fit. Narrow the lookup with params or match to see other records.';
    text = JSON.stringify(out);
  }
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}…(cut)` : text;
}

/** Every GET address the app answers, from the routes Express holds. Used by the list_addresses tool. */
export function routeList(app) {
  const found = new Set();
  const prefixOf = (layer) => {
    if (!layer.regexp || layer.regexp.fast_slash) return '';
    return layer.regexp.source
      .replace(/^\^/, '')
      .replace(/\\\/\?\(\?=\\\/\|\$\)$/i, '')
      .replace(/\(\?:\(\[\^\\\/]\+\?\)\)/g, ':param')
      .replace(/\\\//g, '/')
      .replace(/\$$/, '');
  };
  const walk = (stack, base) => {
    for (const layer of stack || []) {
      if (layer.route) {
        if (layer.route.methods?.get) {
          const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
          for (const p of paths) if (typeof p === 'string') found.add(`${base}${p === '/' ? '' : p}` || '/');
        }
      } else if (layer.handle?.stack) {
        walk(layer.handle.stack, base + prefixOf(layer));
      }
    }
  };
  walk(app?._router?.stack, '');
  return [...found].filter((p) => p.startsWith('/api/') && !checkLookupPath(p.replace(/:[A-Za-z]+/g, 'x'))).sort();
}

/** The tool definitions sent to the model (OpenAI function format, which Qwen reads). */
export const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'look_up',
      description: 'Read live records from the SteelWise system through its API, as the signed-in person. Read-only. Use the address guide in the instructions; replace {id} with a record id from an earlier lookup. If the answer says the person is not allowed, tell them so.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'API address starting with /api/, without a query string, e.g. /api/orders or /api/orders/abc-123' },
          params: { type: 'object', description: 'Query parameters for the address, e.g. {"search":"Acme","limit":"50"}', additionalProperties: { type: 'string' } },
          match: { type: 'string', description: 'Optional: keep only records whose text contains this (e.g. an order number, a customer name, a grade)' },
          limit: { type: 'integer', description: `How many records to show you, 1 to ${MAX_ROWS}. Default ${DEFAULT_ROWS}.` },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_addresses',
      description: 'List the read-only API addresses that start with a prefix, when the guide does not cover what was asked (for example /api/safety, /api/supplier-quality, /api/executive, /api/maintenance).',
      parameters: {
        type: 'object',
        properties: { prefix: { type: 'string', description: 'Address prefix starting with /api/' } },
        required: ['prefix'],
      },
    },
  },
];

/** The headers that carry who is asking, copied from the person's own request. */
export function callerHeaders(req) {
  const h = {};
  for (const name of ['authorization', 'x-branch-id', 'x-view-as-role']) {
    if (typeof req.headers?.[name] === 'string') h[name] = req.headers[name];
  }
  h['x-request-id'] = `${req.id || 'assistant'}-lookup`;
  h['user-agent'] = 'steelwise-assistant';
  return h;
}

// One private listener per app, on 127.0.0.1 and a free port, opened on the first lookup. It is never
// reachable from outside the machine and does not keep the process alive.
const listeners = new WeakMap();
function listenerFor(app) {
  if (!listeners.has(app)) {
    listeners.set(app, new Promise((resolve, reject) => {
      const server = http.createServer(app);
      server.on('error', (e) => { listeners.delete(app); reject(e); });
      server.listen(0, '127.0.0.1', () => { server.unref(); resolve(server.address().port); });
    }));
  }
  return listeners.get(app);
}

/** GET through the app's own routes and guards. Resolves { statusCode, headers, text }. */
export async function loopbackGet(app, url, headers, timeoutMs = 15_000) {
  const port = await listenerFor(app);
  return new Promise((resolve, reject) => {
    // The person's address travels as X-Forwarded-For, so the app (trust proxy 1) counts the lookup
    // against their own request limit, not against one shared local address.
    const r = http.request({ host: '127.0.0.1', port, path: url, method: 'GET', headers, timeout: timeoutMs }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; if (text.length > 5_000_000) r.destroy(new Error('The lookup answer is too large.')); });
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, text }));
    });
    r.on('timeout', () => r.destroy(new Error('The lookup took too long.')));
    r.on('error', reject);
    r.end();
  });
}

/** The record area a lookup belongs to, for the audit line: "/api/orders/123" → "orders". */
export const areaOf = (path) => String(path || '').replace(/^\/api\/(v1\/)?/, '').split('/')[0] || 'unknown';

/**
 * Runs one tool call the model asked for. Returns { text, area } where text goes back to the model.
 * `app` is the Express app (req.app) and `req` the person's request.
 */
export async function runTool(call, { app, req }) {
  let args;
  try { args = JSON.parse(call.arguments || '{}'); } catch { return { text: JSON.stringify({ error: 'The tool arguments were not valid JSON.' }), area: null }; }

  if (call.name === 'list_addresses') {
    const prefix = typeof args.prefix === 'string' ? args.prefix.trim() : '';
    if (!prefix.startsWith('/api/')) return { text: JSON.stringify({ error: 'The prefix must start with /api/.' }), area: null };
    const paths = routeList(app).filter((p) => p.startsWith(prefix)).slice(0, 120);
    return { text: JSON.stringify({ prefix, addresses: paths, note: paths.length ? 'Read-only addresses. :param means a record id or number.' : 'No readable addresses start with that.' }), area: null };
  }

  if (call.name !== 'look_up') return { text: JSON.stringify({ error: `There is no tool called ${call.name}.` }), area: null };

  const path = typeof args.path === 'string' ? args.path.trim().replace(/\/+$/, '') : '';
  const problem = checkLookupPath(path);
  if (problem) return { text: JSON.stringify({ error: problem }), area: null };
  const params = cleanParams(args.params);
  const area = areaOf(path);
  const headers = { ...callerHeaders(req), ...(req.ip ? { 'x-forwarded-for': req.ip } : {}) };
  // A list asked for without a limit gets limit=100: list routes then report the full count
  // (X-Total-Count), so "how many" is answered from the count, not from one page of rows.
  // An address that refuses the added limit is asked again without it.
  const addedLimit = !('limit' in params);
  const urlOf = (p) => { const q = new URLSearchParams(p).toString(); return q ? `${path}?${q}` : path; };
  let res = await loopbackGet(app, urlOf(addedLimit ? { ...params, limit: '100' } : params), headers);
  if (addedLimit && res.statusCode === 400) res = await loopbackGet(app, urlOf(params), headers);
  let body;
  try { body = JSON.parse(res.text); } catch { body = null; }
  if (res.statusCode === 403) return { text: JSON.stringify({ notAllowed: true, reason: body?.error || 'This person is not allowed to see this.' }), area, refused: true };
  if (res.statusCode === 404) return { text: JSON.stringify({ notFound: true, reason: body?.error || 'Nothing at that address. Check the guide or use list_addresses.' }), area };
  if (res.statusCode === 401) return { text: JSON.stringify({ error: 'The sign-in has expired.' }), area };
  if (res.statusCode >= 400) return { text: JSON.stringify({ error: body?.error || `The lookup failed (${res.statusCode}).` }), area };
  if (body === null) return { text: JSON.stringify({ error: 'That address does not return records.' }), area };
  return { text: compactResult(body, { match: args.match, limit: args.limit, total: res.headers['x-total-count'] }), area };
}
