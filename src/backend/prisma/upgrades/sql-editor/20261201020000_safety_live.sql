-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261201020000_safety_live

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

-- 20261201020000_safety_live
DO $m_2fbcec84$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261201020000_safety_live' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261201020000_safety_live (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_2fbcec84$-- Safety module goes live (2026-12-01).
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
$body_2fbcec84$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '8dceef5e3b1fb7ba32e32b20a08ca699f6250f53b2a73c6a87fed84ff8bfd43c', now(), '20261201020000_safety_live', 1);
END $m_2fbcec84$;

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
