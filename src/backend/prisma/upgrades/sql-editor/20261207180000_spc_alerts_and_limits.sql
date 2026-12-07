-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261207180000_spc_alerts_and_limits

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

-- 20261207180000_spc_alerts_and_limits
DO $m_00473be8$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261207180000_spc_alerts_and_limits' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261207180000_spc_alerts_and_limits (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_00473be8$-- SPC alerts and locked limits (owner, 2026-12-07: "do a full fix on all of it so it works great").
-- Two new tables, nothing existing is changed:
--   SpcControlLimit  control limits a quality manager locks for one chart once the process is stable;
--                    later charts are judged against them instead of limits worked out again on every view.
--   SpcViolation     each rule a machine's chart breaks, kept so it raises an alert, can be acknowledged,
--                    and can be answered by an NCR or a maintenance work order (MaintenanceOrder.spcViolationId,
--                    already there, is now filled in).
-- Both follow their characteristic and inspection when those are removed. Safe to run again.

CREATE TABLE IF NOT EXISTS "SpcControlLimit" (
    "id" TEXT NOT NULL,
    "characteristicId" TEXT NOT NULL,
    "workCenterKey" TEXT NOT NULL DEFAULT '',
    "workCenterId" TEXT,
    "chartType" TEXT NOT NULL,
    "n" INTEGER NOT NULL,
    "centerLine" DECIMAL(18,6) NOT NULL,
    "lcl" DECIMAL(18,6) NOT NULL,
    "ucl" DECIMAL(18,6) NOT NULL,
    "rangeCenter" DECIMAL(18,6) NOT NULL,
    "rangeLcl" DECIMAL(18,6) NOT NULL,
    "rangeUcl" DECIMAL(18,6) NOT NULL,
    "baselineCount" INTEGER NOT NULL,
    "baselineFrom" TIMESTAMP(3),
    "baselineTo" TIMESTAMP(3),
    "reason" TEXT,
    "lockedById" TEXT,
    "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SpcControlLimit_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SpcViolation" (
    "id" TEXT NOT NULL,
    "characteristicId" TEXT NOT NULL,
    "workCenterId" TEXT,
    "workCenterKey" TEXT NOT NULL DEFAULT '',
    "inspectionRecordId" TEXT NOT NULL,
    "chart" TEXT NOT NULL,
    "rule" INTEGER NOT NULL,
    "value" DECIMAL(18,6) NOT NULL,
    "centerLine" DECIMAL(18,6),
    "lcl" DECIMAL(18,6),
    "ucl" DECIMAL(18,6),
    "limitsLocked" BOOLEAN NOT NULL DEFAULT false,
    "pointAt" TIMESTAMP(3) NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "detectedBy" TEXT NOT NULL DEFAULT 'RECORD',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "demo" BOOLEAN NOT NULL DEFAULT false,
    "acknowledgedById" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "note" TEXT,
    "ncrId" TEXT,
    "maintenanceOrderId" TEXT,

    CONSTRAINT "SpcViolation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SpcControlLimit_characteristicId_workCenterKey_key" ON "SpcControlLimit"("characteristicId", "workCenterKey");
CREATE UNIQUE INDEX IF NOT EXISTS "SpcViolation_inspectionRecordId_characteristicId_chart_rule_key" ON "SpcViolation"("inspectionRecordId", "characteristicId", "chart", "rule");
CREATE INDEX IF NOT EXISTS "SpcViolation_status_detectedAt_idx" ON "SpcViolation"("status", "detectedAt");
CREATE INDEX IF NOT EXISTS "SpcViolation_characteristicId_workCenterKey_idx" ON "SpcViolation"("characteristicId", "workCenterKey");
CREATE INDEX IF NOT EXISTS "SpcViolation_ncrId_idx" ON "SpcViolation"("ncrId");
CREATE INDEX IF NOT EXISTS "SpcViolation_maintenanceOrderId_idx" ON "SpcViolation"("maintenanceOrderId");

DO $spc$ BEGIN
  ALTER TABLE "SpcControlLimit" ADD CONSTRAINT "SpcControlLimit_characteristicId_fkey" FOREIGN KEY ("characteristicId") REFERENCES "InspectionCharacteristic"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $spc$;

DO $spc$ BEGIN
  ALTER TABLE "SpcViolation" ADD CONSTRAINT "SpcViolation_inspectionRecordId_fkey" FOREIGN KEY ("inspectionRecordId") REFERENCES "InspectionRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $spc$;

DO $spc$ BEGIN
  ALTER TABLE "SpcViolation" ADD CONSTRAINT "SpcViolation_characteristicId_fkey" FOREIGN KEY ("characteristicId") REFERENCES "InspectionCharacteristic"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $spc$;

-- The application's own database role (update 17) reads and writes these tables like any other.
DO $spc$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'steelwise_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "SpcControlLimit", "SpcViolation" TO steelwise_runtime;
  END IF;
END $spc$;
$body_00473be8$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '0e78c4adc1a2ce956c0578e4219126f7cf2dbd0566897c420166b603f93c1545', now(), '20261207180000_spc_alerts_and_limits', 1);
END $m_00473be8$;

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
