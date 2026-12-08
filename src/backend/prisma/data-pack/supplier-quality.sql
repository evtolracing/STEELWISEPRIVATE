-- Supplier quality and customer quality: starting records.
--
-- What it writes
--   suppliers        six more mills and distributors (Canada, Mexico, US), next to the mills already on file
--   supplier records approval status, contacts and certificates for about twenty suppliers
--   purchase orders  for about eighty receipts of the last 90 days that had none, with promised dates
--   inspections      one incoming inspection per chosen receipt: most passed, some failed, a few open
--   nonconformances  one per failed inspection (the stock item goes on a QUALITY hold) and per deviation
--   SCARs            five, each at a different 8D step
--   scorecards       this month and the three before it, worked out by the same statement the server runs
--   customer claims  fifteen against shipped sales orders, and six corrective action requests
--
-- Every row it adds has an id that starts with "sqpack-", so remove-supplier-quality.sql can take it out again.
-- Existing rows are found by lookup, never by a fixed id. Run it as many times as you like: after the first
-- run it changes nothing. It needs migration 20261201050000_supplier_and_customer_quality.

BEGIN;

-- Who the records are entered by, and whether the pack is already in.
CREATE TEMP TABLE sq_ctx ON COMMIT DROP AS
SELECT u.actor, COALESCE(s.seller, u.actor) AS seller,
       (u.actor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "SupplierApprovalEvent" WHERE "id" LIKE 'sqpack-%')) AS go
FROM (SELECT (SELECT "id" FROM "User" WHERE "isActive" AND "role"::text NOT LIKE 'CUSTOMER%'
              ORDER BY CASE "role"::text WHEN 'QC_MANAGER' THEN 0 WHEN 'QC_INSPECTOR' THEN 1 WHEN 'ADMIN' THEN 2 WHEN 'SUPER_ADMIN' THEN 3 ELSE 4 END, "createdAt", "id" LIMIT 1) AS actor) u,
     (SELECT (SELECT "id" FROM "User" WHERE "isActive" AND "role"::text IN ('CSR', 'SALES_REP', 'SALES_MANAGER', 'SALES_DIRECTOR', 'INSIDE_SALES')
              ORDER BY "createdAt", "id" LIMIT 1) AS seller) s;

-- ── 1. Suppliers ──────────────────────────────────────────────────────────────────────────────
INSERT INTO "Organization" ("id", "code", "name", "type", "address", "city", "state", "postalCode", "country", "phone", "isActive", "updatedAt")
SELECT v.id, v.code, v.name, v.type::"OrgType", v.address, v.city, v.state, v.zip, v.country, v.phone, true, now()
FROM (VALUES
  ('sqpack-org-algoma',    'ALGOMA-SAULT',      'Algoma Steel, Sault Ste. Marie',   'MILL',        '105 West Street',            'Sault Ste. Marie', 'ON', 'P6A 7B4', 'Canada', '(705) 555-0114'),
  ('sqpack-org-stelco',    'STELCO-LAKE-ERIE',  'Stelco Lake Erie Works',           'MILL',        '2330 Regional Road 3',       'Nanticoke',        'ON', 'N0A 1L0', 'Canada', '(519) 555-0127'),
  ('sqpack-org-ternium',   'TERNIUM-PESQUERIA', 'Ternium México, Pesquería',        'MILL',        'Carretera Pesquería km 15',  'Pesquería',        'NL', '66650',   'Mexico', '+52 81 5550 0133'),
  ('sqpack-org-deacero',   'DEACERO-CELAYA',    'Deacero Celaya',                   'MILL',        'Av. Lázaro Cárdenas 2333',   'Celaya',           'GTO', '38010',  'Mexico', '+52 461 555 0148'),
  ('sqpack-org-tristate',  'TRISTATE-PLATE',    'Tri-State Plate & Sheet',          'DISTRIBUTOR', '4100 Ohio River Boulevard',  'Evansville',       'IN', '47711',   'USA',    '(812) 555-0156'),
  ('sqpack-org-cumberland','CUMBERLAND-METALS', 'Cumberland Metals Supply',         'DISTRIBUTOR', '720 Fesslers Lane',          'Nashville',        'TN', '37210',   'USA',    '(615) 555-0162')
) AS v(id, code, name, type, address, city, state, zip, country, phone), sq_ctx
WHERE sq_ctx.go
ON CONFLICT DO NOTHING;

INSERT INTO "SupplierProfile" ("id", "organizationId", "approvalStatus", "updatedAt")
SELECT 'sqpack-prof-' || o."id", o."id", 'PENDING', now()
FROM "Organization" o, sq_ctx
WHERE sq_ctx.go AND o."type" IN ('MILL', 'DISTRIBUTOR') AND NOT EXISTS (SELECT 1 FROM "SupplierProfile" p WHERE p."organizationId" = o."id")
ON CONFLICT DO NOTHING;

-- The suppliers the pack fills in: the sixteen with the most receipts in the last 90 days, then the six above.
CREATE TEMP TABLE sq_sup ON COMMIT DROP AS
SELECT x.id, x.code, x.name, x.pack, row_number() OVER (ORDER BY x.pack, x.r90 DESC, x.heats DESC, x.code)::int AS n
FROM (
  SELECT o."id" AS id, o."code" AS code, o."name" AS name, (o."id" LIKE 'sqpack-org-%') AS pack,
         (SELECT count(*) FROM "MaterialMovement" m JOIN "Coil" c ON c."id" = m."coilId" JOIN "Heat" h ON h."id" = c."heatId"
           WHERE h."millId" = o."id" AND m."movementType" = 'RECEIVE' AND m."createdAt" > now() - interval '90 days') AS r90,
         (SELECT count(*) FROM "Heat" h WHERE h."millId" = o."id") AS heats,
         row_number() OVER (PARTITION BY (o."id" LIKE 'sqpack-org-%') ORDER BY
           (SELECT count(*) FROM "MaterialMovement" m JOIN "Coil" c ON c."id" = m."coilId" JOIN "Heat" h ON h."id" = c."heatId"
             WHERE h."millId" = o."id" AND m."movementType" = 'RECEIVE' AND m."createdAt" > now() - interval '90 days') DESC,
           (SELECT count(*) FROM "Heat" h WHERE h."millId" = o."id") DESC, o."code") AS rk
  FROM "Organization" o, sq_ctx
  WHERE sq_ctx.go AND o."type" IN ('MILL', 'DISTRIBUTOR') AND o."isActive" AND o."name" !~* '(demo|test|sample|acme|example)'
    AND EXISTS (SELECT 1 FROM "SupplierProfile" p WHERE p."organizationId" = o."id" AND p."approvalStatus" = 'PENDING' AND p."approvalDate" IS NULL)
    AND (o."id" LIKE 'sqpack-org-%' OR EXISTS (SELECT 1 FROM "Heat" h WHERE h."millId" = o."id"))
) x
WHERE x.pack OR x.rk <= 16;

-- Approval: most approved, three with conditions, one disqualified, one still being evaluated.
CREATE TEMP TABLE sq_status ON COMMIT DROP AS
SELECT s.*, CASE WHEN s.pack AND s.code = 'CUMBERLAND-METALS' THEN 'PENDING'
                 WHEN s.pack AND s.code = 'TRISTATE-PLATE' THEN 'DISQUALIFIED'
                 WHEN s.n IN (5, 12) OR s.code = 'DEACERO-CELAYA' THEN 'CONDITIONAL'
                 ELSE 'APPROVED' END AS status
FROM sq_sup s;

UPDATE "SupplierProfile" p SET
  "approvalStatus" = s.status,
  "approvalDate" = CASE s.status WHEN 'PENDING' THEN NULL WHEN 'DISQUALIFIED' THEN now() - interval '41 days' WHEN 'CONDITIONAL' THEN now() - make_interval(days => 20 + s.n * 3) ELSE now() - make_interval(days => 240 + s.n * 23) END,
  "approvedById" = CASE WHEN s.status = 'PENDING' THEN NULL ELSE (SELECT actor FROM sq_ctx) END,
  "approvalNotes" = CASE s.status
     WHEN 'CONDITIONAL' THEN CASE WHEN s.n = 5 THEN 'ISO 9001 certificate has lapsed. Every lot is inspected in full until the renewed certificate is on file.'
                                  WHEN s.n = 12 THEN 'Two rejected lots this quarter. Approved for existing grades only, with sampling tightened to AQL 1.0.'
                                  ELSE 'New mill. First five lots inspected in full and mill certificates checked against an outside lab.' END
     WHEN 'DISQUALIFIED' THEN 'Three lots arrived with certificates that did not match the heat stamped on the plate. No new purchase orders.'
     WHEN 'PENDING' THEN NULL
     ELSE 'Annual review complete. Quality system certificate and sample mill certificates on file.' END,
  "commodities" = COALESCE((SELECT string_agg(f, ', ' ORDER BY f) FROM (SELECT DISTINCT initcap(c."form"::text) AS f FROM "Coil" c JOIN "Heat" h ON h."id" = c."heatId" WHERE h."millId" = s.id) forms),
                           CASE s.code WHEN 'ALGOMA-SAULT' THEN 'Plate, Sheet, Coil' WHEN 'STELCO-LAKE-ERIE' THEN 'Coil, Sheet' WHEN 'TERNIUM-PESQUERIA' THEN 'Coil, Sheet'
                                       WHEN 'DEACERO-CELAYA' THEN 'Bar, Rod' WHEN 'TRISTATE-PLATE' THEN 'Plate, Sheet' ELSE 'Bar, Plate, Tube' END),
  "riskLevel" = CASE s.status WHEN 'DISQUALIFIED' THEN 'HIGH' WHEN 'CONDITIONAL' THEN 'MEDIUM' WHEN 'PENDING' THEN 'MEDIUM' ELSE CASE WHEN s.n % 6 = 4 THEN 'MEDIUM' ELSE 'LOW' END END,
  "lastAuditDate" = CASE WHEN s.status = 'PENDING' THEN NULL ELSE (current_date - (60 + s.n * 11)) END,
  "nextAuditDate" = CASE WHEN s.status = 'DISQUALIFIED' THEN NULL WHEN s.status = 'PENDING' THEN current_date + 21 ELSE (current_date - (60 + s.n * 11) + 365) END,
  "notes" = CASE WHEN s.status = 'PENDING' THEN 'Supplier questionnaire returned. On-site audit to be scheduled.' ELSE p."notes" END,
  "updatedAt" = now()
FROM sq_status s
WHERE p."organizationId" = s.id;

INSERT INTO "SupplierApprovalEvent" ("id", "organizationId", "fromStatus", "toStatus", "reason", "changedById", "createdAt")
SELECT e.id, e.org, e.from_status, e.to_status, e.reason, (SELECT actor FROM sq_ctx), e.at
FROM (
  SELECT 'sqpack-apv-' || s.n || '-1' AS id, s.id AS org, 'PENDING' AS from_status,
         CASE WHEN s.status IN ('CONDITIONAL', 'DISQUALIFIED', 'PENDING') THEN 'APPROVED' ELSE s.status END AS to_status,
         'Supplier questionnaire, quality system certificate and sample mill certificates reviewed.' AS reason,
         now() - make_interval(days => 240 + s.n * 23) AS at
  FROM sq_status s WHERE s.status <> 'PENDING' AND NOT (s.status = 'CONDITIONAL' AND s.code = 'DEACERO-CELAYA')
  UNION ALL
  SELECT 'sqpack-apv-' || s.n || '-2', s.id, CASE WHEN s.code = 'DEACERO-CELAYA' THEN 'PENDING' ELSE 'APPROVED' END, s.status, p."approvalNotes", p."approvalDate"
  FROM sq_status s JOIN "SupplierProfile" p ON p."organizationId" = s.id WHERE s.status IN ('CONDITIONAL', 'DISQUALIFIED')
  UNION ALL
  -- The marker row for the supplier still being evaluated, so the pack knows it has run even with no other supplier.
  SELECT 'sqpack-apv-' || s.n || '-0', s.id, NULL, 'PENDING', 'Supplier added for evaluation.', now() - interval '12 days'
  FROM sq_status s WHERE s.status = 'PENDING'
) e
ON CONFLICT DO NOTHING;

-- Contacts: a quality contact and a sales contact each.
INSERT INTO "SupplierContact" ("id", "organizationId", "name", "title", "department", "email", "phone", "isPrimary", "isActive", "updatedAt")
SELECT 'sqpack-con-' || s.n || '-' || k.slot, s.id, k.first || ' ' || k.last, k.title, k.department,
       lower(left(k.first, 1) || regexp_replace(k.last, '[^A-Za-z]', '', 'g')) || '@' || lower(regexp_replace(split_part(s.code, '-', 1), '[^A-Za-z0-9]', '', 'g')) || CASE WHEN s.code LIKE 'TERNIUM%' OR s.code LIKE 'DEACERO%' THEN '.com.mx' WHEN s.code LIKE 'ALGOMA%' OR s.code LIKE 'STELCO%' THEN '.ca' ELSE '.com' END,
       '(' || (ARRAY['205', '219', '260', '330', '412', '419', '502', '563', '610', '614', '731', '815'])[1 + (s.n % 12)] || ') 555-01' || lpad(((s.n * 2 + k.slot) % 100)::text, 2, '0'),
       k.slot = 1, true, now()
FROM sq_status s
JOIN (VALUES
  (1, 1, 'Marlene', 'Hartley', 'Quality Manager', 'QUALITY'),        (1, 2, 'Curtis', 'Boone', 'Inside Sales Representative', 'SALES'),
  (2, 1, 'Raymond', 'Castillo', 'Director of Quality', 'QUALITY'),   (2, 2, 'Tanya', 'Whitaker', 'Account Manager', 'SALES'),
  (3, 1, 'Denise', 'Kowalski', 'Quality Assurance Manager', 'QUALITY'), (3, 2, 'Brett', 'Maddox', 'Regional Sales Manager', 'SALES'),
  (4, 1, 'Harold', 'Jennings', 'Quality Manager', 'QUALITY'),        (4, 2, 'Priya', 'Raman', 'Customer Service Lead', 'SALES'),
  (5, 1, 'Lorraine', 'Beckett', 'Quality Systems Manager', 'QUALITY'), (5, 2, 'Dwayne', 'Pruitt', 'Inside Sales Representative', 'SALES'),
  (6, 1, 'Victor', 'Salazar', 'Metallurgist', 'QUALITY'),            (6, 2, 'Kelsey', 'Thornton', 'Account Manager', 'SALES'),
  (7, 1, 'Gwen', 'Abernathy', 'Quality Manager', 'QUALITY'),         (7, 2, 'Russell', 'Dietz', 'Inside Sales Representative', 'SALES'),
  (8, 1, 'Calvin', 'Okafor', 'Quality Engineer', 'QUALITY'),         (8, 2, 'Shelby', 'Greer', 'Regional Sales Manager', 'SALES'),
  (9, 1, 'Monique', 'Fontenot', 'Quality Assurance Manager', 'QUALITY'), (9, 2, 'Travis', 'Lindqvist', 'Account Manager', 'SALES'),
  (10, 1, 'Stuart', 'McAllister', 'Quality Manager', 'QUALITY'),     (10, 2, 'Irene', 'Novak', 'Customer Service Lead', 'SALES'),
  (11, 1, 'Angela', 'Rutherford', 'Chief Metallurgist', 'QUALITY'),  (11, 2, 'Darnell', 'Hayes', 'Inside Sales Representative', 'SALES'),
  (12, 1, 'Wesley', 'Tran', 'Quality Manager', 'QUALITY'),           (12, 2, 'Joanna', 'Sikorski', 'Account Manager', 'SALES'),
  (13, 1, 'Beverly', 'Odom', 'Quality Systems Manager', 'QUALITY'),  (13, 2, 'Mitchell', 'Farrow', 'Regional Sales Manager', 'SALES'),
  (14, 1, 'Leonard', 'Vasquez', 'Quality Engineer', 'QUALITY'),      (14, 2, 'Carla', 'Engstrom', 'Inside Sales Representative', 'SALES'),
  (15, 1, 'Patrice', 'Holloway', 'Quality Manager', 'QUALITY'),      (15, 2, 'Glenn', 'Yoder', 'Account Manager', 'SALES'),
  (16, 1, 'Nathaniel', 'Brooks', 'Quality Assurance Manager', 'QUALITY'), (16, 2, 'Renee', 'Calloway', 'Customer Service Lead', 'SALES'),
  (17, 1, 'Geneviève', 'Tremblay', 'Quality Manager', 'QUALITY'),    (17, 2, 'Douglas', 'MacLeod', 'Account Manager', 'SALES'),
  (18, 1, 'Ian', 'Petrovic', 'Director of Quality', 'QUALITY'),      (18, 2, 'Colleen', 'Fraser', 'Inside Sales Representative', 'SALES'),
  (19, 1, 'Alejandra', 'Treviño', 'Gerente de Calidad', 'QUALITY'),  (19, 2, 'Ricardo', 'Garza', 'Export Sales Manager', 'SALES'),
  (20, 1, 'Fernando', 'Aguirre', 'Gerente de Calidad', 'QUALITY'),   (20, 2, 'Mariana', 'Ochoa', 'Export Sales Representative', 'SALES'),
  (21, 1, 'Dale', 'Stroud', 'Operations Manager', 'MANAGEMENT'),     (21, 2, 'Kimberly', 'Ashby', 'Inside Sales Representative', 'SALES'),
  (22, 1, 'Terrence', 'Whitlow', 'Quality Manager', 'QUALITY'),      (22, 2, 'Paula', 'Hendricks', 'Account Manager', 'SALES')
) AS k(n, slot, first, last, title, department) ON k.n = s.n
ON CONFLICT DO NOTHING;

-- Certificates: ISO 9001 for each, with a few about to expire and two expired, and a second certificate for some.
INSERT INTO "SupplierCertification" ("id", "organizationId", "certType", "certNumber", "issuedBy", "issueDate", "expiryDate", "updatedAt")
SELECT c.id, c.org, c.cert_type, c.cert_number, c.issued_by, c.expiry - 1095, c.expiry, now()
FROM (
  SELECT 'sqpack-cert-' || s.n || '-1' AS id, s.id AS org, 'ISO 9001:2015' AS cert_type, 'QMS-' || (41000 + s.n * 137) AS cert_number,
         (ARRAY['SRI Quality System Registrar', 'DNV Business Assurance', 'Bureau Veritas Certification', 'TÜV SÜD America', 'NSF-ISR', 'Intertek', 'LRQA', 'ABS Quality Evaluations', 'Perry Johnson Registrars'])[1 + (s.n % 9)] AS issued_by,
         CASE WHEN s.status = 'DISQUALIFIED' THEN current_date - 75
              WHEN s.n = 5 THEN current_date - 9
              WHEN s.n = 3 THEN current_date + 21
              WHEN s.n = 9 THEN current_date + 48
              WHEN s.n = 14 THEN current_date + 12
              ELSE current_date + 120 + s.n * 37 END AS expiry
  FROM sq_status s WHERE s.status <> 'PENDING'
  UNION ALL
  SELECT 'sqpack-cert-' || s.n || '-2', s.id,
         CASE WHEN s.n % 3 = 0 THEN 'IATF 16949:2016' WHEN s.n % 4 = 1 THEN 'ISO 14001:2015' ELSE 'AS9100D' END,
         CASE WHEN s.n % 3 = 0 THEN 'IATF-' WHEN s.n % 4 = 1 THEN 'EMS-' ELSE 'AS-' END || (70200 + s.n * 211),
         (ARRAY['DNV Business Assurance', 'Bureau Veritas Certification', 'SRI Quality System Registrar', 'Intertek', 'LRQA'])[1 + (s.n % 5)],
         current_date + 200 + s.n * 29
  FROM sq_status s WHERE s.status IN ('APPROVED', 'CONDITIONAL') AND (s.n % 3 = 0 OR s.n % 4 = 1 OR s.n IN (2, 11))
) c
ON CONFLICT DO NOTHING;

-- ── 2. The receipts to inspect ────────────────────────────────────────────────────────────────
-- About eighty receipts of the last 90 days that have no purchase order and no inspection, spread over
-- the suppliers and the months. Stock items with no receipt record stand in when there are too few.
CREATE TEMP TABLE sq_pick ON COMMIT DROP AS
WITH src AS (
  SELECT m."id" AS movement_id, c."id" AS coil_id, c."coilNumber" AS coil_number, c."heatId" AS heat_id, c."gradeId" AS grade_id, h."millId" AS supplier_id,
         m."qtyMoved" AS qty, m."createdAt" AS received_at, COALESCE(m."toLocationId", c."locationId") AS location_id,
         c."thicknessIn" AS thk, c."widthIn" AS wid, c."lengthIn" AS len, c."form"::text AS form, COALESCE(c."unitCost", 0.62) AS unit_cost
  FROM "MaterialMovement" m JOIN "Coil" c ON c."id" = m."coilId" JOIN "Heat" h ON h."id" = c."heatId"
  WHERE m."movementType" = 'RECEIVE' AND COALESCE(m."reasonCode", '') NOT IN ('CUSTOMER_RETURN', 'CUT_PIECE')
    AND m."orderId" IS NULL AND m."orderLineId" IS NULL AND upper(COALESCE(m."unit", 'LB')) IN ('LB', 'LBS') AND m."qtyMoved" > 0
    AND m."createdAt" > now() - interval '88 days' AND m."createdAt" < now() - interval '1 day'
  UNION ALL
  SELECT NULL, c."id", c."coilNumber", c."heatId", c."gradeId", h."millId", c."netWeightLb", c."createdAt", c."locationId",
         c."thicknessIn", c."widthIn", c."lengthIn", c."form"::text, COALESCE(c."unitCost", 0.62)
  FROM "Coil" c JOIN "Heat" h ON h."id" = c."heatId"
  WHERE c."netWeightLb" > 0 AND c."createdAt" > now() - interval '88 days' AND c."createdAt" < now() - interval '1 day' AND c."parentCoilId" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "MaterialMovement" m WHERE m."coilId" = c."id" AND m."movementType" = 'RECEIVE')
), free AS (
  SELECT s.*, row_number() OVER (PARTITION BY s.coil_id ORDER BY s.received_at, s.movement_id) AS per_coil
  FROM src s JOIN "Coil" c ON c."id" = s.coil_id JOIN sq_status ss ON ss.id = s.supplier_id
  WHERE c."status" = 'AVAILABLE' AND s.thk > 0 AND ss.status <> 'DISQUALIFIED'
    AND NOT EXISTS (SELECT 1 FROM "QCHold" q WHERE q."coilId" = c."id" AND q."status" = 'ACTIVE')
    AND NOT EXISTS (SELECT 1 FROM "IncomingInspection" i WHERE i."coilId" = c."id" OR (s.movement_id IS NOT NULL AND i."receiptMovementId" = s.movement_id))
), spread AS (
  SELECT f.*, row_number() OVER (PARTITION BY f.supplier_id, date_trunc('month', f.received_at) ORDER BY md5(f.coil_id)) AS rk
  FROM free f WHERE f.per_coil = 1
), chosen AS (
  SELECT * FROM spread ORDER BY rk, md5(coil_id) LIMIT 80
), ordered AS (
  SELECT c.*, row_number() OVER (ORDER BY c.received_at, c.coil_id)::int AS n, row_number() OVER (ORDER BY c.received_at DESC, c.coil_id)::int AS newest
  FROM chosen c
), judged AS (
  SELECT o.*, CASE WHEN o.newest <= 2 THEN 'PENDING' WHEN o.newest <= 4 THEN 'IN_PROGRESS'
                   WHEN o.n % 9 = 7 THEN 'FAILED' WHEN o.n IN (24, 53) THEN 'CONDITIONAL' ELSE 'PASSED' END AS status
  FROM ordered o
)
SELECT j.*,
       CASE WHEN j.status = 'FAILED' THEN row_number() OVER (PARTITION BY j.status ORDER BY j.n)::int END AS f,
       CASE WHEN j.status = 'CONDITIONAL' THEN row_number() OVER (PARTITION BY j.status ORDER BY j.n)::int END AS g,
       LEAST(j.received_at + make_interval(hours => 5 + (j.n % 3) * 20), now() - interval '2 hours') AS inspected_at
FROM judged j;

-- What goes wrong on each failed or deviating lot.
ALTER TABLE sq_pick ADD COLUMN mode text;
UPDATE sq_pick SET mode = CASE
  WHEN status = 'PENDING' THEN 'EMPTY'
  WHEN status = 'IN_PROGRESS' THEN 'PARTIAL'
  WHEN status = 'CONDITIONAL' THEN CASE WHEN g = 1 AND len > 0 THEN 'LEN_OVER' WHEN wid > 0 THEN 'WID_UNDER' ELSE 'THK_OVER' END
  WHEN status = 'FAILED' THEN CASE f
    WHEN 1 THEN 'THK_UNDER' WHEN 2 THEN 'SURFACE' WHEN 3 THEN CASE WHEN wid > 0 THEN 'WID_OVER' ELSE 'THK_OVER' END WHEN 4 THEN 'MTR'
    WHEN 5 THEN 'EDGES' WHEN 6 THEN 'THK_OVER' WHEN 7 THEN CASE WHEN len > 0 THEN 'LEN_SHORT' ELSE 'THK_UNDER' END ELSE 'SURFACE' END
  ELSE 'PASS' END;

-- ── 3. Purchase orders for those receipts ─────────────────────────────────────────────────────
-- One per supplier and week. Most arrived by the promised date; about one in seven came late.
CREATE TEMP TABLE sq_po ON COMMIT DROP AS
SELECT p.supplier_id, date_trunc('week', p.received_at) AS wk, dense_rank() OVER (ORDER BY min(p.received_at), p.supplier_id)::int AS k,
       min(p.received_at) AS first_in, max(p.received_at) AS last_in, min(p.location_id) AS location_id, sum(round(p.qty * p.unit_cost, 2)) AS total
FROM sq_pick p WHERE p.movement_id IS NOT NULL
GROUP BY p.supplier_id, date_trunc('week', p.received_at);

INSERT INTO "Order" ("id", "orderNumber", "orderType", "sellerId", "orderDate", "requiredDate", "promisedDate", "status", "subtotal", "taxAmount", "totalAmount", "currency", "paymentTerms", "notes", "createdAt", "createdById", "updatedAt", "locationId")
SELECT 'sqpack-po-' || o.k,
       'PO-' || lpad((b.base + o.k)::text, 5, '0'),
       'PO', o.supplier_id, o.first_in - interval '24 days',
       CASE WHEN o.k % 7 = 3 THEN o.first_in - interval '4 days' ELSE o.last_in + interval '2 days' END,
       CASE WHEN o.k % 7 = 3 THEN o.first_in - interval '4 days' ELSE o.last_in + interval '2 days' END,
       'COMPLETE', o.total, 0, o.total, 'USD', 'Net 30', 'Mill certificates required with each shipment.',
       o.first_in - interval '24 days', (SELECT actor FROM sq_ctx), o.last_in, o.location_id
FROM sq_po o,
     (SELECT GREATEST((SELECT count(*) FROM "Order"), COALESCE((SELECT max(substring("orderNumber" FROM '^PO-([0-9]+)$')::bigint) FROM "Order" WHERE "orderNumber" ~ '^PO-[0-9]+$'), 0)) AS base) b
ON CONFLICT DO NOTHING;

INSERT INTO "OrderLine" ("id", "orderId", "lineNumber", "gradeId", "description", "thicknessIn", "widthIn", "lengthIn", "qtyOrdered", "qtyReceived", "unit", "unitPrice", "priceUnit", "extendedPrice", "lineStatus", "createdAt", "updatedAt")
SELECT 'sqpack-pol-' || p.n, 'sqpack-po-' || o.k,
       row_number() OVER (PARTITION BY o.k ORDER BY p.n)::int,
       p.grade_id,
       concat_ws(' ', (SELECT g."code" FROM "Grade" g WHERE g."id" = p.grade_id), initcap(p.form),
                 trim(trailing '.' FROM trim(trailing '0' FROM round(p.thk, 4)::text)) || '"'
                 || COALESCE(' x ' || trim(trailing '.' FROM trim(trailing '0' FROM round(p.wid, 3)::text)) || '"', '')
                 || COALESCE(' x ' || trim(trailing '.' FROM trim(trailing '0' FROM round(p.len, 3)::text)) || '"', '')),
       p.thk, p.wid, p.len, p.qty, p.qty, 'LB', p.unit_cost, 'LB', round(p.qty * p.unit_cost, 2), 'COMPLETE', o.first_in - interval '24 days', p.received_at
FROM sq_pick p JOIN sq_po o ON o.supplier_id = p.supplier_id AND o.wk = date_trunc('week', p.received_at)
WHERE p.movement_id IS NOT NULL AND EXISTS (SELECT 1 FROM "Order" x WHERE x."id" = 'sqpack-po-' || o.k)
ON CONFLICT DO NOTHING;

UPDATE "MaterialMovement" m SET "orderId" = l."orderId", "orderLineId" = l."id"
FROM sq_pick p JOIN "OrderLine" l ON l."id" = 'sqpack-pol-' || p.n
WHERE m."id" = p.movement_id AND m."orderId" IS NULL AND m."orderLineId" IS NULL;

-- ── 4. Incoming inspections ───────────────────────────────────────────────────────────────────
-- The characteristics of one inspection, in the shape the server writes (lib/supplierQualityRules.js, inspectionPlan).
CREATE FUNCTION pg_temp.sq_dim(k text, lbl text, nom numeric, tol numeric, meas numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN nom IS NULL OR nom <= 0 THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object(
    'key', k, 'kind', 'DIMENSION', 'label', lbl, 'unit', 'in', 'nominal', nom::float8,
    'min', round(nom - tol, 4)::float8, 'max', round(nom + tol, 4)::float8, 'measured', round(meas, 4)::float8,
    'result', CASE WHEN meas IS NULL THEN NULL WHEN round(meas, 4) < round(nom - tol, 4) OR round(meas, 4) > round(nom + tol, 4) THEN 'FAIL' ELSE 'PASS' END)) END
$$;
CREATE FUNCTION pg_temp.sq_num(v text) RETURNS float8 LANGUAGE sql AS $$
  SELECT CASE WHEN v ~ '^-?[0-9]+(\.[0-9]+)?$' THEN v::float8 END
$$;
CREATE FUNCTION pg_temp.sq_limit(k text, kind text, lbl text, unit text, lo float8, hi float8, reported float8) RETURNS jsonb LANGUAGE sql AS $$
  -- A certificate value is carried over only when it is inside the grade's limits.
  SELECT jsonb_build_object('key', k, 'kind', kind, 'label', lbl, 'unit', unit, 'nominal', NULL, 'min', lo, 'max', hi)
      || CASE WHEN reported IS NOT NULL AND (lo IS NULL OR reported >= lo) AND (hi IS NULL OR reported <= hi)
              THEN jsonb_build_object('measured', reported, 'result', 'PASS', 'source', 'MTR')
              ELSE jsonb_build_object('measured', NULL, 'result', NULL) END
$$;
CREATE FUNCTION pg_temp.sq_plan(thk numeric, wid numeric, len numeric, grade_id text, heat_id text, mode text, seed int) RETURNS jsonb LANGUAGE sql AS $$
  WITH t AS (SELECT GREATEST(0.005, round(thk * 0.05, 4)) AS tol),
  g AS (SELECT CASE WHEN jsonb_typeof(x."chemistryMin") = 'object' THEN x."chemistryMin" ELSE '{}'::jsonb END AS lo,
               CASE WHEN jsonb_typeof(x."chemistryMax") = 'object' THEN x."chemistryMax" ELSE '{}'::jsonb END AS hi,
               x."tensileMin", x."tensileMax", x."yieldMin", x."yieldMax", x."elongationMin", x."hardnessMin", x."hardnessMax"
        FROM "Grade" x WHERE x."id" = grade_id),
  h AS (SELECT CASE WHEN jsonb_typeof(x."chemistry") = 'object' THEN x."chemistry" ELSE '{}'::jsonb END AS chem,
               CASE WHEN jsonb_typeof(x."mechanicalProps") = 'object' THEN x."mechanicalProps" ELSE '{}'::jsonb END AS mech
        FROM "Heat" x WHERE x."id" = heat_id)
  SELECT
    pg_temp.sq_dim('thicknessIn', 'Thickness', thk, (SELECT tol FROM t), CASE mode
      WHEN 'EMPTY' THEN NULL
      WHEN 'THK_UNDER' THEN thk - (SELECT tol FROM t) - GREATEST(0.002, round(thk * 0.02, 4))
      WHEN 'THK_OVER' THEN thk + (SELECT tol FROM t) + GREATEST(0.002, round(thk * 0.015, 4))
      ELSE thk + round((SELECT tol FROM t) * ((seed % 7) - 3) / 5.0, 4) END)
    || pg_temp.sq_dim('widthIn', 'Width', wid, 0.125, CASE mode WHEN 'EMPTY' THEN NULL WHEN 'WID_OVER' THEN wid + 0.3125 WHEN 'WID_UNDER' THEN wid - 0.1875 ELSE wid + ((seed % 5) - 2) * 0.03125 END)
    || pg_temp.sq_dim('lengthIn', 'Length', len, 0.25, CASE mode WHEN 'EMPTY' THEN NULL WHEN 'LEN_SHORT' THEN len - 0.75 WHEN 'LEN_OVER' THEN len + 0.5 ELSE len + ((seed % 7) - 3) * 0.0625 END)
    || COALESCE((SELECT jsonb_agg(pg_temp.sq_limit('chem:' || e.el, 'CHEMISTRY', e.el, '%', pg_temp.sq_num(g.lo ->> e.el), pg_temp.sq_num(g.hi ->> e.el),
                                                     (SELECT pg_temp.sq_num(h.chem ->> e.el) FROM h)) ORDER BY e.el COLLATE "C")
                 FROM g, LATERAL (SELECT jsonb_object_keys(g.lo) AS el UNION SELECT jsonb_object_keys(g.hi)) e), '[]'::jsonb)
    || COALESCE((SELECT jsonb_agg(pg_temp.sq_limit('mech:' || m.k, 'MECHANICAL', m.lbl, m.unit, m.lo::float8, m.hi::float8, (SELECT pg_temp.sq_num(h.mech ->> m.prop) FROM h)) ORDER BY m.ord)
                 FROM g, LATERAL (VALUES (1, 'tensile', 'Tensile strength', 'psi', 'Tensile (psi)', g."tensileMin", g."tensileMax"),
                                         (2, 'yield', 'Yield strength', 'psi', 'Yield (psi)', g."yieldMin", g."yieldMax"),
                                         (3, 'elongation', 'Elongation', '%', 'Elongation (%)', g."elongationMin", NULL),
                                         (4, 'hardness', 'Hardness', 'HBW', 'Hardness (HBW)', g."hardnessMin", g."hardnessMax")) AS m(ord, k, lbl, unit, prop, lo, hi)
                 WHERE m.lo IS NOT NULL OR m.hi IS NOT NULL), '[]'::jsonb)
    || (SELECT jsonb_agg(jsonb_build_object('key', 'visual:' || v.k, 'kind', 'VISUAL', 'label', v.lbl, 'unit', NULL, 'nominal', NULL, 'min', NULL, 'max', NULL,
                                            'measured', v.said, 'result', v.said) ORDER BY v.ord)
        FROM (SELECT x.ord, x.k, x.lbl, CASE WHEN mode IN ('EMPTY', 'PARTIAL') THEN NULL WHEN (mode = 'SURFACE' AND x.k = 'surface') OR (mode = 'EDGES' AND x.k = 'edges') THEN 'FAIL' ELSE 'PASS' END AS said
              FROM (VALUES (1, 'surface', 'Surface: no pits, laminations, heavy scale or rust'),
                           (2, 'edges', 'Edges and flatness: no damage, camber or wave beyond the order'),
                           (3, 'identity', 'Tag, heat number and size match the paperwork')) AS x(ord, k, lbl)) v)
$$;

INSERT INTO "IncomingInspection" ("id", "inspectionNumber", "supplierId", "receiptMovementId", "coilId", "heatId", "gradeId", "orderId", "orderLineId", "locationId",
  "samplingPlan", "lotQty", "unit", "lotPieces", "sampleSize", "measurements", "mtrChecked", "mtrMatches", "mtrNotes", "status", "notes", "inspectedById", "inspectedAt", "createdById", "createdAt", "updatedAt")
SELECT 'sqpack-iqc-' || p.n,
       'IQC-' || lpad(((SELECT count(*) FROM "IncomingInspection" WHERE "id" NOT LIKE 'sqpack-%') + p.n)::text, 6, '0'),
       p.supplier_id, p.movement_id, p.coil_id, p.heat_id, p.grade_id,
       (SELECT l."orderId" FROM "OrderLine" l WHERE l."id" = 'sqpack-pol-' || p.n), (SELECT l."id" FROM "OrderLine" l WHERE l."id" = 'sqpack-pol-' || p.n), p.location_id,
       s.plan, p.qty, 'LB', s.pieces,
       CASE s.plan WHEN 'FULL' THEN s.pieces WHEN 'FIRST_ARTICLE' THEN 1 WHEN 'AQL_2_5' THEN LEAST(s.pieces, 5) ELSE LEAST(s.pieces, 13) END,
       pg_temp.sq_plan(p.thk, p.wid, p.len, p.grade_id, p.heat_id, p.mode, p.n),
       p.status NOT IN ('PENDING', 'IN_PROGRESS'), CASE WHEN p.status IN ('PENDING', 'IN_PROGRESS') THEN NULL ELSE p.mode <> 'MTR' END,
       CASE WHEN p.mode = 'MTR' THEN 'Certificate shows a different heat number from the one stamped on the material.'
            WHEN p.status IN ('PENDING', 'IN_PROGRESS') THEN NULL
            ELSE 'Heat number, grade and size on the certificate agree with the tag.' END,
       p.status,
       CASE p.mode
         WHEN 'PASS' THEN (ARRAY['Clean surface, bundle tags legible.', 'No handling damage. Stored in the assigned rack.', NULL, 'Light mill oil, no rust.', NULL])[1 + (p.n % 5)]
         WHEN 'EMPTY' THEN NULL
         WHEN 'PARTIAL' THEN 'Sizes taken. Surface check after the bundle is opened.'
         WHEN 'LEN_OVER' THEN 'Accepted with a deviation: half an inch over length. Material is cut to length before it ships, so the extra is trimmed.'
         WHEN 'WID_UNDER' THEN 'Accepted with a deviation: 3/16 in. under width. Purchasing confirmed the open orders for this size are slit narrower.'
         WHEN 'THK_UNDER' THEN 'Under the minimum thickness at three points across the width.'
         WHEN 'THK_OVER' THEN 'Over the maximum thickness along one edge.'
         WHEN 'WID_OVER' THEN 'Width is 5/16 in. over, beyond the tolerance.'
         WHEN 'LEN_SHORT' THEN 'Three quarters of an inch short on length.'
         WHEN 'SURFACE' THEN 'Pitting and rust bloom on the top face, worst near the lead end.'
         WHEN 'EDGES' THEN 'Edge damage from banding and a visible wave along one side.'
         ELSE 'Mill certificate does not match the material received.' END,
       CASE WHEN p.status IN ('PENDING', 'IN_PROGRESS') THEN NULL ELSE (SELECT actor FROM sq_ctx) END,
       CASE WHEN p.status IN ('PENDING', 'IN_PROGRESS') THEN NULL ELSE p.inspected_at END,
       (SELECT actor FROM sq_ctx), p.received_at + interval '2 hours', COALESCE(p.inspected_at, now())
FROM sq_pick p,
     LATERAL (SELECT (ARRAY['FULL', 'AQL_1_0', 'FULL', 'AQL_2_5', 'FIRST_ARTICLE', 'FULL'])[1 + (p.n % 6)] AS plan,
                     CASE WHEN p.form = 'COIL' OR p.qty < 200 THEN 1 ELSE 1 + (p.n * 7) % 24 END AS pieces) s
ON CONFLICT DO NOTHING;

-- ── 5. Nonconformances and holds ──────────────────────────────────────────────────────────────
-- Failed lots, oldest first: three closed, three with a disposition, two still open.
CREATE TEMP TABLE sq_snc ON COMMIT DROP AS
SELECT p.*, COALESCE(p.f, 8 + p.g) AS r,
       CASE WHEN p.g IS NOT NULL THEN 'USE_AS_IS'
            ELSE (ARRAY['USE_AS_IS', 'RETURN_TO_VENDOR', 'REWORK', 'RETURN_TO_VENDOR', 'REWORK', 'SCRAP', 'PENDING', 'PENDING'])[p.f] END AS disposition,
       CASE WHEN p.g IS NOT NULL THEN 'CLOSED' WHEN p.f <= 3 THEN 'CLOSED' WHEN p.f <= 6 THEN 'DISPOSITIONED' ELSE 'OPEN' END AS snc_status
FROM sq_pick p
WHERE p.status IN ('FAILED', 'CONDITIONAL') AND EXISTS (SELECT 1 FROM "IncomingInspection" i WHERE i."id" = 'sqpack-iqc-' || p.n);

-- A failed lot goes on a QUALITY hold, the way lib/holds.js places one. Use as is releases it; a closed rework releases it.
ALTER TABLE sq_snc ADD COLUMN hold_active boolean;
UPDATE sq_snc SET hold_active = (f IS NOT NULL AND NOT (disposition = 'USE_AS_IS' OR (disposition = 'REWORK' AND snc_status = 'CLOSED')));

INSERT INTO "QCHold" ("id", "coilId", "holdType", "holdReason", "holdDate", "holdById", "status", "disposition", "resolvedDate", "resolvedById", "resolutionNotes", "createdAt", "updatedAt")
SELECT 'sqpack-hold-' || s.n, s.coil_id, 'QUALITY',
       'Incoming inspection ' || (SELECT i."inspectionNumber" FROM "IncomingInspection" i WHERE i."id" = 'sqpack-iqc-' || s.n) || ' failed',
       s.inspected_at, (SELECT actor FROM sq_ctx),
       (CASE WHEN s.hold_active THEN 'ACTIVE' ELSE 'RELEASED' END)::"HoldStatus",
       (CASE s.disposition WHEN 'USE_AS_IS' THEN 'USE_AS_IS' WHEN 'REWORK' THEN 'REWORK' WHEN 'RETURN_TO_VENDOR' THEN 'RETURN' WHEN 'SCRAP' THEN 'SCRAP' ELSE 'PENDING' END)::"Disposition",
       CASE WHEN s.hold_active THEN NULL ELSE s.inspected_at + interval '6 days' END,
       CASE WHEN s.hold_active THEN NULL ELSE (SELECT actor FROM sq_ctx) END,
       CASE WHEN s.hold_active THEN NULL WHEN s.disposition = 'REWORK' THEN 'Reworked and measured again: inside the limits.' ELSE 'Released for use as is.' END,
       s.inspected_at, now()
FROM sq_snc s WHERE s.f IS NOT NULL
ON CONFLICT DO NOTHING;

UPDATE "Inventory" v SET "qtyOnHold" = COALESCE(v."qtyOnHold", 0) + v."qtyAvailable", "qtyAvailable" = 0, "updatedAt" = now()
FROM sq_snc s JOIN "Coil" c ON c."id" = s.coil_id
WHERE s.hold_active AND v."coilId" = s.coil_id AND c."status" = 'AVAILABLE' AND v."qtyAvailable" > 0;

UPDATE "Coil" c SET "status" = 'HOLD', "qcStatus" = 'HOLD', "holdCode" = 'QUALITY', "updatedAt" = now()
FROM sq_snc s WHERE s.hold_active AND c."id" = s.coil_id AND c."status" = 'AVAILABLE';

INSERT INTO "SupplierNonconformance" ("id", "sncNumber", "supplierId", "inspectionId", "coilId", "heatId", "orderId", "locationId", "defectType", "severity", "description",
  "qtyAffected", "unit", "costImpact", "disposition", "dispositionNotes", "dispositionById", "dispositionAt", "status", "qcHoldId", "closedAt", "closedById", "createdById", "createdAt", "updatedAt")
SELECT 'sqpack-snc-' || s.n,
       'SNC-' || lpad(((SELECT count(*) FROM "SupplierNonconformance" WHERE "id" NOT LIKE 'sqpack-%') + row_number() OVER (ORDER BY s.n))::text, 6, '0'),
       s.supplier_id, 'sqpack-iqc-' || s.n, s.coil_id, s.heat_id, (SELECT l."orderId" FROM "OrderLine" l WHERE l."id" = 'sqpack-pol-' || s.n), s.location_id,
       CASE WHEN s.mode IN ('SURFACE', 'EDGES') THEN 'SURFACE' WHEN s.mode = 'MTR' THEN 'DOCUMENTATION' ELSE 'DIMENSIONAL' END,
       CASE WHEN s.g IS NOT NULL THEN 'MINOR' ELSE 'MAJOR' END,
       CASE s.mode
         WHEN 'THK_UNDER' THEN 'Thickness measured under the minimum for the size ordered, at three points across the width.'
         WHEN 'THK_OVER' THEN 'Thickness measured over the maximum for the size ordered along one edge.'
         WHEN 'WID_OVER' THEN 'Width measured 5/16 in. over the size ordered, outside the tolerance.'
         WHEN 'WID_UNDER' THEN 'Width measured 3/16 in. under the size ordered. Accepted with a deviation.'
         WHEN 'LEN_SHORT' THEN 'Length measured 3/4 in. short of the size ordered.'
         WHEN 'LEN_OVER' THEN 'Length measured 1/2 in. over the size ordered. Accepted with a deviation.'
         WHEN 'SURFACE' THEN 'Pitting and rust bloom on the top face, worst near the lead end. Not acceptable for exposed work.'
         WHEN 'EDGES' THEN 'Edge damage from banding and a wave along one side beyond the flatness ordered.'
         ELSE 'Mill certificate shows a different heat number from the one stamped on the material.' END,
       s.qty, 'LB', round(s.qty * s.unit_cost, 2),
       s.disposition,
       CASE WHEN s.disposition = 'PENDING' THEN NULL
            WHEN s.g IS NOT NULL THEN 'Accepted with a deviation at inspection.'
            WHEN s.disposition = 'USE_AS_IS' THEN 'Engineering reviewed the readings: usable for the open orders on this size. Supplier credited the difference.'
            WHEN s.disposition = 'RETURN_TO_VENDOR' THEN 'Supplier agreed to take the lot back. Return authorization requested, freight on their account.'
            WHEN s.disposition = 'REWORK' THEN 'Rework in house and measure again. Rework time charged back to the supplier.'
            ELSE 'Not recoverable. Scrap and debit the supplier for the full lot.' END,
       CASE WHEN s.disposition = 'PENDING' THEN NULL ELSE (SELECT actor FROM sq_ctx) END,
       CASE WHEN s.disposition = 'PENDING' THEN NULL WHEN s.g IS NOT NULL THEN s.inspected_at ELSE LEAST(s.inspected_at + interval '3 days', now() - interval '1 hour') END,
       s.snc_status, CASE WHEN s.f IS NOT NULL THEN 'sqpack-hold-' || s.n END,
       CASE WHEN s.snc_status = 'CLOSED' THEN CASE WHEN s.g IS NOT NULL THEN s.inspected_at ELSE LEAST(s.inspected_at + interval '6 days', now() - interval '30 minutes') END END,
       CASE WHEN s.snc_status = 'CLOSED' THEN (SELECT actor FROM sq_ctx) END,
       (SELECT actor FROM sq_ctx), s.inspected_at, now()
FROM sq_snc s
ON CONFLICT DO NOTHING;

-- ── 6. SCARs, each at a different 8D step ─────────────────────────────────────────────────────
-- From failed lots 1, 2, 3, 6 and 8: closed, verifying, responded (late), issued, draft.
CREATE TEMP TABLE sq_scar ON COMMIT DROP AS
SELECT s.n, s.f, s.supplier_id, s.mode, s.coil_number, s.heat_id, v.letter, v.status, v.done,
       CASE WHEN v.status = 'ISSUED' THEN now() - interval '5 days' ELSE LEAST(s.inspected_at + interval '1 day', now() - interval '3 days') END AS issued_at,
       s.inspected_at AS raised_at
FROM sq_snc s JOIN (VALUES (1, 'a', 'CLOSED', 8), (2, 'b', 'VERIFYING', 6), (3, 'c', 'RESPONDED', 4), (6, 'd', 'ISSUED', 2), (8, 'e', 'DRAFT', 0)) AS v(f, letter, status, done) ON v.f = s.f
WHERE EXISTS (SELECT 1 FROM "SupplierNonconformance" x WHERE x."id" = 'sqpack-snc-' || s.n);

INSERT INTO "Scar" ("id", "scarNumber", "supplierId", "nonconformanceId", "title", "problemStatement", "severity", "status", "ownerId", "issuedAt", "responseDueDate",
  "supplierRespondedAt", "supplierResponse", "supplierContactName", "effectivenessDueDate", "effectivenessAt", "effectivenessResult", "effectivenessNotes", "closedAt", "closedById", "createdById", "createdAt", "updatedAt")
SELECT 'sqpack-scar-' || c.letter,
       'SCAR-' || lpad(((SELECT count(*) FROM "Scar" WHERE "id" NOT LIKE 'sqpack-%') + row_number() OVER (ORDER BY c.f))::text, 6, '0'),
       c.supplier_id, 'sqpack-snc-' || c.n,
       CASE c.mode WHEN 'THK_UNDER' THEN 'Material under minimum thickness' WHEN 'THK_OVER' THEN 'Material over maximum thickness' WHEN 'WID_OVER' THEN 'Width over tolerance'
                   WHEN 'LEN_SHORT' THEN 'Material short on length' WHEN 'SURFACE' THEN 'Pitting and rust on delivered material' WHEN 'EDGES' THEN 'Edge damage and wave'
                   ELSE 'Mill certificate does not match the material' END,
       (SELECT x."description" FROM "SupplierNonconformance" x WHERE x."id" = 'sqpack-snc-' || c.n) || ' Stock item ' || c.coil_number || '.',
       'MAJOR', c.status, (SELECT actor FROM sq_ctx),
       CASE WHEN c.status = 'DRAFT' THEN NULL ELSE c.issued_at END,
       CASE WHEN c.status = 'DRAFT' THEN NULL ELSE c.issued_at::date + 10 END,
       CASE c.letter WHEN 'a' THEN LEAST(c.issued_at + interval '6 days', now() - interval '2 days') WHEN 'b' THEN LEAST(c.issued_at + interval '8 days', now() - interval '2 days')
                     WHEN 'c' THEN LEAST(c.issued_at + interval '13 days', now() - interval '1 day') END,
       CASE c.letter
         WHEN 'a' THEN 'Gauge control drifted after a work roll change on the finishing stand. The coils rolled in that campaign have been identified and the two still in our yard are quarantined.'
         WHEN 'b' THEN 'The lot sat uncovered on the dock for a weekend before loading. We are reviewing covered storage and the loading inspection.'
         WHEN 'c' THEN 'Slitter set-up sheet carried the wrong width for this order. We are checking the other orders slit on that shift.' END,
       CASE WHEN c.letter IN ('a', 'b', 'c') THEN (SELECT k."name" FROM "SupplierContact" k WHERE k."organizationId" = c.supplier_id AND k."isPrimary" ORDER BY k."createdAt" LIMIT 1) END,
       CASE c.letter WHEN 'a' THEN (now() - interval '6 days')::date WHEN 'b' THEN current_date + 24 END,
       CASE WHEN c.letter = 'a' THEN now() - interval '5 days' END,
       CASE WHEN c.letter = 'a' THEN 'EFFECTIVE' END,
       CASE WHEN c.letter = 'a' THEN 'Five lots received since the change were inspected in full. All inside the thickness limits.' END,
       CASE WHEN c.letter = 'a' THEN now() - interval '4 days' END,
       CASE WHEN c.letter = 'a' THEN (SELECT actor FROM sq_ctx) END,
       (SELECT actor FROM sq_ctx), c.raised_at + interval '4 hours', now()
FROM sq_scar c
ON CONFLICT DO NOTHING;

INSERT INTO "EightDStep" ("id", "scarId", "step", "summary", "dueDate", "completedAt", "completedById", "updatedAt")
SELECT 'sqpack-scar-' || c.letter || '-d' || d.step, 'sqpack-scar-' || c.letter, d.step,
       CASE WHEN d.step <= c.done THEN t.summary END,
       COALESCE(c.issued_at, c.raised_at)::date + d.due_days,
       CASE WHEN d.step <= c.done THEN c.issued_at + (now() - interval '5 days' - c.issued_at) * d.step / (c.done + 1.0) END,
       CASE WHEN d.step <= c.done THEN (SELECT actor FROM sq_ctx) END,
       now()
FROM sq_scar c
CROSS JOIN (VALUES (1, 2), (2, 3), (3, 5), (4, 14), (5, 21), (6, 35), (7, 45), (8, 50)) AS d(step, due_days)
LEFT JOIN (VALUES
  ('a', 1, 'Our quality manager and receiving lead; the mill''s quality manager, metallurgist and rolling supervisor.'),
  ('a', 2, 'Thickness under the ordered minimum at three points across the width on the full lot.'),
  ('a', 3, 'Remaining stock from the heat measured and held. Mill quarantined two coils from the same campaign.'),
  ('a', 4, 'Automatic gauge control was not re-zeroed after a work roll change on the finishing stand.'),
  ('a', 5, 'Re-zero added to the roll change checklist, with the supervisor''s sign-off before the stand restarts.'),
  ('a', 6, 'Checklist in use. First three heats after the change measured inside the limits at the mill.'),
  ('a', 7, 'Work instruction revised and operators on all three shifts trained. Gauge head calibration moved to a weekly round.'),
  ('a', 8, 'Results reviewed with the mill. Sampling returned to the normal plan.'),
  ('b', 1, 'Our quality manager and purchasing; the mill''s quality manager and shipping supervisor.'),
  ('b', 2, 'Pitting and rust bloom on the top face of the lot, worst near the lead end.'),
  ('b', 3, 'Lot held. Two other lots from the same truck opened and checked: clean.'),
  ('b', 4, 'Material was staged outdoors for a weekend before loading with no cover, and loaded wet.'),
  ('b', 5, 'Covered staging for finished material, and a surface check added to the loading inspection.'),
  ('b', 6, 'Covered bay in use and the loading checklist revised. Photos of the next three shipments sent before dispatch.'),
  ('c', 1, 'Our receiving lead and quality manager; the supplier''s quality manager and slitting supervisor.'),
  ('c', 2, 'Width over the ordered size by 5/16 in., outside the tolerance, on every piece measured.'),
  ('c', 3, 'Lot held. Supplier checked the other orders slit on the same shift and found one more, not yet shipped.'),
  ('c', 4, 'Set-up sheet for the slitter carried the width of the previous order. No first-piece check was recorded.'),
  ('d', 1, 'Our quality manager and purchasing; the mill''s quality engineer and rolling supervisor.'),
  ('d', 2, 'Thickness over the ordered maximum along one edge of the lot.')
) AS t(letter, step, summary) ON t.letter = c.letter AND t.step = d.step
WHERE EXISTS (SELECT 1 FROM "Scar" x WHERE x."id" = 'sqpack-scar-' || c.letter)
ON CONFLICT DO NOTHING;

-- ── 7. Customer claims ────────────────────────────────────────────────────────────────────────
-- Fifteen, against shipped sales orders. The first two are about material from the heats of SCARs a and b.
CREATE TEMP TABLE sq_so ON COMMIT DROP AS
WITH so AS (
  SELECT o."id" AS order_id, o."buyerId" AS customer_id, o."locationId" AS location_id,
         (SELECT i."id" FROM "Invoice" i WHERE i."orderId" = o."id" AND i."kind" = 'INVOICE' ORDER BY i."createdAt" LIMIT 1) AS invoice_id,
         (SELECT s."id" FROM "Shipment" s WHERE s."orderId" = o."id" ORDER BY s."createdAt" LIMIT 1) AS shipment_id,
         (SELECT m."coilId" FROM "MaterialMovement" m WHERE m."orderId" = o."id" AND m."movementType" = 'SHIP' ORDER BY m."createdAt" LIMIT 1) AS coil_id
  FROM "Order" o JOIN "Organization" b ON b."id" = o."buyerId", sq_ctx
  WHERE sq_ctx.go AND o."orderType" = 'SO' AND o."status"::text IN ('COMPLETE', 'PARTIAL') AND o."returnOfOrderId" IS NULL
    AND b."type" NOT IN ('MILL', 'DISTRIBUTOR') AND b."name" !~* '(demo|test|sample|acme|example)'
), customers AS (
  -- With no shipped order to point at, the claims are entered against customers alone.
  SELECT NULL::text AS order_id, b."id" AS customer_id, NULL::text AS location_id, NULL::text AS invoice_id, NULL::text AS shipment_id, NULL::text AS coil_id
  FROM "Organization" b, sq_ctx
  WHERE sq_ctx.go AND NOT EXISTS (SELECT 1 FROM so) AND b."isActive" AND b."type" NOT IN ('MILL', 'DISTRIBUTOR', 'SERVICE_CENTER')
    AND b."parentId" IS NULL AND b."name" !~* '(demo|test|sample|acme|example)'
)
SELECT x.*, row_number() OVER (ORDER BY md5(COALESCE(x.order_id, x.customer_id)))::int AS k, count(*) OVER ()::int AS total
FROM (SELECT * FROM so UNION ALL SELECT * FROM customers) x;

CREATE TEMP TABLE sq_claim ON COMMIT DROP AS
SELECT v.*, o.order_id, o.customer_id, o.location_id, o.invoice_id, o.shipment_id,
       o.coil_id,
       COALESCE((SELECT s.heat_id FROM sq_scar s WHERE (v.i = 1 AND s.letter = 'a') OR (v.i = 2 AND s.letter = 'b')),
                (SELECT k."heatId" FROM "Coil" k WHERE k."id" = o.coil_id)) AS heat_id
FROM (VALUES
  (1,  'CLOSED',        'ACCEPTED', 'DIMENSIONAL',   'Plate measured under the ordered thickness at receiving inspection. Customer rejected the full quantity.', 2400, 'LB', 2150.00, 2150.00, 'HIGH',   'Marcus Reyes',      '(260) 555-0171', 58,
       'Retained sample from the same heat measured under the minimum. Matches the supplier nonconformance on the mill lot.', 'Confirmed under thickness. Credit in full; material came back on the next truck.'),
  (2,  'ACCEPTED',      'ACCEPTED', 'SURFACE',       'Rust and pitting on the top sheets of two bundles when unwrapped. Not usable for painted parts.', 1800, 'LB', 1640.00, 1200.00, 'HIGH',   'Tamika Ellison',    '(502) 555-0183', 31,
       'Photos show pitting on the top three sheets of each bundle. Lower sheets are clean.', 'Accepted for the affected sheets only. Same heat as an open supplier corrective action.'),
  (3,  'TRIAGE',        NULL,       'DAMAGE',        'Two bars bent in transit. Driver noted damage on the delivery receipt.', 320, 'LB', 410.00, NULL, 'NORMAL', 'Greg Paulsen',      '(419) 555-0144', 2, NULL, NULL),
  (4,  'INVESTIGATING', NULL,       'DIMENSIONAL',   'Cut lengths running 1/8 in. long across the order. Customer is trimming every piece by hand.', 96, 'EA', 780.00, NULL, 'NORMAL', 'Luis Mendoza',      '(815) 555-0126', 9,
       'Saw stop was set with a worn tape. Checking the other jobs cut on that saw the same day.', NULL),
  (5,  'ACCEPTED',      'ACCEPTED', 'SHORT_SHIP',    'Bundle tagged 40 pieces held 37. Count confirmed by the customer on video.', 3, 'EA', 285.00, 285.00, 'NORMAL', 'Deborah Kline',     '(614) 555-0109', 17,
       'Pick ticket shows 40. Scale weight at shipping matches 37 pieces.', 'Three pieces short. Replacement shipped and freight covered.'),
  (6,  'REJECTED',      'REJECTED', 'SURFACE',       'Customer reports scratches on polished sheet after their own laser cutting.', 600, 'LB', 1320.00, 0.00, 'LOW',    'Anthony Ricci',     '(330) 555-0167', 24,
       'Protective film was intact in our shipping photos. Scratch pattern matches the customer''s table slats.', 'Damage happened after delivery. Shipping photos sent to the customer.'),
  (7,  'TRIAGE',        NULL,       'DOCUMENTATION', 'Mill certificate was not in the packet and the customer cannot release the material to their floor.', 5200, 'LB', 0.00, NULL, 'HIGH',   'Rachel Nguyen',     '(563) 555-0152', 1, NULL, NULL),
  (8,  'INVESTIGATING', NULL,       'WRONG_MATERIAL','Customer ordered 304 and says a positive material check reads 316 on part of the order.', 1450, 'LB', 3900.00, NULL, 'HIGH',   'Howard Stenson',    '(731) 555-0138', 6,
       'Two of the five pieces came from a different rack. Checking the pick and the heat on each tag.', NULL),
  (9,  'CLOSED',        'REJECTED', 'LATE_DELIVERY', 'Customer asks for a credit because the order arrived a day after the date they wanted.', 1, 'EA', 500.00, 0.00, 'LOW',    'Sandra Whitcomb',   '(205) 555-0191', 44,
       'Order acknowledgement shows the delivered date as the promised date. Customer''s requested date was a day earlier.', 'Delivered on the promised date. No credit due.'),
  (10, 'ACCEPTED',      'ACCEPTED', 'DIMENSIONAL',   'Sheared blanks out of square by more than 1/16 in. Parts will not nest in the customer''s fixture.', 240, 'EA', 960.00, 960.00, 'NORMAL', 'Kevin Brandt',      '(219) 555-0115', 13,
       'Back gauge on the shear was out of parallel. Twelve blanks from the job measured the same way.', 'Confirmed out of square. Blanks to be re-cut and the returned ones scrapped.'),
  (11, 'INVESTIGATING', NULL,       'MECHANICAL',    'Parts cracked on a 90 degree bend. Customer suspects the plate is harder than certified.', 2100, 'LB', 2750.00, NULL, 'HIGH',   'Jill Carmichael',   '(412) 555-0178', 4,
       'Sample sent to the outside lab for hardness and a bend check. Results expected this week.', NULL),
  (12, 'TRIAGE',        NULL,       'SURFACE',       'Oil staining on aluminum sheet, customer says it will not clean off before anodizing.', 880, 'LB', 1150.00, NULL, 'NORMAL', 'Peter Lindgren',    '(610) 555-0123', 3, NULL, NULL),
  (13, 'REJECTED',      'REJECTED', 'SHORT_SHIP',    'Customer says one bundle of tube was missing from the delivery.', 1, 'EA', 640.00, 0.00, 'NORMAL', 'Yolanda Pierce',    '(205) 555-0160', 20,
       'Signed delivery receipt lists all four bundles. Customer later found the bundle at their second dock.', 'All bundles were delivered and signed for.'),
  (14, 'CLOSED',        'ACCEPTED', 'DAMAGE',        'Forklift damage on the edge of two plates, visible in our own loading photo.', 1100, 'LB', 890.00, 890.00, 'NORMAL', 'Brian Halvorsen',   '(260) 555-0132', 39,
       'Loading photo shows the fork mark before the truck left the yard.', 'Our damage. Credit in full and the plates were scrapped at the customer.'),
  (15, 'INVESTIGATING', NULL,       'DIMENSIONAL',   'Slit coil width reported 0.020 in. over the tolerance on the customer''s line.', 7400, 'LB', 1980.00, NULL, 'NORMAL', 'Carmen Delgado',    '(502) 555-0149', 7,
       'Retained end measured at the top of the tolerance. Asked the customer for their readings and gauge record.', NULL)
) AS v(i, status, decision, defect, description, qty, unit, claimed, approved, priority, contact, phone, days_ago, investigation, decision_notes)
JOIN sq_so o ON o.k = ((v.i - 1) % o.total) + 1;

INSERT INTO "CustomerClaim" ("id", "claimNumber", "customerId", "orderId", "invoiceId", "shipmentId", "coilId", "heatId", "locationId", "defectType", "description", "qtyAffected", "unit",
  "claimedAmount", "approvedAmount", "priority", "status", "contactName", "contactPhone", "receivedAt", "assignedToId", "investigationNotes", "decision", "decisionNotes", "decisionById", "decisionAt",
  "closedAt", "closedById", "createdById", "createdAt", "updatedAt")
SELECT 'sqpack-clm-' || c.i,
       'CLM-' || lpad(((SELECT count(*) FROM "CustomerClaim" WHERE "id" NOT LIKE 'sqpack-%') + c.i)::text, 6, '0'),
       c.customer_id, c.order_id, c.invoice_id, c.shipment_id, c.coil_id, c.heat_id, c.location_id,
       c.defect, c.description, c.qty, c.unit, c.claimed, c.approved, c.priority, c.status, c.contact, c.phone,
       now() - make_interval(days => c.days_ago), CASE WHEN c.status <> 'TRIAGE' THEN (SELECT actor FROM sq_ctx) END, c.investigation,
       c.decision, c.decision_notes, CASE WHEN c.decision IS NOT NULL THEN (SELECT actor FROM sq_ctx) END,
       CASE WHEN c.decision IS NOT NULL THEN now() - make_interval(days => GREATEST(c.days_ago - 6, 1)) END,
       CASE WHEN c.status = 'CLOSED' THEN now() - make_interval(days => GREATEST(c.days_ago - 14, 0), hours => 3) END,
       CASE WHEN c.status = 'CLOSED' THEN (SELECT actor FROM sq_ctx) END,
       (SELECT seller FROM sq_ctx), now() - make_interval(days => c.days_ago), now()
FROM sq_claim c
ON CONFLICT DO NOTHING;

-- ── 8. Corrective action requests ─────────────────────────────────────────────────────────────
CREATE TEMP TABLE sq_car ON COMMIT DROP AS
SELECT v.*
FROM (VALUES
  (1, 'CLOSED',       8, 'CUSTOMER_CLAIM', 'Plate shipped under minimum thickness', 'Plate from one heat was received, stocked and shipped under the ordered minimum thickness. The customer found it at their receiving inspection.',
      'MILL', 'The mill rolled the heat under gauge after a roll change. Our receiving check on plate was a tape measure, so the thickness was never taken.',
      'All plate from the heat put on hold and measured. Two more plates found under size and pulled before they shipped.', 56, 'a', 'EFFECTIVE', 'Twenty plate receipts since the change were measured with a micrometer. None shipped out of size.'),
  (2, 'VERIFICATION', 6, 'CUSTOMER_CLAIM', 'Rusted sheet delivered to a customer', 'Sheet with rust and pitting on the top of each bundle reached a customer making painted parts.',
      'MILL', 'The lot arrived wet from the mill. Receiving checked the tags and count but did not open the wrap.',
      'Remaining bundles from the heat opened and sorted. Clean sheets re-wrapped with fresh paper.', 29, 'b', NULL, NULL),
  (3, 'IN_PROGRESS',  4, 'CUSTOMER_CLAIM', 'Sheared blanks out of square', 'Blanks cut on the shear were out of square by more than 1/16 in. and would not nest in the customer''s fixture.',
      'PROCESSING', 'The back gauge on the shear was out of parallel after a blade change. First-piece squareness is not on the set-up check.',
      'Open jobs on the shear stopped until the back gauge was reset. Blanks on the floor from the same day measured.', 12, NULL, NULL, NULL),
  (4, 'IN_PROGRESS',  2, 'CUSTOMER_CLAIM', 'Cut lengths running long', 'Saw-cut lengths were 1/8 in. long across a full order.',
      NULL, NULL, 'Jobs cut on the saw that day pulled from staging and measured.', 8, NULL, NULL, NULL),
  (5, 'OPEN',         0, 'CUSTOMER_CLAIM', 'Mixed grades picked on a stainless order', 'A customer reports 316 mixed in with 304 on one order.',
      NULL, NULL, NULL, 5, NULL, NULL, NULL),
  (6, 'IN_PROGRESS',  3, 'AUDIT',          'Mill certificates missing from shipping packets', 'The internal audit found four of twenty shipping packets with no mill certificate, on orders that required one.',
      'ORDER_ENTRY', NULL, 'Shipping checks every open packet for a certificate before the truck is released.', 15, NULL, NULL, NULL)
) AS v(i, status, done, source, title, problem, root_category, root_cause, containment, days_ago, scar, verification, verification_notes), sq_ctx
WHERE sq_ctx.go AND (v.source <> 'CUSTOMER_CLAIM' OR EXISTS (SELECT 1 FROM "CustomerClaim" WHERE "id" LIKE 'sqpack-clm-%'));

INSERT INTO "CorrectiveActionRequest" ("id", "carNumber", "title", "source", "problemStatement", "rootCauseCategory", "rootCause", "containment", "status", "ownerId", "locationId", "dueDate",
  "verificationNotes", "verificationResult", "verifiedById", "verifiedAt", "scarId", "closedAt", "closedById", "createdById", "createdAt", "updatedAt")
SELECT 'sqpack-car-' || c.i,
       'CAR-' || lpad(((SELECT count(*) FROM "CorrectiveActionRequest" WHERE "id" NOT LIKE 'sqpack-%') + c.i)::text, 6, '0'),
       c.title, c.source, c.problem, c.root_category, c.root_cause, c.containment, c.status, (SELECT actor FROM sq_ctx),
       (SELECT x."locationId" FROM "CustomerClaim" x WHERE x."id" = 'sqpack-clm-' || (ARRAY[1, 2, 10, 4, 8])[c.i]),
       (now() - make_interval(days => c.days_ago))::date + 50,
       c.verification_notes, c.verification, CASE WHEN c.verification IS NOT NULL THEN (SELECT actor FROM sq_ctx) END, CASE WHEN c.verification IS NOT NULL THEN now() - interval '9 days' END,
       (SELECT x."id" FROM "Scar" x WHERE x."id" = 'sqpack-scar-' || c.scar),
       CASE WHEN c.status = 'CLOSED' THEN now() - interval '3 days' END, CASE WHEN c.status = 'CLOSED' THEN (SELECT actor FROM sq_ctx) END,
       (SELECT actor FROM sq_ctx), now() - make_interval(days => c.days_ago), now()
FROM sq_car c
ON CONFLICT DO NOTHING;

INSERT INTO "CarClaimLink" ("carId", "claimId")
SELECT 'sqpack-car-' || v.car, 'sqpack-clm-' || v.claim
FROM (VALUES (1, 1), (2, 2), (3, 10), (4, 4), (4, 15), (5, 8)) AS v(car, claim)
WHERE EXISTS (SELECT 1 FROM sq_car c WHERE c.i = v.car)
  AND EXISTS (SELECT 1 FROM "CorrectiveActionRequest" x WHERE x."id" = 'sqpack-car-' || v.car) AND EXISTS (SELECT 1 FROM "CustomerClaim" x WHERE x."id" = 'sqpack-clm-' || v.claim)
ON CONFLICT DO NOTHING;

INSERT INTO "EightDStep" ("id", "carId", "step", "summary", "dueDate", "completedAt", "completedById", "updatedAt")
SELECT 'sqpack-car-' || c.i || '-d' || d.step, 'sqpack-car-' || c.i, d.step,
       CASE WHEN d.step <= c.done THEN t.summary END,
       (now() - make_interval(days => c.days_ago))::date + d.due_days,
       CASE WHEN d.step <= c.done THEN now() - make_interval(days => c.days_ago) + (make_interval(days => c.days_ago) - interval '4 days') * d.step / (c.done + 1.0) END,
       CASE WHEN d.step <= c.done THEN (SELECT actor FROM sq_ctx) END,
       now()
FROM sq_car c
CROSS JOIN (VALUES (1, 2), (2, 3), (3, 5), (4, 14), (5, 21), (6, 35), (7, 45), (8, 50)) AS d(step, due_days)
LEFT JOIN (VALUES
  (1, 1, 'Quality manager, inside sales, receiving lead and purchasing.'),
  (1, 2, 'Plate from one heat shipped at 0.238 in. against 0.250 in. ordered. Customer rejected 2,400 lb.'),
  (1, 3, 'All plate from the heat held and measured. Two more plates pulled before shipping.'),
  (1, 4, 'Mill rolled under gauge; our receiving check for plate did not include a thickness reading.'),
  (1, 5, 'Micrometer thickness check added to receiving for plate and sheet, recorded on the incoming inspection.'),
  (1, 6, 'Receiving instruction updated and in use at every location. Supplier corrective action issued to the mill.'),
  (1, 7, 'Incoming inspection plan now requires thickness on every plate lot. Receivers trained and signed off.'),
  (1, 8, 'Reviewed with sales and the customer. Customer confirmed the replacement material was in size.'),
  (2, 1, 'Quality manager, receiving lead, warehouse supervisor and the account manager.'),
  (2, 2, 'Top sheets of two bundles rusted and pitted on arrival at the customer. 1,800 lb affected.'),
  (2, 3, 'Remaining bundles from the heat opened and sorted; clean sheets re-wrapped.'),
  (2, 4, 'Lot arrived wet from the mill and was put away wrapped. Receiving does not open the wrap on sheet.'),
  (2, 5, 'Receiving opens one bundle per lot of wrapped sheet and checks the top and bottom sheets.'),
  (2, 6, 'Check added to the incoming inspection for sheet. Supplier corrective action open with the mill.'),
  (3, 1, 'Quality manager, processing supervisor, shear operator and maintenance.'),
  (3, 2, 'Blanks out of square by more than 1/16 in. over 24 in. on one job of 240 pieces.'),
  (3, 3, 'Shear stopped and the back gauge reset. Same-day jobs measured before release.'),
  (3, 4, 'Back gauge left out of parallel after a blade change; squareness is not checked on the first piece.'),
  (4, 1, 'Quality manager, saw lead and inside sales.'),
  (4, 2, 'Saw-cut lengths 1/8 in. long on all 96 pieces of one order.'),
  (6, 1, 'Quality manager, shipping supervisor, order entry lead and the document clerk.'),
  (6, 2, 'Four of twenty audited shipping packets had no mill certificate although the order required one.'),
  (6, 3, 'Shipping checks every open packet for the certificate before the truck is released.')
) AS t(i, step, summary) ON t.i = c.i AND t.step = d.step
WHERE EXISTS (SELECT 1 FROM "CorrectiveActionRequest" x WHERE x."id" = 'sqpack-car-' || c.i)
ON CONFLICT DO NOTHING;

INSERT INTO "CarAction" ("id", "carId", "actionType", "description", "ownerId", "dueDate", "completedAt", "completedById", "updatedAt")
SELECT 'sqpack-act-' || v.car || '-' || v.k, 'sqpack-car-' || v.car, v.kind, v.description, (SELECT actor FROM sq_ctx),
       (now() - make_interval(days => c.days_ago))::date + v.due_in,
       CASE WHEN v.done THEN now() - make_interval(days => c.days_ago) + make_interval(days => LEAST(v.due_in, GREATEST(c.days_ago - 4, 0))) END,
       CASE WHEN v.done THEN (SELECT actor FROM sq_ctx) END, now()
FROM (VALUES
  (1, 1, 'CONTAINMENT', 'Measure every plate of the heat still in stock and hold anything under size.', 2, true),
  (1, 2, 'CORRECTIVE',  'Add a micrometer thickness reading to the receiving check for plate and sheet.', 14, true),
  (1, 3, 'PREVENTIVE',  'Train receivers at every location on the revised check and record the sign-off.', 30, true),
  (2, 1, 'CONTAINMENT', 'Open and sort the remaining bundles from the heat.', 2, true),
  (2, 2, 'CORRECTIVE',  'Open one bundle per lot of wrapped sheet at receiving.', 10, true),
  (2, 3, 'PREVENTIVE',  'Ask purchasing to add covered transport to the mill''s shipping instructions.', 40, false),
  (3, 1, 'CONTAINMENT', 'Reset the back gauge and measure the jobs cut since the blade change.', 1, true),
  (3, 2, 'CORRECTIVE',  'Add a first-piece squareness check to the shear set-up sheet.', 18, false),
  (3, 3, 'PREVENTIVE',  'Put the back gauge alignment on the maintenance checklist for every blade change.', 30, false),
  (4, 1, 'CONTAINMENT', 'Measure the jobs cut on the saw that day before they ship.', 1, true),
  (4, 2, 'CORRECTIVE',  'Replace the worn tape on the saw stop and verify it against the calibrated rule.', 12, false),
  (6, 1, 'CONTAINMENT', 'Check each open shipping packet for the certificate before release.', 1, true),
  (6, 2, 'CORRECTIVE',  'Flag orders that require certificates on the pick ticket.', 21, false)
) AS v(car, k, kind, description, due_in, done)
JOIN sq_car c ON c.i = v.car
WHERE EXISTS (SELECT 1 FROM "CorrectiveActionRequest" x WHERE x."id" = 'sqpack-car-' || v.car)
ON CONFLICT DO NOTHING;

-- ── 9. Scorecards for this month and the three before it ───────────────────────────────────────────────────
-- The statement below is the one the server runs (src/backend/src/lib/supplierScorecard.js). The unit test
-- test/supplier-quality.test.js fails when the two differ.
INSERT INTO "SupplierScorecard" ("id", "supplierId", "periodStart", "lotsInspected", "lotsRejected", "qtyReceivedLb", "qtyRejectedLb", "ppm", "rejectionRatePct",
  "deliveries", "onTimeDeliveries", "onTimePct", "scarsDue", "scarsOnTime", "scarResponsePct", "qualityScore", "deliveryScore", "responsivenessScore", "weightedScore", "grade", "computedAt")
WITH months AS (
  SELECT generate_series(date_trunc('month', (date_trunc('month', now()) - interval '3 months')::date), date_trunc('month', date_trunc('month', now())::date), interval '1 month')::date AS month_start
), receipts AS (
  SELECT COALESCE(po."sellerId", h."millId") AS supplier_id, date_trunc('month', m."createdAt")::date AS month_start,
         CASE WHEN upper(m."unit") IN ('LB', 'LBS') THEN m."qtyMoved" ELSE 0 END AS lb,
         CASE WHEN po."id" IS NOT NULL AND COALESCE(po."promisedDate", po."requiredDate") IS NOT NULL THEN 1 ELSE 0 END AS promised,
         CASE WHEN po."id" IS NOT NULL AND m."createdAt"::date <= COALESCE(po."promisedDate", po."requiredDate")::date THEN 1 ELSE 0 END AS on_time
  FROM "MaterialMovement" m
  JOIN "Coil" c ON c."id" = m."coilId"
  LEFT JOIN "Heat" h ON h."id" = c."heatId"
  LEFT JOIN "OrderLine" ol ON ol."id" = m."orderLineId"
  LEFT JOIN "Order" po ON po."id" = ol."orderId" AND po."orderType" = 'PO'
  WHERE m."movementType" = 'RECEIVE' AND COALESCE(m."reasonCode", '') NOT IN ('CUSTOMER_RETURN', 'CUT_PIECE')
    AND m."createdAt" >= date_trunc('month', (date_trunc('month', now()) - interval '3 months')::date) AND m."createdAt" < date_trunc('month', date_trunc('month', now())::date) + interval '1 month'
), received AS (
  SELECT supplier_id, month_start, sum(lb) AS qty_lb, sum(promised)::int AS deliveries, sum(on_time)::int AS on_time
  FROM receipts WHERE supplier_id IS NOT NULL GROUP BY 1, 2
), inspected AS (
  SELECT "supplierId" AS supplier_id, date_trunc('month', "inspectedAt")::date AS month_start,
         count(*)::int AS lots, count(*) FILTER (WHERE "status" = 'FAILED')::int AS rejected
  FROM "IncomingInspection"
  WHERE "status" IN ('PASSED', 'FAILED', 'CONDITIONAL')
    AND "inspectedAt" >= date_trunc('month', (date_trunc('month', now()) - interval '3 months')::date) AND "inspectedAt" < date_trunc('month', date_trunc('month', now())::date) + interval '1 month'
  GROUP BY 1, 2
), rejected AS (
  SELECT "supplierId" AS supplier_id, date_trunc('month', "createdAt")::date AS month_start,
         sum(CASE WHEN upper("unit") IN ('LB', 'LBS') THEN "qtyAffected" ELSE 0 END) AS qty_lb
  FROM "SupplierNonconformance"
  WHERE "createdAt" >= date_trunc('month', (date_trunc('month', now()) - interval '3 months')::date) AND "createdAt" < date_trunc('month', date_trunc('month', now())::date) + interval '1 month'
  GROUP BY 1, 2
), answered AS (
  SELECT "supplierId" AS supplier_id, date_trunc('month', "responseDueDate")::date AS month_start,
         count(*)::int AS due, count(*) FILTER (WHERE "supplierRespondedAt"::date <= "responseDueDate")::int AS on_time
  FROM "Scar"
  WHERE "status" NOT IN ('DRAFT', 'CANCELLED') AND "responseDueDate" IS NOT NULL
    AND ("supplierRespondedAt" IS NOT NULL OR "responseDueDate" < CURRENT_DATE)
    AND "responseDueDate" >= date_trunc('month', (date_trunc('month', now()) - interval '3 months')::date) AND "responseDueDate" < date_trunc('month', date_trunc('month', now())::date) + interval '1 month'
  GROUP BY 1, 2
), raw AS (
  SELECT s."id" AS supplier_id, mo.month_start,
         COALESCE(i.lots, 0) AS lots, COALESCE(i.rejected, 0) AS lots_rejected,
         COALESCE(r.qty_lb, 0)::numeric AS qty_lb, COALESCE(x.qty_lb, 0)::numeric AS rejected_lb,
         COALESCE(r.deliveries, 0) AS deliveries, COALESCE(r.on_time, 0) AS on_time,
         COALESCE(a.due, 0) AS scars_due, COALESCE(a.on_time, 0) AS scars_on_time
  FROM "Organization" s
  CROSS JOIN months mo
  LEFT JOIN received r ON r.supplier_id = s."id" AND r.month_start = mo.month_start
  LEFT JOIN inspected i ON i.supplier_id = s."id" AND i.month_start = mo.month_start
  LEFT JOIN rejected x ON x.supplier_id = s."id" AND x.month_start = mo.month_start
  LEFT JOIN answered a ON a.supplier_id = s."id" AND a.month_start = mo.month_start
  WHERE s."type" IN ('MILL', 'DISTRIBUTOR')
), rates AS (
  SELECT raw.*,
         CASE WHEN qty_lb > 0 THEN round(LEAST(rejected_lb / qty_lb, 1) * 1000000, 2) END AS ppm,
         CASE WHEN lots > 0 THEN round(lots_rejected::numeric / lots * 100, 2) END AS rejection_pct,
         CASE WHEN deliveries > 0 THEN round(on_time::numeric / deliveries * 100, 2) END AS on_time_pct,
         CASE WHEN scars_due > 0 THEN round(scars_on_time::numeric / scars_due * 100, 2) END AS scar_pct
  FROM raw
), parts AS (
  SELECT rates.*,
         CASE WHEN ppm IS NOT NULL THEN round(GREATEST(0, 100 - ppm / 1000), 2) WHEN rejection_pct IS NOT NULL THEN round(100 - rejection_pct, 2) END AS quality
  FROM rates
), scored AS (
  SELECT parts.*,
         round((COALESCE(quality, 0) * 50 + COALESCE(on_time_pct, 0) * 30 + COALESCE(scar_pct, 0) * 20)
               / NULLIF((CASE WHEN quality IS NULL THEN 0 ELSE 50 END) + (CASE WHEN on_time_pct IS NULL THEN 0 ELSE 30 END) + (CASE WHEN scar_pct IS NULL THEN 0 ELSE 20 END), 0), 2) AS score
  FROM parts
)
SELECT gen_random_uuid()::text, supplier_id, month_start, lots, lots_rejected, qty_lb, rejected_lb, ppm, rejection_pct,
       deliveries, on_time, on_time_pct, scars_due, scars_on_time, scar_pct, quality, on_time_pct, scar_pct, score,
       CASE WHEN score >= 90 THEN 'A' WHEN score >= 80 THEN 'B' WHEN score >= 70 THEN 'C' WHEN score >= 60 THEN 'D' ELSE 'F' END, CURRENT_TIMESTAMP
FROM scored
WHERE score IS NOT NULL
ON CONFLICT ("supplierId", "periodStart") DO UPDATE SET
  "lotsInspected" = EXCLUDED."lotsInspected", "lotsRejected" = EXCLUDED."lotsRejected", "qtyReceivedLb" = EXCLUDED."qtyReceivedLb", "qtyRejectedLb" = EXCLUDED."qtyRejectedLb",
  "ppm" = EXCLUDED."ppm", "rejectionRatePct" = EXCLUDED."rejectionRatePct", "deliveries" = EXCLUDED."deliveries", "onTimeDeliveries" = EXCLUDED."onTimeDeliveries",
  "onTimePct" = EXCLUDED."onTimePct", "scarsDue" = EXCLUDED."scarsDue", "scarsOnTime" = EXCLUDED."scarsOnTime", "scarResponsePct" = EXCLUDED."scarResponsePct",
  "qualityScore" = EXCLUDED."qualityScore", "deliveryScore" = EXCLUDED."deliveryScore", "responsivenessScore" = EXCLUDED."responsivenessScore",
  "weightedScore" = EXCLUDED."weightedScore", "grade" = EXCLUDED."grade", "computedAt" = EXCLUDED."computedAt"
WHERE ("SupplierScorecard"."lotsInspected", "SupplierScorecard"."lotsRejected", "SupplierScorecard"."qtyReceivedLb", "SupplierScorecard"."qtyRejectedLb",
       "SupplierScorecard"."deliveries", "SupplierScorecard"."onTimeDeliveries", "SupplierScorecard"."scarsDue", "SupplierScorecard"."scarsOnTime", "SupplierScorecard"."weightedScore")
  IS DISTINCT FROM (EXCLUDED."lotsInspected", EXCLUDED."lotsRejected", EXCLUDED."qtyReceivedLb", EXCLUDED."qtyRejectedLb",
       EXCLUDED."deliveries", EXCLUDED."onTimeDeliveries", EXCLUDED."scarsDue", EXCLUDED."scarsOnTime", EXCLUDED."weightedScore");

COMMIT;
