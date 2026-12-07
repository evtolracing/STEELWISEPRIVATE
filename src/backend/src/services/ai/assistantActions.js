/**
 * Changes the assistant can make, each only after the person presses Confirm (owner, 2026-12-01:
 * "Also make changes now", each behind a confirm button and the person's own permissions).
 *
 * How it stays safe:
 * - The model can only PROPOSE a change from the list below. Proposing reads the record as the person
 *   (so a record they cannot see cannot be proposed) and changes nothing.
 * - The proposal goes to the robot window as a signed token: who it is for, the exact request, what the
 *   record looked like, and when it expires. The model never sees or writes the request itself.
 * - Confirm sends the token back. The server checks the signature, the person, the expiry, that it was not
 *   used before, and that the record has not changed since; then it sends the request through the app's own
 *   route with the person's own headers, so every role, branch and business rule check of that screen applies.
 * - Every confirmed change is in the audit log as AI_ASSISTANT_CHANGE, next to the route's own audit rows.
 */
import crypto from 'node:crypto';
import config from '../../config/index.js';
import { EXPEDITABLE_STATUSES } from '../../lib/jobPriority.js';

/** How long a proposal can wait for Confirm. */
export const PROPOSAL_TTL_MS = 10 * 60 * 1000;

const ORDER_MOVES = { HOLD: 'Put on hold', CONFIRMED: 'Confirm', PENDING: 'Move back to pending', CANCELLED: 'Cancel' };
const JOB_MOVES = ['SCHEDULED', 'IN_PROCESS', 'WAITING_QC', 'PACKAGING', 'READY_TO_SHIP', 'COMPLETED', 'ON_HOLD', 'CANCELLED'];
const words = (s) => String(s || '').toLowerCase().replace(/_/g, ' ');

/**
 * The changes. `read` is how the record is seen (as the person), `method`/`path` the app's own route,
 * `body(args, record)` what is sent, `say(args, record)` the line the person confirms.
 */
export const CHANGES = {
  order_status: {
    about: 'Put an order on hold, confirm it, move it back to pending or cancel it. Needs status: HOLD, CONFIRMED, PENDING or CANCELLED.',
    read: '/api/orders/{id}', method: 'PUT', path: '/api/orders/{id}', screen: '/orders/{id}', number: (r) => r.orderNumber,
    statuses: Object.keys(ORDER_MOVES),
    body: (a, r) => ({ status: a.status, expectedUpdatedAt: r.updatedAt }),
    say: (a, r) => `${ORDER_MOVES[a.status]} order ${r.orderNumber} (now ${words(r.status)}).`,
  },
  order_release_credit_hold: {
    about: 'Release the credit hold on an order (managers only). Optional note.',
    read: '/api/orders/{id}', method: 'POST', path: '/api/orders/{id}/credit-release', screen: '/orders/{id}', number: (r) => r.orderNumber,
    body: (a) => (a.note ? { note: a.note } : {}),
    say: (a, r) => `Release the credit hold on order ${r.orderNumber}${a.note ? ` (note: ${a.note})` : ''}.`,
  },
  job_expedite: {
    about: 'Expedite a job: raise its priority one step (at most hot) so the Shop Floor works it sooner. Its stage does not change. When the person asks to expedite, rush, hurry or prioritize a job, use this, never job_status.',
    read: '/api/jobs/{id}', method: 'POST', path: '/api/jobs/{id}/expedite', screen: '/jobs/{id}', number: (r) => r.jobNumber,
    refuse: (a, r) => (r.priority === 'HOT' ? `Job ${r.jobNumber} is already hot priority. Nothing to change.` : !EXPEDITABLE_STATUSES.includes(r.status) ? `Job ${r.jobNumber} is ${words(r.status)}, so it cannot be expedited.` : null),
    body: () => ({}),
    say: (a, r) => `Expedite job ${r.jobNumber}: raise it from ${words(r.priority || 'NORMAL')} to ${r.priority === 'HIGH' ? 'hot' : 'high'} priority so the Shop Floor works it sooner. It stays ${words(r.status)}.`,
  },
  job_status: {
    about: `Move a job to another stage. Needs status: ${JOB_MOVES.join(', ')}. Optional note saying why. Not for expediting: an expedite is job_expedite. A job that has not started goes to IN_PROCESS (its steps go on the Shop Floor), never straight to WAITING_QC or later.`,
    read: '/api/jobs/{id}', method: 'POST', path: '/api/jobs/{id}/status', screen: '/jobs/{id}', number: (r) => r.jobNumber,
    statuses: JOB_MOVES,
    body: (a) => ({ status: a.status, ...(a.note ? { note: a.note } : {}) }),
    say: (a, r) => `Move job ${r.jobNumber} from ${words(r.status)} to ${words(a.status)}${a.note ? ` (note: ${a.note})` : ''}.`,
  },
  shipment_dispatch: {
    about: 'Dispatch a shipment (it leaves the dock and is invoiced).',
    read: '/api/shipments/{id}', method: 'PUT', path: '/api/shipments/{id}/dispatch', screen: '/shipping/{id}', number: (r) => r.shipmentNumber,
    body: () => ({}),
    say: (a, r) => `Dispatch shipment ${r.shipmentNumber} (now ${words(r.status)}). It will be invoiced.`,
  },
  shipment_deliver: {
    about: 'Mark a shipment delivered. Needs received_by: the name of the person who signed for it.',
    read: '/api/shipments/{id}', method: 'PUT', path: '/api/shipments/{id}/deliver', screen: '/shipping/{id}', number: (r) => r.shipmentNumber,
    needs: 'received_by',
    body: (a) => ({ podSignature: a.received_by }),
    say: (a, r) => `Mark shipment ${r.shipmentNumber} delivered, signed for by ${a.received_by}.`,
  },
  quote_send: {
    about: 'Mark a quote as sent to the customer (nothing is emailed).',
    read: '/api/quotes/{id}', method: 'POST', path: '/api/quotes/{id}/send', number: (r) => r.quoteNumber,
    body: () => ({}),
    say: (a, r) => `Mark quote ${r.quoteNumber} as sent (now ${words(r.status)}). Nothing is emailed.`,
  },
  quote_accept: {
    about: 'Accept a quote, which creates its sales order.',
    read: '/api/quotes/{id}', method: 'POST', path: '/api/quotes/{id}/accept', number: (r) => r.quoteNumber,
    body: () => ({}),
    say: (a, r) => `Accept quote ${r.quoteNumber} and create its sales order.`,
  },
  quote_reject: {
    about: 'Reject a quote. Optional note with the reason.',
    read: '/api/quotes/{id}', method: 'POST', path: '/api/quotes/{id}/reject', number: (r) => r.quoteNumber,
    body: (a) => (a.note ? { reason: a.note } : {}),
    say: (a, r) => `Reject quote ${r.quoteNumber}${a.note ? ` (reason: ${a.note})` : ''}.`,
  },
};

export const PROPOSE_CHANGE_TOOL = {
  type: 'function',
  function: {
    name: 'propose_change',
    description: `Propose a change for the person to confirm. Nothing changes until they press Confirm in the chat, and their own permissions apply then. Find the record's id with look_up first. Changes: ${Object.entries(CHANGES).map(([k, c]) => `${k}: ${c.about}`).join(' ')}`,
    parameters: {
      type: 'object',
      properties: {
        change: { type: 'string', enum: Object.keys(CHANGES) },
        id: { type: 'string', description: 'The record id (not its number) from a look_up.' },
        status: { type: 'string', description: 'The new status, for order_status and job_status.' },
        note: { type: 'string', description: 'Optional note or reason, in the person\'s words.' },
        received_by: { type: 'string', description: 'For shipment_deliver: who signed for it.' },
      },
      required: ['change', 'id'],
    },
  },
};

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const clean = (v, max) => (typeof v === 'string' && v.trim() ? v.replace(/\p{Cc}/gu, ' ').trim().slice(0, max) : undefined);
const fill = (tpl, id) => tpl.replace('{id}', encodeURIComponent(id));
const keyOf = () => crypto.createHmac('sha256', String(config.jwtSecret || process.env.JWT_SECRET || '')).update('steelwise-assistant-change').digest();
const b64 = (buf) => Buffer.from(buf).toString('base64url');

/** Signs a proposal so only this server can have made it. */
export function signProposal(p) {
  const body = b64(JSON.stringify(p));
  return `${body}.${b64(crypto.createHmac('sha256', keyOf()).update(body).digest())}`;
}

/** The proposal in a token, or null when the token was not made here or was altered. */
export function readProposal(token) {
  if (typeof token !== 'string' || token.length > 8000 || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const want = crypto.createHmac('sha256', keyOf()).update(body).digest();
  const got = Buffer.from(sig || '', 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
}

/**
 * The model's propose_change call. `read(apiPath)` reads as the person: { statusCode, body }.
 * Returns { text (for the model), action? (the confirm card), refused? }.
 */
export async function proposeChange(args, { read, userId, now = Date.now() }) {
  const change = typeof args?.change === 'string' && Object.hasOwn(CHANGES, args.change) ? CHANGES[args.change] : null;
  if (!change) return { text: JSON.stringify({ error: `There is no change called ${args?.change}. Use one from the list.` }) };
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (!SAFE_ID.test(id)) return { text: JSON.stringify({ error: 'Give the record id from a look_up (not its number).' }) };
  const status = typeof args.status === 'string' ? args.status.trim().toUpperCase() : undefined;
  if (change.statuses && !change.statuses.includes(status)) return { text: JSON.stringify({ error: `status must be one of ${change.statuses.join(', ')}.` }) };
  const a = { status, note: clean(args.note, 300), received_by: clean(args.received_by, 120) };
  if (change.needs && !a[change.needs]) return { text: JSON.stringify({ error: `Ask the person for ${change.needs.replace('_', ' ')} first.` }) };

  const seen = await read(fill(change.read, id));
  if (seen.statusCode === 403) return { text: JSON.stringify({ notAllowed: true, reason: 'This person may not see that record, so they cannot change it.' }), refused: true };
  if (seen.statusCode !== 200 || !seen.body || typeof seen.body !== 'object') return { text: JSON.stringify({ error: 'No such record. Look it up first and use its id.' }) };
  const record = seen.body;
  if (change.statuses && record.status === status) return { text: JSON.stringify({ error: `It is already ${words(status)}. Nothing to change.` }) };
  const refused = change.refuse ? change.refuse(a, record) : null;
  if (refused) return { text: JSON.stringify({ error: refused }) };

  const summary = change.say(a, record);
  const proposal = {
    v: 1, u: userId, c: args.change, m: change.method, p: fill(change.path, id), b: change.body(a, record),
    r: fill(change.read, id), was: record.status ?? null, s: summary, n: change.number(record) || null,
    ...(change.screen && { scr: fill(change.screen, id) }), exp: now + PROPOSAL_TTL_MS, j: crypto.randomUUID(),
  };
  return {
    text: JSON.stringify({ proposed: true, summary, note: 'Nothing has changed yet. Tell the person in one sentence what will change and that it happens only when they press Confirm. Never say it is done.' }),
    action: { type: 'confirm', token: signProposal(proposal), summary, label: 'Confirm' },
  };
}

// Tokens already used on this instance. The record check below also stops a second use anywhere,
// because the record has moved on once the first one ran.
const used = new Map();
function markUsed(jti, exp) {
  const t = Date.now();
  for (const [k, e] of used) if (e < t) used.delete(k);
  if (used.has(jti)) return false;
  used.set(jti, exp);
  return true;
}

/**
 * Runs a confirmed proposal. `send(method, path, body)` and `read(path)` go through the app as the person
 * pressing Confirm. Returns { status, ok, message, proposal? } for the robot window.
 */
export async function confirmChange(token, { userId, send, read, now = Date.now() }) {
  const p = readProposal(token);
  if (!p || p.v !== 1 || !Object.hasOwn(CHANGES, p.c)) return { status: 400, ok: false, message: 'That confirm button is not valid. Ask the assistant again.' };
  if (p.u !== userId) return { status: 403, ok: false, message: 'That change was proposed to someone else.' };
  if (p.exp < now) return { status: 410, ok: false, message: 'That change waited too long. Ask the assistant again.' };
  const change = CHANGES[p.c];
  // The request in the token must be the one this change makes: a token cannot be turned into another call.
  const id = decodeURIComponent(String(p.r).split('/').pop());
  if (p.m !== change.method || p.p !== fill(change.path, id) || p.r !== fill(change.read, id)) return { status: 400, ok: false, message: 'That confirm button is not valid. Ask the assistant again.' };
  const now2 = await read(p.r);
  if (now2.statusCode === 403) return { status: 403, ok: false, message: 'Your role cannot change that record.' };
  if (now2.statusCode !== 200) return { status: 404, ok: false, message: 'That record is gone.' };
  if ((now2.body?.status ?? null) !== p.was) return { status: 409, ok: false, message: `${p.n || 'The record'} changed since this was proposed (it is now ${words(now2.body?.status)}). Nothing was changed. Ask the assistant again.` };
  if (!markUsed(p.j, p.exp)) return { status: 409, ok: false, message: 'That change was already confirmed.' };
  const res = await send(p.m, p.p, p.b);
  let body = null;
  try { body = JSON.parse(res.text); } catch { /* not JSON */ }
  if (res.statusCode >= 200 && res.statusCode < 300) {
    const after = body?.warning ? ` ${body.warning}` : '';
    return { status: 200, ok: true, message: `Done: ${p.s.replace(/ \(now [^)]*\)/, '').replace(/\.$/, '')}.${after}`, proposal: p, screen: p.scr || null };
  }
  const why = typeof body?.error === 'string' ? body.error : `The change was refused (${res.statusCode}).`;
  return { status: res.statusCode, ok: false, message: `Not changed: ${why}`, proposal: p };
}
