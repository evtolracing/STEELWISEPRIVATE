-- Undoes rename-seed-names.sql: puts the starter names back (2026-12-01). For the SQL Editor.
-- Running it again changes nothing. Same rules: only where the new value is still on file and the old one is free.

BEGIN;

CREATE TEMP TABLE seed_rename (kind text, old_value text, new_value text) ON COMMIT DROP;
INSERT INTO seed_rename VALUES
  ('org', 'STEELWISE-DEMO', 'GLSS'), ('org', 'ACME', 'MVM'), ('org', 'ACME-AUTO', 'MVM-AUTO'), ('org', 'ACME-AERO', 'MVM-AERO'), ('org', 'ACME-STEEL', 'RVB-FAB'),
  ('orgname', 'SteelWise Demo Metals', 'Great Lakes Steel Supply'), ('orgname', 'Acme Manufacturing', 'Maumee Valley Manufacturing'),
  ('orgname', 'Acme Manufacturing – Automotive', 'Maumee Valley Manufacturing – Automotive'), ('orgname', 'Acme Manufacturing – Aerospace', 'Maumee Valley Manufacturing – Aerospace'),
  ('orgname', 'Acme Steel Fabricators', 'Riverbend Steel Fabricators'),
  ('loc', 'DEMO-JAX', 'JKS'), ('loc', 'DEMO-DET', 'DTW'), ('loc', 'DEMO-KZO', 'KZO'), ('loc', 'DEMO-GR', 'GRR'),
  ('wc', 'DEMO-SAW-01', 'JKS-SAW-01'), ('wc', 'DEMO-SAW-02', 'JKS-SAW-02'), ('wc', 'DEMO-SHEAR-01', 'JKS-SHEAR-01'), ('wc', 'DEMO-ROUTER-01', 'JKS-ROUTER-01'),
  ('order', 'SO-DEMO-001', 'SO-24101'), ('order', 'SO-DEMO-002', 'SO-24102'), ('order', 'SO-DEMO-003', 'SO-24103'), ('order', 'SO-DEMO-004', 'SO-24104'),
  ('job', 'J-DEMO-001', 'J-24101'), ('job', 'J-DEMO-002', 'J-24102'), ('job', 'J-DEMO-003', 'J-24103'), ('job', 'J-DEMO-004', 'J-24104'), ('job', 'J-DEMO-005', 'J-24105'),
  ('job', 'J-DEMO-006', 'J-24106'), ('job', 'J-DEMO-007', 'J-24107'), ('job', 'J-DEMO-008', 'J-24108'), ('job', 'J-DEMO-009', 'J-24109'), ('job', 'J-DEMO-010', 'J-24110'),
  ('coil', 'DEMO-L-0891', 'JKS-L0891'), ('coil', 'DEMO-L-0902', 'JKS-L0902'), ('coil', 'DEMO-L-1001', 'JKS-L1001'), ('coil', 'DEMO-L-1102', 'JKS-L1102'),
  ('coil', 'DEMO-L-1150', 'JKS-L1150'), ('coil', 'DEMO-L-1201', 'JKS-L1201'), ('coil', 'DEMO-R-0045', 'JKS-R0045'), ('coil', 'DEMO-R-0046', 'JKS-R0046'),
  ('heat', 'DEMO-H-0891', 'H24-0891'), ('heat', 'DEMO-H-0902', 'H24-0902'), ('heat', 'DEMO-H-1001', 'H24-1001'), ('heat', 'DEMO-H-1102', 'H24-1102'),
  ('heat', 'DEMO-H-1150', 'H24-1150'), ('heat', 'DEMO-H-1201', 'H24-1201'), ('heat', 'DEMO-H-0045', 'H24-0045'), ('heat', 'DEMO-H-0046', 'H24-0046'),
  ('email', 'sarah.wilson@csr.steelwise.demo', 'sarah.wilson@greatlakessteel.com'), ('email', 'john.davis@csr.steelwise.demo', 'john.davis@greatlakessteel.com'),
  ('email', 'lisa.chen@csr.steelwise.demo', 'lisa.chen@greatlakessteel.com'), ('email', 'tom.bradley@csr.steelwise.demo', 'tom.bradley@greatlakessteel.com'),
  ('address', 'seed-address-acme-auto-dock', 'seed-address-mvm-auto-dock'), ('address', 'seed-address-acme-aero-rcv', 'seed-address-mvm-aero-rcv'),
  ('address', 'seed-address-acme-hq-bill', 'seed-address-mvm-hq-bill'), ('address', 'seed-address-acme-hq-shared', 'seed-address-mvm-hq-shared');

UPDATE "Organization" o SET "code" = r.old_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'org' AND o."code" = r.new_value
  AND NOT EXISTS (SELECT 1 FROM "Organization" x WHERE x."code" = r.old_value);
UPDATE "Organization" o SET "name" = r.old_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'orgname' AND o."name" = r.new_value;

UPDATE "Location" l SET "code" = r.old_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'loc' AND l."code" = r.new_value
  AND NOT EXISTS (SELECT 1 FROM "Location" x WHERE x."code" = r.old_value);

UPDATE "WorkCenter" w SET "code" = r.old_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'wc' AND w."code" = r.new_value
  AND NOT EXISTS (SELECT 1 FROM "WorkCenter" x WHERE x."code" = r.old_value);

UPDATE "Order" o SET "orderNumber" = r.old_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'order' AND o."orderNumber" = r.new_value
  AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."orderNumber" = r.old_value);

UPDATE "Job" j SET "jobNumber" = r.old_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'job' AND j."jobNumber" = r.new_value
  AND NOT EXISTS (SELECT 1 FROM "Job" x WHERE x."jobNumber" = r.old_value);
-- The dispatch board keeps its own copy of the job number.
UPDATE "DispatchJob" d SET "jobNumber" = r.old_value
FROM seed_rename r WHERE r.kind = 'job' AND d."jobNumber" = r.new_value;

UPDATE "Coil" c SET "coilNumber" = r.old_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'coil' AND c."coilNumber" = r.new_value
  AND NOT EXISTS (SELECT 1 FROM "Coil" x WHERE x."coilNumber" = r.old_value);

UPDATE "Heat" h SET "heatNumber" = r.old_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'heat' AND h."heatNumber" = r.new_value
  AND NOT EXISTS (SELECT 1 FROM "Heat" x WHERE x."heatNumber" = r.old_value);

UPDATE "User" u SET "email" = r.old_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'email' AND u."email" = r.new_value
  AND NOT EXISTS (SELECT 1 FROM "User" x WHERE x."email" = r.old_value);

UPDATE "Address" a SET "id" = r.old_value
FROM seed_rename r WHERE r.kind = 'address' AND a."id" = r.new_value
  AND NOT EXISTS (SELECT 1 FROM "Address" x WHERE x."id" = r.old_value);

-- Words inside other records: only the phrases the rename wrote.
UPDATE "Order" SET "poReference" = replace("poReference", 'PO-MVM-', 'PO-ACME-'), "updatedAt" = now() WHERE "poReference" LIKE 'PO-MVM-%';
UPDATE "OnlineOrder" SET "customerName" = replace("customerName", 'Maumee Valley Manufacturing', 'Acme Manufacturing') WHERE "customerName" LIKE '%Maumee Valley Manufacturing%';
UPDATE "OnlineOrder" SET "customerEmail" = 'purchasing@acme.example' WHERE "customerEmail" = 'purchasing@maumeevalleymfg.com';
UPDATE "OnlineOrder" SET "customerEmail" = 'joe@example.com' WHERE "customerEmail" = 'joe.kaminski@outlook.com';
UPDATE "OnlineOrder" SET "notes" = replace("notes", 'PO-MVM-', 'PO-ACME-') WHERE "notes" LIKE '%PO-MVM-%';
UPDATE "Remnant" SET "notes" = replace("notes", 'Maumee Valley Manufacturing', 'Acme Manufacturing') WHERE "notes" LIKE '%Maumee Valley Manufacturing%';
UPDATE "ExecutiveDecision" SET "description" = replace("description", 'Maumee Valley Manufacturing', 'Acme Manufacturing') WHERE "description" LIKE '%Maumee Valley Manufacturing%';
UPDATE "ExceptionEvent" SET "acknowledgedBy" = 'demo' WHERE "acknowledgedBy" = 'Shift supervisor';

COMMIT;
