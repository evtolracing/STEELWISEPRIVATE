-- Data pack exec-cq: the executive cockpit, the demand forecast, the decision log, customer returns (RMA) and
-- credit memo requests, for a steel service center in the Midwest and Southeast.
--
-- What it adds (each part is skipped when it is already there, so a second run changes nothing):
--   1. Customers: eight fabricators and equipment makers, only when the database has fewer than six customers
--      with a real-looking name.
--   2. Sales history: 26 weeks of sales orders (numbers SO-200001 up) at up to five selling branches, with their
--      jobs at the branch's machines, shipments, invoices and customer payments. Skipped when the database
--      already holds 150 or more sales orders from the last 26 weeks (a fuller history is loaded).
--      Lines use products that have stock with a cost on the shelf, priced at a markup on that cost, so the
--      margin can be worked out; without such stock they use list prices.
--   3. Customer returns RMA-200001 to RMA-200008 in every stage: authorised, cancelled, received and credited,
--      received for scrap, and received and waiting for inspection (that one holds a stock item).
--   4. Credit memo requests CR-000001 to CR-000010: waiting at each approval level, approved and posted as credit
--      memos, rejected with a reason and cancelled.
--   5. Ten executive decisions over the last 90 days, in every status, with predicted and actual outcomes.
--
-- Invoice and credit memo numbers continue their series without a gap, and the series counters are moved on.
-- Everything references existing users, branches, machines and products by lookup.
-- Run:   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f src/backend/prisma/data-pack/exec-cq.sql
-- Undo:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f src/backend/prisma/data-pack/remove-exec-cq.sql

BEGIN;

-- ── 1. Customers ──────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO "Organization" ("id", "code", "name", "type", "city", "state", "country", "paymentTerms", "isActive", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, v.code, v.name, v.type::"OrgType", v.city, v.state, 'USA', 'Net 30', true, now() - interval '400 days', now()
FROM (VALUES
  ('GLFAB', 'Great Lakes Fabrication Co.', 'FABRICATOR', 'Grand Rapids', 'MI'),
  ('HRMFG', 'Huron River Manufacturing', 'OEM', 'Ann Arbor', 'MI'),
  ('KZTRL', 'Kalamazoo Trailer Works', 'OEM', 'Kalamazoo', 'MI'),
  ('CPWLD', 'Capitol Welding & Machine', 'FABRICATOR', 'Lansing', 'MI'),
  ('TVAGE', 'Thornapple Valley Ag Equipment', 'OEM', 'Hastings', 'MI'),
  ('PDMEC', 'Piedmont Mechanical Contractors', 'FABRICATOR', 'Charlotte', 'NC'),
  ('MKSTL', 'Maumee Structural Steel', 'FABRICATOR', 'Toledo', 'OH'),
  ('BRCON', 'Blue Ridge Conveyor Systems', 'OEM', 'Greenville', 'SC')
) AS v(code, name, type, city, state)
WHERE (SELECT count(*) FROM "Organization" o
        WHERE o."type" IN ('FABRICATOR', 'OEM') AND o."isActive" AND o."parentId" IS NULL
          AND o."name" !~* '(acme|demo|test|sample|example|mock|lorem|placeholder|^qa )') < 6
ON CONFLICT ("code") DO NOTHING;

-- ── 2 to 5 ────────────────────────────────────────────────────────────────────────────────────────────────────
DO $pack$
DECLARE
  banned CONSTANT text := '(acme|demo|test|sample|example|mock|lorem|placeholder|^qa |qa\.test)';
  t_now timestamptz := now();
  v_csr text; v_csr2 text; v_mgr text; v_lead text; v_tenant text;
  br record; nb int; nc int; np int; nwc int;
  w int; k int; n int := 0; lines int; li int; h bigint;
  o_id text; o_num text; o_date timestamptz; o_status text; o_br text; o_owner text; o_cust text; o_terms text;
  promised timestamptz; ship_at timestamptz; deliver_at timestamptz; lead_days int;
  sub numeric; lb numeric; pr record; qty numeric; price numeric; ext numeric; ol_id text;
  shp_id text; inv_id text; inv_no int; cm_no int; job_id text; wc_id text;
  shipped boolean; inv_total numeric; due timestamptz; paid boolean;
  r record; rr record; ret_id text; ret_no text; coil_id text; coil_loc text; coil_cost numeric; amt numeric; req_id text; cm_id text;
  dec record; seq int; next_dec int;
BEGIN
  -- People, by role. Real-looking logins first.
  SELECT id, "organizationId" INTO v_csr, v_tenant FROM "User"
   WHERE "isActive" AND role IN ('CSR', 'SALES_REP') ORDER BY (email ~* banned), email LIMIT 1;
  SELECT id INTO v_csr2 FROM "User"
   WHERE "isActive" AND role IN ('CSR', 'SALES_REP', 'SALES_DIRECTOR') AND id <> coalesce(v_csr, '') ORDER BY (email ~* banned), email LIMIT 1;
  SELECT id INTO v_mgr FROM "User"
   WHERE "isActive" AND role IN ('CFO', 'CREDIT_MANAGER', 'BRANCH_MANAGER', 'OPS_MANAGER', 'TENANT_OWNER', 'SUPER_ADMIN', 'EXECUTIVE')
   ORDER BY (email ~* banned), CASE role WHEN 'CFO' THEN 0 WHEN 'CREDIT_MANAGER' THEN 1 WHEN 'TENANT_OWNER' THEN 2 WHEN 'EXECUTIVE' THEN 3 WHEN 'SUPER_ADMIN' THEN 4 ELSE 5 END, email LIMIT 1;
  SELECT id INTO v_lead FROM "User"
   WHERE "isActive" AND role IN ('CFO', 'TENANT_OWNER', 'SUPER_ADMIN', 'EXECUTIVE', 'COO')
   ORDER BY (email ~* banned), CASE role WHEN 'TENANT_OWNER' THEN 0 WHEN 'EXECUTIVE' THEN 1 WHEN 'COO' THEN 2 WHEN 'CFO' THEN 3 ELSE 4 END, email LIMIT 1;
  IF v_csr IS NULL THEN SELECT id, "organizationId" INTO v_csr, v_tenant FROM "User" WHERE "isActive" AND role IN ('SUPER_ADMIN', 'ADMIN', 'TENANT_OWNER') ORDER BY email LIMIT 1; END IF;
  IF v_csr IS NULL THEN RAISE NOTICE 'exec-cq: no staff login to enter orders as; nothing added'; RETURN; END IF;
  v_csr2 := coalesce(v_csr2, v_csr);
  v_mgr := coalesce(v_mgr, v_lead, v_csr);
  v_lead := coalesce(v_lead, v_mgr);

  -- Selling branches: the five service centers when they are there, else the first branches that sell.
  CREATE TEMP TABLE pk_branch ON COMMIT DROP AS
    SELECT row_number() OVER (ORDER BY (code IN ('JX', 'BC', 'PV', 'L2', 'CT')) DESC, (code ~* '^qa-') , code) - 1 AS idx, id, code, name, "ownerId" AS owner
      FROM "Location" WHERE "isBranch" AND "isActive" AND "sellsFrom" AND name !~* banned
     ORDER BY idx LIMIT 5;
  DELETE FROM pk_branch WHERE idx >= 5;
  SELECT count(*) INTO nb FROM pk_branch;
  IF nb = 0 THEN RAISE NOTICE 'exec-cq: no selling branch; nothing added'; RETURN; END IF;

  CREATE TEMP TABLE pk_cust ON COMMIT DROP AS
    SELECT row_number() OVER (ORDER BY name) - 1 AS idx, id, name, coalesce("paymentTerms", 'Net 30') AS terms
      FROM "Organization" WHERE "type" IN ('FABRICATOR', 'OEM') AND "isActive" AND "parentId" IS NULL AND name !~* banned;
  SELECT count(*) INTO nc FROM pk_cust;
  IF nc = 0 THEN RAISE NOTICE 'exec-cq: no customer; nothing added'; RETURN; END IF;

  -- ── 2. Sales history ────────────────────────────────────────────────────────────────────────────────────────
  IF NOT EXISTS (SELECT 1 FROM "Order" WHERE "orderNumber" = 'SO-200001')
     AND (SELECT count(*) FROM "Order" WHERE "orderType" = 'SO' AND "orderDate" > t_now - interval '182 days') < 150 THEN

    -- Products: ones with costed stock by the pound, priced at a markup on cost; else list-priced ones.
    CREATE TEMP TABLE pk_prod ON COMMIT DROP AS
      WITH costed AS (
        SELECT c."productId" AS pid,
               sum(i."qtyOnHand" * coalesce(i."avgCost", i."unitCost", c."unitCost")) / nullif(sum(i."qtyOnHand"), 0) AS cost
          FROM "Inventory" i JOIN "Coil" c ON c.id = i."coilId"
         WHERE i."qtyOnHand" > 0 AND upper(i.unit) LIKE 'LB%' AND c."productId" IS NOT NULL
           AND coalesce(i."avgCost", i."unitCost", c."unitCost") > 0
         GROUP BY 1)
      SELECT p.id, p.name, p.category, round(co.cost * 100 * (1.22 + (abs(hashtext(p.id)) % 18) / 100.0), 2) AS price_cwt
        FROM "Product" p JOIN costed co ON co.pid = p.id
       WHERE p."isActive" AND p.name !~* banned AND p."priceUnit" = 'CWT' AND co.cost * 100 < 2000;
    SELECT count(*) INTO np FROM pk_prod;
    IF np < 15 THEN
      DELETE FROM pk_prod;
      INSERT INTO pk_prod
        SELECT p.id, p.name, p.category, round(p."basePriceCwt", 2)
          FROM "Product" p
         WHERE p."isActive" AND p.name !~* banned AND p."priceUnit" = 'CWT' AND p."basePriceCwt" BETWEEN 30 AND 1500
           AND p.category IS NOT NULL;
    END IF;
    ALTER TABLE pk_prod ADD COLUMN idx int;
    UPDATE pk_prod SET idx = s.rn FROM (SELECT id, row_number() OVER (ORDER BY abs(hashtext(id || 'pk'))) - 1 AS rn FROM pk_prod) s WHERE s.id = pk_prod.id;
    DELETE FROM pk_prod WHERE idx >= 90;
    SELECT count(*) INTO np FROM pk_prod;
    IF np = 0 THEN RAISE NOTICE 'exec-cq: no priced products; no sales history added'; END IF;

    SELECT GREATEST(coalesce((SELECT "lastNumber" FROM "DocumentCounter" WHERE series = 'INV'), 0),
                    coalesce((SELECT max(substring("invoiceNumber" from '[0-9]+$')::bigint) FROM "Invoice" WHERE "invoiceNumber" ~ '^INV-[0-9]{1,9}$'), 0))
      INTO inv_no;

    FOR w IN 0..25 LOOP
      EXIT WHEN np = 0;
      FOR k IN 1..(6 + w / 5 + abs(hashtext('wk' || w)) % 4) LOOP
        h := abs(hashtext('so' || w || '-' || k));
        o_date := date_trunc('week', t_now) - make_interval(days => (25 - w) * 7) + make_interval(days => (h % 5)::int, hours => 7 + (h % 9)::int, mins => (h % 60)::int);
        CONTINUE WHEN o_date > t_now - interval '1 hour';
        n := n + 1;
        o_num := 'SO-2' || lpad(n::text, 5, '0');
        SELECT id, owner INTO o_br, o_owner FROM pk_branch WHERE idx = (h / 7) % nb;
        SELECT id, terms INTO o_cust, o_terms FROM pk_cust WHERE idx = (h / 11) % nc;
        lead_days := 3 + (h / 13) % 5;
        promised := date_trunc('day', o_date) + make_interval(days => 7 + ((h / 17) % 4)::int) + interval '17 hours';
        ship_at := date_trunc('day', o_date) + make_interval(days => lead_days) + make_interval(hours => 8 + ((h / 19) % 8)::int);
        -- About one load in twelve is held up and lands after the promised day.
        IF (h / 23) % 12 = 0 THEN ship_at := promised + interval '1 day' + make_interval(hours => ((h / 29) % 30)::int); END IF;
        deliver_at := ship_at + make_interval(hours => 2 + ((h / 31) % 6)::int);
        shipped := deliver_at < t_now - interval '2 hours' AND (t_now - o_date > interval '14 days' OR (h / 37) % 4 <> 0);
        o_status := CASE WHEN shipped THEN 'COMPLETE' ELSE 'CONFIRMED' END;
        o_id := gen_random_uuid()::text;

        INSERT INTO "Order" ("id", "orderNumber", "orderType", "buyerId", "sellerId", "orderDate", "requiredDate", "promisedDate", "status",
                             "subtotal", "taxAmount", "freightAmount", "totalAmount", "paymentTerms", "freightTerms", "poReference",
                             "createdAt", "createdById", "locationId", "updatedAt")
        VALUES (o_id, o_num, 'SO', o_cust, o_owner, o_date, promised, promised, o_status::"OrderStatus", 0, 0, 0, 0, o_terms, 'PREPAID',
                'PO ' || (40000 + (h % 59999))::text, o_date, CASE WHEN h % 3 = 0 THEN v_csr2 ELSE v_csr END, o_br,
                CASE WHEN shipped THEN deliver_at ELSE o_date END);

        sub := 0; lb := 0;
        lines := 1 + (h / 41) % 3;
        FOR li IN 1..lines LOOP
          SELECT * INTO pr FROM pk_prod WHERE idx = (abs(hashtext(o_num || 'l' || li)) % np);
          IF pr.price_cwt > 300 THEN qty := 200 + (abs(hashtext(o_num || 'q' || li)) % 57) * 50;
          ELSE qty := 1000 + (abs(hashtext(o_num || 'q' || li)) % 140) * 100; END IF;
          -- Order volume grows a little over the half year.
          qty := round(qty * (0.85 + w * 0.012) / 10) * 10;
          ext := round(qty / 100 * pr.price_cwt, 2);
          sub := sub + ext; lb := lb + qty;
          INSERT INTO "OrderLine" ("id", "orderId", "lineNumber", "productId", "description", "qtyOrdered", "qtyShipped", "unit", "unitPrice", "priceUnit",
                                   "extendedPrice", "lineStatus", "createdAt", "updatedAt")
          VALUES (gen_random_uuid()::text, o_id, li, pr.id, pr.name, qty, CASE WHEN shipped THEN qty ELSE 0 END, 'LB', pr.price_cwt, 'CWT',
                  ext, (CASE WHEN shipped THEN 'COMPLETE' ELSE 'OPEN' END)::"LineStatus", o_date, o_date);
        END LOOP;
        UPDATE "Order" SET "subtotal" = sub, "totalAmount" = sub WHERE id = o_id;

        -- The job that cuts it, at one of the branch's machines.
        SELECT count(*) INTO nwc FROM "WorkCenter" WHERE "locationId" = o_br AND "isActive";
        IF nwc > 0 THEN
          SELECT id INTO wc_id FROM "WorkCenter" WHERE "locationId" = o_br AND "isActive" ORDER BY code OFFSET ((h / 43) % nwc) LIMIT 1;
        ELSE
          SELECT id INTO wc_id FROM "WorkCenter" WHERE "isActive" ORDER BY code OFFSET ((h / 43) % GREATEST((SELECT count(*) FROM "WorkCenter" WHERE "isActive"), 1)) LIMIT 1;
        END IF;
        INSERT INTO "Job" ("id", "jobNumber", "orderId", "workCenterId", "createdById", "status", "operationType", "priority",
                           "scheduledStart", "scheduledEnd", "actualStart", "actualEnd", "inputWeightLb", "outputWeightLb", "scrapWeightLb",
                           "shippedAt", "createdAt", "updatedAt")
        VALUES (gen_random_uuid()::text, 'J-2' || lpad(n::text, 5, '0'), o_id, wc_id, v_csr,
                (CASE WHEN shipped THEN 'SHIPPED' WHEN t_now - o_date > interval '2 days' THEN 'IN_PROCESS' ELSE 'SCHEDULED' END)::"JobStatus",
                CASE (h / 47) % 4 WHEN 0 THEN 'SAW' WHEN 1 THEN 'SHEAR' WHEN 2 THEN 'LASER' ELSE 'SLIT' END, 3,
                date_trunc('day', o_date) + interval '1 day 7 hours', ship_at - interval '3 hours',
                CASE WHEN shipped OR t_now - o_date > interval '2 days' THEN date_trunc('day', o_date) + interval '1 day 7 hours' END,
                CASE WHEN shipped THEN ship_at - interval '3 hours' END,
                CASE WHEN shipped THEN round(lb * 1.025) END, CASE WHEN shipped THEN lb END, CASE WHEN shipped THEN round(lb * 0.025) END,
                CASE WHEN shipped THEN ship_at END, o_date, CASE WHEN shipped THEN ship_at ELSE o_date END);

        IF shipped THEN
          shp_id := gen_random_uuid()::text;
          INSERT INTO "Shipment" ("id", "shipmentNumber", "orderId", "fromLocationId", "carrierName", "status", "scheduledDate", "shippedAt",
                                  "deliveredAt", "totalWeightLb", "bolNumber", "podCaptured", "podSignature", "createdAt", "updatedAt")
          VALUES (shp_id, 'SHP-2' || lpad(n::text, 5, '0'), o_id, o_br,
                  CASE (h / 53) % 4 WHEN 0 THEN 'Company truck' WHEN 1 THEN 'Werner Enterprises' WHEN 2 THEN 'Old Dominion Freight' ELSE 'Customer pickup' END,
                  'DELIVERED', date_trunc('day', ship_at), ship_at, deliver_at, lb, 'BOL-2' || lpad(n::text, 5, '0'), true,
                  CASE (h / 59) % 5 WHEN 0 THEN 'R. Kowalski' WHEN 1 THEN 'D. Nguyen' WHEN 2 THEN 'M. Alvarez' WHEN 3 THEN 'T. Brooks' ELSE 'J. Hendricks' END,
                  ship_at, deliver_at);
          INSERT INTO "ShipmentItem" ("id", "shipmentId", "orderLineId", "qtyShipped", "weightLb", "createdAt")
            SELECT gen_random_uuid()::text, shp_id, l.id, l."qtyOrdered", l."qtyOrdered", ship_at FROM "OrderLine" l WHERE l."orderId" = o_id;

          inv_no := inv_no + 1;
          inv_id := gen_random_uuid()::text;
          due := ship_at + make_interval(days => CASE WHEN o_terms ~* '45' THEN 45 WHEN o_terms ~* '60' THEN 60 ELSE 30 END);
          -- Most customers pay by the due date; about one in eight is late or has not paid yet.
          paid := due < t_now - interval '1 day' AND (h / 61) % 8 <> 0;
          INSERT INTO "Invoice" ("id", "invoiceNumber", "orderId", "invoiceDate", "dueDate", "subtotal", "taxAmount", "freightAmount", "totalAmount",
                                 "paidAmount", "status", "kind", "shipmentId", "createdAt", "updatedAt")
          VALUES (inv_id, 'INV-' || lpad(inv_no::text, 6, '0'), o_id, ship_at, due, sub, 0, 0, sub,
                  CASE WHEN paid THEN sub ELSE 0 END, (CASE WHEN paid THEN 'PAID' ELSE 'SENT' END)::"InvoiceStatus", 'INVOICE', shp_id, ship_at, ship_at);
          INSERT INTO "InvoiceLine" ("id", "invoiceId", "orderLineId", "lineNumber", "description", "quantity", "unit", "unitPrice", "priceUnit", "extendedPrice", "createdAt")
            SELECT gen_random_uuid()::text, inv_id, l.id, l."lineNumber", l.description, l."qtyOrdered", 'LB', l."unitPrice", 'CWT', l."extendedPrice", ship_at
              FROM "OrderLine" l WHERE l."orderId" = o_id;
          IF paid THEN
            INSERT INTO "Payment" ("id", "invoiceId", "amount", "paymentDate", "paymentMethod", "referenceNumber", "createdAt")
            VALUES (gen_random_uuid()::text, inv_id, sub, LEAST(due - make_interval(days => ((h / 67) % 12)::int) + make_interval(days => ((h / 71) % 3)::int * 4), t_now - interval '1 day'),
                    CASE (h / 73) % 3 WHEN 0 THEN 'CHECK' WHEN 1 THEN 'ACH' ELSE 'WIRE' END, 'REM-' || (700000 + (h % 99999))::text, due);
          END IF;
        END IF;
      END LOOP;
    END LOOP;

    INSERT INTO "DocumentCounter" ("series", "lastNumber", "updatedAt") VALUES ('INV', inv_no, now())
      ON CONFLICT ("series") DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();
    RAISE NOTICE 'exec-cq: % sales orders added', n;
  END IF;

  -- Shipped and invoiced sales orders to return and credit against: the pack's own first, else any.
  CREATE TEMP TABLE pk_sold ON COMMIT DROP AS
    SELECT row_number() OVER (ORDER BY (o."orderNumber" LIKE 'SO-2%') DESC, abs(hashtext(o.id))) - 1 AS idx,
           o.id AS order_id, o."orderNumber" AS order_no, o."buyerId" AS buyer, o."sellerId" AS seller, i.id AS inv_id, i."invoiceNumber" AS inv_no,
           i."totalAmount" AS inv_total, i.status::text AS inv_status, i."invoiceDate" AS inv_date
      FROM "Order" o JOIN "Invoice" i ON i."orderId" = o.id AND i.kind = 'INVOICE' AND i.status IN ('PAID', 'SENT', 'PARTIAL')
     WHERE o."orderType" = 'SO' AND o.status = 'COMPLETE' AND o."orderDate" BETWEEN t_now - interval '120 days' AND t_now - interval '12 days'
       AND NOT EXISTS (SELECT 1 FROM "Order" rx WHERE rx."returnOfOrderId" = o.id)
       AND NOT EXISTS (SELECT 1 FROM "Invoice" c WHERE c."creditOfInvoiceId" = i.id)
       AND (SELECT count(*) FROM "Invoice" i2 WHERE i2."orderId" = o.id AND i2.kind = 'INVOICE') = 1;

  SELECT GREATEST(coalesce((SELECT "lastNumber" FROM "DocumentCounter" WHERE series = 'CM'), 0),
                  coalesce((SELECT max(substring("invoiceNumber" from '[0-9]+$')::bigint) FROM "Invoice" WHERE "invoiceNumber" ~ '^CM-[0-9]{1,9}$'), 0))
    INTO cm_no;

  -- ── 3. Returns ──────────────────────────────────────────────────────────────────────────────────────────────
  FOR r IN
    SELECT * FROM (VALUES
      (1, 'PENDING',   'RESTOCK', 0.20, 'Edge wave out of flatness tolerance on two bundles; customer holding material at the dock'),
      (2, 'PENDING',   'INSPECT', 0.35, 'Customer reports surface rust and pitting on sheets received; photos sent by buyer'),
      (3, 'CANCELLED', 'RESTOCK', 0.25, 'Over-shipped quantity; customer decided to keep the material for next month''s run'),
      (4, 'CREDITED',  'RESTOCK', 0.30, 'Ordered 48 in wide, received 60 in wide: wrong width pulled at the saw'),
      (5, 'CREDITED',  'SCRAP',   0.15, 'Bars bent in transit; forklift damage noted on the bill of lading'),
      (6, 'CREDITED',  'RESTOCK', 0.50, 'Project cancelled by the end customer; material returned unused and in original bundles'),
      (7, 'INSPECTION','INSPECT', 0.40, 'Hardness reading below spec on customer incoming inspection; mill test report challenged'),
      (8, 'CREDITED',  'SCRAP',   0.20, 'Cut lengths short by 1/4 in on 18 pieces; outside the customer''s tolerance')
    ) AS t(seq, stage, disp, share, reason)
  LOOP
    ret_no := 'RMA-2' || lpad(r.seq::text, 5, '0');
    CONTINUE WHEN EXISTS (SELECT 1 FROM "Order" WHERE "orderNumber" = ret_no);
    SELECT * INTO rr FROM pk_sold WHERE idx = r.seq - 1;
    CONTINUE WHEN rr IS NULL OR rr.order_id IS NULL;
    -- For one waiting for inspection: a stock item counted in pounds that can hold the returned material.
    coil_id := NULL; coil_loc := NULL; coil_cost := NULL;
    IF r.stage = 'INSPECTION' THEN
      SELECT c.id, i."locationId", c."unitCost" INTO coil_id, coil_loc, coil_cost
        FROM "Inventory" i JOIN "Coil" c ON c.id = i."coilId"
       WHERE upper(i.unit) LIKE 'LB%' AND c.status = 'AVAILABLE' AND i.status = 'ACTIVE' AND i."qtyAllocated" = 0 AND i."qtyInTransit" = 0
         AND NOT EXISTS (SELECT 1 FROM "QCHold" q WHERE q."coilId" = c.id AND q.status = 'ACTIVE')
         AND c."productId" IN (SELECT "productId" FROM "OrderLine" WHERE "orderId" = rr.order_id)
       ORDER BY c."coilNumber" LIMIT 1;
      IF coil_id IS NULL THEN
        SELECT c.id, i."locationId", c."unitCost" INTO coil_id, coil_loc, coil_cost
          FROM "Inventory" i JOIN "Coil" c ON c.id = i."coilId"
         WHERE upper(i.unit) LIKE 'LB%' AND c.status = 'AVAILABLE' AND i.status = 'ACTIVE' AND i."qtyAllocated" = 0 AND i."qtyInTransit" = 0
           AND NOT EXISTS (SELECT 1 FROM "QCHold" q WHERE q."coilId" = c.id AND q.status = 'ACTIVE')
         ORDER BY (i."locationId" = (SELECT "locationId" FROM "Order" WHERE id = rr.order_id)) DESC, c."coilNumber" LIMIT 1;
      END IF;
      CONTINUE WHEN coil_id IS NULL;
    END IF;

    ret_id := gen_random_uuid()::text;
    INSERT INTO "Order" ("id", "orderNumber", "orderType", "buyerId", "sellerId", "orderDate", "status", "subtotal", "totalAmount", "notes",
                         "createdAt", "createdById", "returnOfOrderId", "locationId", "updatedAt")
    SELECT ret_id, ret_no, 'RETURN', rr.buyer, rr.seller, rr.inv_date + make_interval(days => 4 + r.seq),
           (CASE r.stage WHEN 'PENDING' THEN 'PENDING' WHEN 'CANCELLED' THEN 'CANCELLED' ELSE 'COMPLETE' END)::"OrderStatus",
           0, 0, r.reason, rr.inv_date + make_interval(days => 4 + r.seq), v_csr, rr.order_id, o."locationId",
           rr.inv_date + make_interval(days => 6 + r.seq)
      FROM "Order" o WHERE o.id = rr.order_id;
    -- The first line of the order comes back, part of it.
    INSERT INTO "OrderLine" ("id", "orderId", "lineNumber", "productId", "description", "qtyOrdered", "qtyReceived", "unit", "unitPrice", "priceUnit",
                             "extendedPrice", "lineStatus", "returnOfLineId", "returnDisposition", "notes", "createdAt", "updatedAt")
    SELECT gen_random_uuid()::text, ret_id, 1, l."productId", l.description, q.qty,
           CASE WHEN r.stage IN ('CREDITED', 'INSPECTION') THEN q.qty ELSE 0 END, l.unit, l."unitPrice", l."priceUnit",
           round(l."extendedPrice" * q.qty / l."qtyOrdered", 2),
           (CASE r.stage WHEN 'PENDING' THEN 'OPEN' WHEN 'CANCELLED' THEN 'CANCELLED' ELSE 'COMPLETE' END)::"LineStatus",
           l.id, r.disp, CASE WHEN coil_id IS NOT NULL THEN 'coil:' || coil_id END, now(), now()
      FROM "OrderLine" l, LATERAL (SELECT GREATEST(round(l."qtyShipped" * r.share / 10) * 10, 10) AS qty) q
     WHERE l."orderId" = rr.order_id AND l."lineNumber" = (SELECT min("lineNumber") FROM "OrderLine" WHERE "orderId" = rr.order_id);
    UPDATE "Order" SET "subtotal" = s.v, "totalAmount" = s.v FROM (SELECT sum("extendedPrice") v FROM "OrderLine" WHERE "orderId" = ret_id) s WHERE id = ret_id;
    INSERT INTO "AuditLog" ("id", "category", "eventType", "action", "userId", "resourceType", "resourceId", "details", "timestamp")
    SELECT gen_random_uuid()::text, 'WORKFLOW', 'RMA_AUTHORIZED', 'CREATE', v_csr, 'Order', ret_id,
           jsonb_build_object('returnNumber', ret_no, 'originalOrderId', rr.order_id, 'total', o."totalAmount", 'reason', r.reason), o."createdAt"
      FROM "Order" o WHERE o.id = ret_id;

    IF r.stage = 'INSPECTION' THEN
      -- Received into the stock item and held until it is inspected, as receiving a return does.
      UPDATE "Inventory" i SET "qtyOnHand" = i."qtyOnHand" + l."qtyReceived", "qtyOnHold" = i."qtyOnHold" + i."qtyAvailable" + l."qtyReceived",
             "qtyAvailable" = 0, "lastMovement" = now(), "updatedAt" = now()
        FROM "OrderLine" l WHERE l."orderId" = ret_id AND i."coilId" = coil_id;
      UPDATE "Coil" SET status = 'HOLD', "qcStatus" = 'HOLD', "holdCode" = 'PENDING_TEST', "updatedAt" = now() WHERE id = coil_id;
      INSERT INTO "MaterialMovement" ("id", "coilId", "movementType", "toLocationId", "qtyMoved", "unit", "orderId", "reasonCode", "notes", "unitCost", "createdAt", "createdById")
      SELECT gen_random_uuid()::text, coil_id, 'RECEIVE', coil_loc, l."qtyReceived", 'LB', ret_id, 'CUSTOMER_RETURN', ret_no, coil_cost, now() - interval '1 day', v_csr
        FROM "OrderLine" l WHERE l."orderId" = ret_id;
      INSERT INTO "QCHold" ("id", "coilId", "holdType", "holdReason", "holdDate", "holdById", "status", "createdAt", "updatedAt")
      VALUES (gen_random_uuid()::text, coil_id, 'PENDING_TEST', 'Customer return ' || ret_no || ', line 1: waiting for inspection. Customer reading 68 HRB against 72 HRB minimum.',
              now() - interval '1 day', v_csr, 'ACTIVE', now() - interval '1 day', now());
    END IF;

    IF r.stage IN ('CREDITED', 'INSPECTION') THEN
      -- The credit memo for what came back, against the invoice, as receiving a return issues it.
      cm_no := cm_no + 1; cm_id := gen_random_uuid()::text;
      SELECT sum("extendedPrice") INTO amt FROM "OrderLine" WHERE "orderId" = ret_id;
      INSERT INTO "Invoice" ("id", "invoiceNumber", "orderId", "invoiceDate", "subtotal", "taxAmount", "freightAmount", "totalAmount", "paidAmount",
                             "status", "kind", "creditOfInvoiceId", "notes", "createdAt", "updatedAt")
      SELECT cm_id, 'CM-' || lpad(cm_no::text, 6, '0'), rr.order_id, o."updatedAt", -amt, 0, 0, -amt,
             CASE WHEN rr.inv_status = 'PAID' THEN 0 ELSE -LEAST(amt, rr.inv_total) END,
             (CASE WHEN rr.inv_status = 'PAID' THEN 'SENT' ELSE 'PAID' END)::"InvoiceStatus", 'CREDIT', rr.inv_id,
             'Return ' || ret_no || ': ' || r.reason, o."updatedAt", o."updatedAt"
        FROM "Order" o WHERE o.id = ret_id;
      INSERT INTO "InvoiceLine" ("id", "invoiceId", "orderLineId", "lineNumber", "description", "quantity", "unit", "unitPrice", "priceUnit", "extendedPrice", "createdAt")
      SELECT gen_random_uuid()::text, cm_id, l."returnOfLineId", 1, l.description, -l."qtyReceived", l.unit, l."unitPrice", l."priceUnit"::text, -l."extendedPrice", now()
        FROM "OrderLine" l WHERE l."orderId" = ret_id;
      IF rr.inv_status <> 'PAID' THEN
        -- The credit pays down what was still owed on the invoice.
        INSERT INTO "Payment" ("id", "invoiceId", "amount", "paymentDate", "paymentMethod", "referenceNumber", "notes", "createdAt")
        VALUES (gen_random_uuid()::text, cm_id, -LEAST(amt, rr.inv_total), now() - interval '1 day', 'CREDIT', rr.inv_no, 'Applied to the invoice', now()),
               (gen_random_uuid()::text, rr.inv_id, LEAST(amt, rr.inv_total), now() - interval '1 day', 'CREDIT', 'CM-' || lpad(cm_no::text, 6, '0'), 'Return ' || ret_no, now());
        UPDATE "Invoice" SET "paidAmount" = "paidAmount" + LEAST(amt, rr.inv_total),
               status = (CASE WHEN "paidAmount" + LEAST(amt, rr.inv_total) >= "totalAmount" - 0.005 THEN 'PAID' ELSE 'PARTIAL' END)::"InvoiceStatus", "updatedAt" = now()
         WHERE id = rr.inv_id;
      END IF;
      INSERT INTO "AuditLog" ("id", "category", "eventType", "severity", "action", "userId", "resourceType", "resourceId", "details", "timestamp")
      VALUES (gen_random_uuid()::text, 'FINANCIAL', 'CREDIT_ISSUED', 'INFO', 'CREATE', v_mgr, 'Invoice', rr.inv_id,
              jsonb_build_object('invoiceNumber', rr.inv_no, 'amount', amt, 'reference', 'CM-' || lpad(cm_no::text, 6, '0'), 'note', 'Return ' || ret_no), now());
    END IF;
  END LOOP;

  -- ── 4. Credit memo requests ─────────────────────────────────────────────────────────────────────────────────
  FOR r IN
    SELECT * FROM (VALUES
      (1,  'PENDING',   'PRICING_ERROR',      0.040, 0,  'Quoted at $58.25/cwt on Q-26-1187; invoiced at the list price of $61.10/cwt'),
      (2,  'PENDING',   'FREIGHT_ADJUSTMENT', 0.025, 0,  'Customer pickup was scheduled but the order was billed as delivered; refund the freight portion'),
      (3,  'PENDING',   'QUALITY_CLAIM',      0.150, 0,  'Mill scale and pitting on 6 sheets; customer reworked them in house, labor and material allowance agreed'),
      (4,  'PENDING',   'SHORT_SHIPMENT',     0.600, 10001, 'Two full bundles missing at delivery; driver signed the bill of lading short'),
      (5,  'APPROVED',  'PRICING_ERROR',      0.050, 0,  'Contract price for 2026 not loaded for this customer; difference to the contract price'),
      (6,  'APPROVED',  'DAMAGED_IN_TRANSIT', 0.120, 0,  'Forklift damage on arrival, photos on file; carrier claim filed separately'),
      (7,  'APPROVED',  'LATE_DELIVERY',      0.030, 0,  'Delivered four days after the promised date; line-down allowance agreed by the sales director'),
      (8,  'REJECTED',  'GOODWILL',           0.080, 0,  'Customer asks for a year-end rebate on this order'),
      (9,  'REJECTED',  'QUALITY_CLAIM',      0.200, 0,  'Customer says the bar is out of straightness'),
      (10, 'CANCELLED', 'PRICING_ERROR',      0.035, 0,  'Price difference on the second line')
    ) AS t(seq, status, code, share, min_total, reason)
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM "ApprovalRequest" WHERE "requestType" = 'CREDIT_MEMO' AND "requestData"->>'number' = 'CR-' || lpad(r.seq::text, 6, '0'));
    -- The largest invoices take the large requests; the rest are spread over invoices with nothing on them yet.
    IF r.min_total > 0 THEN
      SELECT * INTO rr FROM pk_sold s WHERE s.idx >= 8 AND NOT EXISTS (SELECT 1 FROM "ApprovalRequest" a WHERE a."resourceId" = s.inv_id)
        ORDER BY s.inv_total DESC LIMIT 1;
    ELSE
      SELECT * INTO rr FROM pk_sold s WHERE s.idx >= 8 + r.seq AND NOT EXISTS (SELECT 1 FROM "ApprovalRequest" a WHERE a."resourceId" = s.inv_id)
        ORDER BY s.idx LIMIT 1;
    END IF;
    CONTINUE WHEN rr IS NULL OR rr.inv_id IS NULL;
    amt := round(rr.inv_total * r.share, 2);
    IF r.min_total > 0 AND amt < r.min_total THEN amt := LEAST(round(rr.inv_total * 0.9, 2), r.min_total); END IF;
    CONTINUE WHEN amt <= 0;
    req_id := gen_random_uuid()::text;
    cm_id := NULL;
    IF r.status = 'APPROVED' THEN
      cm_no := cm_no + 1; cm_id := gen_random_uuid()::text;
      INSERT INTO "Invoice" ("id", "invoiceNumber", "orderId", "invoiceDate", "subtotal", "taxAmount", "freightAmount", "totalAmount", "paidAmount",
                             "status", "kind", "creditOfInvoiceId", "notes", "createdAt", "updatedAt")
      VALUES (cm_id, 'CM-' || lpad(cm_no::text, 6, '0'), rr.order_id, now() - make_interval(days => 12 - r.seq), -amt, 0, 0, -amt,
              CASE WHEN rr.inv_status = 'PAID' THEN 0 ELSE -LEAST(amt, rr.inv_total) END,
              (CASE WHEN rr.inv_status = 'PAID' THEN 'SENT' ELSE 'PAID' END)::"InvoiceStatus", 'CREDIT', rr.inv_id,
              'Credit request CR-' || lpad(r.seq::text, 6, '0') || ': ' || r.reason, now() - make_interval(days => 12 - r.seq), now() - make_interval(days => 12 - r.seq));
      INSERT INTO "InvoiceLine" ("id", "invoiceId", "lineNumber", "description", "quantity", "unit", "extendedPrice", "createdAt")
      VALUES (gen_random_uuid()::text, cm_id, 1, r.reason, -1, 'EA', -amt, now());
      IF rr.inv_status <> 'PAID' THEN
        INSERT INTO "Payment" ("id", "invoiceId", "amount", "paymentDate", "paymentMethod", "referenceNumber", "notes", "createdAt")
        VALUES (gen_random_uuid()::text, cm_id, -LEAST(amt, rr.inv_total), now() - make_interval(days => 12 - r.seq), 'CREDIT', rr.inv_no, 'Applied to the invoice', now()),
               (gen_random_uuid()::text, rr.inv_id, LEAST(amt, rr.inv_total), now() - make_interval(days => 12 - r.seq), 'CREDIT', 'CM-' || lpad(cm_no::text, 6, '0'), r.reason, now());
        UPDATE "Invoice" SET "paidAmount" = "paidAmount" + LEAST(amt, rr.inv_total),
               status = (CASE WHEN "paidAmount" + LEAST(amt, rr.inv_total) >= "totalAmount" - 0.005 THEN 'PAID' ELSE 'PARTIAL' END)::"InvoiceStatus", "updatedAt" = now()
         WHERE id = rr.inv_id;
      END IF;
    END IF;
    INSERT INTO "ApprovalRequest" ("id", "tenantId", "requestType", "resourceType", "resourceId", "requesterId", "status", "requestData", "justification", "createdAt", "updatedAt")
    SELECT req_id, coalesce(v_tenant, 'default'), 'CREDIT_MEMO', 'Invoice', rr.inv_id, CASE WHEN r.seq % 2 = 0 THEN v_csr2 ELSE v_csr END,
           r.status::"ApprovalStatus",
           jsonb_strip_nulls(jsonb_build_object(
             'number', 'CR-' || lpad(r.seq::text, 6, '0'), 'amount', amt, 'reasonCode', r.code, 'invoiceNumber', rr.inv_no, 'invoiceTotal', rr.inv_total,
             'orderId', rr.order_id, 'orderNumber', rr.order_no, 'customerId', rr.buyer, 'customerName', (SELECT name FROM "Organization" WHERE id = rr.buyer),
             'tier', CASE WHEN amt <= 1000 THEN 1 WHEN amt <= 10000 THEN 2 ELSE 3 END,
             'creditMemoId', cm_id, 'creditMemoNumber', CASE WHEN cm_id IS NOT NULL THEN 'CM-' || lpad(cm_no::text, 6, '0') END,
             'creditMemoTotal', CASE WHEN cm_id IS NOT NULL THEN -amt END,
             'postedAt', CASE WHEN cm_id IS NOT NULL THEN to_char((now() - make_interval(days => 12 - r.seq)) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END)),
           r.reason,
           now() - make_interval(days => CASE r.status WHEN 'PENDING' THEN r.seq ELSE 14 - r.seq END, hours => r.seq * 3),
           now() - make_interval(days => CASE r.status WHEN 'PENDING' THEN r.seq ELSE 12 - r.seq END);
    IF r.status IN ('APPROVED', 'REJECTED') THEN
      INSERT INTO "ApprovalDecision" ("id", "requestId", "deciderId", "decision", "comments", "createdAt")
      VALUES (gen_random_uuid()::text, req_id, CASE WHEN amt > 10000 THEN v_lead ELSE v_mgr END,
              (CASE r.status WHEN 'APPROVED' THEN 'APPROVE' ELSE 'REJECT' END)::"DecisionType",
              CASE r.seq
                WHEN 5 THEN 'Confirmed against the signed 2026 price agreement.'
                WHEN 6 THEN 'Photos reviewed. Credit now; we recover from the carrier.'
                WHEN 7 THEN 'One time allowance. Logistics to review the route.'
                WHEN 8 THEN 'Rebates are agreed annually in the customer contract, not order by order.'
                WHEN 9 THEN 'Our re-test of the retained bar is within ASTM A6 straightness. Offered to inspect at the customer''s plant.'
              END,
              now() - make_interval(days => 12 - r.seq));
    END IF;
  END LOOP;

  INSERT INTO "DocumentCounter" ("series", "lastNumber", "updatedAt") VALUES ('CM', cm_no, now())
    ON CONFLICT ("series") DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

  -- ── 5. Executive decisions ──────────────────────────────────────────────────────────────────────────────────
  SELECT coalesce(max(substring("decisionNumber" from '[0-9]+$')::int), 0) INTO next_dec
    FROM "ExecutiveDecision" WHERE "decisionNumber" LIKE 'DEC-' || to_char(t_now, 'YYYY') || '-%';
  SELECT name INTO o_br FROM pk_branch WHERE idx = 0;
  SELECT coalesce((SELECT name FROM pk_branch WHERE idx = 1), o_br) INTO o_owner;
  SELECT name INTO o_cust FROM pk_cust WHERE idx = 0;
  SELECT coalesce((SELECT name FROM pk_cust WHERE idx = 3 % nc), o_cust) INTO o_terms;
  FOR dec IN
    SELECT * FROM (VALUES
      (1, 84, 'PRICING', 'EXECUTED', 'Raise carbon sheet and coil prices 4% from October 1',
       'Mill increases of $40/ton on hot rolled since August. Price sheet and online store move together; contract customers keep their price to the end of their term.',
       '["Contract customers keep their price to term end","Sales reps call the top 20 accounts before the change"]',
       '{"margin": "+1.8 pts", "volume": "-3%"}', '{"margin": "+1.5 pts", "volume": "-1%"}', '{"margin": "-17%", "volume": "+67%", "overall": "WORSE_THAN_EXPECTED"}'),
      (2, 76, 'INVENTORY', 'EXECUTED', 'Pre-buy 400 tons of A36 plate ahead of the January mill increase',
       'Nucor and SDI announced $60/ton for January. Buy at today''s price, spread receipts over six weeks to fit the racks.',
       '["Receipts spread over six weeks","No more than 90 days of cover on any thickness"]',
       '{"savings": "$24,000", "days of cover": "75"}', '{"savings": "$22,800", "days of cover": "81"}', '{"savings": "-5%", "days of cover": "+8%", "overall": "AS_EXPECTED"}'),
      (3, 63, 'CAPACITY', 'EXECUTED', 'Add a second shift on the saw line at ' || o_br,
       'Saw backlog over 9 days for three weeks running. Two operators moved from first shift and two hired.',
       '["Overtime cut to under 5% before the shift starts","Review after 60 days"]',
       '{"saw backlog days": "4", "on-time delivery": "95%"}', '{"saw backlog days": "5", "on-time delivery": "93%"}', '{"saw backlog days": "+25%", "on-time delivery": "-2%", "overall": "AS_EXPECTED"}'),
      (4, 55, 'CUSTOMER', 'EXECUTED', 'Extend Net 45 terms to ' || o_cust,
       'Customer won a three-year trailer contract and asked for terms to match their customer. Four years without a late payment.',
       '["Credit limit stays where it is","Back to Net 30 after one late payment"]',
       '{"revenue": "+$180,000 a year", "days sales outstanding": "+2"}', '{"revenue": "+$190,000 a year at the current rate", "days sales outstanding": "+3"}', '{"revenue": "+6%", "days sales outstanding": "+50%", "overall": "BETTER_THAN_EXPECTED"}'),
      (5, 44, 'SAFETY', 'APPROVED', 'Install light curtains on every shear in the company',
       'Two near misses at the shears in September. Quotes from two vendors; install over the Christmas shutdown.',
       '["Install during the shutdown","Lockout procedures updated before restart"]',
       '{"cost": "$68,000", "recordable incidents at shears": "0"}', NULL, NULL),
      (6, 37, 'SUPPLIER', 'APPROVED', 'Move 30% of the aluminum sheet buy to a second mill',
       'Lead times from the main mill went from 6 to 11 weeks. A second source protects the plate and sheet program.',
       '["Second mill qualified on 5052 and 6061 first","Price within 2% of the main mill"]',
       '{"lead time weeks": "7", "cost": "+1%"}', NULL, NULL),
      (7, 29, 'QUALITY', 'REJECTED', 'Inspect flatness on every cut-to-length order over 3/8 in',
       'Proposed after two flatness returns. Rejected: sampling one bundle in five and fixing the leveler rolls costs less than the 6 hours a day it would take.',
       '[]', '{"returns for flatness": "-80%", "inspection hours a week": "+30"}', NULL, NULL),
      (8, 21, 'CAPITAL', 'PENDING', 'Second fiber laser at ' || o_owner,
       'Laser runs at over 90% of two shifts. A 12 kW machine at $1.2 million; payback from outsourced cutting and new parts work.',
       '["Financing at or below 6.5%","Floor space from moving the remnant racks"]',
       '{"payback months": "30", "added revenue a year": "$900,000"}', NULL, NULL),
      (9, 9, 'CREDIT', 'PENDING', 'Hold new orders for ' || o_terms || ' over $50,000 open',
       'Two invoices over 60 days past due and a third coming due. Sales asked to keep shipping released orders.',
       '["Released orders still ship","Review when the 60-day invoices are paid"]',
       '{"exposure": "-$35,000"}', NULL, NULL),
      (10, 4, 'STAFFING', 'CANCELLED', 'Hire a second inside sales rep for plastics',
       'Cancelled: plastics orders are covered by moving one counter rep to inside sales half days.',
       '[]', '{"plastics revenue": "+12%"}', NULL, NULL)
    ) AS t(seq, days_ago, type, status, title, description, conditions, predicted, actual, variance)
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM "ExecutiveDecision" WHERE title = dec.title);
    next_dec := next_dec + 1;
    INSERT INTO "ExecutiveDecision" ("id", "decisionNumber", "type", "title", "description", "decisionMaker", "role", "status", "predictedOutcome",
                                     "actualOutcome", "variance", "conditions", "outcomeRecordedAt", "decidedAt", "createdAt", "updatedAt")
    SELECT gen_random_uuid()::text, 'DEC-' || to_char(t_now, 'YYYY') || '-' || lpad(next_dec::text, 4, '0'), dec.type, dec.title, dec.description,
           trim(u."firstName" || ' ' || u."lastName"), u.role::text, dec.status, dec.predicted::jsonb, dec.actual::jsonb,
           dec.variance::jsonb,
           dec.conditions::jsonb,
           CASE WHEN dec.actual IS NOT NULL THEN t_now - make_interval(days => dec.days_ago / 3) END,
           t_now - make_interval(days => dec.days_ago, hours => dec.seq), t_now - make_interval(days => dec.days_ago, hours => dec.seq),
           t_now - make_interval(days => dec.days_ago / 2)
      FROM "User" u WHERE u.id = CASE WHEN dec.seq % 3 = 0 THEN v_mgr ELSE v_lead END;
  END LOOP;
END
$pack$;

COMMIT;
