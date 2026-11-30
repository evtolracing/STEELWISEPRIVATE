-- Safety module goes live (2026-12-01).
-- 1. A corrective action belongs to a branch, so each branch sees its own actions.
-- 2. Hours worked per branch and month, for the TRIR and DART rates on the safety dashboard.
-- Safe to run again: every step checks first.

ALTER TABLE "SafetyCorrectiveAction" ADD COLUMN IF NOT EXISTS "locationId" TEXT;
CREATE INDEX IF NOT EXISTS "SafetyCorrectiveAction_locationId_idx" ON "SafetyCorrectiveAction"("locationId");

-- Actions already on file take the branch of the incident, inspection or observation they came from.
UPDATE "SafetyCorrectiveAction" c SET "locationId" = COALESCE(
  (SELECT i."locationId" FROM "SafetyIncident" i WHERE i."id" = c."incidentId"),
  (SELECT n."locationId" FROM "SafetyInspection" n WHERE n."id" = c."inspectionId"),
  (SELECT o."locationId" FROM "SafetyObservation" o WHERE o."id" = c."observationId"))
WHERE c."locationId" IS NULL;

CREATE TABLE IF NOT EXISTS "SafetyWorkHours" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "hoursWorked" DECIMAL(12,1) NOT NULL,
    "headcount" INTEGER,
    "source" TEXT,
    "enteredById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SafetyWorkHours_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SafetyWorkHours_locationId_periodStart_key" ON "SafetyWorkHours"("locationId", "periodStart");
CREATE INDEX IF NOT EXISTS "SafetyWorkHours_tenantId_periodStart_idx" ON "SafetyWorkHours"("tenantId", "periodStart");
