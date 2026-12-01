/**
 * The monthly supplier scorecard, worked out by the database from the records themselves.
 *
 *   quality         weight rejected (nonconformances raised in the month) over weight received in the
 *                   month, as PPM; and lots rejected over lots inspected
 *   delivery        receipts against a purchase order line that arrived on or before the date the
 *                   supplier promised (the wanted-by date when no promise was recorded)
 *   responsiveness  SCAR answers that fell due in the month and came on time. A SCAR whose answer is
 *                   not due yet and has not arrived is not counted.
 *
 * A receipt belongs to the seller of its purchase order, or, with no purchase order, to the mill of
 * its heat. Customer returns and pieces cut from stock are not receipts from a supplier.
 *
 * SCORECARD_SQL writes one row per supplier and month that has anything to measure, for the months
 * from $1 to $2. It is the one statement the server runs (computeScorecards) and the one the data
 * pack runs (prisma/data-pack/supplier-quality.sql): test/supplier-quality.test.js fails when the two differ.
 * The arithmetic of the score is the same as scoreOf() in lib/supplierQualityRules.js.
 */
export const SCORECARD_SQL = `
INSERT INTO "SupplierScorecard" ("id", "supplierId", "periodStart", "lotsInspected", "lotsRejected", "qtyReceivedLb", "qtyRejectedLb", "ppm", "rejectionRatePct",
  "deliveries", "onTimeDeliveries", "onTimePct", "scarsDue", "scarsOnTime", "scarResponsePct", "qualityScore", "deliveryScore", "responsivenessScore", "weightedScore", "grade", "computedAt")
WITH months AS (
  SELECT generate_series(date_trunc('month', $1::date), date_trunc('month', $2::date), interval '1 month')::date AS month_start
), receipts AS (
  SELECT COALESCE(po."sellerId", h."millId") AS supplier_id, date_trunc('month', m."createdAt")::date AS month_start,
         CASE WHEN upper(m."unit") IN ('LB', 'LBS') THEN m."qtyMoved" ELSE 0 END AS lb,
         CASE WHEN po."id" IS NOT NULL AND COALESCE(po."promisedDate", po."requiredDate") IS NOT NULL THEN 1 ELSE 0 END AS promised,
         CASE WHEN po."id" IS NOT NULL AND m."createdAt"::date <= COALESCE(po."promisedDate", po."requiredDate")::date THEN 1 ELSE 0 END AS on_time
  FROM "MaterialMovement" m
  JOIN "Coil" c ON c."id" = m."coilId"
  LEFT JOIN "Heat" h ON h."id" = c."heatId"
  LEFT JOIN "OrderLine" ol ON ol."id" = m."orderLineId"
  LEFT JOIN "Order" po ON po."id" = ol."orderId" AND po."orderType" = 'PO'
  WHERE m."movementType" = 'RECEIVE' AND COALESCE(m."reasonCode", '') NOT IN ('CUSTOMER_RETURN', 'CUT_PIECE')
    AND m."createdAt" >= date_trunc('month', $1::date) AND m."createdAt" < date_trunc('month', $2::date) + interval '1 month'
), received AS (
  SELECT supplier_id, month_start, sum(lb) AS qty_lb, sum(promised)::int AS deliveries, sum(on_time)::int AS on_time
  FROM receipts WHERE supplier_id IS NOT NULL GROUP BY 1, 2
), inspected AS (
  SELECT "supplierId" AS supplier_id, date_trunc('month', "inspectedAt")::date AS month_start,
         count(*)::int AS lots, count(*) FILTER (WHERE "status" = 'FAILED')::int AS rejected
  FROM "IncomingInspection"
  WHERE "status" IN ('PASSED', 'FAILED', 'CONDITIONAL')
    AND "inspectedAt" >= date_trunc('month', $1::date) AND "inspectedAt" < date_trunc('month', $2::date) + interval '1 month'
  GROUP BY 1, 2
), rejected AS (
  SELECT "supplierId" AS supplier_id, date_trunc('month', "createdAt")::date AS month_start,
         sum(CASE WHEN upper("unit") IN ('LB', 'LBS') THEN "qtyAffected" ELSE 0 END) AS qty_lb
  FROM "SupplierNonconformance"
  WHERE "createdAt" >= date_trunc('month', $1::date) AND "createdAt" < date_trunc('month', $2::date) + interval '1 month'
  GROUP BY 1, 2
), answered AS (
  SELECT "supplierId" AS supplier_id, date_trunc('month', "responseDueDate")::date AS month_start,
         count(*)::int AS due, count(*) FILTER (WHERE "supplierRespondedAt"::date <= "responseDueDate")::int AS on_time
  FROM "Scar"
  WHERE "status" NOT IN ('DRAFT', 'CANCELLED') AND "responseDueDate" IS NOT NULL
    AND ("supplierRespondedAt" IS NOT NULL OR "responseDueDate" < CURRENT_DATE)
    AND "responseDueDate" >= date_trunc('month', $1::date) AND "responseDueDate" < date_trunc('month', $2::date) + interval '1 month'
  GROUP BY 1, 2
), raw AS (
  SELECT s."id" AS supplier_id, mo.month_start,
         COALESCE(i.lots, 0) AS lots, COALESCE(i.rejected, 0) AS lots_rejected,
         COALESCE(r.qty_lb, 0)::numeric AS qty_lb, COALESCE(x.qty_lb, 0)::numeric AS rejected_lb,
         COALESCE(r.deliveries, 0) AS deliveries, COALESCE(r.on_time, 0) AS on_time,
         COALESCE(a.due, 0) AS scars_due, COALESCE(a.on_time, 0) AS scars_on_time
  FROM "Organization" s
  CROSS JOIN months mo
  LEFT JOIN received r ON r.supplier_id = s."id" AND r.month_start = mo.month_start
  LEFT JOIN inspected i ON i.supplier_id = s."id" AND i.month_start = mo.month_start
  LEFT JOIN rejected x ON x.supplier_id = s."id" AND x.month_start = mo.month_start
  LEFT JOIN answered a ON a.supplier_id = s."id" AND a.month_start = mo.month_start
  WHERE s."type" IN ('MILL', 'DISTRIBUTOR')
), rates AS (
  SELECT raw.*,
         CASE WHEN qty_lb > 0 THEN round(LEAST(rejected_lb / qty_lb, 1) * 1000000, 2) END AS ppm,
         CASE WHEN lots > 0 THEN round(lots_rejected::numeric / lots * 100, 2) END AS rejection_pct,
         CASE WHEN deliveries > 0 THEN round(on_time::numeric / deliveries * 100, 2) END AS on_time_pct,
         CASE WHEN scars_due > 0 THEN round(scars_on_time::numeric / scars_due * 100, 2) END AS scar_pct
  FROM raw
), parts AS (
  SELECT rates.*,
         CASE WHEN ppm IS NOT NULL THEN round(GREATEST(0, 100 - ppm / 1000), 2) WHEN rejection_pct IS NOT NULL THEN round(100 - rejection_pct, 2) END AS quality
  FROM rates
), scored AS (
  SELECT parts.*,
         round((COALESCE(quality, 0) * 50 + COALESCE(on_time_pct, 0) * 30 + COALESCE(scar_pct, 0) * 20)
               / NULLIF((CASE WHEN quality IS NULL THEN 0 ELSE 50 END) + (CASE WHEN on_time_pct IS NULL THEN 0 ELSE 30 END) + (CASE WHEN scar_pct IS NULL THEN 0 ELSE 20 END), 0), 2) AS score
  FROM parts
)
SELECT gen_random_uuid()::text, supplier_id, month_start, lots, lots_rejected, qty_lb, rejected_lb, ppm, rejection_pct,
       deliveries, on_time, on_time_pct, scars_due, scars_on_time, scar_pct, quality, on_time_pct, scar_pct, score,
       CASE WHEN score >= 90 THEN 'A' WHEN score >= 80 THEN 'B' WHEN score >= 70 THEN 'C' WHEN score >= 60 THEN 'D' ELSE 'F' END, CURRENT_TIMESTAMP
FROM scored
WHERE score IS NOT NULL
ON CONFLICT ("supplierId", "periodStart") DO UPDATE SET
  "lotsInspected" = EXCLUDED."lotsInspected", "lotsRejected" = EXCLUDED."lotsRejected", "qtyReceivedLb" = EXCLUDED."qtyReceivedLb", "qtyRejectedLb" = EXCLUDED."qtyRejectedLb",
  "ppm" = EXCLUDED."ppm", "rejectionRatePct" = EXCLUDED."rejectionRatePct", "deliveries" = EXCLUDED."deliveries", "onTimeDeliveries" = EXCLUDED."onTimeDeliveries",
  "onTimePct" = EXCLUDED."onTimePct", "scarsDue" = EXCLUDED."scarsDue", "scarsOnTime" = EXCLUDED."scarsOnTime", "scarResponsePct" = EXCLUDED."scarResponsePct",
  "qualityScore" = EXCLUDED."qualityScore", "deliveryScore" = EXCLUDED."deliveryScore", "responsivenessScore" = EXCLUDED."responsivenessScore",
  "weightedScore" = EXCLUDED."weightedScore", "grade" = EXCLUDED."grade", "computedAt" = EXCLUDED."computedAt"
WHERE ("SupplierScorecard"."lotsInspected", "SupplierScorecard"."lotsRejected", "SupplierScorecard"."qtyReceivedLb", "SupplierScorecard"."qtyRejectedLb",
       "SupplierScorecard"."deliveries", "SupplierScorecard"."onTimeDeliveries", "SupplierScorecard"."scarsDue", "SupplierScorecard"."scarsOnTime", "SupplierScorecard"."weightedScore")
  IS DISTINCT FROM (EXCLUDED."lotsInspected", EXCLUDED."lotsRejected", EXCLUDED."qtyReceivedLb", EXCLUDED."qtyRejectedLb",
       EXCLUDED."deliveries", EXCLUDED."onTimeDeliveries", EXCLUDED."scarsDue", EXCLUDED."scarsOnTime", EXCLUDED."weightedScore")`;

/** The statement with its two month parameters written in, for a file run in the SQL Editor. */
export const scorecardSqlFor = (fromExpr, toExpr) => SCORECARD_SQL.replaceAll('$1::date', fromExpr).replaceAll('$2::date', toExpr);

const iso = (d) => new Date(d).toISOString().slice(0, 10);

/**
 * Works the scorecards out again for the months from `from` to `to` (dates in those months).
 * A month that no longer has anything to measure for a supplier loses its row. Returns how many rows the months now hold.
 */
export async function computeScorecards(db, from, to) {
  const a = iso(from); const b = iso(to);
  return db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`DELETE FROM "SupplierScorecard" WHERE "periodStart" >= date_trunc('month', $1::date) AND "periodStart" <= date_trunc('month', $2::date)`, a, b);
    await tx.$executeRawUnsafe(SCORECARD_SQL, a, b);
    const rows = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "SupplierScorecard" WHERE "periodStart" >= date_trunc('month', $1::date) AND "periodStart" <= date_trunc('month', $2::date)`, a, b);
    return rows[0].n;
  });
}
