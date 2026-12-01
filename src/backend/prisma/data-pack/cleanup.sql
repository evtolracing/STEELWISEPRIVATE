-- Provenance records for the Jackson (JKS) starter stock, so Provenance Lookup shows a full history (2026-12-01).
-- For the SQL Editor; run rename-seed-names.sql first on a database loaded with the old starter names.
-- Adds, for each JKS stock item: the mill that cast its heat, the mill's chemistry and mechanical tests with
-- their certificate numbers, and the receipt into the Jackson branch. Everything is looked up by heat number,
-- stock number and branch code; rows carry fixed ids, so running it again changes nothing.
-- remove-cleanup.sql takes it all back out.

BEGIN;

CREATE TEMP TABLE pack_heat (heat text, mill text, cast_date date, c numeric, mn numeric, p numeric, s numeric, si numeric, yield_ksi numeric, tensile_ksi numeric, elong numeric, cert text, received date, carrier text) ON COMMIT DROP;
INSERT INTO pack_heat VALUES
  ('H24-0891', 'CLIFFS-BURNS-HARBOR', '2026-08-04', 0.18, 0.92, 0.012, 0.006, 0.21, 46.8, 68.2, 26, 'BH-MTR-2608-0417', '2026-09-03', 'Brennan Freight Lines'),
  ('H24-0902', 'CLIFFS-BURNS-HARBOR', '2026-08-04', 0.17, 0.95, 0.011, 0.005, 0.22, 47.5, 69.0, 25, 'BH-MTR-2608-0418', '2026-09-03', 'Brennan Freight Lines'),
  ('H24-1150', 'SDI-BUTLER',          '2026-08-19', 0.21, 1.31, 0.014, 0.004, 0.24, 57.9, 74.6, 22, 'SDI-B-26-11872',   '2026-09-17', 'Hoosier Flatbed Inc.'),
  ('H24-0045', 'NUCOR-BERKLEY',       '2026-07-22', 0.19, 0.88, 0.013, 0.007, 0.20, 45.1, 66.9, 27, 'NB-26-30451',      '2026-08-28', 'Carolina Steel Haulers'),
  ('H24-0046', 'NUCOR-BERKLEY',       '2026-07-22', 0.19, 0.90, 0.012, 0.006, 0.21, 45.9, 67.4, 26, 'NB-26-30452',      '2026-08-28', 'Carolina Steel Haulers'),
  ('H24-1001', 'NUCOR-TUSCALOOSA',    '2026-08-11', 0.05, 1.62, 0.030, 0.002, 0.41, 41.3, 89.5, 55, 'NT-26-08812',      '2026-09-10', 'Southern Plate Transport'),
  ('H24-1102', 'REPUBLIC-CANTON',     '2026-08-25', NULL, NULL, NULL,  NULL,  NULL, 40.2, 45.6, 14, 'RC-26-5521',       '2026-09-22', 'Buckeye Metals Transport');

-- 1. The heat names the mill that cast it (only while it still names the seller company as its mill).
UPDATE "Heat" h
SET "millId" = m."id", "castDate" = p.cast_date, "updatedAt" = now()
FROM pack_heat p
JOIN "Organization" m ON m."code" = p.mill AND m."type" = 'MILL'
WHERE h."heatNumber" = p.heat
  AND h."millId" = (SELECT "id" FROM "Organization" WHERE "code" = 'GLSS');

-- 2. The mill's tests: chemistry (where the grade has a chemistry) and mechanical, both passed.
INSERT INTO "TestResult" ("id", "heatId", "testType", "testDate", "results", "specLimits", "passFail", "testedById", "certNumber", "notes", "createdAt", "updatedAt")
SELECT 'cleanup-tr-' || lower(p.heat) || '-chem', h."id", 'CHEMISTRY'::"TestType", p.cast_date + 1,
       jsonb_build_object('C', p.c, 'Mn', p.mn, 'P', p.p, 'S', p.s, 'Si', p.si),
       jsonb_build_object('C', '0.25 max', 'P', '0.040 max', 'S', '0.050 max'),
       'PASS'::"PassFail", u."id", p.cert, 'Ladle analysis from the mill test report', now(), now()
FROM pack_heat p
JOIN "Heat" h ON h."heatNumber" = p.heat
CROSS JOIN LATERAL (SELECT "id" FROM "User" WHERE "role" IN ('SUPER_ADMIN', 'ADMIN') ORDER BY "createdAt" LIMIT 1) u
WHERE p.c IS NOT NULL
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "TestResult" ("id", "heatId", "testType", "testDate", "results", "specLimits", "passFail", "testedById", "certNumber", "notes", "createdAt", "updatedAt")
SELECT 'cleanup-tr-' || lower(p.heat) || '-mech', h."id", 'MECHANICAL'::"TestType", p.cast_date + 2,
       jsonb_build_object('yieldKsi', p.yield_ksi, 'tensileKsi', p.tensile_ksi, 'elongationPct', p.elong),
       jsonb_build_object('yieldKsi', '36 min', 'tensileKsi', '58-80'),
       'PASS'::"PassFail", u."id", p.cert, 'Tensile test from the mill test report', now(), now()
FROM pack_heat p
JOIN "Heat" h ON h."heatNumber" = p.heat
CROSS JOIN LATERAL (SELECT "id" FROM "User" WHERE "role" IN ('SUPER_ADMIN', 'ADMIN') ORDER BY "createdAt" LIMIT 1) u
ON CONFLICT ("id") DO NOTHING;

-- 3. The receipt of each stock item into the Jackson branch.
INSERT INTO "MaterialMovement" ("id", "coilId", "movementType", "toLocationId", "qtyMoved", "unit", "reasonCode", "notes", "createdAt", "createdById")
SELECT 'cleanup-rcv-' || lower(c."coilNumber"), c."id", 'RECEIVE'::"MovementType", l."id", c."netWeightLb", 'LB', 'PO_RECEIPT',
       'Received from ' || p.carrier || ', mill cert ' || p.cert, p.received + time '09:30', u."id"
FROM pack_heat p
JOIN "Heat" h ON h."heatNumber" = p.heat
JOIN "Coil" c ON c."heatId" = h."id" AND c."coilNumber" LIKE 'JKS-%'
JOIN "Location" l ON l."code" = 'JKS'
CROSS JOIN LATERAL (SELECT "id" FROM "User" WHERE "role" IN ('SUPER_ADMIN', 'ADMIN') ORDER BY "createdAt" LIMIT 1) u
ON CONFLICT ("id") DO NOTHING;

COMMIT;
