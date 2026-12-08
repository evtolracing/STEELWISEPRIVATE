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
import { OPEN_SCREEN_TOOL, openScreen } from './assistantScreens.js';
import { PROPOSE_CHANGE_TOOL, proposeChange } from './assistantActions.js';

/** At most this many records of one list go to the model, and at most this many characters per lookup. */
export const MAX_ROWS = 40;
export const DEFAULT_ROWS = 20;
export const MAX_CHARS = 14_000;
/** At most this many records are read for one group_by or sum (pages of 100). */
export const MAX_AGGREGATE = 2_000;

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
    // A list of values (status: ["PENDING", "HOLD"]) is sent as "PENDING,HOLD"; runTool splits it if the address wants one.
    const val = Array.isArray(v) && v.length && v.every((x) => ['string', 'number'].includes(typeof x)) ? v.join(',') : v;
    if (['string', 'number', 'boolean'].includes(typeof val) && String(val).length <= 120) out[k] = String(val);
  }
  return out;
}

/** A record number such as SO-04282, JS-00221, INV-005276 or JOB-00080-1. */
export const RECORD_NUMBER = /^[A-Z]{1,6}-[A-Z0-9][A-Z0-9-]{1,30}$/i;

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
          group_by: { type: 'string', description: `Optional, for lists: count ALL matching records (up to ${MAX_AGGREGATE} across pages) by this field, e.g. "buyer.name", "status", "grade", "locationName". Use it for top-N, "by customer", "by location" and similar questions instead of counting rows yourself.` },
          sum: { type: 'string', description: 'Optional, with or without group_by: add up this numeric field over ALL matching records, e.g. "totalAmount", "weightLb", "qtyOnHand".' },
          from: { type: 'string', description: 'Optional, for lists: keep records dated on or after this day (YYYY-MM-DD). Reads every page. Use for "this month", "last week" and similar.' },
          to: { type: 'string', description: 'Optional: keep records dated on or before this day (YYYY-MM-DD).' },
          date_field: { type: 'string', description: 'The date field from/to apply to, e.g. "invoiceDate", "orderDate", "shipDate", "createdAt". Default: the first of invoiceDate, orderDate, shipDate, scheduledDate, createdAt that the records have.' },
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
  OPEN_SCREEN_TOOL,
  PROPOSE_CHANGE_TOOL,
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
export function loopbackGet(app, url, headers, timeoutMs = 15_000) {
  return loopbackRequest(app, 'GET', url, headers, undefined, timeoutMs);
}

/**
 * Any request through the app's own routes and guards, as the person whose headers are given.
 * Used for lookups (GET) and, after the person presses Confirm, for a change (assistantActions.js).
 */
export async function loopbackRequest(app, method, url, headers, body, timeoutMs = 15_000) {
  const port = await listenerFor(app);
  const payload = body === undefined ? null : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    // The person's address travels as X-Forwarded-For, so the app (trust proxy 1) counts the lookup
    // against their own request limit, not against one shared local address.
    const h = payload === null ? headers : { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) };
    const r = http.request({ host: '127.0.0.1', port, path: url, method, headers: h, timeout: timeoutMs }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; if (text.length > 5_000_000) r.destroy(new Error('The lookup answer is too large.')); });
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, text }));
    });
    r.on('timeout', () => r.destroy(new Error('The lookup took too long.')));
    r.on('error', reject);
    if (payload !== null) r.write(payload);
    r.end();
  });
}

/** The value at a dotted path: valueAt({ buyer: { name: 'A' } }, 'buyer.name') → 'A'. */
export function valueAt(record, path) {
  return String(path || '').split('.').reduce((v, k) => (v && typeof v === 'object' ? v[k] : undefined), record);
}

/**
 * Counts (and optionally sums) records by a field. Pure. Returns what the model gets:
 * { counted, groups: [{ value, count, sum? }] } with groups biggest first (by sum when one is asked for).
 */
export function aggregate(rows, { groupBy, sum, top = 30 } = {}) {
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const round = (n) => Math.round(n * 100) / 100;
  if (!groupBy) {
    return { counted: rows.length, ...(sum ? { sum: round(rows.reduce((a, r) => a + num(valueAt(r, sum)), 0)), sumOf: sum } : {}) };
  }
  const groups = new Map();
  for (const r of rows) {
    let v = valueAt(r, groupBy);
    if (v === undefined || v === null || v === '') v = '(none)';
    if (typeof v === 'object') v = JSON.stringify(v).slice(0, 80);
    const g = groups.get(v) || { value: v, count: 0, sum: 0 };
    g.count += 1;
    if (sum) g.sum += num(valueAt(r, sum));
    groups.set(v, g);
  }
  const list = [...groups.values()].sort((a, b) => (sum ? b.sum - a.sum : b.count - a.count) || String(a.value).localeCompare(String(b.value)));
  return {
    counted: rows.length, groupedBy: groupBy, ...(sum ? { sumOf: sum } : {}), distinctValues: list.length,
    groups: list.slice(0, top).map((g) => (sum ? { value: g.value, count: g.count, sum: round(g.sum) } : { value: g.value, count: g.count })),
    ...(list.length > top ? { moreGroups: list.length - top } : {}),
  };
}

/**
 * The fields a record has, as the paths group_by, sum and date_field take: top-level values and one
 * level into nested objects ("buyer.name"). Shown to the model when it names a field no record has.
 */
export function fieldsOf(record) {
  if (!record || typeof record !== 'object') return [];
  const out = [];
  for (const [k, v] of Object.entries(record)) {
    if (Array.isArray(v)) continue;
    if (v && typeof v === 'object') {
      for (const [k2, v2] of Object.entries(v)) if (v2 === null || typeof v2 !== 'object') out.push(`${k}.${k2}`);
    } else out.push(k);
  }
  return out.slice(0, 80);
}

/**
 * The fields of a list of records: every field any of the first records has. One record alone is not enough,
 * because a record with an empty link (an order with no customer) has none of that link's fields (D-060).
 */
export function fieldsOfAll(records, sample = 50) {
  const seen = new Set();
  for (const r of (records || []).slice(0, sample)) for (const f of fieldsOf(r)) seen.add(f);
  // An empty link shows as a bare name ("buyer"); where another record has its fields, only those are offered.
  return [...seen].filter((f) => f.includes('.') || ![...seen].some((g) => g.startsWith(`${f}.`))).slice(0, 80);
}

/** The record area a lookup belongs to, for the audit line: "/api/orders/123" → "orders". */
export const areaOf = (path) => String(path || '').replace(/^\/api\/(v1\/)?/, '').split('/')[0] || 'unknown';

/**
 * Puts back together the lookups of a split filter (status=PENDING,HOLD done as status=PENDING and
 * status=HOLD): counts and sums are added, groups merged, and each value's own count is listed.
 */
export function combineParts(key, values, parts) {
  const res = parts.map((p) => { try { return JSON.parse(p.text); } catch { return { error: 'unreadable' }; } });
  const refused = res.find((r) => r.notAllowed);
  if (refused) return JSON.stringify(refused);
  const add = (f) => (res.every((r) => Number.isFinite(Number(r[f]))) ? Math.round(res.reduce((a, r) => a + Number(r[f]), 0) * 100) / 100 : undefined);
  const out = {
    splitBy: key,
    note: `This address takes one ${key} at a time, so each was looked up separately and the results added. The totals below cover all of them together.`,
    perValue: values.map((v, i) => ({ [key]: v, ...Object.fromEntries(['totalRecords', 'counted', 'sum', 'error'].filter((f) => res[i][f] !== undefined).map((f) => [f, res[i][f]])) })),
  };
  for (const f of ['totalRecords', 'counted', 'sum']) { const t = add(f); if (t !== undefined) out[f] = t; }
  if (res.some((r) => Array.isArray(r.groups))) {
    const merged = new Map();
    for (const r of res) for (const g of r.groups || []) {
      const m = merged.get(g.value) || { value: g.value, count: 0, ...(g.sum !== undefined ? { sum: 0 } : {}) };
      m.count += g.count;
      if (g.sum !== undefined) m.sum = Math.round((m.sum + g.sum) * 100) / 100;
      merged.set(g.value, m);
    }
    out.groupedBy = res.find((r) => r.groupedBy)?.groupedBy;
    out.groups = [...merged.values()].sort((a, b) => (b.sum ?? b.count) - (a.sum ?? a.count)).slice(0, 30);
  }
  const records = res.flatMap((r) => r.records || []);
  if (records.length) out.records = records.slice(0, DEFAULT_ROWS);
  let text = JSON.stringify(out);
  while (text.length > MAX_CHARS && out.records?.length > 1) { out.records = out.records.slice(0, Math.floor(out.records.length / 2)); text = JSON.stringify(out); }
  return text.slice(0, MAX_CHARS);
}

/**
 * Runs one tool call the model asked for. Returns { text, area } where text goes back to the model.
 * `app` is the Express app (req.app) and `req` the person's request.
 */
export async function runTool(call, { app, req }, { part = false } = {}) {
  let args;
  try { args = JSON.parse(call.arguments || '{}'); } catch { return { text: JSON.stringify({ error: 'The tool arguments were not valid JSON.' }), area: null }; }

  if (call.name === 'open_screen') {
    // Opening a record page needs the same read the page itself makes, as the person.
    const headers = { ...callerHeaders(req), ...(req.ip ? { 'x-forwarded-for': req.ip } : {}) };
    const r = await openScreen(args, { canRead: async (apiPath) => (await loopbackGet(app, apiPath, headers)).statusCode });
    return { ...r, area: null };
  }

  if (call.name === 'propose_change') {
    // Proposing only reads, as the person. The change itself runs when they press Confirm (routes/aiAssistant.js).
    const headers = { ...callerHeaders(req), ...(req.ip ? { 'x-forwarded-for': req.ip } : {}) };
    const read = async (apiPath) => { const r = await loopbackGet(app, apiPath, headers); let body = null; try { body = JSON.parse(r.text); } catch { /* not JSON */ } return { statusCode: r.statusCode, body }; };
    const r = await proposeChange(args, { read, userId: req.user?.id || null });
    return { ...r, area: null };
  }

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
  // A filter with several values (status=PENDING,CONFIRMED,HOLD) that the address refuses: look each
  // value up on its own and add them, rather than leave the model to fall back to an unfiltered count.
  if (res.statusCode === 400 && !part) {
    const multi = Object.entries(params).filter(([, v]) => v.includes(','));
    if (multi.length === 1) {
      const [key, joined] = multi[0];
      const values = [...new Set(joined.split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 8);
      const parts = await Promise.all(values.map((v) => runTool({ ...call, arguments: JSON.stringify({ ...args, params: { ...params, [key]: v } }) }, { app, req }, { part: true })));
      return { text: combineParts(key, values, parts), area, refused: parts.some((p) => p.refused) };
    }
  }
  let body;
  try { body = JSON.parse(res.text); } catch { body = null; }
  if (res.statusCode === 403) return { text: JSON.stringify({ notAllowed: true, reason: body?.error || 'This person is not allowed to see this.' }), area, refused: true };
  if (res.statusCode === 404) return { text: JSON.stringify({ notFound: true, reason: body?.error || 'Nothing at that address. Check the guide or use list_addresses.', hint: 'Addresses ending in {id} need the record id, not its number. To find a record by its number (SO-, Q-, INV-, J-, SHP-), look up the list with params search=<number> or match=<number> first.' }), area };
  if (res.statusCode === 401) return { text: JSON.stringify({ error: 'The sign-in has expired.' }), area };
  if (res.statusCode >= 400) return { text: JSON.stringify({ error: body?.error || `The lookup failed (${res.statusCode}).` }), area };
  if (body === null) return { text: JSON.stringify({ error: 'That address does not return records.' }), area };

  const groupBy = typeof args.group_by === 'string' && args.group_by.trim() ? args.group_by.trim().slice(0, 60) : null;
  const sum = typeof args.sum === 'string' && args.sum.trim() ? args.sum.trim().slice(0, 60) : null;
  const day = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null);
  const from = day(args.from);
  const to = day(args.to);
  // A record number to find (SO-04282, JS-00221), or any match text: read every page and keep the records
  // that carry it, so a list that ignores its search filter, or holds the record past the first page,
  // still finds it.
  const numberSought = [args.match, params.search, params.q].map((v) => (typeof v === 'string' ? v.trim() : '')).find((v) => RECORD_NUMBER.test(v)) || null;
  const matchText = typeof args.match === 'string' && args.match.trim() ? args.match.trim() : numberSought;
  if (groupBy || sum || from || to || matchText) {
    // Read every page (100 at a time, at most MAX_AGGREGATE records), then count and sum here,
    // so totals are exact instead of read off one page by the model.
    const first = listOf(body);
    if (!first) return { text: JSON.stringify({ error: 'group_by and sum work on lists only.' }), area };
    const totalOf = (r, b) => Number(r.headers['x-total-count'] ?? b?.meta?.total ?? b?.pagination?.total ?? NaN);
    const total = totalOf(res, body);
    let rows = [...first.rows];
    const pageSize = Number(params.limit || 100) || 100;
    if (Number.isFinite(total) && total > rows.length && first.rows.length >= pageSize) {
      const offsets = [];
      for (let off = rows.length; off < Math.min(total, MAX_AGGREGATE); off += pageSize) offsets.push(off);
      const pages = await Promise.all(offsets.map((off) => loopbackGet(app, urlOf({ ...params, limit: String(pageSize), offset: String(off) }), headers)));
      for (const pg of pages) {
        if (pg.statusCode !== 200) continue;
        try { const more = listOf(JSON.parse(pg.text)); if (more) rows.push(...more.rows); } catch { /* skip a page that is not JSON */ }
      }
    }
    // A field no record has would count everything as "(none)" or sum to 0: say so, with the real fields.
    const dateAsked = typeof args.date_field === 'string' && args.date_field.trim() ? args.date_field.trim() : null;
    const missing = rows.length ? [groupBy, sum, dateAsked].filter((f) => f && !rows.some((r) => { const v = valueAt(r, f); return v !== undefined && v !== null && v !== ''; })) : [];
    if (missing.length) {
      return { text: JSON.stringify({ error: `No record here has the field ${missing.map((f) => `"${f}"`).join(' or ')}. Ask again with one of fieldsAvailable.`, fieldsAvailable: fieldsOfAll(rows) }).slice(0, MAX_CHARS), area };
    }
    const needle = matchText ? matchText.toLowerCase() : null;
    if (needle) {
      // A record number matches whole (SO-1 is not SO-10); other text matches anywhere.
      const whole = RECORD_NUMBER.test(matchText) ? new RegExp(`(^|[^a-z0-9-])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9-])`) : null;
      rows = rows.filter((r) => { const t = JSON.stringify(r).toLowerCase(); return whole ? whole.test(t) : t.includes(needle); });
    }
    let dateField = null;
    if (from || to) {
      dateField = dateAsked
        || ['invoiceDate', 'orderDate', 'shipDate', 'scheduledDate', 'createdAt'].find((f) => rows.some((r) => valueAt(r, f)));
      rows = rows.filter((r) => { const d = String(valueAt(r, dateField) || '').slice(0, 10); return d && (!from || d >= from) && (!to || d <= to); });
    }
    const result = aggregate(rows, { groupBy, sum });
    if (!groupBy && !sum) result.records = rows.slice(0, Math.min(MAX_ROWS, Number.parseInt(args.limit, 10) || DEFAULT_ROWS)).map((r) => shrink(r));
    return { text: JSON.stringify({ ...(Number.isFinite(total) ? { totalRecords: total } : {}), ...(needle ? { match: matchText } : {}), ...(dateField ? { dateField, from, to } : {}), ...result,
      ...(Number.isFinite(total) && total > MAX_AGGREGATE ? { note: `Only the newest ${MAX_AGGREGATE} of ${total} records were counted.` } : {}),
      ...(!Number.isFinite(total) && first.rows.length >= pageSize ? { note: 'The server gave no total; this counted one page only.' } : {})
    }).slice(0, MAX_CHARS), area };
  }
  return { text: compactResult(body, { match: args.match, limit: args.limit, total: res.headers['x-total-count'] }), area };
}
