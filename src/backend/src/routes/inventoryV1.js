/**
 * /api/v1/inventory: the second stock list. Retired.
 *
 * Owner's decision 1 (2026-11-13): the stock items list that orders, receiving, shipping and invoices update is
 * the real stock; the second list is connected to it or retired, never built on separately. Phase 6 closed its
 * writes (B-009). On 2026-12-06 its reads were closed too: the last screen that read it (the Transfers panel on
 * the role dashboard) now reads the real transfers (GET /api/inventory/transfers), and the two old screens that
 * showed it were on no menu and no route. Nothing in its tables is deleted: InventoryUnit, InventoryTransfer,
 * RfidScanEvent, InventoryAdjustment, InventoryCatalogItem and InventorySite stay as they are until the owner
 * says what to do with them (I-012).
 */
import { Router } from 'express';

const router = Router();

const USE = [
  [/^\/transfers/, 'Transfers are on the Transfers screen (GET /api/inventory/transfers).'],
  [/^\/(adjust|rfid|etched)/, 'Look the item up or correct it on the stock items screen (GET /api/coils, POST /api/inventory/adjust).'],
  [/^\/locations/, 'Locations are at GET /api/inventory/locations.'],
  [/^\/catalog/, 'Products are at GET /api/products.'],
];

router.use((req, res) => {
  const use = USE.find(([re]) => re.test(req.path))?.[1] || 'Stock is on the stock items screen (GET /api/coils, GET /api/inventory).';
  res.status(410).json({
    error: `This list is closed. It is not the company's stock: orders, receiving, shipping and invoices never see it. ${use}`,
    code: 'RETIRED',
  });
});

export default router;
