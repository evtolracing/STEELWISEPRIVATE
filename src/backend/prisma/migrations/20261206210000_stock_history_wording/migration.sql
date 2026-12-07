-- Stock history wording (2026-12-06, ticket D-004): the note on stock taken off the shelf when the working
-- inventory was loaded read "Demo stock taken off the shelf", which a reader takes for demonstration data.
-- Only the words of the note change. The movement, its quantity, cost, date and reason code stay as recorded,
-- and the audit log is not touched.
-- Safe to run again: it changes only notes that still carry the old words.

UPDATE "MaterialMovement"
SET "notes" = 'Earlier stock taken off the shelf: replaced by the working inventory (2026-11-26).'
WHERE "reasonCode" = 'DEMO_RETIRED'
  AND "notes" = 'Demo stock taken off the shelf: replaced by the working inventory (2026-11-26).';
