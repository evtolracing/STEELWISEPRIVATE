-- Order flow across locations and standard process templates (owner, 2026-12-10: "if planning includes going to
-- another location then the job needs to move accordingly in transfers and throughout the system and shipped";
-- "if the order has standard process from a template sales needs to be able to select that process template and
-- the jobs skip planning and go straight to the machines through the scheduler").
-- New columns only; nothing existing is changed or removed:
--   DispatchOperation.locationId         the location a step is done at (null = wherever the job is)
--   DispatchJob.templateId               the template the plan was made from (null = planned by a planner)
--   DispatchJob.shipFromLocationId       where the finished job ships from, when not where its last step is
--   StockTransfer.jobId                  a job transfer: the job moves to its next step's location
--   OrderLine.processTemplateId          the standard process template sales picked for the line
--   ProcessingOperation.workCenterTypeId the kind of work the scheduler puts a process on
-- Safe to run again.

ALTER TABLE "DispatchOperation" ADD COLUMN IF NOT EXISTS "locationId" TEXT;
ALTER TABLE "DispatchJob" ADD COLUMN IF NOT EXISTS "templateId" TEXT;
ALTER TABLE "DispatchJob" ADD COLUMN IF NOT EXISTS "shipFromLocationId" TEXT;
ALTER TABLE "StockTransfer" ADD COLUMN IF NOT EXISTS "jobId" TEXT;
ALTER TABLE "OrderLine" ADD COLUMN IF NOT EXISTS "processTemplateId" TEXT;
ALTER TABLE "ProcessingOperation" ADD COLUMN IF NOT EXISTS "workCenterTypeId" TEXT;

CREATE INDEX IF NOT EXISTS "DispatchOperation_locationId_idx" ON "DispatchOperation"("locationId");
CREATE INDEX IF NOT EXISTS "StockTransfer_jobId_idx" ON "StockTransfer"("jobId");
CREATE INDEX IF NOT EXISTS "DispatchJob_shipFromLocationId_idx" ON "DispatchJob"("shipFromLocationId");
CREATE INDEX IF NOT EXISTS "OrderLine_processTemplateId_idx" ON "OrderLine"("processTemplateId");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DispatchOperation_locationId_fkey') THEN
    ALTER TABLE "DispatchOperation" ADD CONSTRAINT "DispatchOperation_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DispatchJob_shipFromLocationId_fkey') THEN
    ALTER TABLE "DispatchJob" ADD CONSTRAINT "DispatchJob_shipFromLocationId_fkey" FOREIGN KEY ("shipFromLocationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StockTransfer_jobId_fkey') THEN
    ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OrderLine_processTemplateId_fkey') THEN
    ALTER TABLE "OrderLine" ADD CONSTRAINT "OrderLine_processTemplateId_fkey" FOREIGN KEY ("processTemplateId") REFERENCES "ProcessingTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- A job's transfer waits at the sending dock (READY) until that location ships it. Only a job transfer can be READY.
ALTER TABLE "StockTransfer" DROP CONSTRAINT IF EXISTS "StockTransfer_status_known";
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_status_known" CHECK ("status" IN ('READY', 'SHIPPED', 'RECEIVED', 'CANCELLED') AND ("status" <> 'READY' OR "jobId" IS NOT NULL));
