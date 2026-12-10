-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261210090000_order_flow_routing

BEGIN;

CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id"                  VARCHAR(36) PRIMARY KEY NOT NULL,
    "checksum"            VARCHAR(64) NOT NULL,
    "finished_at"         TIMESTAMPTZ,
    "migration_name"      VARCHAR(255) NOT NULL,
    "logs"                TEXT,
    "rolled_back_at"      TIMESTAMPTZ,
    "started_at"          TIMESTAMPTZ NOT NULL DEFAULT now(),
    "applied_steps_count" INTEGER NOT NULL DEFAULT 0
);

-- 20261210090000_order_flow_routing
DO $m_5e1c1149$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261210090000_order_flow_routing' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261210090000_order_flow_routing (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_5e1c1149$-- Order flow across locations and standard process templates (owner, 2026-12-10: "if planning includes going to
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
$body_5e1c1149$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '544eebb39fee34444af62a3a06cee060ed5987eafd632dde73d62379921f38c1', now(), '20261210090000_order_flow_routing', 1);
END $m_5e1c1149$;

-- Row Level Security on every table (blocks Supabase's public API keys).
DO $rls$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $rls$;

-- Let the app in on every table; keep Supabase's anon/authenticated out.
DO $app$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('DROP POLICY IF EXISTS steelwise_app ON public.%I', t.tablename);
    EXECUTE format(
      'CREATE POLICY steelwise_app ON public.%I FOR ALL TO PUBLIC '
      'USING (current_user NOT IN (''anon'', ''authenticated'')) '
      'WITH CHECK (current_user NOT IN (''anon'', ''authenticated''))',
      t.tablename);
  END LOOP;
END $app$;

COMMIT;
