-- REPAIR. Run the PREVIEW file first and read its list. Safe to run twice: the second run finds nothing to change.
--
-- Stock items recorded with the form COIL although they have a cut length become SHEET (under 3/16" thick) or
-- PLATE (3/16" and over). Weights, balances, costs, heats and history are not touched: only the form changes,
-- and each change is written to the history (AuditLog, eventType STOCK_FORM_CORRECTED).
WITH targets AS (
  SELECT c.id, c."coilNumber" AS item_number,
         CASE WHEN COALESCE(c."thicknessIn", 0) >= 0.1875 THEN 'PLATE' ELSE 'SHEET' END AS becomes
  FROM "Coil" c
  WHERE c."form" = 'COIL' AND c."lengthIn" IS NOT NULL AND c."lengthIn" > 0
),
changed AS (
  UPDATE "Coil" c SET "form" = t.becomes::"ProductForm", "updatedAt" = now()
  FROM targets t
  WHERE c.id = t.id AND c."form" = 'COIL'
  RETURNING c.id, t.item_number, t.becomes
),
logged AS (
  INSERT INTO "AuditLog" (id, category, "eventType", severity, action, "resourceType", "resourceId", details, "timestamp")
  SELECT gen_random_uuid()::text, 'DATA', 'STOCK_FORM_CORRECTED', 'INFO', 'UPDATE', 'Coil', ch.id,
         jsonb_build_object('coilNumber', ch.item_number, 'from', 'COIL', 'to', ch.becomes,
                            'note', 'A coil has no cut length: this piece was cut to length, so it is a sheet or plate (form fix, 2026-12-08).',
                            'via', 'repair'),
         now()
  FROM changed ch
  RETURNING "resourceId"
)
SELECT 'form corrected' AS changed, item_number, becomes AS now_is FROM changed
UNION ALL
SELECT 'history rows written', count(*)::text, NULL FROM logged
ORDER BY 1, 2;
