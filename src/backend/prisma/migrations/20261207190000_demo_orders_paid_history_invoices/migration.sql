-- Paid invoices for the demonstration orders shipped with no invoice (2026-12-07, ticket D-023).
-- The demonstration seed made 47 Maumee Valley history orders (SO-C2001 to SO-C2048) and the store portal orders
-- (SO-P....) with goods shipped and delivered, but gave the history orders no invoice and the portal invoices no lines.
-- The live site's check "shipped goods invoiced" (SHIPPED_NOT_INVOICED) counts them, 51 orders on 2026-12-07.
-- Owner's choice (2026-12-07): keep them as history with paid invoices.
--   1. A portal invoice that has no lines gets one line per order line for the quantity shipped. Its amounts and
--      status stay as they are (they already add up to the order).
--   2. Every other demonstration order with goods shipped and not on an invoice gets one invoice, paid in full,
--      dated the day its goods were delivered (or shipped, or ordered), for the quantity shipped and not invoiced.
-- Only orders made by the demonstration seed are touched (ids cmp-so-... and portal-so-...). No money is owed:
-- each new invoice is paid, with its payment on file. Nothing is posted to the ledger: these orders are from before the books.
-- Safe to run again: an order already covered gets nothing more.

-- 1. Lines for the portal invoices that have none.
INSERT INTO "InvoiceLine" ("id", "invoiceId", "orderLineId", "lineNumber", "description", "quantity", "unit", "unitPrice", "priceUnit", "extendedPrice")
SELECT i."id" || '-' || l."lineNumber", i."id", l."id", l."lineNumber", l."description", l."qtyShipped", l."unit", l."unitPrice", l."priceUnit",
       ROUND(l."qtyShipped" * COALESCE(l."unitPrice", 0), 2)
  FROM "Invoice" i
  JOIN "OrderLine" l ON l."orderId" = i."orderId"
 WHERE i."orderId" LIKE 'portal-so-%' AND i."kind" = 'INVOICE' AND i."status" <> 'CANCELLED'
   AND l."qtyShipped" > 0
   AND NOT EXISTS (SELECT 1 FROM "InvoiceLine" x WHERE x."invoiceId" = i."id")
ON CONFLICT ("id") DO NOTHING;

-- 2. One paid invoice for what is shipped and on no invoice.
CREATE TEMP TABLE "_unbilled" ON COMMIT DROP AS
SELECT l."id" AS "lineId", l."orderId", l."lineNumber", l."description", l."unit", l."unitPrice", l."priceUnit",
       l."qtyShipped" - COALESCE(b.q, 0) AS "qty"
  FROM "OrderLine" l
  JOIN "Order" o ON o."id" = l."orderId" AND o."orderType" = 'SO'
  LEFT JOIN (SELECT il."orderLineId", SUM(il."quantity") AS q FROM "InvoiceLine" il JOIN "Invoice" i ON i."id" = il."invoiceId"
              WHERE i."kind" = 'INVOICE' AND i."status" <> 'CANCELLED' AND il."orderLineId" IS NOT NULL GROUP BY il."orderLineId") b ON b."orderLineId" = l."id"
 WHERE (o."id" LIKE 'cmp-so-%' OR o."id" LIKE 'portal-so-%')
   AND l."qtyShipped" - COALESCE(b.q, 0) > 0.000001;

INSERT INTO "Invoice" ("id", "invoiceNumber", "orderId", "invoiceDate", "dueDate", "subtotal", "taxAmount", "totalAmount", "paidAmount", "status", "notes", "kind", "updatedAt")
SELECT u."orderId" || '-hist-inv',
       'INV-' || substr(o."orderNumber", 4) || '-H',
       u."orderId", d.at, d.at,
       SUM(ROUND(u."qty" * COALESCE(u."unitPrice", 0), 2)), 0, SUM(ROUND(u."qty" * COALESCE(u."unitPrice", 0), 2)), SUM(ROUND(u."qty" * COALESCE(u."unitPrice", 0), 2)),
       'PAID', 'Paid invoice added as history on 2026-12-07: the goods of this order were shipped before its invoice was kept here (D-023).',
       'INVOICE', now()
  FROM "_unbilled" u
  JOIN "Order" o ON o."id" = u."orderId"
  CROSS JOIN LATERAL (SELECT COALESCE((SELECT MAX(COALESCE(s."deliveredAt", s."shippedAt")) FROM "Shipment" s WHERE s."orderId" = o."id" AND s."status" <> 'CANCELLED'), o."orderDate", o."createdAt") AS at) d
 WHERE NOT EXISTS (SELECT 1 FROM "Invoice" x WHERE x."id" = u."orderId" || '-hist-inv')
 GROUP BY u."orderId", o."orderNumber", d.at
ON CONFLICT DO NOTHING;

INSERT INTO "InvoiceLine" ("id", "invoiceId", "orderLineId", "lineNumber", "description", "quantity", "unit", "unitPrice", "priceUnit", "extendedPrice")
SELECT u."orderId" || '-hist-inv-' || u."lineNumber", u."orderId" || '-hist-inv', u."lineId", u."lineNumber", u."description", u."qty", u."unit", u."unitPrice", u."priceUnit",
       ROUND(u."qty" * COALESCE(u."unitPrice", 0), 2)
  FROM "_unbilled" u
 WHERE EXISTS (SELECT 1 FROM "Invoice" i WHERE i."id" = u."orderId" || '-hist-inv')
   AND NOT EXISTS (SELECT 1 FROM "InvoiceLine" x WHERE x."invoiceId" = u."orderId" || '-hist-inv')
ON CONFLICT ("id") DO NOTHING;

-- The payment behind each new paid invoice, so its paid amount matches its payments.
INSERT INTO "Payment" ("id", "invoiceId", "amount", "paymentDate", "paymentMethod", "referenceNumber", "notes")
SELECT i."id" || '-pay', i."id", i."totalAmount", i."invoiceDate", 'OTHER', 'HISTORY',
       'Paid before this order''s invoice was kept here: added as history on 2026-12-07 (D-023).'
  FROM "Invoice" i
 WHERE i."id" LIKE '%-hist-inv' AND (i."orderId" LIKE 'cmp-so-%' OR i."orderId" LIKE 'portal-so-%')
   AND NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p."invoiceId" = i."id")
ON CONFLICT ("id") DO NOTHING;
