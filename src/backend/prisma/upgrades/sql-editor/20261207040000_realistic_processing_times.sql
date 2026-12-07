-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261207040000_realistic_processing_times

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

-- 20261207040000_realistic_processing_times
DO $m_538ff8af$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261207040000_realistic_processing_times' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261207040000_realistic_processing_times (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_538ff8af$-- Realistic processing time standards (2026-12-07, Eli: "the manufacturing times are very high").
-- The recipes and per-process minutes came from demo data and were several times typical
-- steel service center figures (6 min per press brake bend, 4 min per drilled hole,
-- 20 min per square foot ground, 30 min per plasma cut, 60 min per surface grind).
-- Each row is changed ONLY while it still holds the old demo figures, so a recipe or
-- process the shop has already edited is left alone. Running this twice changes nothing
-- the second time. The time factors (material, thickness, tolerance) are not stored here:
-- they default in code and are saved from Admin > Processing Recipes > Time factors.

UPDATE "ProcessingRecipe"
   SET "setupMinutes" = 5, "runMinutesPerUnit" = 2.5, "minRunMinutes" = 2,
       "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
 WHERE "code" = 'SAW-STD' AND "setupMinutes" = 8 AND "runMinutesPerUnit" = 5 AND "minRunMinutes" = 3;

UPDATE "ProcessingRecipe"
   SET "setupMinutes" = 5, "runMinutesPerUnit" = 0.5, "minRunMinutes" = 1,
       "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
 WHERE "code" = 'SHEAR-STD' AND "setupMinutes" = 5 AND "runMinutesPerUnit" = 3 AND "minRunMinutes" = 2;

UPDATE "ProcessingRecipe"
   SET "setupMinutes" = 10, "runMinutesPerUnit" = 0.25, "minRunMinutes" = 2,
       "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
 WHERE "code" = 'PLASMA-STD' AND "setupMinutes" = 15 AND "runMinutesPerUnit" = 8 AND "minRunMinutes" = 5;

UPDATE "ProcessingRecipe"
   SET "setupMinutes" = 15, "runMinutesPerUnit" = 0.75, "minRunMinutes" = 2,
       "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
 WHERE "code" = 'BRAKE-STD' AND "setupMinutes" = 12 AND "runMinutesPerUnit" = 6 AND "minRunMinutes" = 4;

UPDATE "ProcessingRecipe"
   SET "setupMinutes" = 20, "runMinutesPerUnit" = 10, "minRunMinutes" = 10,
       "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
 WHERE "code" = 'ROLL-STD' AND "setupMinutes" = 20 AND "runMinutesPerUnit" = 15 AND "minRunMinutes" = 10;

UPDATE "ProcessingRecipe"
   SET "setupMinutes" = 10, "runMinutesPerUnit" = 0.75, "minRunMinutes" = 2,
       "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
 WHERE "code" = 'DRILL-STD' AND "setupMinutes" = 10 AND "runMinutesPerUnit" = 4 AND "minRunMinutes" = 2;

UPDATE "ProcessingRecipe"
   SET "setupMinutes" = 15, "runMinutesPerUnit" = 6, "minRunMinutes" = 10,
       "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
 WHERE "code" = 'GRIND-STD' AND "setupMinutes" = 15 AND "runMinutesPerUnit" = 20 AND "minRunMinutes" = 10;

UPDATE "ProcessingRecipe"
   SET "setupMinutes" = 3, "runMinutesPerUnit" = 1, "minRunMinutes" = 2,
       "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
 WHERE "code" = 'DEBURR-STD' AND "setupMinutes" = 3 AND "runMinutesPerUnit" = 5 AND "minRunMinutes" = 3;

UPDATE "ProcessingRecipe"
   SET "setupMinutes" = 5, "runMinutesPerUnit" = 1.5, "minRunMinutes" = 2,
       "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
 WHERE "code" = 'PLAS-SAW-STD' AND "setupMinutes" = 5 AND "runMinutesPerUnit" = 4 AND "minRunMinutes" = 2;

UPDATE "ProcessingRecipe"
   SET "setupMinutes" = 12, "runMinutesPerUnit" = 5, "minRunMinutes" = 5,
       "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
 WHERE "code" = 'PLAS-CNC-STD' AND "setupMinutes" = 12 AND "runMinutesPerUnit" = 10 AND "minRunMinutes" = 5;

UPDATE "ProcessingRecipe"
   SET "setupMinutes" = 2, "runMinutesPerUnit" = 0.5, "minRunMinutes" = 2,
       "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
 WHERE "code" = 'VIS-INSPECT' AND "setupMinutes" = 2 AND "runMinutesPerUnit" = 5 AND "minRunMinutes" = 5;

UPDATE "ProcessingOperation" SET "estimatedMinutes" = 3, "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'SAW-CUT' AND "estimatedMinutes" = 15;

UPDATE "ProcessingOperation" SET "estimatedMinutes" = 1, "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'SHEAR' AND "estimatedMinutes" = 10;

UPDATE "ProcessingOperation" SET "estimatedMinutes" = 2, "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'PLASMA' AND "estimatedMinutes" = 30;

UPDATE "ProcessingOperation" SET "estimatedMinutes" = 1, "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'BRAKE-BEND' AND "estimatedMinutes" = 20;

UPDATE "ProcessingOperation" SET "estimatedMinutes" = 10, "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'ROLL' AND "estimatedMinutes" = 45;

UPDATE "ProcessingOperation" SET "estimatedMinutes" = 1, "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'DRILL' AND "estimatedMinutes" = 5;

UPDATE "ProcessingOperation" SET "estimatedMinutes" = 6, "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'GRIND' AND "estimatedMinutes" = 60;

UPDATE "ProcessingOperation" SET "estimatedMinutes" = 2, "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'PLAS-SAW' AND "estimatedMinutes" = 10;

UPDATE "ProcessingOperation" SET "estimatedMinutes" = 5, "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'PLAS-ROUTE' AND "estimatedMinutes" = 40;

UPDATE "ProcessingOperation" SET "estimatedMinutes" = 1, "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'DEBURR' AND "estimatedMinutes" = 15;
$body_538ff8af$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '71c15321348cb76c365c56bda7bbe97bb01437df5ffd1da4882def079b0452ce', now(), '20261207040000_realistic_processing_times', 1);
END $m_538ff8af$;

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
