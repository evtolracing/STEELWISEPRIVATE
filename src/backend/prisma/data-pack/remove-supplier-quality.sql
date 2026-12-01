-- Takes out what supplier-quality.sql put in: every row whose id starts with "sqpack-", and what hangs off it.
--
--   stock items the pack put on hold go back to available, with their quantity
--   receipts the pack tied to its purchase orders are untied, and those purchase orders are removed
--   suppliers the pack filled in go back to "pending", with no contacts or certificates from the pack
--   the six suppliers the pack added are removed, unless something else now refers to them
--   scorecards are worked out from the records, so all of them are cleared; "Recalculate" on the
--   Supplier Scorecards screen builds them again from what is left
--
-- Records people entered themselves are kept, except steps, actions and links that belong to a pack record.
-- Safe to run more than once.

BEGIN;

-- Corrective actions and claims.
DELETE FROM "CarAction" WHERE "id" LIKE 'sqpack-%' OR "carId" LIKE 'sqpack-%';
DELETE FROM "CarClaimLink" WHERE "carId" LIKE 'sqpack-%' OR "claimId" LIKE 'sqpack-%';
DELETE FROM "EightDStep" WHERE "id" LIKE 'sqpack-%' OR "carId" LIKE 'sqpack-%' OR "scarId" LIKE 'sqpack-%';
UPDATE "CorrectiveActionRequest" SET "scarId" = NULL WHERE "scarId" LIKE 'sqpack-%' AND "id" NOT LIKE 'sqpack-%';
DELETE FROM "CorrectiveActionRequest" WHERE "id" LIKE 'sqpack-%';
DELETE FROM "CustomerClaim" WHERE "id" LIKE 'sqpack-%';

-- SCARs and nonconformances.
DELETE FROM "Scar" WHERE "id" LIKE 'sqpack-%';
UPDATE "Scar" SET "nonconformanceId" = NULL WHERE "nonconformanceId" LIKE 'sqpack-%';

-- Holds the pack placed and that are still active: the stock item goes back to available.
UPDATE "Inventory" v SET "qtyAvailable" = v."qtyAvailable" + COALESCE(v."qtyOnHold", 0), "qtyOnHold" = 0, "updatedAt" = now()
FROM "QCHold" q JOIN "Coil" c ON c."id" = q."coilId"
WHERE q."id" LIKE 'sqpack-%' AND q."status" = 'ACTIVE' AND v."coilId" = q."coilId" AND c."status" = 'HOLD'
  AND NOT EXISTS (SELECT 1 FROM "QCHold" o WHERE o."coilId" = q."coilId" AND o."status" = 'ACTIVE' AND o."id" NOT LIKE 'sqpack-%');
UPDATE "Coil" c SET "status" = 'AVAILABLE', "qcStatus" = 'PASSED', "holdCode" = NULL, "updatedAt" = now()
FROM "QCHold" q
WHERE q."id" LIKE 'sqpack-%' AND q."status" = 'ACTIVE' AND c."id" = q."coilId" AND c."status" = 'HOLD'
  AND NOT EXISTS (SELECT 1 FROM "QCHold" o WHERE o."coilId" = q."coilId" AND o."status" = 'ACTIVE' AND o."id" NOT LIKE 'sqpack-%');
DELETE FROM "SupplierNonconformance" WHERE "id" LIKE 'sqpack-%';
DELETE FROM "QCHold" WHERE "id" LIKE 'sqpack-%';

-- Inspections, and the purchase orders the pack made for the receipts.
UPDATE "SupplierNonconformance" SET "inspectionId" = NULL WHERE "inspectionId" LIKE 'sqpack-%';
DELETE FROM "IncomingInspection" WHERE "id" LIKE 'sqpack-%';
UPDATE "MaterialMovement" SET "orderId" = NULL, "orderLineId" = NULL WHERE "orderLineId" LIKE 'sqpack-pol-%' OR "orderId" LIKE 'sqpack-po-%';
UPDATE "IncomingInspection" SET "orderId" = NULL, "orderLineId" = NULL WHERE "orderId" LIKE 'sqpack-po-%';
UPDATE "SupplierNonconformance" SET "orderId" = NULL WHERE "orderId" LIKE 'sqpack-po-%';
DELETE FROM "OrderLine" WHERE "id" LIKE 'sqpack-pol-%';
DELETE FROM "Order" o WHERE o."id" LIKE 'sqpack-po-%' AND NOT EXISTS (SELECT 1 FROM "OrderLine" l WHERE l."orderId" = o."id");

-- Supplier records.
DELETE FROM "SupplierCertification" WHERE "id" LIKE 'sqpack-%';
DELETE FROM "SupplierContact" WHERE "id" LIKE 'sqpack-%';
UPDATE "SupplierProfile" p SET "approvalStatus" = 'PENDING', "approvalDate" = NULL, "approvedById" = NULL, "approvalNotes" = NULL, "commodities" = NULL,
       "riskLevel" = DEFAULT, "lastAuditDate" = NULL, "nextAuditDate" = NULL, "notes" = NULL, "updatedAt" = now()
WHERE EXISTS (SELECT 1 FROM "SupplierApprovalEvent" e WHERE e."organizationId" = p."organizationId" AND e."id" LIKE 'sqpack-%')
  AND NOT EXISTS (SELECT 1 FROM "SupplierApprovalEvent" e WHERE e."organizationId" = p."organizationId" AND e."id" NOT LIKE 'sqpack-%');
DELETE FROM "SupplierApprovalEvent" WHERE "id" LIKE 'sqpack-%';

-- The suppliers the pack added, when nothing else refers to them.
CREATE TEMP TABLE sq_gone ON COMMIT DROP AS
SELECT o."id" FROM "Organization" o
WHERE o."id" LIKE 'sqpack-org-%'
  AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."sellerId" = o."id" OR x."buyerId" = o."id")
  AND NOT EXISTS (SELECT 1 FROM "Heat" x WHERE x."millId" = o."id")
  AND NOT EXISTS (SELECT 1 FROM "Coil" x WHERE x."ownerId" = o."id")
  AND NOT EXISTS (SELECT 1 FROM "User" x WHERE x."organizationId" = o."id")
  AND NOT EXISTS (SELECT 1 FROM "IncomingInspection" x WHERE x."supplierId" = o."id")
  AND NOT EXISTS (SELECT 1 FROM "SupplierNonconformance" x WHERE x."supplierId" = o."id")
  AND NOT EXISTS (SELECT 1 FROM "Scar" x WHERE x."supplierId" = o."id")
  AND NOT EXISTS (SELECT 1 FROM "SupplierContact" x WHERE x."organizationId" = o."id")
  AND NOT EXISTS (SELECT 1 FROM "SupplierCertification" x WHERE x."organizationId" = o."id")
  AND NOT EXISTS (SELECT 1 FROM "SupplierApprovalEvent" x WHERE x."organizationId" = o."id");
DELETE FROM "SupplierScorecard";
DELETE FROM "SupplierProfile" WHERE "organizationId" IN (SELECT "id" FROM sq_gone);
DELETE FROM "Organization" WHERE "id" IN (SELECT "id" FROM sq_gone);

COMMIT;
