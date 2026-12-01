-- STEELWISE: undoes machines-cnc.sql. Run only before the core business data pack is loaded, or after it is removed:
-- its jobs point at these machines. Safe to run twice.
BEGIN;
UPDATE "WorkCenter" SET "type" = 'ROUTER', "updatedAt" = now()
WHERE "code" = 'L2-CNC-01' AND "type" = 'CNC' AND EXISTS (SELECT 1 FROM "WorkCenterType" WHERE "id" = 'ROUTER' AND "label" ILIKE '%CNC%');
DELETE FROM "WorkCenter" w WHERE w."code" = 'CT-CNC-01' AND NOT EXISTS (SELECT 1 FROM "Job" j WHERE j."workCenterId" = w.id);
DELETE FROM "WorkCenterType" t WHERE t."id" = 'CNC' AND NOT EXISTS (SELECT 1 FROM "WorkCenter" w WHERE w."type" = 'CNC');
COMMIT;
