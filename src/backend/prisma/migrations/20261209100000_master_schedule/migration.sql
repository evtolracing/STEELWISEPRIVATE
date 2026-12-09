-- The master schedule (Eli, 2026-12-09: "schedule the jobs for the master schedule ... keep every job at the top of the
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
