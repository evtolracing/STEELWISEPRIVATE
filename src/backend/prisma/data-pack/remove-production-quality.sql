-- STEELWISE data pack: takes the production quality pack out again (production-quality.sql).
-- Paste into the SQL Editor and click Run. One transaction; safe to run twice.
-- Only rows the pack added (ids starting pqdp-) are removed. A plan that inspections were recorded against
-- after the pack was loaded is kept, with its characteristics, so those inspections keep their plan.

BEGIN;

-- Stock the pack put on hold comes off hold, unless something else also holds it or it has moved on.
DO $pq$
DECLARE r record;
BEGIN
  FOR r IN SELECT h."id", h."coilId" FROM "QCHold" h WHERE h."id" LIKE 'pqdp-hold-%' AND h."status" = 'ACTIVE' LOOP
    IF EXISTS (SELECT 1 FROM "Coil" WHERE "id" = r."coilId" AND "status" = 'HOLD')
       AND NOT EXISTS (SELECT 1 FROM "QCHold" o WHERE o."coilId" = r."coilId" AND o."status" = 'ACTIVE' AND o."id" <> r."id") THEN
      UPDATE "Coil" SET "status" = CASE WHEN EXISTS (SELECT 1 FROM "OrderLineAllocation" a WHERE a."coilId" = r."coilId") THEN 'ALLOCATED'::"CoilStatus" ELSE 'AVAILABLE'::"CoilStatus" END,
             "qcStatus" = 'PASSED', "holdCode" = NULL, "updatedAt" = now() WHERE "id" = r."coilId";
      UPDATE "Inventory" SET "qtyAvailable" = "qtyAvailable" + "qtyOnHold", "qtyOnHold" = 0, "updatedAt" = now() WHERE "coilId" = r."coilId";
    END IF;
  END LOOP;
END $pq$;
DELETE FROM "QCHold" WHERE "id" LIKE 'pqdp-hold-%';

UPDATE "InspectionRecord" SET "ncrId" = NULL WHERE "ncrId" LIKE 'pqdp-ncr-%';
DELETE FROM "Nonconformance" WHERE "id" LIKE 'pqdp-ncr-%';
DELETE FROM "InspectionMeasurement" WHERE "id" LIKE 'pqdp-ir-%';
DELETE FROM "InspectionRecord" WHERE "id" LIKE 'pqdp-ir-%';
DELETE FROM "InspectionPlan" p WHERE p."id" LIKE 'pqdp-plan-%' AND NOT EXISTS (SELECT 1 FROM "InspectionRecord" r WHERE r."planId" = p."id");

SELECT (SELECT count(*) FROM "InspectionPlan" WHERE "id" LIKE 'pqdp-%') AS plans_kept,
       (SELECT count(*) FROM "InspectionRecord" WHERE "id" LIKE 'pqdp-%') AS inspections_left,
       (SELECT count(*) FROM "Nonconformance" WHERE "id" LIKE 'pqdp-%') AS ncrs_left,
       (SELECT count(*) FROM "QCHold" WHERE "id" LIKE 'pqdp-%') AS holds_left;

COMMIT;
