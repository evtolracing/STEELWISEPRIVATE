/**
 * Duplicate-request protection (finding C-006).
 *
 * A changing request may carry an `Idempotency-Key` header. The first request with a key
 * runs. A repeat with the same key by the same user on the same route does not run again:
 *   - it gets the first answer back (with `Idempotency-Replayed: true`) once that is saved;
 *   - it gets 409 while the first is still running;
 *   - it gets 422 if the body differs from the first one.
 * A key belongs to the signed-in user or partner who sent it: the same key from someone else is
 * a different request.
 * Only a success (2xx) is kept. A refusal or a failure clears the key, so the same request
 * can be sent again after the cause is fixed. Requests with no header behave as before.
 *
 * The key is claimed with a unique index, so two copies arriving at the same instant cannot
 * both run, whichever server instance each one reaches.
 */
import crypto from 'node:crypto';
import db from '../lib/db.js';
import { BUSY_DATABASE } from './safeErrors.js';

let prisma = db;
let saveWaitMs = 150;
/** For tests: the keys are kept in the given store instead of the database (null puts the database back). */
export const useKeyStore = (store, { saveWait } = {}) => { prisma = store || db; saveWaitMs = store && saveWait !== undefined ? saveWait : 150; };

// The work is done and its answer must be kept, or the caller's retry runs the work a second time once the
// claim runs out. A save that fails (a dropped database connection, most often) is tried again a few times,
// waiting a little longer each time, before it is given up (D-059: one payment was taken twice this way).
const SAVE_TRIES = 5;
async function keep(save) {
  for (let attempt = 1; ; attempt++) {
    try { return await save(); } catch (error) {
      if (attempt >= SAVE_TRIES) throw error;
      await new Promise((r) => setTimeout(r, saveWaitMs * 2 ** (attempt - 1)));
    }
  }
}

const CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const STALE_MS = 60_000; // a claim older than this with no answer was abandoned (the instance died)
const KEEP_MS = 24 * 60 * 60 * 1000;

export const bodyHashOf = (body) => crypto.createHash('sha256').update(JSON.stringify(body ?? null)).digest('hex');
export const validKey = (key) => typeof key === 'string' && /^[\x21-\x7e]{8,200}$/.test(key);

export async function requestKeys(req, res, next) {
  const key = req.get('Idempotency-Key');
  if (!key || !CHANGING.has(req.method) || !prisma) return next();
  const path = req.originalUrl.split('?')[0];
  // The partner API signs callers in after the staff gate. Its routers run this again once
  // the partner is known, so one partner's key can never answer another partner (H-003).
  if (path.startsWith('/api/v1/partner/') && !req.partner) return next();
  if (!validKey(key)) return res.status(400).json({ error: 'Idempotency-Key must be 8 to 200 printable characters with no spaces' });

  const actor = req.partner?.id ? `partner:${req.partner.id}` : (req.user?.id || req.user?.userId || 'anonymous');
  const scope = `${actor} ${req.method} ${path}`;
  const bodyHash = bodyHashOf(req.body);
  let row;
  try {
    row = await prisma.requestKey.create({ data: { scope, key, bodyHash } });
  } catch (error) {
    if (error?.code !== 'P2002') {
      // The key could not be claimed (no database connection, most likely). The request is NOT run
      // without its protection: the caller asked for "once only", and a request that ran unclaimed and
      // lost its answer would run a second time on the retry (Phase 11, Z-013: one payment was taken
      // twice this way, right after every server connection had been cut). Nothing has been done yet,
      // so the honest answer is "try again".
      console.error(`[requestKeys] ${req.id || '-'} could not claim a key, request not run: ${String(error?.message || error).trim().split('\n').pop()}`);
      res.set('Retry-After', String(BUSY_DATABASE.retryAfterSeconds));
      return res.status(BUSY_DATABASE.status).json({ error: 'The system could not reach its database just now. Nothing was done; send the request again in a moment.', code: BUSY_DATABASE.code, ...(req.id && { requestId: req.id }) });
    }
    const first = await prisma.requestKey.findUnique({ where: { scope_key: { scope, key } } });
    if (!first) return res.status(409).json({ error: 'The same request was just sent. Try again in a moment.' });
    if (first.bodyHash !== bodyHash) return res.status(422).json({ error: 'This request key was already used for a different request.' });
    if (first.status === 'DONE') {
      res.set('Idempotency-Replayed', 'true');
      return res.status(first.responseStatus || 200).json(first.responseBody);
    }
    if (Date.now() - new Date(first.createdAt).getTime() < STALE_MS) {
      return res.status(409).json({ error: 'The same request is still being processed. Wait a moment before trying again.' });
    }
    // The first attempt never answered. Take the claim over, once.
    const taken = await prisma.requestKey.updateMany({ where: { id: first.id, status: 'IN_PROGRESS', createdAt: first.createdAt }, data: { createdAt: new Date() } });
    if (taken.count !== 1) return res.status(409).json({ error: 'The same request is still being processed. Wait a moment before trying again.' });
    row = first;
  }

  // Keep the answer before it is sent, so a repeat that arrives right after sees it.
  const send = res.json.bind(res);
  let settled = false;
  res.json = (body) => {
    if (settled) return send(body);
    settled = true;
    const ok = res.statusCode >= 200 && res.statusCode < 300;
    const status = res.statusCode;
    const save = keep(() => (ok
      ? prisma.requestKey.update({ where: { id: row.id }, data: { status: 'DONE', responseStatus: status, responseBody: body ?? null } })
      : prisma.requestKey.deleteMany({ where: { id: row.id } })));
    save.catch((error) => console.error(`[requestKeys] ${req.id || '-'} could not save the answer: ${error?.message}`)).finally(() => send(body));
    return res;
  };
  // An answer that was sent without res.json (a file, an empty 204) cannot be given back later, so its key is released.
  res.on('finish', () => { if (!settled) prisma.requestKey.deleteMany({ where: { id: row.id, status: 'IN_PROGRESS' } }).catch(() => {}); });
  // A connection that drops before the answer is NOT a reason to release the key: the work may
  // still be running and may still be saved. The key stays claimed; when the work answers, the
  // answer is kept as usual, and the caller's retry gets it back instead of running the work a
  // second time (H-004). If the work never answers, the claim runs out after a minute.

  if (Math.random() < 0.01) prisma.requestKey.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_MS) } } }).catch(() => {});
  next();
}
