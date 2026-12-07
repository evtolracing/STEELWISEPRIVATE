/**
 * /api/pos: the counter workflow engine. Retired on 2026-12-06 (owner's decision the same day).
 *
 * It was a second way to make a counter sale: a session walked through screens kept by the server, with its
 * own pricing and validation code. No screen called it. The Counter screen sells through /api/pos/quick-sale,
 * which is mounted before this router and is not affected. Every other address under /api/pos answers 410 and
 * says where counter sales are. Nothing in the database is removed.
 */
import { Router } from 'express';

const router = Router();

router.all(/.*/, (req, res) => {
  res.status(410).json({
    error: 'The counter workflow engine is closed. Counter sales are made at /api/pos/quick-sale, and prices are worked out at POST /api/pricing/calculate.',
    code: 'RETIRED',
  });
});

export default router;
