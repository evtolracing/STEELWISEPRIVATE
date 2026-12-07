-- SPC alerts and locked limits (owner, 2026-12-07: "do a full fix on all of it so it works great").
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
