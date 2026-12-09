/**
 * Order intake queue (2026-12-09, OB-003). For many orders at once: an import, a partner system, a busy hour.
 *
 *   POST /api/orders/queue                 { orders: [ <POST /api/orders body>, ... ] (1 to 1,000), makeWorkOrders? }
 *                                          202 { batchId, accepted, refused: [{ position, error }], statusUrl }
 *   GET  /api/orders/queue/:batchId        counts by status and each row (?status=FAILED&limit=&offset=)
 *   GET  /api/orders/queue                 how much is waiting now
 *
 * Each order is checked as POST /api/orders checks it before it is accepted; the order itself, its credit check
 * and its work orders are made a few at a time afterwards (services/orderIntake.js). A sales order is made with
 * its work orders, so it is on the Order Board, unless makeWorkOrders is false. Send an Idempotency-Key header
 * to make a resend of the same request safe.
 */
import { Router } from 'express';
import { enqueueOrders, batchStatus, queueStatsAndKick } from '../services/orderIntake.js';
import { checkOrderBody, orderStartRefusal } from './orders.js';

const router = Router();

/** The checks POST /api/orders makes before it reads the database; a refused order never enters the queue. */
export function precheck(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Each order must be an object' };
  const why = orderStartRefusal(body);
  if (why) return why;
  const checked = checkOrderBody(body);
  if (checked.error) return { error: checked.error, ...(checked.code && { code: checked.code }) };
  if (checked.noLines) return { error: 'An order needs at least one line before it leaves draft.', code: 'NO_LINES' };
  return null;
}

router.post('/', async (req, res) => {
  try {
    const body = req.body || {};
    const orders = Array.isArray(body) ? body : body.orders;
    const out = await enqueueOrders(orders, req.user, { makeWorkOrders: body.makeWorkOrders !== false, precheck });
    res.status(out.status).json(out.body);
  } catch (error) {
    console.error('Order queue: hand-in failed:', error);
    res.status(500).json({ error: 'The orders could not be handed in' });
  }
});

router.get('/', async (req, res) => {
  try { res.json(await queueStatsAndKick()); } catch (error) {
    console.error('Order queue: stats failed:', error);
    res.status(500).json({ error: 'Failed to read the order queue' });
  }
});

router.get('/:batchId', async (req, res) => {
  try {
    const out = await batchStatus(String(req.params.batchId), req.user, { limit: req.query.limit, offset: req.query.offset, only: req.query.status ? String(req.query.status) : null });
    res.status(out.status).json(out.body);
  } catch (error) {
    console.error('Order queue: status failed:', error);
    res.status(500).json({ error: 'Failed to read the hand-in' });
  }
});

export default router;
