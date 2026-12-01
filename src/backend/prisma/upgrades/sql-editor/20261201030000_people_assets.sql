-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261201030000_people_assets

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

-- 20261201030000_people_assets
DO $m_afa970ef$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261201030000_people_assets' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261201030000_people_assets (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_afa970ef$-- People and assets (training, contractor portal, preventive maintenance and spare parts), 2026-12-01.
-- Adds one table and a few columns; removes and rewrites nothing. It can be run more than once.
--
--   ContractorInvitation       a visit announced before the person arrives (pre-registration). The kiosk
--                              finds it by its number or the person's name and checks them in from it.
--   SafetyVisitorSignIn        now says what kind of visitor it was, which contractor company and worker
--                              it was (when it was one), which invitation it came from, and who signed the
--                              person in and out.
--   SparePart."maxQuantity"    the most a storeroom should hold of a part (the minimum is "reorderPoint").

CREATE TABLE IF NOT EXISTS "ContractorInvitation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "inviteNumber" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "companyId" TEXT,
    "workerId" TEXT,
    "visitorType" TEXT NOT NULL DEFAULT 'CONTRACTOR',
    "visitorName" TEXT NOT NULL,
    "visitorCompany" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "hostUserId" TEXT,
    "hostName" TEXT,
    "purpose" TEXT,
    "expectedArrival" TIMESTAMP(3) NOT NULL,
    "expectedDeparture" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "signInId" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContractorInvitation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ContractorInvitation_visitorType_check" CHECK ("visitorType" IN ('CONTRACTOR', 'VISITOR', 'VENDOR', 'DRIVER')),
    CONSTRAINT "ContractorInvitation_status_check" CHECK ("status" IN ('PENDING', 'CHECKED_IN', 'COMPLETED', 'CANCELLED')),
    CONSTRAINT "ContractorInvitation_name_check" CHECK (length(btrim("visitorName")) > 0),
    CONSTRAINT "ContractorInvitation_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ContractorInvitation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "SafetyContractorCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ContractorInvitation_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "SafetyContractorWorker"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ContractorInvitation_inviteNumber_key" ON "ContractorInvitation" ("inviteNumber");
CREATE INDEX IF NOT EXISTS "ContractorInvitation_locationId_expectedArrival_idx" ON "ContractorInvitation" ("locationId", "expectedArrival");
CREATE INDEX IF NOT EXISTS "ContractorInvitation_status_idx" ON "ContractorInvitation" ("status");

ALTER TABLE "SafetyVisitorSignIn" ADD COLUMN IF NOT EXISTS "visitorType" TEXT NOT NULL DEFAULT 'VISITOR';
ALTER TABLE "SafetyVisitorSignIn" ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "SafetyVisitorSignIn" ADD COLUMN IF NOT EXISTS "workerId" TEXT;
ALTER TABLE "SafetyVisitorSignIn" ADD COLUMN IF NOT EXISTS "invitationId" TEXT;
ALTER TABLE "SafetyVisitorSignIn" ADD COLUMN IF NOT EXISTS "email" TEXT;
ALTER TABLE "SafetyVisitorSignIn" ADD COLUMN IF NOT EXISTS "phone" TEXT;
ALTER TABLE "SafetyVisitorSignIn" ADD COLUMN IF NOT EXISTS "signedInById" TEXT;
ALTER TABLE "SafetyVisitorSignIn" ADD COLUMN IF NOT EXISTS "signedOutById" TEXT;
CREATE INDEX IF NOT EXISTS "SafetyVisitorSignIn_workerId_idx" ON "SafetyVisitorSignIn" ("workerId");
CREATE INDEX IF NOT EXISTS "SafetyVisitorSignIn_companyId_idx" ON "SafetyVisitorSignIn" ("companyId");

ALTER TABLE "SparePart" ADD COLUMN IF NOT EXISTS "maxQuantity" INTEGER;

DO $people_assets_checks$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SafetyVisitorSignIn_visitorType_check') THEN
    ALTER TABLE "SafetyVisitorSignIn" ADD CONSTRAINT "SafetyVisitorSignIn_visitorType_check" CHECK ("visitorType" IN ('CONTRACTOR', 'VISITOR', 'VENDOR', 'DRIVER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SafetyVisitorSignIn_companyId_fkey') THEN
    ALTER TABLE "SafetyVisitorSignIn" ADD CONSTRAINT "SafetyVisitorSignIn_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "SafetyContractorCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SafetyVisitorSignIn_workerId_fkey') THEN
    ALTER TABLE "SafetyVisitorSignIn" ADD CONSTRAINT "SafetyVisitorSignIn_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "SafetyContractorWorker"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SparePart_maxQuantity_check') THEN
    ALTER TABLE "SparePart" ADD CONSTRAINT "SparePart_maxQuantity_check" CHECK ("maxQuantity" IS NULL OR "maxQuantity" >= 0);
  END IF;
  -- The application's own role (update 17) reads and writes rows of the new table like any other.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'steelwise_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "ContractorInvitation" TO steelwise_runtime;
  END IF;
END
$people_assets_checks$;
$body_afa970ef$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, 'ea0f2a3e9e487987aa4b18ae8c13df97043fcd49567fe366febb46050f6fcfba', now(), '20261201030000_people_assets', 1);
END $m_afa970ef$;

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
