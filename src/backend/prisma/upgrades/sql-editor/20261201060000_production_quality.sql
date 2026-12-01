-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261201060000_production_quality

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

-- 20261201060000_production_quality
DO $m_a7f809fd$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261201060000_production_quality' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261201060000_production_quality (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_a7f809fd$-- Production quality (owner, 2026-11-30: "build full versions now").
-- Inspection plans with their characteristics, in-process inspection records with every reading (the SPC
-- charts are worked out from these), and nonconformance reports (NCR) with disposition, material review
-- board sign-off and cost of poor quality. An NCR holds its material through the existing QCHold table
-- (QCHold.ncrId, already there). Nothing existing is changed. Safe to run again.

CREATE TABLE IF NOT EXISTS "InspectionPlan" (
    "id" TEXT NOT NULL,
    "planNumber" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "operationType" TEXT NOT NULL,
    "description" TEXT,
    "productId" TEXT,
    "gradeId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InspectionPlan_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "InspectionCharacteristic" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'in',
    "basis" TEXT NOT NULL DEFAULT 'VALUE',
    "nominal" DECIMAL(18,6),
    "lsl" DECIMAL(18,6),
    "usl" DECIMAL(18,6),
    "sampleSize" INTEGER NOT NULL DEFAULT 1,
    "frequency" TEXT NOT NULL DEFAULT 'FIRST_PIECE',
    "frequencyN" INTEGER,
    "gauge" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InspectionCharacteristic_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "InspectionRecord" (
    "id" TEXT NOT NULL,
    "recordNumber" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "planRevision" INTEGER NOT NULL DEFAULT 1,
    "stage" TEXT NOT NULL DEFAULT 'IN_PROCESS',
    "jobId" TEXT,
    "workCenterId" TEXT,
    "locationId" TEXT,
    "coilId" TEXT,
    "heatId" TEXT,
    "pieceNumber" INTEGER,
    "result" TEXT NOT NULL,
    "inspectedById" TEXT,
    "inspectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "ncrId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InspectionRecord_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "InspectionMeasurement" (
    "id" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "characteristicId" TEXT NOT NULL,
    "sampleNo" INTEGER NOT NULL,
    "reading" DECIMAL(18,6) NOT NULL,
    "target" DECIMAL(18,6),
    "value" DECIMAL(18,6) NOT NULL,
    "inSpec" BOOLEAN NOT NULL,

    CONSTRAINT "InspectionMeasurement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "Nonconformance" (
    "id" TEXT NOT NULL,
    "ncrNumber" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "severity" TEXT NOT NULL DEFAULT 'MINOR',
    "defectCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "jobId" TEXT,
    "coilId" TEXT,
    "heatId" TEXT,
    "orderId" TEXT,
    "customerId" TEXT,
    "workCenterId" TEXT,
    "locationId" TEXT,
    "inspectionRecordId" TEXT,
    "qtyAffected" DECIMAL(18,3),
    "unit" TEXT NOT NULL DEFAULT 'EA',
    "disposition" TEXT,
    "dispositionNotes" TEXT,
    "proposedById" TEXT,
    "proposedAt" TIMESTAMP(3),
    "mrbById" TEXT,
    "mrbAt" TIMESTAMP(3),
    "mrbNotes" TEXT,
    "costScrap" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "costRework" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "costSorting" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "costOther" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "costTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "rootCause" TEXT,
    "correctiveAction" TEXT,
    "carReference" TEXT,
    "qcHoldId" TEXT,
    "raisedById" TEXT,
    "raisedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "closeNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Nonconformance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "InspectionPlan_planNumber_key" ON "InspectionPlan"("planNumber");

CREATE INDEX IF NOT EXISTS "InspectionPlan_operationType_status_idx" ON "InspectionPlan"("operationType", "status");

CREATE INDEX IF NOT EXISTS "InspectionCharacteristic_planId_idx" ON "InspectionCharacteristic"("planId");

CREATE UNIQUE INDEX IF NOT EXISTS "InspectionRecord_recordNumber_key" ON "InspectionRecord"("recordNumber");

CREATE INDEX IF NOT EXISTS "InspectionRecord_planId_idx" ON "InspectionRecord"("planId");

CREATE INDEX IF NOT EXISTS "InspectionRecord_jobId_idx" ON "InspectionRecord"("jobId");

CREATE INDEX IF NOT EXISTS "InspectionRecord_workCenterId_inspectedAt_idx" ON "InspectionRecord"("workCenterId", "inspectedAt");

CREATE INDEX IF NOT EXISTS "InspectionRecord_locationId_idx" ON "InspectionRecord"("locationId");

CREATE INDEX IF NOT EXISTS "InspectionRecord_coilId_idx" ON "InspectionRecord"("coilId");

CREATE INDEX IF NOT EXISTS "InspectionRecord_heatId_idx" ON "InspectionRecord"("heatId");

CREATE INDEX IF NOT EXISTS "InspectionRecord_inspectedAt_idx" ON "InspectionRecord"("inspectedAt");

CREATE INDEX IF NOT EXISTS "InspectionMeasurement_recordId_idx" ON "InspectionMeasurement"("recordId");

CREATE INDEX IF NOT EXISTS "InspectionMeasurement_characteristicId_idx" ON "InspectionMeasurement"("characteristicId");

CREATE UNIQUE INDEX IF NOT EXISTS "Nonconformance_ncrNumber_key" ON "Nonconformance"("ncrNumber");

CREATE INDEX IF NOT EXISTS "Nonconformance_status_idx" ON "Nonconformance"("status");

CREATE INDEX IF NOT EXISTS "Nonconformance_locationId_idx" ON "Nonconformance"("locationId");

CREATE INDEX IF NOT EXISTS "Nonconformance_jobId_idx" ON "Nonconformance"("jobId");

CREATE INDEX IF NOT EXISTS "Nonconformance_coilId_idx" ON "Nonconformance"("coilId");

CREATE INDEX IF NOT EXISTS "Nonconformance_heatId_idx" ON "Nonconformance"("heatId");

CREATE INDEX IF NOT EXISTS "Nonconformance_orderId_idx" ON "Nonconformance"("orderId");

CREATE INDEX IF NOT EXISTS "Nonconformance_customerId_idx" ON "Nonconformance"("customerId");

CREATE INDEX IF NOT EXISTS "Nonconformance_workCenterId_idx" ON "Nonconformance"("workCenterId");

CREATE INDEX IF NOT EXISTS "Nonconformance_raisedAt_idx" ON "Nonconformance"("raisedAt");

DO $pq$ BEGIN
  ALTER TABLE "InspectionCharacteristic" ADD CONSTRAINT "InspectionCharacteristic_planId_fkey" FOREIGN KEY ("planId") REFERENCES "InspectionPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $pq$;

DO $pq$ BEGIN
  ALTER TABLE "InspectionRecord" ADD CONSTRAINT "InspectionRecord_planId_fkey" FOREIGN KEY ("planId") REFERENCES "InspectionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $pq$;

DO $pq$ BEGIN
  ALTER TABLE "InspectionMeasurement" ADD CONSTRAINT "InspectionMeasurement_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "InspectionRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $pq$;

DO $pq$ BEGIN
  ALTER TABLE "InspectionMeasurement" ADD CONSTRAINT "InspectionMeasurement_characteristicId_fkey" FOREIGN KEY ("characteristicId") REFERENCES "InspectionCharacteristic"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $pq$;

-- The application's own database role (update 17) reads and writes these tables like any other.
DO $pq$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'steelwise_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "InspectionPlan", "InspectionCharacteristic", "InspectionRecord", "InspectionMeasurement", "Nonconformance" TO steelwise_runtime;
  END IF;
END $pq$;
$body_a7f809fd$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '51860b7e2795375ab9b1862e3669be9c4d43f4673e82cec55660ef7591bf18f4', now(), '20261201060000_production_quality', 1);
END $m_a7f809fd$;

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
