-- STEELWISE: posts to the books every credit memo that has no ledger entry yet (2026-12-01).
-- Paste all of this into the Supabase SQL Editor (New query) and click Run. Safe to run twice: a credit memo that
-- already has its ledger event is skipped.
-- Why: the exec-cq data pack issues return credits dated before the books were started. The app posts a credit memo
-- when it is issued; these were written straight to the database, so the books showed more owed by customers than
-- the open invoices. "Record what is missing" in the app only looks at records made after the books began.
-- This does what the app's ledger does for a credit memo (services/ledger.js record, CREDIT_ISSUED, retried):
--   debit Sales Returns per line (with its product and division), Freight Revenue and Sales Tax Payable when not zero,
--   credit Receivables for the total; posted today when the memo is dated before the books began, with the same memo
--   text the app writes; and the ledger event marked POSTED.
-- Nothing happens when the books are not started.

BEGIN;

DO $lcm$
DECLARE
  act jsonb;
  tz text;
  eff date;
  c record;
  l record;
  e_id text;
  per_id text;
  e_date date;
  own_day date;
  late boolean;
  n int;
  lines_sum numeric;
  memo text;
  acct_returns text; acct_freight text; acct_tax text; acct_ar text;
  posted int := 0;
BEGIN
  SELECT value INTO act FROM "AppSetting" WHERE key = 'ledger.activation';
  IF act IS NULL OR (act->>'active')::boolean IS NOT TRUE THEN
    RAISE NOTICE 'The books are not started: nothing to post.';
    RETURN;
  END IF;
  tz := COALESCE(act->>'timeZone', 'UTC');
  eff := (act->>'effectiveDate')::date;

  SELECT a.id INTO acct_returns FROM "LedgerMapping" m JOIN "LedgerAccount" a ON a.code = m."accountCode" AND a."isActive" WHERE m.key = 'SALES_RETURNS';
  SELECT a.id INTO acct_freight FROM "LedgerMapping" m JOIN "LedgerAccount" a ON a.code = m."accountCode" AND a."isActive" WHERE m.key = 'REVENUE_FREIGHT';
  SELECT a.id INTO acct_tax     FROM "LedgerMapping" m JOIN "LedgerAccount" a ON a.code = m."accountCode" AND a."isActive" WHERE m.key = 'SALES_TAX_PAYABLE';
  SELECT a.id INTO acct_ar      FROM "LedgerMapping" m JOIN "LedgerAccount" a ON a.code = m."accountCode" AND a."isActive" WHERE m.key = 'RECEIVABLES';
  IF acct_returns IS NULL OR acct_ar IS NULL THEN
    RAISE EXCEPTION 'Sales Returns or Receivables has no active account mapped. Nothing was changed.';
  END IF;

  FOR c IN
    SELECT i.id, i."invoiceNumber", i."invoiceDate", i.subtotal, i."taxAmount", i."freightAmount", i."totalAmount",
           o."buyerId", o."locationId", upper(COALESCE(o."shipToState", lo.state)) AS state, src."invoiceNumber" AS of_number,
           (SELECT x."ownerId" FROM "Location" x WHERE x.id = o."locationId") AS owner_id
      FROM "Invoice" i
      LEFT JOIN "Order" o ON o.id = i."orderId"
      LEFT JOIN "Location" lo ON lo.id = o."locationId"
      LEFT JOIN "Invoice" src ON src.id = i."creditOfInvoiceId"
     WHERE i.kind = 'CREDIT' AND i.status <> 'CANCELLED' AND i."totalAmount" < 0
       AND NOT EXISTS (SELECT 1 FROM "LedgerEvent" x WHERE x."eventKind" = 'CREDIT_ISSUED' AND x."sourceType" = 'Invoice' AND x."sourceId" = i.id)
     ORDER BY i."invoiceDate", i."invoiceNumber"
  LOOP
    SELECT COALESCE(sum(-il."extendedPrice"), 0) INTO lines_sum FROM "InvoiceLine" il WHERE il."invoiceId" = c.id;
    IF round(lines_sum, 2) <> round(-c.subtotal, 2) THEN
      RAISE EXCEPTION 'Credit memo %: its lines add up to % and its subtotal is %. Nothing was changed.', c."invoiceNumber", lines_sum, -c.subtotal;
    END IF;
    IF (round(-c."freightAmount", 2) <> 0 AND acct_freight IS NULL) OR (round(-c."taxAmount", 2) <> 0 AND acct_tax IS NULL) THEN
      RAISE EXCEPTION 'Credit memo % has freight or tax and that account is not mapped. Nothing was changed.', c."invoiceNumber";
    END IF;

    own_day := ((c."invoiceDate" AT TIME ZONE 'UTC') AT TIME ZONE tz)::date;
    late := own_day < eff;
    e_date := CASE WHEN late THEN (now() AT TIME ZONE tz)::date ELSE own_day END;
    memo := 'Credit memo ' || c."invoiceNumber" || COALESCE(' against ' || c.of_number, '')
            || CASE WHEN late THEN ' (dated ' || to_char(own_day, 'YYYY-MM-DD') || ', before the books began)' ELSE '' END;

    SELECT id INTO per_id FROM "LedgerPeriod" WHERE year = extract(year FROM e_date)::int AND month = extract(month FROM e_date)::int;
    IF per_id IS NULL THEN
      INSERT INTO "LedgerPeriod" (id, year, month, "startsOn", "endsOn", status)
      VALUES (gen_random_uuid()::text, extract(year FROM e_date)::int, extract(month FROM e_date)::int,
              date_trunc('month', e_date)::date, (date_trunc('month', e_date) + interval '1 month' - interval '1 day')::date, 'OPEN')
      ON CONFLICT (year, month) DO NOTHING;
      SELECT id INTO per_id FROM "LedgerPeriod" WHERE year = extract(year FROM e_date)::int AND month = extract(month FROM e_date)::int;
    END IF;
    IF (SELECT status FROM "LedgerPeriod" WHERE id = per_id) <> 'OPEN' THEN
      RAISE EXCEPTION 'The period of % is closed. Nothing was changed.', e_date;
    END IF;

    e_id := gen_random_uuid()::text;
    INSERT INTO "JournalEntry" (id, "entryNumber", "entryDate", "periodId", status, kind, "eventKind", "sourceType", "sourceId", "ruleVersion",
                                currency, "locationId", "legalEntityId", memo, "createdByService", "createdAt")
    VALUES (e_id, 'JE-' || lpad(nextval('"JournalEntry_number_seq"')::text, 8, '0'), e_date, per_id, 'DRAFT', 'SYSTEM', 'CREDIT_ISSUED', 'Invoice', c.id, 1,
            'USD', c."locationId", c.owner_id, left(memo, 500), 'ledger-retry', now());

    n := 0;
    FOR l IN
      SELECT -il."extendedPrice" AS amount, ol."productId", p.division::text AS division
        FROM "InvoiceLine" il LEFT JOIN "OrderLine" ol ON ol.id = il."orderLineId" LEFT JOIN "Product" p ON p.id = ol."productId"
       WHERE il."invoiceId" = c.id ORDER BY il."lineNumber"
    LOOP
      IF round(l.amount, 2) <> 0 THEN
        n := n + 1;
        INSERT INTO "JournalLine" (id, "entryId", "lineNumber", "accountId", debit, credit, "locationId", division, "customerId", "productId")
        VALUES (gen_random_uuid()::text, e_id, n, acct_returns, round(l.amount, 2), 0, c."locationId", l.division, c."buyerId", l."productId");
      END IF;
    END LOOP;
    IF round(-c."freightAmount", 2) <> 0 THEN
      n := n + 1;
      INSERT INTO "JournalLine" (id, "entryId", "lineNumber", "accountId", debit, credit, "locationId", "customerId")
      VALUES (gen_random_uuid()::text, e_id, n, acct_freight, round(-c."freightAmount", 2), 0, c."locationId", c."buyerId");
    END IF;
    IF round(-c."taxAmount", 2) <> 0 THEN
      n := n + 1;
      INSERT INTO "JournalLine" (id, "entryId", "lineNumber", "accountId", debit, credit, "locationId", "customerId", jurisdiction)
      VALUES (gen_random_uuid()::text, e_id, n, acct_tax, round(-c."taxAmount", 2), 0, c."locationId", c."buyerId", c.state);
    END IF;
    n := n + 1;
    INSERT INTO "JournalLine" (id, "entryId", "lineNumber", "accountId", debit, credit, "locationId", "customerId")
    VALUES (gen_random_uuid()::text, e_id, n, acct_ar, 0, round(-c."totalAmount", 2), c."locationId", c."buyerId");

    UPDATE "JournalEntry" SET status = 'POSTED', "postedAt" = now() WHERE id = e_id;

    INSERT INTO "LedgerEvent" (id, "eventKind", "sourceType", "sourceId", status, attempts, "locationId", "occurredAt", "journalEntryId", "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, 'CREDIT_ISSUED', 'Invoice', c.id, 'POSTED', 1, c."locationId", c."invoiceDate", e_id, now(), now());
    posted := posted + 1;
  END LOOP;
  RAISE NOTICE 'Credit memos posted to the books: %', posted;
END $lcm$;

COMMIT;

SELECT count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "LedgerEvent" x WHERE x."eventKind" = 'CREDIT_ISSUED' AND x."sourceType" = 'Invoice' AND x."sourceId" = i.id)) AS credit_memos_not_in_books
FROM "Invoice" i WHERE i.kind = 'CREDIT' AND i.status <> 'CANCELLED' AND i."totalAmount" < 0;
