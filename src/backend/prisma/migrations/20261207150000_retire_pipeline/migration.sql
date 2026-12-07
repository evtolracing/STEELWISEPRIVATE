-- D-049: the demo-era pipeline orchestrator (src/pipeline, /api/v1/pipeline) is removed.
-- Its saved runs held packages, carriers, freight rates, tracking numbers and invoices it made up
-- itself, beside the real shipments and invoices. No screen read them.
DROP TABLE IF EXISTS "PipelineRun";

-- sales:ask let a role run a what-if on that pipeline. Nothing stands behind it any more
-- (permission catalog version 5). Take it out of every saved role and every personal grant.
UPDATE "Role" SET "grants" = "grants" - 'sales:ask'
WHERE jsonb_typeof("grants") = 'array' AND "grants" ? 'sales:ask';

DELETE FROM "UserPermissionOverride" WHERE "permission" = 'sales:ask';
