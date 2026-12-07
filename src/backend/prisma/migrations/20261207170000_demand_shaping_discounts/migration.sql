-- Demand-shaping discounts on real orders (2026-12-07). An accepted tip now takes its percentage off the order's
-- line prices. Adds the line's price before that discount, and what each tip offered and asked, so an order can
-- claim a tip that was shown. Adds columns and one index. No existing data changes. Safe to run again.

ALTER TABLE "OrderLine" ADD COLUMN IF NOT EXISTS "priceBeforeDiscount" DECIMAL(65,30);
ALTER TABLE "DemandSuggestionEvent" ADD COLUMN IF NOT EXISTS "savingsPct" DECIMAL(65,30);
ALTER TABLE "DemandSuggestionEvent" ADD COLUMN IF NOT EXISTS "actionField" TEXT;
ALTER TABLE "DemandSuggestionEvent" ADD COLUMN IF NOT EXISTS "actionValue" TEXT;
CREATE INDEX IF NOT EXISTS "DemandSuggestionEvent_orderId_idx" ON "DemandSuggestionEvent"("orderId");
