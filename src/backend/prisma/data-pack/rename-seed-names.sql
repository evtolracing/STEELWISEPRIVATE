-- Renames the names the starter data used to load, so no screen shows "Demo" or "Acme" (2026-12-01).
-- For the SQL Editor. Run it once; running it again changes nothing. To undo it, run
-- rename-seed-names-reverse.sql.
--
-- What it renames, each only where the old value is still on file and the new one is not taken:
--   the seller company      STEELWISE-DEMO "SteelWise Demo Metals" -> GLSS "Great Lakes Steel Supply"
--   the starter customer    ACME / ACME-AUTO / ACME-AERO "Acme Manufacturing ..." -> MVM / MVM-AUTO / MVM-AERO "Maumee Valley Manufacturing ..."
--                           ACME-STEEL "Acme Steel Fabricators" -> RVB-FAB "Riverbend Steel Fabricators"
--   branches                DEMO-JAX -> JKS, DEMO-DET -> DTW, DEMO-KZO -> KZO, DEMO-GR -> GRR
--   machines                DEMO-SAW-01 -> JKS-SAW-01, DEMO-SAW-02 -> JKS-SAW-02, DEMO-SHEAR-01 -> JKS-SHEAR-01, DEMO-ROUTER-01 -> JKS-ROUTER-01
--   sales orders            SO-DEMO-001..004 -> SO-24101..24104;  jobs J-DEMO-001..010 -> J-24101..24110
--   stock and heats         DEMO-L-0891 -> JKS-L0891, DEMO-R-0045 -> JKS-R0045 ...;  DEMO-H-0891 -> H24-0891 ...
--   staff sign-in names     *@csr.steelwise.demo -> *@greatlakessteel.com
--   customer PO numbers     PO-ACME-nnnn -> PO-MVM-nnnn;  web order names, e-mails and notes that say Acme
-- A name is changed only while it is still the starter name, so a name someone has since edited is kept.
-- Nothing is deleted and no record id changes, except the starter addresses' ids (no table points at them).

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

UPDATE "Organization" o SET "code" = r.new_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'org' AND o."code" = r.old_value
  AND NOT EXISTS (SELECT 1 FROM "Organization" x WHERE x."code" = r.new_value);
UPDATE "Organization" o SET "name" = r.new_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'orgname' AND o."name" = r.old_value;

UPDATE "Location" l SET "code" = r.new_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'loc' AND l."code" = r.old_value
  AND NOT EXISTS (SELECT 1 FROM "Location" x WHERE x."code" = r.new_value);

UPDATE "WorkCenter" w SET "code" = r.new_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'wc' AND w."code" = r.old_value
  AND NOT EXISTS (SELECT 1 FROM "WorkCenter" x WHERE x."code" = r.new_value);

UPDATE "Order" o SET "orderNumber" = r.new_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'order' AND o."orderNumber" = r.old_value
  AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."orderNumber" = r.new_value);

UPDATE "Job" j SET "jobNumber" = r.new_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'job' AND j."jobNumber" = r.old_value
  AND NOT EXISTS (SELECT 1 FROM "Job" x WHERE x."jobNumber" = r.new_value);
-- The dispatch board keeps its own copy of the job number.
UPDATE "DispatchJob" d SET "jobNumber" = r.new_value
FROM seed_rename r WHERE r.kind = 'job' AND d."jobNumber" = r.old_value;

UPDATE "Coil" c SET "coilNumber" = r.new_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'coil' AND c."coilNumber" = r.old_value
  AND NOT EXISTS (SELECT 1 FROM "Coil" x WHERE x."coilNumber" = r.new_value);

UPDATE "Heat" h SET "heatNumber" = r.new_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'heat' AND h."heatNumber" = r.old_value
  AND NOT EXISTS (SELECT 1 FROM "Heat" x WHERE x."heatNumber" = r.new_value);

UPDATE "User" u SET "email" = r.new_value, "updatedAt" = now()
FROM seed_rename r WHERE r.kind = 'email' AND u."email" = r.old_value
  AND NOT EXISTS (SELECT 1 FROM "User" x WHERE x."email" = r.new_value);

UPDATE "Address" a SET "id" = r.new_value
FROM seed_rename r WHERE r.kind = 'address' AND a."id" = r.old_value
  AND NOT EXISTS (SELECT 1 FROM "Address" x WHERE x."id" = r.new_value);

-- Words inside other records: only the starter phrases, nothing else in the text changes.
UPDATE "Order" SET "poReference" = replace("poReference", 'PO-ACME-', 'PO-MVM-'), "updatedAt" = now() WHERE "poReference" LIKE 'PO-ACME-%';
UPDATE "OnlineOrder" SET "customerName" = replace("customerName", 'Acme Manufacturing', 'Maumee Valley Manufacturing') WHERE "customerName" LIKE '%Acme Manufacturing%';
UPDATE "OnlineOrder" SET "customerEmail" = 'purchasing@maumeevalleymfg.com' WHERE "customerEmail" = 'purchasing@acme.example';
UPDATE "OnlineOrder" SET "customerEmail" = 'joe.kaminski@outlook.com' WHERE "customerEmail" = 'joe@example.com';
UPDATE "OnlineOrder" SET "notes" = replace("notes", 'PO-ACME-', 'PO-MVM-') WHERE "notes" LIKE '%PO-ACME-%';
UPDATE "Remnant" SET "notes" = replace("notes", 'Acme Manufacturing', 'Maumee Valley Manufacturing') WHERE "notes" LIKE '%Acme Manufacturing%';
UPDATE "ExecutiveDecision" SET "description" = replace("description", 'Acme Manufacturing', 'Maumee Valley Manufacturing') WHERE "description" LIKE '%Acme Manufacturing%';
UPDATE "ExceptionEvent" SET "acknowledgedBy" = 'Shift supervisor' WHERE "acknowledgedBy" = 'demo';

COMMIT;
