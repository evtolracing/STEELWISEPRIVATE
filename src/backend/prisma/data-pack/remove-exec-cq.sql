-- Removes what data pack exec-cq.sql added: its executive decisions, credit memo requests, returns, sales history
-- (SO-200001 up, with their jobs, shipments, invoices and payments), the credit memos it issued and its customers.
-- Money a pack credit memo applied to an invoice is taken back off that invoice, and the stock item that took in
-- the return waiting for inspection gets its balance and status back. Safe to run twice.
-- Records made in the app on top of the pack's (a return of a pack order, a credit memo on a pack invoice) are
-- removed with the pack record they hang on. The invoice and credit memo counters are set back to the highest
-- number still in use; if the app issued numbers after the pack, those stay and the pack's numbers are a gap.
-- Run:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f src/backend/prisma/data-pack/remove-exec-cq.sql

BEGIN;

CREATE TEMP TABLE rm_so ON COMMIT DROP AS SELECT id FROM "Order" WHERE "orderType" = 'SO' AND "orderNumber" ~ '^SO-2[0-9]{5}$';
CREATE TEMP TABLE rm_ret ON COMMIT DROP AS
  SELECT id, "orderNumber" AS num FROM "Order"
   WHERE "orderType" = 'RETURN' AND ("orderNumber" ~ '^RMA-2[0-9]{5}$' OR "returnOfOrderId" IN (SELECT id FROM rm_so));
CREATE TEMP TABLE rm_req ON COMMIT DROP AS
  SELECT id FROM "ApprovalRequest"
   WHERE "requestType" = 'CREDIT_MEMO' AND ("requestData"->>'number' ~ '^CR-0000(0[1-9]|10)$' AND justification IN (
     'Quoted at $58.25/cwt on Q-26-1187; invoiced at the list price of $61.10/cwt',
     'Customer pickup was scheduled but the order was billed as delivered; refund the freight portion',
     'Mill scale and pitting on 6 sheets; customer reworked them in house, labor and material allowance agreed',
     'Two full bundles missing at delivery; driver signed the bill of lading short',
     'Contract price for 2026 not loaded for this customer; difference to the contract price',
     'Forklift damage on arrival, photos on file; carrier claim filed separately',
     'Delivered four days after the promised date; line-down allowance agreed by the sales director',
     'Customer asks for a year-end rebate on this order',
     'Customer says the bar is out of straightness',
     'Price difference on the second line')
     OR "resourceId" IN (SELECT i.id FROM "Invoice" i WHERE i."orderId" IN (SELECT id FROM rm_so)));
-- Credit memos of the pack: those of its returns and its credit requests, and any on its sales orders.
CREATE TEMP TABLE rm_cm ON COMMIT DROP AS
  SELECT i.id, i."invoiceNumber" AS num, i."creditOfInvoiceId" AS of_inv FROM "Invoice" i
   WHERE i.kind = 'CREDIT' AND (
         i."orderId" IN (SELECT id FROM rm_so)
      OR EXISTS (SELECT 1 FROM rm_ret r WHERE i.notes LIKE 'Return ' || r.num || ':%')
      OR i.id IN (SELECT "requestData"->>'creditMemoId' FROM "ApprovalRequest" WHERE id IN (SELECT id FROM rm_req)));

-- Money the pack's credit memos applied to invoices that stay.
UPDATE "Invoice" inv SET "paidAmount" = inv."paidAmount" - x.applied,
       status = (CASE WHEN inv."paidAmount" - x.applied <= 0.005 THEN 'SENT' WHEN inv."paidAmount" - x.applied < inv."totalAmount" - 0.005 THEN 'PARTIAL' ELSE 'PAID' END)::"InvoiceStatus",
       "updatedAt" = now()
  FROM (SELECT p."invoiceId", sum(p.amount) AS applied FROM "Payment" p JOIN rm_cm c ON p."referenceNumber" = c.num AND p."invoiceId" = c.of_inv
         WHERE p."paymentMethod" = 'CREDIT' GROUP BY 1) x
 WHERE inv.id = x."invoiceId" AND inv."orderId" NOT IN (SELECT id FROM rm_so);
DELETE FROM "Payment" p USING rm_cm c WHERE p."paymentMethod" = 'CREDIT' AND p."referenceNumber" = c.num AND p."invoiceId" = c.of_inv;
DELETE FROM "Payment" WHERE "invoiceId" IN (SELECT id FROM rm_cm);
DELETE FROM "InvoiceLine" WHERE "invoiceId" IN (SELECT id FROM rm_cm);
DELETE FROM "Invoice" WHERE id IN (SELECT id FROM rm_cm);

DELETE FROM "ApprovalDecision" WHERE "requestId" IN (SELECT id FROM rm_req);
DELETE FROM "ApprovalRequest" WHERE id IN (SELECT id FROM rm_req);

-- The stock item that took in the return waiting for inspection: its balance and status as they were.
UPDATE "Inventory" i SET
       "qtyOnHand" = i."qtyOnHand" - m."qtyMoved",
       "qtyAvailable" = CASE WHEN h.active THEN i."qtyAvailable" + GREATEST(i."qtyOnHold" - m."qtyMoved", 0) ELSE GREATEST(i."qtyAvailable" - m."qtyMoved", 0) END,
       "qtyOnHold" = CASE WHEN h.active THEN 0 ELSE i."qtyOnHold" END,
       "updatedAt" = now()
  FROM "MaterialMovement" m
  JOIN rm_ret r ON r.id = m."orderId"
  LEFT JOIN LATERAL (SELECT bool_or(q.status = 'ACTIVE') AS active FROM "QCHold" q WHERE q."coilId" = m."coilId" AND q."holdReason" LIKE 'Customer return ' || r.num || ',%') h ON true
 WHERE m."movementType" = 'RECEIVE' AND m."reasonCode" = 'CUSTOMER_RETURN' AND i."coilId" = m."coilId" AND r.num ~ '^RMA-2[0-9]{5}$'
   AND NOT EXISTS (SELECT 1 FROM "MaterialMovement" m2 WHERE m2."orderId" = r.id AND m2.id <> m.id);
UPDATE "Coil" c SET status = 'AVAILABLE', "qcStatus" = 'PASSED', "holdCode" = NULL, "updatedAt" = now()
  FROM "QCHold" q JOIN rm_ret r ON q."holdReason" LIKE 'Customer return ' || r.num || ',%'
 WHERE c.id = q."coilId" AND q.status = 'ACTIVE' AND c.status = 'HOLD'
   AND NOT EXISTS (SELECT 1 FROM "QCHold" o WHERE o."coilId" = c.id AND o.status = 'ACTIVE' AND o."holdReason" NOT LIKE 'Customer return ' || r.num || ',%');
DELETE FROM "QCHold" q USING rm_ret r WHERE q."holdReason" LIKE 'Customer return ' || r.num || ',%';
DELETE FROM "MaterialMovement" WHERE "orderId" IN (SELECT id FROM rm_ret);
DELETE FROM "AuditLog" WHERE "resourceType" = 'Order' AND "resourceId" IN (SELECT id FROM rm_ret);
DELETE FROM "OrderLine" WHERE "orderId" IN (SELECT id FROM rm_ret);
DELETE FROM "Order" WHERE id IN (SELECT id FROM rm_ret);

-- Sales history.
DELETE FROM "AuditLog" WHERE "resourceType" = 'Invoice' AND "resourceId" IN (SELECT id FROM "Invoice" WHERE "orderId" IN (SELECT id FROM rm_so));
DELETE FROM "Payment" WHERE "invoiceId" IN (SELECT id FROM "Invoice" WHERE "orderId" IN (SELECT id FROM rm_so));
DELETE FROM "InvoiceLine" WHERE "invoiceId" IN (SELECT id FROM "Invoice" WHERE "orderId" IN (SELECT id FROM rm_so));
DELETE FROM "Invoice" WHERE "orderId" IN (SELECT id FROM rm_so) AND kind = 'CREDIT';
DELETE FROM "Invoice" WHERE "orderId" IN (SELECT id FROM rm_so);
DELETE FROM "ShipmentItem" WHERE "shipmentId" IN (SELECT id FROM "Shipment" WHERE "orderId" IN (SELECT id FROM rm_so));
DELETE FROM "Shipment" WHERE "orderId" IN (SELECT id FROM rm_so);
DELETE FROM "Job" WHERE "orderId" IN (SELECT id FROM rm_so);
DELETE FROM "OrderLine" WHERE "orderId" IN (SELECT id FROM rm_so);
DELETE FROM "Order" WHERE id IN (SELECT id FROM rm_so);

-- Executive decisions.
DELETE FROM "ExecutiveDecision" WHERE title IN (
  'Raise carbon sheet and coil prices 4% from October 1',
  'Pre-buy 400 tons of A36 plate ahead of the January mill increase',
  'Install light curtains on every shear in the company',
  'Move 30% of the aluminum sheet buy to a second mill',
  'Inspect flatness on every cut-to-length order over 3/8 in',
  'Hire a second inside sales rep for plastics')
  OR title LIKE 'Add a second shift on the saw line at %'
  OR title LIKE 'Extend Net 45 terms to %'
  OR title LIKE 'Second fiber laser at %'
  OR (title LIKE 'Hold new orders for % over $50,000 open');

-- The pack's customers, when nothing else refers to them.
DELETE FROM "Organization" o
 WHERE o.code IN ('GLFAB', 'HRMFG', 'KZTRL', 'CPWLD', 'TVAGE', 'PDMEC', 'MKSTL', 'BRCON')
   AND o.name IN ('Great Lakes Fabrication Co.', 'Huron River Manufacturing', 'Kalamazoo Trailer Works', 'Capitol Welding & Machine',
                  'Thornapple Valley Ag Equipment', 'Piedmont Mechanical Contractors', 'Maumee Structural Steel', 'Blue Ridge Conveyor Systems')
   AND NOT EXISTS (SELECT 1 FROM "Order" WHERE "buyerId" = o.id)
   AND NOT EXISTS (SELECT 1 FROM "User" WHERE "customerId" = o.id)
   AND NOT EXISTS (SELECT 1 FROM "Organization" c WHERE c."parentId" = o.id);

-- The counters back to the highest number still in use.
UPDATE "DocumentCounter" SET "lastNumber" = coalesce((SELECT max(substring("invoiceNumber" from '[0-9]+$')::bigint) FROM "Invoice" WHERE "invoiceNumber" ~ '^INV-[0-9]{1,9}$'), 0), "updatedAt" = now() WHERE series = 'INV';
UPDATE "DocumentCounter" SET "lastNumber" = coalesce((SELECT max(substring("invoiceNumber" from '[0-9]+$')::bigint) FROM "Invoice" WHERE "invoiceNumber" ~ '^CM-[0-9]{1,9}$'), 0), "updatedAt" = now() WHERE series = 'CM';

COMMIT;
