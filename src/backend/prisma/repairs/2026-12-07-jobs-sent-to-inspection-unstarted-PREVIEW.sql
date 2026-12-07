-- PREVIEW ONLY. Changes nothing. Run this first in the Supabase SQL Editor.
--
-- Lists the jobs that were sent to Waiting QC by hand before they were ever started (the expedite bug of
-- 2026-12-07), what each will be put back to, and the planned jobs whose Shop Floor priority is behind the job's.
-- Then run 2026-12-07-jobs-sent-to-inspection-unstarted-REPAIR.sql to fix exactly these rows.
--
--   kind = 'put back'        : the job goes back to back_to; its priority (the expedite) is kept.
--   kind = 'look at it'      : the job has an inspection started after the move; it is left alone for you to decide.
--   kind = 'priority synced' : the job's plan gets the job's priority, so the Shop Floor queues it as it should.
WITH last_move AS (
  SELECT DISTINCT ON (a."resourceId")
         a."resourceId" AS job_id, a.details->>'from' AS came_from, a.details->>'to' AS went_to,
         COALESCE(a.details->>'via', '') AS via, a."timestamp" AS moved_at
  FROM "AuditLog" a
  WHERE a."resourceType" = 'Job' AND a."eventType" = 'JOB_STATUS_CHANGED'
  ORDER BY a."resourceId", a."timestamp" DESC
),
skipped AS (
  SELECT j.id, j."jobNumber" AS job_number, m.came_from, m.moved_at,
         EXISTS (SELECT 1 FROM "JobInspection" i WHERE i."jobId" = j.id AND i."createdAt" >= m.moved_at) AS inspected_since,
         (SELECT count(*) FROM "DispatchOperation" o JOIN "DispatchJob" d ON d.id = o."dispatchJobId" WHERE d."jobId" = j.id) AS steps,
         (SELECT count(*) FROM "DispatchOperation" o JOIN "DispatchJob" d ON d.id = o."dispatchJobId" WHERE d."jobId" = j.id AND o.status <> 'COMPLETE') AS open_steps
  FROM "Job" j
  JOIN last_move m ON m.job_id = j.id
  WHERE j.status = 'WAITING_QC' AND m.went_to = 'WAITING_QC'
    AND m.came_from IN ('ORDERED', 'SCHEDULED')
    AND m.via NOT IN ('operation', 'work-order', 'inspection', 'repair')
),
targets AS (
  SELECT s.*, CASE WHEN s.came_from = 'SCHEDULED' AND s.steps > 0 THEN 'SCHEDULED' ELSE 'ORDERED' END AS back_to
  FROM skipped s
  -- A planned job whose steps are all finished was ready for inspection: it is not one of these.
  WHERE NOT (s.came_from = 'SCHEDULED' AND s.steps > 0 AND s.open_steps = 0)
),
plan_priority AS (
  SELECT j."jobNumber" AS job_number, d.priority AS plan_priority,
         CASE j.priority WHEN 5 THEN 'HOT' WHEN 4 THEN 'RUSH' ELSE 'NORMAL' END AS job_priority
  FROM "DispatchJob" d JOIN "Job" j ON j.id = d."jobId"
  WHERE j.status IN ('ORDERED', 'SCHEDULED', 'IN_PROCESS', 'WAITING_QC', 'PACKAGING', 'ON_HOLD')
    AND d.priority IN ('NORMAL', 'RUSH', 'HOT')
    AND d.priority <> CASE j.priority WHEN 5 THEN 'HOT' WHEN 4 THEN 'RUSH' ELSE 'NORMAL' END
)
SELECT CASE WHEN inspected_since THEN 'look at it' ELSE 'put back' END AS kind, job_number,
       'WAITING_QC' AS now_is, back_to, to_char(moved_at, 'YYYY-MM-DD HH24:MI') AS moved_at_utc
FROM targets
UNION ALL
SELECT 'priority synced', job_number, plan_priority, job_priority, NULL FROM plan_priority
ORDER BY 1, 2;
