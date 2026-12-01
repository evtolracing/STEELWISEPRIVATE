-- Takes out what cleanup.sql added (2026-12-01). For the SQL Editor; running it again changes nothing.
-- The tests and receipts it wrote are deleted by their fixed ids, and the JKS starter heats go back to
-- naming the seller company as their mill, cast 2026-06-01, as the starter data loads them.

BEGIN;

DELETE FROM "TestResult" WHERE "id" LIKE 'cleanup-tr-%';
DELETE FROM "MaterialMovement" WHERE "id" LIKE 'cleanup-rcv-%';

UPDATE "Heat" h
SET "millId" = g."id", "castDate" = DATE '2026-06-01', "updatedAt" = now()
FROM "Organization" g
WHERE g."code" = 'GLSS'
  AND h."heatNumber" IN ('H24-0891', 'H24-0902', 'H24-1150', 'H24-0045', 'H24-0046', 'H24-1001', 'H24-1102')
  AND h."millId" IN (SELECT "id" FROM "Organization" WHERE "code" IN ('CLIFFS-BURNS-HARBOR', 'SDI-BUTLER', 'NUCOR-BERKLEY', 'NUCOR-TUSCALOOSA', 'REPUBLIC-CANTON'));

COMMIT;
