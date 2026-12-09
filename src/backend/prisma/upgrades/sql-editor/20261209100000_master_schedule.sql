-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261209100000_master_schedule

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

-- 20261209100000_master_schedule
DO $m_f223f674$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261209100000_master_schedule' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261209100000_master_schedule (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_f223f674$-- The master schedule (Eli, 2026-12-09: "schedule the jobs for the master schedule ... keep every job at the top of the
-- machine's job list by due date with the ability to manager override job priority").
-- Adds columns only. Nothing is deleted and no existing value changes. The schedule fills the new columns the first
-- time it runs. Running this again changes nothing.

-- A job's pin to the top of its machines' lists, and the schedule's answer for the job.
ALTER TABLE "DispatchJob" ADD COLUMN IF NOT EXISTS "pinnedAt" TIMESTAMP(3);
ALTER TABLE "DispatchJob" ADD COLUMN IF NOT EXISTS "pinReason" TEXT;
ALTER TABLE "DispatchJob" ADD COLUMN IF NOT EXISTS "pinnedById" TEXT;
ALTER TABLE "DispatchJob" ADD COLUMN IF NOT EXISTS "pinUntil" TIMESTAMP(3);
ALTER TABLE "DispatchJob" ADD COLUMN IF NOT EXISTS "plannedFinish" TIMESTAMP(3);
ALTER TABLE "DispatchJob" ADD COLUMN IF NOT EXISTS "scheduleStatus" TEXT;

-- Each step's time estimate, its "start by" time and its place on its machine's list.
ALTER TABLE "DispatchOperation" ADD COLUMN IF NOT EXISTS "estimatedMinutes" INTEGER;
ALTER TABLE "DispatchOperation" ADD COLUMN IF NOT EXISTS "estimateSource" TEXT;
ALTER TABLE "DispatchOperation" ADD COLUMN IF NOT EXISTS "startBy" TIMESTAMP(3);
ALTER TABLE "DispatchOperation" ADD COLUMN IF NOT EXISTS "queueRank" INTEGER;
$body_f223f674$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, 'd273064679b7dc43cfc2559e25f6e2297c5e72e5752268e3188144ab7e1cddc1', now(), '20261209100000_master_schedule', 1);
END $m_f223f674$;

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
