/**
 * /api/v1/contacts, /rfq, /quotes, /orders: the Order Hub, a second request-to-order record. Retired.
 *
 * Owner's decision 1 (2026-11-13): sales orders are the real orders, and the order hub is connected to them or
 * retired, never built on separately. Its screens were retired in Phase 5 (S-021) and deleted on 2026-12-06. Until
 * then these routes still accepted contacts, RFQs, quotes and orders into tables that no order, shipment or
 * invoice ever read (B-009). They are closed now: each answers 410 and names where the real record is.
 * Nothing in the Order Hub tables is deleted; they stay as they are until the owner says what to do with them.
 * The routes under /api/v1/jobs were already answered by the real jobs routes, which are mounted first.
 */
import { Router } from 'express';

const router = Router();

const USE = {
  contacts: 'Customers and their contacts are at GET /api/customers.',
  rfq: 'Requests for quotation are at /api/rfqs.',
  quotes: 'Quotes are at /api/quotes.',
  orders: 'Sales orders are at /api/orders, and new ones are entered at POST /api/orders/intake.',
};

const closed = (kind) => (req, res) => {
  res.status(410).json({
    error: `The Order Hub is closed. It was a second record that orders, shipping and invoices never saw. ${USE[kind]}`,
    code: 'RETIRED',
  });
};

// The permission orders:plan ("Plan an order and mark it for packaging") guarded only these two addresses. They are
// named here so the permission catalog still has a route behind it. Taking the permission out of the catalog is a
// new catalog version with a database update for the built-in roles, and pull request 96 already carries the next
// version, so it is left for that one (open item in qa/phase-reports/production-readiness-phase0-2.md).
router.post('/orders/:id/plan', closed('orders'));
router.post('/orders/:id/mark-packaging', closed('orders'));

// Only this router's own addresses: other routers are mounted under /api/v1 after it.
router.all(/^\/(contacts|rfq|quotes|orders)(\/.*)?$/, (req, res) => closed(req.params[0])(req, res));

export default router;
