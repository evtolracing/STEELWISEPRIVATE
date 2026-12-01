-- Removes what people-assets.sql added: every row whose id starts with 'pa-', and the records that
-- hang off them (work orders, parts movements, sign-ins). Rows made in the app afterwards that point
-- at a pack row (a work order raised on a pack asset, a part issued to it, a sign-in of a pack
-- contractor) are removed with it, because the row they point at goes. Nothing else is touched.
-- The document counters are left where they are: numbers are never handed out twice.
--
--   psql "$DATABASE_URL" -f src/backend/prisma/data-pack/remove-people-assets.sql
-- Running it twice is safe.

BEGIN;

-- Work orders and what hangs off them: those of the pack, and any made later on a pack asset.
CREATE TEMP TABLE _pa_rm_wo ON COMMIT DROP AS
SELECT id FROM "MaintenanceOrder" WHERE id LIKE 'pa-%' OR "assetId" LIKE 'pa-asset-%' OR "pmScheduleId" LIKE 'pa-pms-%';

DELETE FROM "MaintenanceTask" WHERE "maintenanceOrderId" IN (SELECT id FROM _pa_rm_wo);
DELETE FROM "MaintenanceOrderPart" WHERE "maintenanceOrderId" IN (SELECT id FROM _pa_rm_wo) OR "sparePartId" LIKE 'pa-part-%' OR id LIKE 'pa-%';
DELETE FROM "MaintenanceOrderLabor" WHERE "maintenanceOrderId" IN (SELECT id FROM _pa_rm_wo);
DELETE FROM "MaintenanceAttachment" WHERE "maintenanceOrderId" IN (SELECT id FROM _pa_rm_wo);
DELETE FROM "MaintenanceOrder" WHERE id IN (SELECT id FROM _pa_rm_wo);

DELETE FROM "SparePartTransaction" WHERE id LIKE 'pa-%' OR "sparePartId" LIKE 'pa-part-%';
DELETE FROM "SparePart" WHERE id LIKE 'pa-part-%';
DELETE FROM "DowntimeRecord" WHERE id LIKE 'pa-%' OR "assetId" LIKE 'pa-asset-%';
DELETE FROM "MeterReading" WHERE id LIKE 'pa-%' OR "assetId" LIKE 'pa-asset-%';
DELETE FROM "PMSchedule" WHERE id LIKE 'pa-%' OR "assetId" LIKE 'pa-asset-%';
DELETE FROM "PMTemplate" WHERE id LIKE 'pa-pmt-%' AND NOT EXISTS (SELECT 1 FROM "PMSchedule" s WHERE s."pmTemplateId" = "PMTemplate".id);
DELETE FROM "Asset" WHERE id LIKE 'pa-asset-%' AND NOT EXISTS (SELECT 1 FROM "Asset" c WHERE c."parentAssetId" = "Asset".id AND c.id NOT LIKE 'pa-%');
DELETE FROM "AssetType" WHERE id LIKE 'pa-at-%' AND NOT EXISTS (SELECT 1 FROM "Asset" a WHERE a."assetTypeId" = "AssetType".id)
  AND NOT EXISTS (SELECT 1 FROM "PMTemplate" t WHERE t."assetTypeId" = "AssetType".id);

DELETE FROM "SafetyTrainingCompletion" WHERE id LIKE 'pa-%' OR "assignmentId" LIKE 'pa-%' OR "courseId" LIKE 'pa-crs-%';
DELETE FROM "SafetyTrainingAssignment" WHERE id LIKE 'pa-%' OR "courseId" LIKE 'pa-crs-%';
DELETE FROM "SafetyTrainingCourse" WHERE id LIKE 'pa-crs-%';
-- Training done later by a pack operator goes with the operator.
DELETE FROM "SafetyTrainingCompletion" WHERE "userId" LIKE 'pa-op-%';
DELETE FROM "SafetyTrainingAssignment" WHERE "userId" LIKE 'pa-op-%';
DELETE FROM "OperatorSkill" WHERE id LIKE 'pa-%' OR "operatorId" LIKE 'pa-op-%';
DELETE FROM "Operator" WHERE id LIKE 'pa-op-%'
  AND NOT EXISTS (SELECT 1 FROM "Shift" s WHERE s."operatorId" = "Operator".id)
  AND NOT EXISTS (SELECT 1 FROM "JobInspection" j WHERE j."inspectorId" = "Operator".id);

DELETE FROM "ContractorInvitation" WHERE id LIKE 'pa-%' OR "companyId" LIKE 'pa-cc-%' OR "workerId" LIKE 'pa-cw-%';
DELETE FROM "SafetyVisitorSignIn" WHERE id LIKE 'pa-%' OR "companyId" LIKE 'pa-cc-%' OR "workerId" LIKE 'pa-cw-%';
DELETE FROM "SafetyContractorWorker" WHERE id LIKE 'pa-cw-%' OR "companyId" LIKE 'pa-cc-%';
DELETE FROM "SafetyContractorCompany" WHERE id LIKE 'pa-cc-%';

COMMIT;
