-- REPAIR. Run the PREVIEW file first and check its list. Safe to run twice: a second run changes nothing.
--
-- 1. Jobs sent to Waiting QC by hand before they were ever started (the expedite bug of 2026-12-07) go back to where
--    they were: Planned (SCHEDULED) when they have steps, otherwise Ordered. Their raised priority is kept. Each move is
--    written to the job's history. A job with an inspection started after the move is left alone (PREVIEW: 'look at it').
-- 2. Every open, planned job's plan gets the job's priority, so the Shop Floor queues expedited work first.
-- After this, start the put-back jobs (Order Board or job screen) and their steps go on the Shop Floor.
--
-- One statement, so it all applies or none of it does. The rows returned are what changed.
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
  SELECT s.id, s.job_number, CASE WHEN s.came_from = 'SCHEDULED' AND s.steps > 0 THEN 'SCHEDULED' ELSE 'ORDERED' END AS back_to
  FROM skipped s
  WHERE NOT s.inspected_since
    AND NOT (s.came_from = 'SCHEDULED' AND s.steps > 0 AND s.open_steps = 0)
),
moved AS (
  UPDATE "Job" j SET status = t.back_to::"JobStatus", "updatedAt" = now()
  FROM targets t
  WHERE j.id = t.id AND j.status = 'WAITING_QC'
  RETURNING j.id, j."jobNumber" AS job_number, t.back_to
),
logged AS (
  INSERT INTO "AuditLog" (id, category, "eventType", severity, action, "resourceType", "resourceId", details, "timestamp")
  SELECT gen_random_uuid()::text, 'WORKFLOW', 'JOB_STATUS_CHANGED', 'INFO', 'UPDATE', 'Job', m.id,
         jsonb_build_object('jobNumber', m.job_number, 'from', 'WAITING_QC', 'to', m.back_to,
                            'note', 'Put back: it was sent to inspection before it was started (expedite fix, 2026-12-07). Start it to put its steps on the Shop Floor.',
                            'via', 'repair'),
         now()
  FROM moved m
  RETURNING "resourceId"
),
synced AS (
  UPDATE "DispatchJob" d
  SET priority = CASE j.priority WHEN 5 THEN 'HOT' WHEN 4 THEN 'RUSH' ELSE 'NORMAL' END, "updatedAt" = now()
  FROM "Job" j
  WHERE j.id = d."jobId"
    AND j.status IN ('ORDERED', 'SCHEDULED', 'IN_PROCESS', 'WAITING_QC', 'PACKAGING', 'ON_HOLD')
    AND d.priority IN ('NORMAL', 'RUSH', 'HOT')
    AND d.priority <> CASE j.priority WHEN 5 THEN 'HOT' WHEN 4 THEN 'RUSH' ELSE 'NORMAL' END
  RETURNING d."jobNumber" AS job_number, d.priority
)
SELECT 'put back' AS changed, job_number, back_to AS now_is FROM moved
UNION ALL
SELECT 'priority synced', job_number, priority FROM synced
UNION ALL
SELECT 'history rows written', count(*)::text, NULL FROM logged
ORDER BY 1, 2;
