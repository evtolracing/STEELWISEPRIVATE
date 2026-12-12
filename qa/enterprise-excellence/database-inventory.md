# Database inventory

Generated 2026-12-11 by `qa/tools/excellence-docs.mjs` at commit 747e3e7. Do not edit by hand: change the source and rerun.

Schema: `src/backend/prisma/schema.prisma`. Row counts and enforced rules are read from the local QA database after a full gate run (2026-12-11 09:15 UTC); they describe test data, not the live database, which was not touched.

## Totals

| Item | Count |
|---|---:|
| Tables | 199 |
| Tables no server code reads or writes | 24 |
| Tables empty after a full test run | 101 of 200 |
| Rows in the QA database | 79,750 |
| Indexes | 756 |
| Foreign keys | 232 |
| Foreign keys with no index | 0 |
| Value rules the database enforces (CHECK) | 92 |
| Views | 0 |
| Triggers | 4 |
| Columns holding free-form JSON | 169 |
| Tables with a branch or location column | 45 |
| Tables with an organization or tenant column | 44 |
| Tables with a status column backed by an enumeration | 38 |
| Tables with no updatedAt | 69 |
| Foreign keys that delete children with the parent (cascade) | 55 |
| Money or quantity columns stored as floating point | 10 (JobBoardPosition, Remnant, ProcessingRecipe) |

## Read from the database catalogues (Phase 3)

`qa/tools/db-schema.mjs` reads PostgreSQL's own catalogues on the QA database (steelwise_qa, PostgreSQL 16.15, isolation read committed). The schema file says what was intended; this says what exists.

| Item | Count |
|---|---:|
| Tables | 200 |
| Columns | 3139 |
| Primary keys | 200 |
| Foreign keys | 232 (cascade 55, restrict 90, set null 87) |
| Foreign keys not validated | 0 |
| Unique indexes | 115 |
| Value checks | 92 |
| Indexes | 756 |
| Exact duplicate indexes | 0 |
| Views, materialized views, triggers, functions, partitioned tables | 0, 0, 4, 3, 0 |
| Row-level security policies in the QA database | 1 (the SQL Editor files add one per table on the host; see phase-03-schema-audit.md) |
| Sequences | 2 |
| Enumerations | 96 |
| Migrations applied, failed | 75, 0 |
| Columns named like a reference with no foreign key | 345 (target evident for 157; G-003) |
| Floating-point columns | 10 (JobBoardPosition.position, ProcessingRecipe.setupMinutes, ProcessingRecipe.runMinutesPerUnit, ProcessingRecipe.minRunMinutes, ProcessingRecipe.thicknessMin, ProcessingRecipe.thicknessMax, Remnant.thickness, Remnant.width, Remnant.length, Remnant.estimatedWeight) |
| Deletes that cascade into money or stock rows | InvoiceLine.invoiceId → Invoice; ShipmentItem.shipmentId → Shipment |

## Rules the database itself enforces

| Table | Rule |
|---|---|
| CarAction | `CHECK (("actionType" = ANY (ARRAY['CONTAINMENT'::text, 'CORRECTIVE'::text, 'PREVENTIVE'::text])))` |
| Coil | `CHECK (((form = 'SUPPLY'::"ProductForm") OR (("heatId" IS NOT NULL) AND ("gradeId" IS NOT NULL))))` |
| Coil | `CHECK (((("netWeightLb" IS NULL) OR ("netWeightLb" >= (0)::numeric)) AND (("grossWeightLb" IS NULL) OR ("grossWeightLb" >= (0)::numeric))))` |
| ContractorInvitation | `CHECK ((length(btrim("visitorName")) > 0))` |
| ContractorInvitation | `CHECK ((status = ANY (ARRAY['PENDING'::text, 'CHECKED_IN'::text, 'COMPLETED'::text, 'CANCELLED'::text])))` |
| ContractorInvitation | `CHECK (("visitorType" = ANY (ARRAY['CONTRACTOR'::text, 'VISITOR'::text, 'VENDOR'::text, 'DRIVER'::text])))` |
| CorrectiveActionRequest | `CHECK (((status <> 'CLOSED'::text) OR (("closedAt" IS NOT NULL) AND ("verificationResult" = 'EFFECTIVE'::text))))` |
| CorrectiveActionRequest | `CHECK ((("rootCauseCategory" IS NULL) OR ("rootCauseCategory" = ANY (ARRAY['MILL'::text, 'PROCESSING'::text, 'HANDLING'::text, 'SHIPPING'::text, 'ORDER_ENTRY'::text, 'OTHER'::text]))))` |
| CorrectiveActionRequest | `CHECK ((source = ANY (ARRAY['CUSTOMER_CLAIM'::text, 'INTERNAL'::text, 'AUDIT'::text, 'SUPPLIER'::text])))` |
| CorrectiveActionRequest | `CHECK ((status = ANY (ARRAY['OPEN'::text, 'IN_PROGRESS'::text, 'VERIFICATION'::text, 'CLOSED'::text, 'CANCELLED'::text])))` |
| CorrectiveActionRequest | `CHECK ((("verificationResult" IS NULL) OR ("verificationResult" = ANY (ARRAY['EFFECTIVE'::text, 'NOT_EFFECTIVE'::text]))))` |
| CustomerClaim | `CHECK ((("qtyAffected" > (0)::numeric) AND ("claimedAmount" >= (0)::numeric) AND (("approvedAmount" IS NULL) OR ("approvedAmount" >= (0)::numeric))))` |
| CustomerClaim | `CHECK (((status <> ALL (ARRAY['ACCEPTED'::text, 'REJECTED'::text])) OR (decision = status)))` |
| CustomerClaim | `CHECK (((decision IS NULL) OR (decision = ANY (ARRAY['ACCEPTED'::text, 'REJECTED'::text]))))` |
| CustomerClaim | `CHECK (("defectType" = ANY (ARRAY['DIMENSIONAL'::text, 'SURFACE'::text, 'CHEMISTRY'::text, 'MECHANICAL'::text, 'WRONG_MATERIAL'::text, 'SHORT_SHIP'::text, 'DAMAGE'::text, 'DOCUMENTATION'::text, 'LATE_` |
| CustomerClaim | `CHECK ((priority = ANY (ARRAY['LOW'::text, 'NORMAL'::text, 'HIGH'::text])))` |
| CustomerClaim | `CHECK ((status = ANY (ARRAY['TRIAGE'::text, 'INVESTIGATING'::text, 'ACCEPTED'::text, 'REJECTED'::text, 'CLOSED'::text])))` |
| DocumentCounter | `CHECK (("lastNumber" >= 0))` |
| EightDStep | `CHECK ((("scarId" IS NULL) <> ("carId" IS NULL)))` |
| EightDStep | `CHECK (((step >= 1) AND (step <= 8)))` |
| FreightCarrier | `CHECK ((("milesPerDay" > 0) AND ("handlingDays" >= 0) AND (("maxWeightLb" IS NULL) OR ("maxWeightLb" > (0)::numeric))))` |
| FreightCarrier | `CHECK (("carrierType" = ANY (ARRAY['OWN_FLEET'::text, 'LTL'::text, 'FLATBED_TL'::text, 'PARTNER'::text])))` |
| FreightCarrierRate | `CHECK (((COALESCE("ratePerMile", (0)::numeric) >= (0)::numeric) AND (COALESCE("ratePerCwt", (0)::numeric) >= (0)::numeric) AND (COALESCE("flatCharge", (0)::numeric) >= (0)::numeric) AND ("minimumCharg` |
| FreightCarrierRate | `CHECK (("rateBasis" = ANY (ARRAY['PER_MILE'::text, 'PER_CWT'::text, 'FLAT'::text])))` |
| IncomingInspection | `CHECK (((status = ANY (ARRAY['PENDING'::text, 'IN_PROGRESS'::text])) = ("inspectedAt" IS NULL)))` |
| IncomingInspection | `CHECK ((jsonb_typeof(measurements) = 'array'::text))` |
| IncomingInspection | `CHECK ((("lotQty" > (0)::numeric) AND ("lotPieces" >= 1) AND ("sampleSize" >= 0) AND ("sampleSize" <= "lotPieces")))` |
| IncomingInspection | `CHECK (("samplingPlan" = ANY (ARRAY['FULL'::text, 'AQL_1_0'::text, 'AQL_2_5'::text, 'FIRST_ARTICLE'::text, 'SKIP_LOT'::text])))` |
| IncomingInspection | `CHECK ((status = ANY (ARRAY['PENDING'::text, 'IN_PROGRESS'::text, 'PASSED'::text, 'FAILED'::text, 'CONDITIONAL'::text])))` |
| Inventory | `CHECK ((abs(("qtyOnHand" - ((("qtyAvailable" + "qtyAllocated") + "qtyOnHold") + "qtyInTransit"))) <= 0.0001))` |
| Inventory | `CHECK (("qtyAllocated" >= (0)::numeric))` |
| Inventory | `CHECK (("qtyAvailable" >= (0)::numeric))` |
| Inventory | `CHECK (("qtyInTransit" >= (0)::numeric))` |
| Inventory | `CHECK (("qtyOnHand" >= (0)::numeric))` |
| Inventory | `CHECK (("qtyOnHold" >= (0)::numeric))` |
| Invoice | `CHECK ((abs("paidAmount") <= (abs("totalAmount") + 0.005)))` |
| Invoice | `CHECK ((abs(("totalAmount" - ((subtotal + "taxAmount") + "freightAmount"))) <= 0.005))` |
| Job | `CHECK (((("inputWeightLb" IS NULL) OR ("inputWeightLb" >= (0)::numeric)) AND (("outputWeightLb" IS NULL) OR ("outputWeightLb" >= (0)::numeric)) AND (("scrapWeightLb" IS NULL) OR ("scrapWeightLb" >= (0` |
| JournalEntry | `CHECK ((kind = ANY (ARRAY['SYSTEM'::text, 'MANUAL'::text, 'REVERSAL'::text, 'OPENING'::text])))` |
| JournalEntry | `CHECK ((("reversesEntryId" IS NULL) OR ("reversesEntryId" <> id)))` |
| JournalEntry | `CHECK ((status = ANY (ARRAY['DRAFT'::text, 'POSTED'::text])))` |
| JournalLine | `CHECK (((debit >= (0)::numeric) AND (credit >= (0)::numeric) AND ((debit = (0)::numeric) <> (credit = (0)::numeric))))` |
| LedgerAccount | `CHECK (("normalSide" = ANY (ARRAY['DEBIT'::text, 'CREDIT'::text])))` |
| LedgerAccount | `CHECK ((type = ANY (ARRAY['ASSET'::text, 'LIABILITY'::text, 'EQUITY'::text, 'REVENUE'::text, 'CONTRA_REVENUE'::text, 'EXPENSE'::text])))` |
| LedgerEvent | `CHECK ((status = ANY (ARRAY['PENDING'::text, 'POSTED'::text, 'FAILED'::text, 'REVERSED'::text, 'RECONCILIATION_REQUIRED'::text, 'NOT_POSTED'::text])))` |
| LedgerExportBatch | `CHECK ((status = ANY (ARRAY['GENERATED'::text, 'ACKNOWLEDGED'::text, 'FAILED'::text, 'VOID'::text])))` |
| LedgerPeriod | `CHECK ((((month >= 1) AND (month <= 12)) AND ("startsOn" <= "endsOn")))` |
| LedgerPeriod | `CHECK ((status = ANY (ARRAY['OPEN'::text, 'CLOSED'::text])))` |
| MaterialMovement | `CHECK (("qtyMoved" > (0)::numeric))` |
| MaterialMovement | `CHECK ((("unitCost" IS NULL) OR ("unitCost" >= (0)::numeric)))` |
| Order | `CHECK (((subtotal >= (0)::numeric) AND ("taxAmount" >= (0)::numeric) AND ("freightAmount" >= (0)::numeric) AND ("totalAmount" >= (0)::numeric)))` |
| Order | `CHECK ((abs(("totalAmount" - ((subtotal + "taxAmount") + "freightAmount"))) <= 0.005))` |
| OrderLine | `CHECK ((("discountPct" IS NULL) OR (("discountPct" >= (0)::numeric) AND ("discountPct" <= (100)::numeric))))` |
| OrderLine | `CHECK (("extendedPrice" >= (0)::numeric))` |
| OrderLine | `CHECK (("qtyOrdered" > (0)::numeric))` |
| OrderLine | `CHECK (("qtyShipped" >= (0)::numeric))` |
| OrderLine | `CHECK (("unitPrice" >= (0)::numeric))` |
| OrderLineAllocation | `CHECK (("qtyAllocated" > (0)::numeric))` |
| Payment | `CHECK ((amount <> (0)::numeric))` |
| QuoteLine | `CHECK ((quantity > (0)::numeric))` |
| QuoteLine | `CHECK (("unitPrice" >= (0)::numeric))` |
| Role | `CHECK ((audience = ANY (ARRAY['STAFF'::text, 'CUSTOMER'::text, 'PARTNER'::text])))` |
| Role | `CHECK (("branchScope" = ANY (ARRAY['ALL'::text, 'ASSIGNED'::text, 'OWN'::text])))` |
| Role | `CHECK ((jsonb_typeof(grants) = 'array'::text))` |
| SafetyVisitorSignIn | `CHECK (("visitorType" = ANY (ARRAY['CONTRACTOR'::text, 'VISITOR'::text, 'VENDOR'::text, 'DRIVER'::text])))` |
| Scar | `CHECK (((status <> 'CLOSED'::text) OR (("closedAt" IS NOT NULL) AND ("effectivenessResult" = 'EFFECTIVE'::text))))` |
| Scar | `CHECK ((("effectivenessResult" IS NULL) OR ("effectivenessResult" = ANY (ARRAY['EFFECTIVE'::text, 'NOT_EFFECTIVE'::text]))))` |
| Scar | `CHECK ((severity = ANY (ARRAY['MINOR'::text, 'MAJOR'::text, 'CRITICAL'::text])))` |
| Scar | `CHECK ((status = ANY (ARRAY['DRAFT'::text, 'ISSUED'::text, 'RESPONDED'::text, 'VERIFYING'::text, 'CLOSED'::text, 'CANCELLED'::text])))` |
| ShipmentItem | `CHECK (("qtyShipped" > (0)::numeric))` |
| ShipmentItem | `CHECK ((("weightLb" IS NULL) OR ("weightLb" >= (0)::numeric)))` |
| SparePart | `CHECK ((("maxQuantity" IS NULL) OR ("maxQuantity" >= 0)))` |
| StockTransfer | `CHECK (("fromLocationId" <> "toLocationId"))` |
| StockTransfer | `CHECK (((status = ANY (ARRAY['READY'::text, 'SHIPPED'::text, 'RECEIVED'::text, 'CANCELLED'::text])) AND ((status <> 'READY'::text) OR ("jobId" IS NOT NULL))))` |
| StockTransferLine | `CHECK ((("qtyShipped" > (0)::numeric) AND (("qtyReceived" IS NULL) OR ("qtyReceived" >= (0)::numeric))))` |
| SupplierCertification | `CHECK ((length(btrim("certType")) > 0))` |
| SupplierContact | `CHECK ((department = ANY (ARRAY['QUALITY'::text, 'SALES'::text, 'LOGISTICS'::text, 'ACCOUNTING'::text, 'MANAGEMENT'::text, 'OTHER'::text])))` |
| SupplierContact | `CHECK ((length(btrim(name)) > 0))` |
| SupplierNonconformance | `CHECK (("defectType" = ANY (ARRAY['DIMENSIONAL'::text, 'CHEMISTRY'::text, 'MECHANICAL'::text, 'SURFACE'::text, 'DOCUMENTATION'::text, 'DAMAGE'::text, 'WRONG_MATERIAL'::text, 'OTHER'::text])))` |
| SupplierNonconformance | `CHECK ((disposition = ANY (ARRAY['PENDING'::text, 'USE_AS_IS'::text, 'RETURN_TO_VENDOR'::text, 'SCRAP'::text, 'REWORK'::text])))` |
| SupplierNonconformance | `CHECK ((("qtyAffected" > (0)::numeric) AND (("costImpact" IS NULL) OR ("costImpact" >= (0)::numeric))))` |
| SupplierNonconformance | `CHECK ((severity = ANY (ARRAY['MINOR'::text, 'MAJOR'::text, 'CRITICAL'::text])))` |
| SupplierNonconformance | `CHECK (((status = ANY (ARRAY['OPEN'::text, 'DISPOSITIONED'::text, 'CLOSED'::text])) AND ((status = 'OPEN'::text) = (disposition = 'PENDING'::text))))` |
| SupplierProfile | `CHECK (("approvalStatus" = ANY (ARRAY['PENDING'::text, 'APPROVED'::text, 'CONDITIONAL'::text, 'DISQUALIFIED'::text])))` |
| SupplierProfile | `CHECK (("riskLevel" = ANY (ARRAY['LOW'::text, 'MEDIUM'::text, 'HIGH'::text])))` |
| SupplierScorecard | `CHECK ((grade = ANY (ARRAY['A'::text, 'B'::text, 'C'::text, 'D'::text, 'F'::text])))` |
| SupplierScorecard | `CHECK (("periodStart" = (date_trunc('month'::text, ("periodStart")::timestamp with time zone))::date))` |
| SupplierScorecard | `CHECK ((("weightedScore" >= (0)::numeric) AND ("weightedScore" <= (100)::numeric)))` |
| UserPermissionOverride | `CHECK ((effect = ANY (ARRAY['GRANT'::text, 'DENY'::text])))` |
| UserPermissionOverride | `CHECK ((length(btrim(reason)) > 0))` |
| WorkCenterType | `CHECK ((("hourlyRate" IS NULL) OR ("hourlyRate" >= (0)::numeric)))` |
| WorkOrder | `CHECK (((("inputWeightLb" IS NULL) OR ("inputWeightLb" >= (0)::numeric)) AND (("outputWeightLb" IS NULL) OR ("outputWeightLb" >= (0)::numeric)) AND (("scrapWeightLb" IS NULL) OR ("scrapWeightLb" >= (0` |

Everything else (status moves, totals, who may change what) is enforced in server code only.

## Read-only consistency checks on the QA database

Run by `qa/tools/db-facts.mjs`. Each number is how many rows break the rule. The demo seed writes rows directly and is known to break some (D-023, B-022); the "outside the demo seed" rows are the ones that matter.

| Check | Rows that break it |
|---|---:|
| stock balance: on hand = available + allocated + on hold + in transit | 0 |
| stock: any quantity below zero | 0 |
| stock reserved differs from the reservations on file for the item | 0 |
| reservations on stock items that have no stock row | 0 |
| order line reserved more than is left to ship | 0 |
| reservations left on cancelled or completed orders | 0 |
| items whose on-hand differs from what their movements add up to (receipts and pieces made in; shipments, cuts and scrap out; corrections either way) | 0 |
| completed work orders whose output and scrap are not matched by movements on the source item | 0 |
| completed work orders whose pieces do not weigh what the work order says came out | 0 |
| pieces whose heat, grade or owner differs from the item they were cut from | 0 |
| invoice series whose counter is not the highest number on file | 13 |
| package, tag or listing series whose counter is not the highest number on file | 0 |
| invoice numbers repeated | 0 |
| stock corrections with no note or no person | 0 |
| stock row and its item disagree about the branch | 0 |
| transfers whose two branches are the same, or missing | 0 |
| stock in transit that is not on an open transfer, or an open transfer whose stock is not in transit | 0 |
| stock on an open transfer that is not at the sending branch | 0 |
| an item on more than one open transfer | 0 |
| received transfers with no TRANSFER movement for an item on them | 0 |
| transfer lines received more than shipped, or a good line not received whole | 0 |
| purchase order lines (by weight) whose received quantity differs from the receipts booked against them | 0 |
| receipts booked against a line that is not on a purchase order | 0 |
| last transfer of an item did not end where the item now is | 0 |
| time entries that end before they start | 0 |
| time entries still running on a step that is finished | 0 |
| time entries still running on a job that is cancelled, shipped or completed | 0 |
| steps with more than one clock running | 0 |
| time entries with no operator or no work center | 0 |
| finished steps with no start or no end time | 0 |
| steps running on a work center of another kind, or at another branch, than the step calls for | 0 |
| jobs with more than one open inspection | 0 |
| inspections decided with no result or no completion time, or still open with a result | 0 |
| jobs past inspection (packaging, ready to ship, shipped, completed) whose latest decided inspection failed, outside rows written directly as fixtures | 0 |
| jobs past production with a planned step unfinished, outside rows written directly as fixtures | 0 |
| jobs whose plan is at a branch other than their work center | 0 |
| rework steps not tied to a rework inspection of the same job, or two rework steps for one inspection (owner decision 9) | 0 |
| coil work orders raised for a job but for a different order line than the job (owner decision 9) | 0 |
| stock items with a cost below zero | 0 |
| operators clocked on while recorded as inactive | 0 |
| work orders on quality hold or cancelled that moved stock | 0 |
| shipped stock movements with no shipment | 0 |
| dispatched shipment items whose quantity is not fully covered by stock movements: every shipment must come off reserved stock (G-019, refused since the owner decision of 2026-11-13) | 0 |
| stock items cut from a parent that lost the parent heat | 0 |
| amounts kept with digits beyond what was entered (floating-point residue) | 0 |
| invoice subtotal differs from its lines | 0 |
| order subtotal differs from its lines (orders that are not draft) | 0 |
| order lines invoiced more than shipped | 0 |
| tax invoiced on an order is more than the order tax | 0 |
| credit memos larger than the invoice they credit | 0 |
| two live invoices for the same shipment | 0 |
| quotes or requests whose branch does not exist | 0 |
| orders with no branch | 64 |
| order lines shipped more than ordered | 0 |
| order line shipped quantity differs from its dispatched shipment items | 48 |
| order line shipped quantity differs from its dispatched shipment items, outside the demo seed orders | 1 |
| counter quick sale lines with no stock movement, because the product has no shelf stock on file at the branch (B-025) | 6 |
| invoice paid amount differs from its payments, outside the demo seed invoices | 0 |
| invoices paid more than their total | 0 |
| invoice total differs from subtotal + tax + freight | 0 |
| invoice paid amount differs from its payments | 1 |
| orders with no lines (not draft or cancelled), outside seed and fixture orders | 4 |
| jobs with no order and no order line | 199 |
| stock items (coils) with no heat | 11 |
| stock items with no location | 0 |
| shipments delivered with no proof of delivery name | 52 |
| users with no home branch | 20 |
| invoices and credit memos with no record of who raised them, outside the demo seed | 0 |
| shipments delivered with neither a name nor a reason for none (allowed only for deliveries recorded before Phase 8) | 48 |
| dispatched shipments whose stock movements add up to more than the shipment carries | 0 |
| shipments still on the dock for a cancelled order | 0 |
| shipments on the road or delivered with no invoice (each is listed for billing in the integration report) | 15 |
| packages with more than one live tag | 0 |
| returns whose missing credit was settled more than once | 0 |
| stock movements for a shipment with a cost that is negative | 0 |

## Migrations

| Migration | Lines | Tables created | Drops | Indexes |
|---|---:|---:|---:|---:|
| 0_init | 4396 | 120 | 0 | 275 |
| 20261110221503_customer_addresses_and_executive | 108 | 4 | 0 | 7 |
| 20261111010902_orderhub_intake | 121 | 5 | 0 | 7 |
| 20261111012618_pos_sessions | 18 | 1 | 0 | 1 |
| 20261111021952_stop_work_events | 68 | 4 | 0 | 6 |
| 20261111022456_dispatch_divisions | 12 | 1 | 0 | 0 |
| 20261111022628_pipeline_runs | 18 | 1 | 0 | 2 |
| 20261111030601_exception_events | 23 | 1 | 0 | 2 |
| 20261111031628_inventory_v1 | 88 | 6 | 0 | 7 |
| 20261111032142_print_queue | 23 | 1 | 0 | 2 |
| 20261111032749_product_divisions | 31 | 0 | 0 | 0 |
| 20261111040434_intake_pricing_processing | 59 | 4 | 0 | 3 |
| 20261111041827_online_orders | 29 | 1 | 0 | 2 |
| 20261111043052_remnants | 48 | 1 | 0 | 4 |
| 20261111043718_store_listings | 23 | 1 | 0 | 0 |
| 20261111052353_processing_recipes | 46 | 2 | 0 | 2 |
| 20261111053542_analytics_settings | 31 | 2 | 0 | 2 |
| 20261112053256_customer_logins | 9 | 0 | 0 | 1 |
| 20261113031734_document_links_any_record | 9 | 0 | 1 | 2 |
| 20261113052550_billing_returns_file_store | 65 | 2 | 0 | 7 |
| 20261113062621_fk_indexes_and_stock_checks | 290 | 0 | 0 | 87 |
| 20261113150000_stock_balance_identity | 23 | 0 | 0 | 0 |
| 20261113190000_order_branch | 24 | 0 | 0 | 1 |
| 20261113210000_reference_integrity | 104 | 0 | 0 | 8 |
| 20261113211000_request_keys | 17 | 1 | 0 | 2 |
| 20261113212000_quote_branch | 30 | 0 | 0 | 2 |
| 20261113220000_document_counters | 26 | 1 | 0 | 0 |
| 20261113230000_webhook_delivery_once | 17 | 0 | 0 | 2 |
| 20261115090000_voided_counter_sales_cancelled | 12 | 0 | 0 | 0 |
| 20261115200000_stock_transfers_po_receipts_piece_stock | 103 | 2 | 1 | 7 |
| 20261116090000_production_decisions | 34 | 0 | 0 | 2 |
| 20261116200000_fulfilment_costing | 22 | 0 | 0 | 1 |
| 20261116230000_shipment_lost | 4 | 0 | 0 | 0 |
| 20261117090000_financial_ledger | 209 | 10 | 0 | 26 |
| 20261118090000_security_hardening | 42 | 0 | 0 | 0 |
| 20261118150000_shared_rate_limits | 27 | 1 | 0 | 1 |
| 20261120090000_role_permission_matrix | 111 | 1 | 0 | 2 |
| 20261121090000_user_primary_role | 23 | 1 | 0 | 1 |
| 20261121200000_cancel_demo_jobs | 14 | 0 | 0 | 0 |
| 20261122090000_location_details | 40 | 0 | 0 | 1 |
| 20261122100000_first_five_locations | 23 | 0 | 0 | 0 |
| 20261122213000_retire_test_orders_and_demo_locations | 91 | 0 | 0 | 0 |
| 20261122230000_release_stock_of_cancelled_test_orders | 44 | 0 | 0 | 0 |
| 20261124070000_move_old_stock_to_real_branches | 63 | 0 | 0 | 0 |
| 20261124203000_plan_step_details | 4 | 0 | 0 | 0 |
| 20261125230000_job_board_position | 15 | 1 | 0 | 0 |
| 20261126053000_move_old_machines_to_real_branches | 58 | 0 | 0 | 0 |
| 20261126080000_product_weight_per_foot | 5 | 0 | 0 | 0 |
| 20261126090000_working_inventory_1_catalog | 2934 | 0 | 0 | 0 |
| 20261126090100_working_inventory_2_heats | 619 | 0 | 0 | 0 |
| 20261126090200_working_inventory_3_stock_jx | 966 | 0 | 0 | 0 |
| 20261126090300_working_inventory_4_stock_bc | 809 | 0 | 0 | 0 |
| 20261126090400_working_inventory_5_stock_pv | 816 | 0 | 0 | 0 |
| 20261126090500_working_inventory_6_stock_l2 | 1037 | 0 | 0 | 0 |
| 20261126090600_working_inventory_7_stock_ct | 1015 | 0 | 0 | 0 |
| 20261126090700_working_inventory_8_outlet | 113 | 0 | 0 | 0 |
| 20261126090800_working_inventory_9_retire_demo | 50 | 0 | 0 | 0 |
| 20261126090900_working_inventory_10_machines | 97 | 0 | 0 | 0 |
| 20261201020000_safety_live | 31 | 1 | 0 | 3 |
| 20261201030000_people_assets | 79 | 1 | 0 | 5 |
| 20261201050000_supplier_and_customer_quality | 527 | 13 | 0 | 43 |
| 20261201060000_production_quality | 193 | 5 | 0 | 23 |
| 20261201070000_freight_carriers | 94 | 2 | 0 | 3 |
| 20261206210000_stock_history_wording | 11 | 0 | 0 | 0 |
| 20261206220000_contractor_invitation_indexes | 7 | 0 | 0 | 2 |
| 20261207150000_retire_pipeline | 12 | 0 | 1 | 0 |
| 20261207160000_realistic_processing_times | 84 | 0 | 0 | 0 |
| 20261207170000_demand_shaping_discounts | 10 | 0 | 0 | 1 |
| 20261207180000_spc_alerts_and_limits | 85 | 2 | 0 | 6 |
| 20261207190000_demo_orders_paid_history_invoices | 66 | 0 | 0 | 0 |
| 20261208020000_location_wording | 31 | 0 | 0 | 0 |
| 20261209100000_master_schedule | 19 | 0 | 0 | 0 |
| 20261210080000_order_intake_queue | 51 | 1 | 0 | 3 |
| 20261210090000_order_flow_routing | 44 | 0 | 1 | 4 |
| 20261211090000_processing_units_inches | 36 | 0 | 0 | 0 |

SQL Editor files for the owner to apply are under `src/backend/prisma/upgrades/` (86 files). Phase 1 made no database change.

## Tables no server code reads or writes (B-017)

CommodityPrice, MaintenanceOrderLabor, MaintenanceAttachment, MaintenanceAuditLog, QuoteAcceptance, RFQSource, CustomerTagRequirement, SafetyPolicyDocument, SafetyPolicyAcknowledgement, SafetyLotoProcedure, SafetyEquipmentAsset, SafetyEquipmentGuard, SafetySDSRecord, SafetySDSRevision, SafetyMeeting, SafetyMeetingAttendee, SafetyAudit, SafetyAuditFinding, SafetyPPEMatrix, SafetyAttachment, SafetyJobHazardAnalysis, PosSession, DocumentCounter, RateWindow

## Records kept as one JSON value per row (B-009)

InventoryCatalogItem, InventorySite, InventoryUnit, InventoryTransfer, RfidScanEvent (the second stock list); the order hub tables; StopWorkEvent, StopWorkAudit, StopWorkStep, StopWorkEvidence. The database cannot check any value inside them.

## Every table

| Table | Columns | Foreign keys | Unique | Indexes | Status | Branch | Org | Rows (QA) | Read by | Written by |
|---|---:|---:|---:|---:|---|:-:|:-:|---:|---|---|
| Organization | 17 | 1 | 1 | 1 |  |  |  | 434 | creditControl, customerPricing, orderTax, receiving, … | customers, quickSale, supplierQuality, index, … |
| CustomerPreference | 49 | 1 | 1 | 0 |  |  |  | 3 | customers, specInheritance | customers |
| User | 20 | 3 | 1 | 3 |  | yes | yes | 1029 | accessFacts, jobHistory, opsChecks, orderTax, … | adminLocations, auth, userAccess, users, … |
| Role | 14 | 0 | 1 | 0 |  |  |  | 49 | accessFacts, roleStore, roles | roles |
| UserPermissionOverride | 8 | 1 | 1 | 1 |  |  |  | 0 | accessFacts, roleStore, userAccess | userAccess |
| UserPrimaryRole | 4 | 2 | 0 | 1 |  |  |  | 0 | accessFacts, roleStore, roles, userAccess | userAccess, users |
| UserRoleAssignment | 6 | 2 | 1 | 2 |  |  |  | 0 | accessFacts, roleStore, roles, userAccess, … | userAccess, users |
| UserLocation | 5 | 2 | 1 | 2 |  | yes |  | 246 | adminLocations | adminLocations, users |
| UserDivision | 4 | 2 | 1 | 2 |  |  |  | 0 | nothing | users |
| Division | 7 | 0 | 1 | 0 |  |  | yes | 0 | users | nothing |
| ApprovalRequest | 12 | 1 | 0 | 2 | ApprovalStatus |  | yes | 0 | creditRequests, cockpitService | creditRequests |
| ApprovalDecision | 6 | 2 | 0 | 2 |  |  |  | 0 | nothing | creditRequests |
| AuditLog | 21 | 1 | 0 | 4 |  |  | yes | 19750 | alerts, creditControl, integrationReport, jobGates, … | alerts, creditControl, jobHistory, jobPriority, … |
| Grade | 17 | 0 | 1 | 0 |  |  |  | 69 | lineSpecs, receiving, aiAssistant, coils, … | lineSpecs, grades, index, supabaseSeed, … |
| Product | 21 | 1 | 1 | 1 |  |  |  | 1415 | receiving, aiAssistant, coils, intakeOrders, … | intakePricing, products, index, ecomService |
| Heat | 15 | 4 | 1 | 4 | HeatStatus |  |  | 19 | receiving, aiAssistant, coils, customerQuality, … | documents, heats, index, supabaseSeed |
| Coil | 32 | 8 | 1 | 8 | CoilStatus | yes | yes | 2042 | holds, receiving, stockChanges, transfers, … | holds, receiving, stockChanges, transfers, … |
| Location | 34 | 3 | 1 | 3 |  |  | yes | 168 | jobRouting, orderTax, receiving, templatePlan, … | adminLocations, index, supabaseSeed |
| Inventory | 17 | 2 | 1 | 1 |  | yes |  | 2042 | jobRouting, receiving, transfers, adminLocations, … | holds, receiving, stockChanges, transfers, … |
| MaterialMovement | 16 | 8 | 0 | 8 |  | yes |  | 3757 | orderCloseout, receiving, shippingDocuments, adminLocations, … | receiving, stockChanges, transfers, inventory, … |
| TestResult | 16 | 4 | 0 | 4 |  |  |  | 0 | productionQuality | productionQuality |
| QCHold | 14 | 3 | 0 | 3 | HoldStatus |  |  | 61 | coils, dashboard, opsCockpit, productionQuality, … | holds, transfers, productionQuality, returns, … |
| RFQ | 14 | 2 | 1 | 2 | RFQStatus | yes |  | 178 | adminLocations, aiAssistant, analyticsV1, documents, … | documents, quotes, rfqs, index |
| RFQLine | 12 | 1 | 0 | 1 |  |  |  | 163 | (with its parent) | (with its parent) |
| Quote | 23 | 4 | 2 | 3 | QuoteStatus | yes |  | 173 | adminLocations, aiAssistant, analyticsV1, documents, … | documents, quotes, rfqs, index |
| QuoteLine | 28 | 3 | 0 | 3 |  |  |  | 157 | (with its parent) | (with its parent) |
| Operator | 21 | 3 | 2 | 3 | OperatorStatus | yes |  | 128 | dispatchRun, adminLocations, dispatchRoutes, operationsRoutes, … | adminLocations, staff |
| OperatorSkill | 10 | 1 | 1 | 1 |  |  |  | 131 | staff | staff, training |
| Shift | 13 | 1 | 0 | 2 | ShiftStatus | yes |  | 0 | staff | staff |
| DispatchJob | 24 | 4 | 1 | 4 |  | yes |  | 308 | dispatchRun, jobGates, jobRouting, masterScheduleRun, … | jobPriority, jobRouting, templatePlan, jobs, … |
| DispatchOperation | 26 | 4 | 1 | 5 |  | yes |  | 463 | dispatchRun, masterScheduleRun, queueMoves, workCenterGuard, … | dispatchRun, queueMoves, jobs, operationsRoutes, … |
| DispatchTimeLog | 11 | 1 | 0 | 3 |  |  |  | 387 | costing, jobs, operationsRoutes, staff, … | jobGates, jobs, operationsRoutes |
| JobInspection | 18 | 2 | 1 | 3 |  |  |  | 334 | jobGates, materialTrackingRoutes, productionQuality, qcRoutes | qcRoutes |
| WorkCenterType | 13 | 0 | 0 | 0 |  |  |  | 56 | costing, stepEstimate, templatePlan, workCenterGuard, … | dispatchRoutes |
| WorkCenter | 10 | 1 | 1 | 1 |  | yes |  | 404 | dispatchRun, masterScheduleRun, queueMoves, templatePlan, … | dispatchRoutes, workCenters, index |
| Job | 44 | 7 | 1 | 7 | JobStatus |  |  | 809 | jobGates, jobHistory, jobNumbers, jobPriority, … | jobGates, jobHistory, jobPriority, queueMoves, … |
| JobBoardPosition | 5 | 1 | 0 | 0 |  |  |  | 5 | jobs | jobs |
| Order | 28 | 5 | 1 | 5 | OrderStatus | yes |  | 2911 | creditControl, orderCloseout, shippingDocuments, adminLocations, … | creditControl, documents, intakeOrders, onlineOrders, … |
| OrderLine | 38 | 5 | 0 | 5 |  |  |  | 2940 | jobNumbers, orderCloseout, receiving, stockChanges, … | receiving, intakeOrders, orders, purchaseOrders, … |
| OrderLineAllocation | 5 | 2 | 0 | 2 |  |  |  | 146 | holds, jobRouting, orderCloseout, shippingDocuments, … | stockChanges, orders, shipments |
| WorkOrder | 20 | 4 | 1 | 4 | WOStatus |  |  | 143 | costing, documents, jobs, productionQuality, … | documents, workOrders |
| WorkOrderOutput | 9 | 2 | 0 | 2 |  |  |  | 176 | ledger | stockChanges |
| Shipment | 31 | 4 | 1 | 4 | ShipmentStatus | yes |  | 1332 | orderCloseout, shippingDocuments, adminLocations, aiAssistant, … | documents, freight, orders, shipments, … |
| ShipmentItem | 6 | 2 | 0 | 2 |  |  |  | 1303 | orderCloseout, shipments | shipments, index |
| ShipmentStop | 12 | 1 | 0 | 1 |  |  |  | 0 | freight | freight |
| Invoice | 17 | 3 | 1 | 3 | InvoiceStatus |  |  | 1463 | creditControl, orderCloseout, creditRequests, customerQuality, … | documents, quickSale, index, billing |
| InvoiceLine | 11 | 2 | 0 | 2 |  |  |  | 1482 | orderCloseout, quickSale, returns, billing, … | nothing |
| DocumentBlob | 3 | 1 | 0 | 0 |  |  |  | 1 | documents, customerRoutes | nothing |
| Payment | 8 | 1 | 0 | 1 |  |  |  | 1238 | quickSale, cockpitService, ledger | quickSale, index, billing |
| Document | 18 | 1 | 0 | 1 |  |  | yes | 6 | aiAssistant, documents, customerRoutes, portalService | documents |
| DocumentLink | 6 | 1 | 0 | 2 |  |  |  | 1 | customerQuality, documents | documents |
| CommodityPrice | 8 | 0 | 0 | 1 |  |  |  | 0 | nothing | nothing |
| BomRecipe | 15 | 0 | 0 | 4 | BomRecipeStatus |  |  | 15 | jobGates, bomV1, jobs | bomV1 |
| BomOperation | 11 | 1 | 0 | 1 |  |  |  | 23 | bomV1, optimizationV1 | nothing |
| Asset | 35 | 4 | 1 | 6 | AssetStatus |  |  | 289 | workCenterGuard, adminLocations, assets, maintenance, … | assets, maintenance, peopleAssets |
| AssetType | 12 | 0 | 1 | 1 |  |  |  | 2 | assets | assets |
| AssetComponent | 14 | 1 | 0 | 1 | ComponentStatus |  |  | 0 | (with its parent) | (with its parent) |
| MeterReading | 9 | 1 | 0 | 2 |  |  |  | 0 | nothing | maintenance |
| MaintenanceOrder | 47 | 4 | 1 | 8 | MaintenanceOrderStatus |  |  | 2 | aiAssistant, maintenance, maintenanceOrders, productionQuality, … | maintenanceOrders, productionQuality, peopleAssets |
| MaintenanceTask | 12 | 1 | 0 | 1 | TaskStatus |  |  | 0 | (with its parent) | (with its parent) |
| MaintenanceOrderPart | 12 | 2 | 0 | 2 |  |  |  | 0 | maintenance | maintenance |
| MaintenanceOrderLabor | 11 | 1 | 0 | 1 |  |  |  | 0 | nothing | nothing |
| MaintenanceAttachment | 10 | 1 | 0 | 1 |  |  |  | 0 | nothing | nothing |
| PMTemplate | 20 | 1 | 1 | 1 |  |  |  | 1 | maintenance | maintenance |
| PMSchedule | 15 | 2 | 0 | 4 | PMScheduleStatus |  |  | 0 | maintenance, peopleAssets | maintenance, peopleAssets |
| DowntimeRecord | 18 | 1 | 0 | 3 |  |  |  | 0 | maintenance | maintenance |
| SparePart | 23 | 1 | 1 | 2 |  |  |  | 0 | maintenance | maintenance |
| SparePartTransaction | 10 | 1 | 0 | 2 |  |  |  | 0 | maintenance | maintenance |
| MaintenanceAuditLog | 13 | 0 | 0 | 3 |  |  |  | 0 | nothing | nothing |
| CustomerPricingTier | 16 | 1 | 1 | 0 |  |  |  | 71 | customerPricing, customers, intakePricing, portalService, … | customers, index |
| PricingRecommendation | 31 | 0 | 0 | 0 |  | yes |  | 0 | nothing | pricingIntelligenceService |
| PricingOverride | 17 | 0 | 0 | 0 |  |  |  | 0 | nothing | pricingIntelligenceService |
| QuoteAcceptance | 11 | 0 | 1 | 0 |  |  |  | 0 | nothing | nothing |
| RFQSource | 11 | 0 | 1 | 0 |  |  |  | 0 | nothing | nothing |
| PricingAnalytics | 17 | 0 | 1 | 0 |  | yes |  | 0 | pricingIntelligenceService | nothing |
| DropTag | 54 | 7 | 1 | 9 | DropTagStatus |  | yes | 11 | materialTrackingRoutes, dropTagListingService, dropTagService, scanService, … | dropTagListingService, dropTagService, scanService |
| DropTagListing | 27 | 2 | 1 | 3 | DropTagListingStatus |  | yes | 1 | adminLocations, dropTagListingService | dropTagListingService |
| Package | 30 | 4 | 1 | 5 | PackageStatus |  | yes | 17 | shippingDocuments, adminLocations, materialTrackingRoutes, dropTagService, … | dropTagService, scanService |
| PackageItem | 15 | 1 | 0 | 3 |  |  |  | 13 | dropTagService | dropTagService |
| TagIdentifier | 6 | 1 | 1 | 1 |  |  |  | 0 | scanService | scanService |
| LabelTemplate | 17 | 0 | 1 | 2 |  |  | yes | 0 | templateService | templateService |
| TraceEvent | 23 | 1 | 1 | 8 |  | yes |  | 89 | heats, materialTrackingRoutes, productionQuality | materialTrackingRoutes, dropTagService |
| CustomerTagRequirement | 19 | 1 | 1 | 0 |  |  |  | 0 | nothing | nothing |
| Partner | 19 | 1 | 1 | 3 | PartnerStatus |  | yes | 9 | partnerAuth, partnerRateLimit, adminRoutes, webhookService | partnerAuth, adminRoutes |
| PartnerApiKey | 14 | 1 | 0 | 3 | ApiKeyStatus |  |  | 22 | partnerAuth, adminRoutes | partnerAuth, adminRoutes |
| PartnerWebhook | 13 | 1 | 0 | 2 | WebhookStatus |  |  | 17 | webhookRoutes, webhookService | webhookRoutes, webhookService |
| WebhookDelivery | 15 | 1 | 1 | 5 | WebhookDeliveryStatus |  |  | 4015 | integrationReport, opsChecks, integrations, webhookRoutes, … | webhookService |
| PartnerApiLog | 15 | 1 | 0 | 5 |  |  |  | 179 | adminRoutes | partnerAuth |
| SafetyPolicyDocument | 24 | 1 | 1 | 3 | PolicyStatus |  | yes | 0 | nothing | nothing |
| SafetyPolicyAcknowledgement | 7 | 1 | 1 | 1 |  |  |  | 0 | nothing | nothing |
| SafetyTrainingCourse | 20 | 0 | 1 | 2 |  |  | yes | 0 | safety, training | safety, training |
| SafetyTrainingAssignment | 12 | 1 | 1 | 3 | TrainingAssignmentStatus |  | yes | 0 | safety, training | safety, training |
| SafetyTrainingCompletion | 16 | 2 | 1 | 3 |  |  |  | 0 | training | safety, training |
| SafetyIncident | 38 | 0 | 1 | 5 | IncidentStatus | yes | yes | 0 | safety, cockpitService | safety |
| SafetyIncidentInvestigation | 23 | 1 | 1 | 2 |  |  |  | 0 | nothing | safety |
| SafetyInjuryDetails | 14 | 1 | 1 | 0 |  |  |  | 0 | nothing | safety |
| SafetyCorrectiveAction | 33 | 4 | 1 | 9 | CapaStatus | yes | yes | 0 | safety | safety |
| SafetyInspectionTemplate | 16 | 0 | 1 | 2 |  |  | yes | 0 | safety | safety |
| SafetyInspection | 26 | 1 | 1 | 6 | InspectionStatus | yes | yes | 0 | safety | safety |
| SafetyInspectionDefect | 16 | 1 | 0 | 2 | DefectStatus |  |  | 0 | safety | safety |
| SafetyPermit | 32 | 0 | 1 | 4 | PermitStatus | yes | yes | 0 | safety | safety |
| SafetyPermitLoto | 12 | 1 | 1 | 0 |  |  |  | 0 | safety | safety |
| SafetyPermitHotWork | 16 | 1 | 1 | 0 |  |  |  | 0 | safety | safety |
| SafetyPermitElectrical | 14 | 1 | 1 | 0 |  |  |  | 0 | safety | safety |
| SafetyPermitConfinedSpace | 15 | 1 | 1 | 0 |  |  |  | 0 | safety | safety |
| SafetyPermitSignoff | 9 | 1 | 0 | 2 |  |  |  | 0 | nothing | safety |
| SafetyLotoProcedure | 26 | 0 | 1 | 2 | PolicyStatus |  | yes | 0 | nothing | nothing |
| SafetyObservation | 25 | 0 | 1 | 4 |  | yes | yes | 0 | safety | safety |
| SafetyStopWorkEvent | 28 | 0 | 1 | 3 | StopWorkStatus | yes | yes | 0 | cockpitService | nothing |
| SafetyEquipmentAsset | 25 | 0 | 1 | 3 |  | yes | yes | 0 | nothing | nothing |
| SafetyEquipmentGuard | 12 | 1 | 0 | 1 |  |  |  | 0 | nothing | nothing |
| SafetySDSRecord | 23 | 0 | 0 | 3 |  |  | yes | 0 | nothing | nothing |
| SafetySDSRevision | 11 | 1 | 1 | 1 |  |  |  | 0 | nothing | nothing |
| SafetyMeeting | 19 | 0 | 1 | 3 |  | yes | yes | 0 | nothing | nothing |
| SafetyMeetingAttendee | 7 | 1 | 1 | 1 |  |  |  | 0 | nothing | nothing |
| SafetyAudit | 21 | 0 | 1 | 3 | AuditStatus |  | yes | 0 | nothing | nothing |
| SafetyAuditFinding | 14 | 1 | 0 | 2 | AuditFindingStatus |  |  | 0 | nothing | nothing |
| SafetyContractorCompany | 16 | 0 | 1 | 2 |  |  | yes | 0 | contractors | contractors |
| SafetyContractorWorker | 14 | 1 | 0 | 2 |  |  |  | 0 | contractors | contractors |
| SafetyVisitorSignIn | 23 | 2 | 0 | 4 |  | yes | yes | 0 | contractors | contractors |
| SafetyPPEMatrix | 12 | 0 | 1 | 0 |  |  | yes | 0 | nothing | nothing |
| SafetyAttachment | 15 | 4 | 0 | 4 |  |  | yes | 0 | nothing | nothing |
| SafetyAuditEvent | 20 | 0 | 0 | 5 |  |  | yes | 0 | safety | safety |
| SafetyElectronicSignature | 18 | 0 | 0 | 3 |  |  | yes | 0 | nothing | safety |
| SafetyJobHazardAnalysis | 25 | 0 | 2 | 2 | PolicyStatus | yes | yes | 0 | nothing | nothing |
| Address | 17 | 1 | 0 | 1 |  |  | yes | 4 | nothing | index |
| SimulationScenario | 12 | 0 | 0 | 1 |  | yes |  | 1 | simulationService | index, simulationService |
| ForecastSnapshot | 6 | 0 | 0 | 1 |  |  |  | 0 | forecastService | forecastService |
| ExecutiveDecision | 19 | 0 | 1 | 2 |  |  |  | 3 | cockpitService, decisionService | index, decisionService |
| IntakeContact | 10 | 0 | 1 | 1 |  |  |  | 4 | orderHubStore, index | orderHubStore, index |
| IntakeRfq | 11 | 1 | 0 | 2 |  |  |  | 3 | orderHubStore, index | orderHubStore, index |
| IntakeQuote | 10 | 2 | 0 | 3 |  |  |  | 1 | orderHubStore, index | orderHubStore, index |
| IntakeOrder | 12 | 2 | 0 | 3 |  | yes |  | 2 | orderHubStore, index | orderHubStore, index |
| IntakeJob | 9 | 1 | 0 | 2 |  | yes |  | 1 | orderHubStore, index | orderHubStore, index |
| PosSession | 9 | 0 | 0 | 1 |  |  |  | 0 | nothing | nothing |
| StopWorkEvent | 10 | 0 | 1 | 2 |  |  |  | 0 | stopWorkStore | nothing |
| StopWorkAudit | 5 | 0 | 0 | 1 |  |  |  | 0 | stopWorkStore | stopWorkStore |
| StopWorkStep | 7 | 0 | 0 | 1 |  |  |  | 0 | stopWorkStore | stopWorkStore |
| StopWorkEvidence | 4 | 0 | 0 | 1 |  |  |  | 0 | stopWorkStore | stopWorkStore |
| DispatchDivision | 6 | 0 | 0 | 0 |  |  |  | 3 | dispatchRoutes | dispatchRoutes |
| ExceptionEvent | 11 | 0 | 0 | 2 |  | yes |  | 8 | eventsV1, spcWatch | eventsV1, index, spcWatch |
| InventoryCatalogItem | 3 | 0 | 0 | 0 |  |  |  | 8 | inventoryV1Store | inventoryV1Store |
| InventorySite | 5 | 0 | 0 | 0 |  |  |  | 13 | inventoryV1Store | inventoryV1Store |
| InventoryUnit | 9 | 0 | 0 | 3 |  | yes |  | 15 | inventoryV1Store | inventoryV1Store |
| InventoryTransfer | 5 | 0 | 0 | 1 |  |  |  | 3 | inventoryV1Store | inventoryV1Store |
| RfidScanEvent | 5 | 0 | 0 | 2 |  |  |  | 5 | inventoryV1Store | inventoryV1Store |
| InventoryAdjustment | 4 | 0 | 0 | 1 |  |  |  | 0 | nothing | inventoryV1Store |
| PrintQueueJob | 12 | 0 | 0 | 3 |  | yes |  | 470 | printAutomationService | printAutomationService |
| PriceLevel | 5 | 0 | 0 | 0 |  |  |  | 4 | customerPricing, intakePricing, ecomService | index |
| SalesTaxRate | 3 | 0 | 0 | 0 |  |  |  | 4 | orderTax, quickSale, taxRates, ecomService | taxRates, index |
| ProcessingOperation | 13 | 0 | 1 | 1 |  |  |  | 10 | templatePlan, intakeProcessing, processingRecipes, ecomService | processingRecipes, index |
| ProcessingTemplate | 6 | 0 | 0 | 1 |  |  |  | 6 | intakeOrders, intakeProcessing, processingRecipes | processingRecipes, index |
| OrderIntake | 19 | 0 | 0 | 2 |  |  |  | 0 | orderIntake | orderIntake |
| OnlineOrder | 17 | 0 | 1 | 1 |  |  |  | 109 | compressionMetrics, onlineOrders, ecomService, orderIntake, … | onlineOrders, index, ecomService |
| Remnant | 30 | 0 | 1 | 3 |  |  |  | 10 | remnantService | index, remnantService |
| StoreListing | 14 | 1 | 0 | 0 |  |  |  | 1408 | nothing | index, ecomService |
| ProcessingRecipe | 23 | 0 | 1 | 1 |  |  |  | 12 | stepEstimate, processingRecipes | processingRecipes, index |
| RecipeRoutingTemplate | 5 | 0 | 0 | 0 |  |  |  | 6 | processingRecipes | index |
| AppSetting | 3 | 0 | 0 | 0 |  |  |  | 36 | masterScheduleRun, retention, settings, ledger, … | settings, onlineSettings, processingRecipes, ledger, … |
| DemandSuggestionEvent | 13 | 0 | 0 | 3 |  |  |  | 1268 | demandShaping | demandShaping, index |
| DocumentCounter | 3 | 0 | 0 | 0 |  |  |  | 18 | nothing | nothing |
| RequestKey | 8 | 0 | 1 | 1 |  |  |  | 119 | integrationReport, requestKeys | integrationReport, requestKeys |
| RateWindow | 3 | 0 | 0 | 1 |  |  |  | 1123 | nothing | nothing |
| StockTransfer | 19 | 4 | 1 | 4 |  | yes |  | 215 | jobRouting, transfers, adminLocations, documents, … | jobGates, jobRouting, transfers, documents |
| StockTransferLine | 9 | 2 | 1 | 1 |  |  |  | 221 | transfers, ledger | transfers |
| LedgerAccount | 12 | 0 | 1 | 0 |  |  |  | 103 | ledger, ledgerReports | ledger |
| LedgerMapping | 6 | 0 | 0 | 0 |  |  |  | 17 | ledger | ledger |
| LedgerPeriod | 13 | 0 | 1 | 0 |  |  |  | 1 | ledger, ledgerReports | ledger |
| LedgerEvent | 12 | 0 | 1 | 3 |  | yes |  | 3611 | ledger, ledgerReports | ledger |
| JournalEntry | 21 | 2 | 2 | 5 |  | yes |  | 5895 | ledger, ledgerReports | ledger |
| JournalLine | 14 | 2 | 1 | 5 |  | yes |  | 12188 | ledger | ledger |
| LedgerExternalAccount | 8 | 0 | 1 | 0 |  |  |  | 0 | ledgerReports | ledgerReports |
| LedgerExportBatch | 16 | 0 | 1 | 1 |  |  |  | 0 | ledgerReports | ledgerReports |
| LedgerExportItem | 4 | 1 | 1 | 1 |  |  |  | 0 | ledgerReports | ledgerReports |
| LedgerReconciliation | 7 | 0 | 0 | 1 |  |  |  | 17 | opsChecks, ledgerReports | ledgerReports |
| FreightCarrier | 16 | 0 | 1 | 0 |  |  |  | 0 | freight | freight |
| FreightCarrierRate | 26 | 1 | 0 | 1 |  |  |  | 0 | freight | freight |
| SafetyWorkHours | 10 | 0 | 1 | 1 |  | yes | yes | 0 | safety | safety |
| InspectionPlan | 12 | 0 | 1 | 1 |  |  |  | 0 | productionQuality | productionQuality |
| InspectionCharacteristic | 15 | 1 | 0 | 1 |  |  |  | 0 | productionQuality, spcWatch | productionQuality |
| InspectionRecord | 17 | 1 | 1 | 7 |  | yes |  | 0 | productionQuality, spcWatch | productionQuality |
| InspectionMeasurement | 8 | 2 | 0 | 2 |  |  |  | 0 | productionQuality, spcWatch | nothing |
| SpcControlLimit | 18 | 1 | 1 | 0 |  |  |  | 0 | productionQuality, spcWatch | productionQuality |
| SpcViolation | 22 | 2 | 1 | 4 |  |  |  | 0 | productionQuality, spcWatch | productionQuality, spcWatch |
| Nonconformance | 41 | 0 | 1 | 9 |  | yes |  | 0 | customerQuality, productionQuality | productionQuality |
| ContractorInvitation | 22 | 3 | 1 | 4 |  | yes | yes | 0 | contractors | contractors |
| SupplierProfile | 13 | 0 | 1 | 1 |  |  | yes | 32 | supplierQuality | supplierQuality |
| SupplierContact | 11 | 0 | 0 | 1 |  |  | yes | 0 | supplierQuality | supplierQuality |
| SupplierCertification | 10 | 0 | 0 | 2 |  |  | yes | 0 | supplierQuality | supplierQuality |
| SupplierApprovalEvent | 7 | 0 | 0 | 1 |  |  | yes | 0 | supplierQuality | supplierQuality |
| IncomingInspection | 26 | 0 | 2 | 7 |  | yes |  | 0 | supplierQuality | supplierQuality |
| SupplierNonconformance | 25 | 1 | 1 | 5 |  | yes |  | 0 | supplierQuality | supplierQuality |
| Scar | 24 | 1 | 1 | 4 |  |  | yes | 0 | supplierQuality | customerQuality, supplierQuality |
| EightDStep | 10 | 2 | 2 | 0 |  |  |  | 0 | eightDStore | eightDStore, supplierQuality |
| SupplierScorecard | 21 | 0 | 1 | 1 |  |  |  | 0 | supplierQuality | nothing |
| CustomerClaim | 33 | 0 | 1 | 6 |  | yes |  | 0 | customerQuality | customerQuality |
| CorrectiveActionRequest | 23 | 1 | 1 | 3 |  | yes | yes | 0 | customerQuality | customerQuality |
| CarClaimLink | 3 | 2 | 0 | 1 |  |  |  | 0 | nothing | customerQuality |
| CarAction | 10 | 1 | 0 | 1 |  |  | yes | 0 | nothing | customerQuality |

