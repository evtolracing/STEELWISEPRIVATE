# API inventory

Generated 2026-12-07 by `qa/tools/excellence-docs.mjs` at commit fbe602a. Do not edit by hand: change the source and rerun.

928 routes in 87 route files, served at 89 mount points. 514 change data.

## What the columns mean

- **Tested OK**: the route returned a success at least once during the full gate run of this session (from server request logs). A route that only ever returned a refusal is not counted.
- **Tx**: the handler uses a database transaction. **Writes**: database changes written in the handler itself (a handler that calls a service shows 0).
- **No limit**: the handler has a list query with no row limit. **Record**: the handler writes an audit or history record.
- These are counts from reading the code by pattern. They locate candidates; they do not prove a defect.

## Totals

| Measure | Count |
|---|---:|
| Routes that returned a success in a test | 706 of 928 |
| Changing routes that returned a success in a test | 353 of 514 |
| Changing handlers with two or more database writes and no transaction | 27 |
| Read routes with a list query that has no row limit | 87 |
| Handlers with no try/catch of their own | 455 (many use a shared wrapper) |
| Routes that use raw SQL | 13 |
| Calls the screens make that have no server route | 0 |

## Reply shapes

Three shapes are in use: a bare record or list (most older routes), `{ data, meta }` (order entry, products search), and `{ success, data }` or `{ success, error }` (dispatch, operations, order hub). Finding E-021.

## Changing handlers with several writes and no transaction (B-010)

| Route | Writes | File |
|---|---:|---|
| `POST /api/orders/intake/:id/submit` | 3 | intakeOrders.js:494 |
| `POST /api/demand-shaping/suggestions` | 2 | demandShaping.js:128 |
| `POST /api/work-orders/make-missing-jobs` | 4 | workOrders.js:79 |
| `POST /api/returns/credit-requests/:id/reject` | 3 | creditRequests.js:227 |
| `POST /api/returns/credit-requests/:id/cancel` | 2 | creditRequests.js:239 |
| `DELETE /api/v1/dispatch/work-center-types/:id` | 2 | dispatchRoutes.js:180 |
| `POST /api/safety/hours` | 2 | safety.js:232 |
| `PATCH /api/safety/incidents/:id` | 2 | safety.js:339 |
| `PUT /api/safety/incidents/:id/investigation` | 4 | safety.js:383 |
| `PUT /api/safety/incidents/:id/injury` | 3 | safety.js:418 |
| `PATCH /api/safety/corrective-actions/:id` | 2 | safety.js:505 |
| `POST /api/safety/inspection-templates` | 2 | safety.js:552 |
| `POST /api/safety/inspections` | 2 | safety.js:600 |
| `POST /api/safety/inspections/:id/complete` | 2 | safety.js:631 |
| `POST /api/safety/inspections/:id/defects` | 2 | safety.js:650 |
| `PATCH /api/safety/permits/:id` | 2 | safety.js:772 |
| `POST /api/safety/permits/:id/signoffs` | 2 | safety.js:812 |
| `POST /api/safety/training/assignments/:id/complete` | 3 | safety.js:1003 |
| `PUT /api/supplier-quality/nonconformances/:id` | 2 | supplierQuality.js:608 |
| `PUT /api/supplier-quality/scars/:id` | 2 | supplierQuality.js:745 |
| `POST /api/customer-quality/cars/:id/scar` | 3 | customerQuality.js:577 |
| `POST /api/assets/seed-from-work-centers` | 2 | assets.js:66 |
| `PATCH /api/training/assignments/:id` | 3 | training.js:175 |
| `PUT /api/training/matrix/skill` | 2 | training.js:366 |
| `POST /api/contractors/sign-ins/:id/sign-out` | 2 | contractors.js:347 |
| `POST /api/maintenance/pm-schedules` | 2 | maintenance.js:91 |
| `POST /api/ops-cockpit/recommendations/accept` | 3 | opsCockpit.js:528 |

## Read routes with an unlimited list query (B-012)

| Route | File |
|---|---|
| `GET /api/auth/me` | auth.js:200 |
| `GET /api/users/roles/list` | roles.js:70 |
| `GET /api/users/:id/access` | userAccess.js:40 |
| `GET /api/users/locations` | users.js:564 |
| `GET /api/users/divisions` | users.js:582 |
| `GET /api/grades` | grades.js:24 |
| `GET /api/products` | products.js:40 |
| `GET /api/heats/:heatNumber/trace` | heats.js:221 |
| `GET /api/coils/:id/history` | coils.js:116 |
| `GET /api/inventory/locations` | inventory.js:278 |
| `GET /api/orders/online` | onlineOrders.js:55 |
| `GET /api/ecom/branches` | ecom.js:37 |
| `GET /api/processing-recipes` | processingRecipes.js:67 |
| `GET /api/processing-recipes/routing-templates` | processingRecipes.js:81 |
| `GET /api/demand-shaping/analytics` | demandShaping.js:191 |
| `GET /api/processing/operations` | intakeProcessing.js:20 |
| `GET /api/processing/templates` | intakeProcessing.js:43 |
| `GET /api/shipments/freight/carriers` | freight.js:76 |
| `GET /api/shipments/shippable` | shipments.js:195 |
| `GET /api/shipments/:id/items` | shipments.js:309 |
| `GET /api/returns/summary` | returns.js:123 |
| `GET /api/tax-rates` | taxRates.js:8 |
| `GET /api/customers/preferences/list` | customers.js:86 |
| `GET /api/work-centers` | workCenters.js:9 |
| `GET /api/work-centers/:id/schedule` | workCenters.js:129 |
| `GET /api/jobs/overview` | jobs.js:254 |
| `GET /api/jobs/sla-risk` | jobs.js:364 |
| `GET /api/documents/entity/:entityType/:entityId` | documents.js:222 |
| `GET /api/pos/quick-sale/daily-stats` | quickSale.js:314 |
| `GET /api/v1/bom/recipes` | bomV1.js:126 |
| `GET /api/v1/analytics/ops-forecast` | analyticsV1.js:12 |
| `GET /api/v1/analytics/rfq-funnel` | analyticsV1.js:126 |
| `GET /api/v1/analytics/work-centers/utilization` | analyticsV1.js:227 |
| `GET /api/v1/events/exceptions/stats` | eventsV1.js:91 |
| `GET /api/v1/jobs/overview` | jobs.js:254 |
| `GET /api/v1/jobs/sla-risk` | jobs.js:364 |
| `GET /api/v1/work-centers` | workCenters.js:9 |
| `GET /api/v1/work-centers/:id/schedule` | workCenters.js:129 |
| `GET /api/v1/dispatch/work-center-types` | dispatchRoutes.js:77 |
| `GET /api/v1/dispatch/locations` | dispatchRoutes.js:437 |
| `GET /api/v1/dispatch/work-centers` | dispatchRoutes.js:457 |
| `GET /api/v1/dispatch/operators` | dispatchRoutes.js:486 |
| `GET /api/v1/dispatch/queue` | dispatchRoutes.js:598 |
| `GET /api/v1/dispatch/stats` | dispatchRoutes.js:720 |
| `GET /api/v1/operations/long-running` | operationsRoutes.js:124 |
| `GET /api/v1/operations/time-entries` | operationsRoutes.js:159 |
| `GET /api/v1/operations/:id/time-logs` | operationsRoutes.js:531 |
| `GET /api/safety/lookups` | safety.js:130 |
| `GET /api/safety/incidents/:id` | safety.js:318 |
| `GET /api/safety/inspection-templates` | safety.js:548 |
| `GET /api/safety/inspections/:id` | safety.js:594 |
| `GET /api/safety/training/courses` | safety.js:918 |
| `GET /api/safety/training/summary` | safety.js:960 |
| `GET /api/sales/dashboard/leaderboard` | salesRoutes.js:228 |
| `GET /api/staff/operators` | staff.js:48 |
| `GET /api/staff/operators/:id/skills` | staff.js:347 |
| `GET /api/staff/shifts` | staff.js:470 |
| `GET /api/staff/available` | staff.js:652 |
| `GET /api/qc/inspectors` | qcRoutes.js:458 |
| `GET /api/supplier-quality/summary` | supplierQuality.js:37 |
| `GET /api/supplier-quality/scorecards` | supplierQuality.js:876 |
| `GET /api/customer-quality/summary` | customerQuality.js:31 |
| `GET /api/customer-quality/options` | customerQuality.js:47 |
| `GET /api/production-quality/options` | productionQuality.js:64 |
| `GET /api/material-tracking/custody-log` | materialTrackingRoutes.js:79 |
| `GET /api/material-tracking/jobs/:jobId/tags` | materialTrackingRoutes.js:179 |
| `GET /api/material-tracking/jobs/:jobId/packages` | materialTrackingRoutes.js:201 |
| `GET /api/material-tracking/jobs/:jobId/timeline` | materialTrackingRoutes.js:224 |
| `GET /api/maintenance-orders/assets/list` | maintenanceOrders.js:51 |
| `GET /api/assets/types` | assets.js:53 |
| `GET /api/training/courses` | training.js:59 |
| `GET /api/training/people` | training.js:103 |
| `GET /api/training/matrix` | training.js:331 |
| `GET /api/contractors/locations` | contractors.js:32 |
| `GET /api/contractors/hosts` | contractors.js:39 |
| `GET /api/contractors/companies` | contractors.js:60 |
| `GET /api/contractors/workers` | contractors.js:121 |
| `GET /api/maintenance/pm-templates` | maintenance.js:28 |
| `GET /api/maintenance/pm-schedules` | maintenance.js:69 |
| `GET /api/maintenance/parts` | maintenance.js:179 |
| `GET /api/maintenance/parts/reorder` | maintenance.js:192 |
| `GET /api/maintenance/parts/:id/transactions` | maintenance.js:228 |
| `GET /api/ops-cockpit` | opsCockpit.js:29 |
| `GET /api/v1/partner/customer/orders/:id/milestones` | partner/customerRoutes.js:161 |
| `GET /api/v1/partner/carrier/performance` | partner/carrierRoutes.js:145 |
| `GET /api/v1/partner/webhooks` | partner/webhookRoutes.js:36 |
| `GET /api/v1/admin/partners/:id/usage` | partner/adminRoutes.js:277 |

## Every route, by route file

### auth.js (5 routes, 254 lines)

Mounted at /api/auth. Tables: User, AuditLog, Location.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/auth/login` | yes | 6 | yes |  | yes |  |
| `POST /api/auth/register` | yes |  |  |  |  |  |
| `PUT /api/auth/password` | yes | 2 | yes |  | yes |  |
| `POST /api/auth/logout-all` | yes | 2 | yes |  | yes |  |
| `GET /api/auth/me` | yes |  |  | yes |  |  |

### roles.js (8 routes, 206 lines)

Mounted at /api/users/roles. Tables: Role, User, UserRoleAssignment, UserPrimaryRole, AuditLog.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/users/roles/catalog` | yes |  |  |  |  |  |
| `GET /api/users/roles/list` | yes |  |  | yes |  |  |
| `GET /api/users/roles/:id` | yes |  |  |  |  |  |
| `GET /api/users/roles/:id/history` | yes |  |  |  |  | requireRole() |
| `POST /api/users/roles` | yes | 2 | yes | yes |  | requireRole('SUPER_ADMIN','TENANT_OWNER') |
| `PUT /api/users/roles/:id` | yes |  |  |  |  | requireRole('SUPER_ADMIN','TENANT_OWNER') |
| `POST /api/users/roles/:id/reset` | yes |  |  |  |  | requireRole('SUPER_ADMIN','TENANT_OWNER') |
| `DELETE /api/users/roles/:id` | yes | 1 | yes |  |  | requireRole('SUPER_ADMIN','TENANT_OWNER') |

### userAccess.js (3 routes, 170 lines)

Mounted at /api/users. Tables: User, UserPrimaryRole, UserRoleAssignment, UserPermissionOverride, AuditLog.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/users/:id/access` | yes |  |  | yes |  |  |
| `PUT /api/users/:id/access` | yes | 8 | yes |  | yes | requireRole('SUPER_ADMIN','TENANT_OWNER','ADMIN','BRANCH_MAN |
| `GET /api/users/:id/access/history` | yes |  |  |  |  |  |

### users.js (9 routes, 649 lines)

Mounted at /api/users. Tables: User, AuditLog, UserRoleAssignment, UserLocation, UserDivision, UserPrimaryRole, Location, Division.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/users` | yes |  |  |  |  |  |
| `GET /api/users/:id` | yes |  |  |  |  |  |
| `POST /api/users` | yes | 2 | yes |  | yes | requireRole('SUPER_ADMIN','TENANT_OWNER','ADMIN','BRANCH_MAN |
| `PUT /api/users/:id` | yes | 9 | yes |  | yes | requireRole('SUPER_ADMIN','TENANT_OWNER','ADMIN','BRANCH_MAN |
| `DELETE /api/users/:id` | yes | 2 | yes |  | yes | requireRole('SUPER_ADMIN','TENANT_OWNER','ADMIN') |
| `POST /api/users/:id/reset-password` | yes | 2 | yes |  | yes | requireRole('SUPER_ADMIN','TENANT_OWNER','ADMIN') |
| `GET /api/users/enums/roles` | yes |  |  |  |  |  |
| `GET /api/users/locations` |  |  |  | yes |  |  |
| `GET /api/users/divisions` |  |  |  | yes |  |  |

### grades.js (4 routes, 93 lines)

Mounted at /api/grades. Tables: Grade.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/grades` | yes |  |  | yes |  |  |
| `GET /api/grades/:id` |  |  |  |  |  |  |
| `POST /api/grades` | yes | 1 |  |  |  |  |
| `PUT /api/grades/:id` | yes | 1 |  |  |  |  |

### products.js (6 routes, 139 lines)

Mounted at /api/products. Tables: Product, Grade.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/products` | yes |  |  | yes |  |  |
| `GET /api/products/search` | yes |  |  |  |  |  |
| `GET /api/products/categories` | yes |  |  |  |  |  |
| `GET /api/products/:id` | yes |  |  |  |  |  |
| `POST /api/products` | yes | 1 | yes |  |  |  |
| `PUT /api/products/:id` | yes | 1 | yes |  |  |  |

### heats.js (7 routes, 271 lines)

Mounted at /api/heats. Tables: Heat, Organization, Coil, MaterialMovement, TraceEvent.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/heats` | yes |  |  |  |  |  |
| `GET /api/heats/mills` | yes |  |  |  |  |  |
| `GET /api/heats/provenance/:identifier` |  |  |  |  |  |  |
| `GET /api/heats/:id` | yes |  |  |  |  |  |
| `POST /api/heats` | yes | 1 |  |  |  |  |
| `PUT /api/heats/:id` | yes | 1 |  |  |  |  |
| `GET /api/heats/:heatNumber/trace` | yes |  |  | yes |  |  |

### coils.js (8 routes, 286 lines)

Mounted at /api/coils. Tables: Coil, MaterialMovement, QCHold, OrderLineAllocation, Heat, Grade, Organization, Location, Product, User, Inventory, AuditLog.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/coils` | yes |  |  |  |  |  |
| `GET /api/coils/number/:coilNumber` |  |  |  |  |  |  |
| `GET /api/coils/:id` | yes |  |  |  |  |  |
| `GET /api/coils/:id/history` | yes |  |  | yes |  |  |
| `POST /api/coils` |  | 1 |  |  |  |  |
| `PUT /api/coils/:id` | yes | 3 | yes |  | yes |  |
| `POST /api/coils/:id/hold` | yes |  | yes |  |  |  |
| `POST /api/coils/:id/release` | yes |  | yes |  |  |  |

### inventory.js (17 routes, 421 lines)

Mounted at /api/inventory. Tables: Inventory, Coil, Location, MaterialMovement, StockTransfer.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/inventory` | yes |  |  |  |  |  |
| `GET /api/inventory/search` | yes |  |  |  |  |  |
| `GET /api/inventory/summary` | yes |  |  |  |  |  |
| `POST /api/inventory/receive` | yes | 2 | yes |  |  |  |
| `POST /api/inventory/transfer` | yes |  |  |  |  |  |
| `GET /api/inventory/transfers` | yes |  |  |  |  |  |
| `GET /api/inventory/transfers/:id` | yes |  |  |  |  |  |
| `POST /api/inventory/transfers` | yes |  |  |  |  |  |
| `POST /api/inventory/transfers/:id/receive` | yes |  | yes |  |  |  |
| `POST /api/inventory/transfers/:id/settle` | yes |  | yes |  |  |  |
| `POST /api/inventory/transfers/:id/cancel` | yes |  | yes |  |  |  |
| `POST /api/inventory/adjust` | yes |  | yes |  |  |  |
| `GET /api/inventory/locations` | yes |  |  | yes |  |  |
| `POST /api/inventory/receipts` | yes |  |  |  |  |  |
| `GET /api/inventory/receipts` | yes |  |  |  |  |  |
| `POST /api/inventory/bulk-upload` | yes |  |  |  |  |  |
| `GET /api/inventory/templates/:type` | yes |  |  |  |  |  |

### intakeOrders.js (8 routes, 680 lines)

Mounted at /api/orders/intake. Tables: Organization, Order, Location, Quote, Job, OrderLine.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/orders/intake` | yes | 1 |  |  |  |  |
| `GET /api/orders/intake` | yes |  |  |  |  |  |
| `GET /api/orders/intake/branches` | yes |  |  |  |  |  |
| `GET /api/orders/intake/summary` | yes |  |  |  |  |  |
| `GET /api/orders/intake/:id` | yes |  |  |  |  |  |
| `PATCH /api/orders/intake/:id` | yes | 4 | yes |  |  |  |
| `POST /api/orders/intake/:id/submit` | yes | 3 |  |  |  |  |
| `POST /api/orders/intake/:id/create-work-orders` | yes |  |  |  |  |  |

### onlineOrders.js (5 routes, 261 lines)

Mounted at /api/orders/online. Tables: OnlineOrder, Job, Order, Organization, Location, Product.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/orders/online` | yes |  |  | yes |  |  |
| `POST /api/orders/online/:id/accept` | yes | 2 | yes | yes |  |  |
| `POST /api/orders/online/:id/work-orders` | yes |  |  |  |  |  |
| `POST /api/orders/online/:id/hold` |  | 1 |  |  |  |  |
| `POST /api/orders/online/:id/reject` |  | 1 |  |  |  |  |

### remnants.js (9 routes, 48 lines)

Mounted at /api/remnants. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/remnants` | yes |  |  |  |  |  |
| `GET /api/remnants/stats` | yes |  |  |  |  |  |
| `GET /api/remnants/suggestions` | yes |  |  |  |  |  |
| `POST /api/remnants/pricing` | yes |  |  |  |  |  |
| `POST /api/remnants/pricing/batch` | yes |  |  |  |  |  |
| `GET /api/remnants/pricing/floor` | yes |  |  |  |  |  |
| `GET /api/remnants/:id` |  |  |  |  |  |  |
| `POST /api/remnants/:id/reserve` | yes |  |  |  |  |  |
| `POST /api/remnants/:id/release` | yes |  |  |  |  |  |

### portal.js (13 routes, 118 lines)

Mounted at /api/ecom/my-orders, /api/enterprise. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/ecom/my-orders` | yes |  |  |  |  |  |
| `GET /api/ecom/my-orders/:id` |  |  |  |  |  |  |
| `GET /api/ecom/my-orders/:id/documents` | yes |  |  |  |  |  |
| `GET /api/enterprise/default-account` | yes |  |  |  |  |  |
| `GET /api/enterprise/accounts/:accountId` | yes |  |  |  |  |  |
| `GET /api/enterprise/accounts/:accountId/kpis` | yes |  |  |  |  |  |
| `GET /api/enterprise/orders` | yes |  |  |  |  |  |
| `GET /api/enterprise/orders/export` | yes |  |  |  |  |  |
| `GET /api/enterprise/orders/:orderId` |  |  |  |  |  |  |
| `GET /api/enterprise/shipments` | yes |  |  |  |  |  |
| `GET /api/enterprise/documents` | yes |  |  |  |  |  |
| `GET /api/enterprise/documents/:docId/download` |  |  |  |  |  |  |
| `POST /api/enterprise/documents/bulk-download` |  |  |  |  |  |  |

### ecom.js (17 routes, 130 lines)

Mounted at /api/ecom, /api/admin/catalog. Tables: Location, Inventory.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/ecom/branches` | yes |  |  | yes |  |  |
| `POST /api/ecom/branch-comparison` | yes |  |  | yes |  |  |
| `GET /api/ecom/cutoff-rules` | yes |  |  |  |  |  |
| `GET /api/ecom/cutoff-rules/:locationId` | yes |  |  |  |  |  |
| `GET /api/ecom/catalog` | yes |  |  |  |  |  |
| `GET /api/ecom/catalog/divisions` | yes |  |  |  |  |  |
| `GET /api/ecom/catalog/families` |  |  |  |  |  |  |
| `GET /api/ecom/catalog/availability` | yes |  |  |  |  |  |
| `GET /api/ecom/catalog/:id` | yes |  |  |  |  |  |
| `POST /api/ecom/pricing/config` | yes |  |  |  |  |  |
| `POST /api/ecom/pricing/tax` | yes |  |  |  |  |  |
| `POST /api/ecom/cart/validate` | yes |  |  |  |  |  |
| `POST /api/ecom/checkout/submit` | yes |  |  |  |  | requireLinkedCustomer |
| `POST /api/ecom/checkout/quote` | yes |  |  |  |  | requireLinkedCustomer |
| `GET /api/admin/catalog` | yes |  |  |  |  |  |
| `PATCH /api/admin/catalog/:productId/visibility` |  |  |  |  |  |  |
| `PATCH /api/admin/catalog/:productId/metadata` |  |  |  |  |  |  |

### processingRecipes.js (7 routes, 143 lines)

Mounted at /api/processing-recipes. Tables: ProcessingRecipe, RecipeRoutingTemplate.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/processing-recipes` | yes |  |  | yes |  |  |
| `GET /api/processing-recipes/routing-templates` | yes |  |  | yes |  |  |
| `GET /api/processing-recipes/:id` |  |  |  |  |  |  |
| `POST /api/processing-recipes` |  | 1 |  |  |  |  |
| `PUT /api/processing-recipes/:id` |  | 1 |  |  |  |  |
| `DELETE /api/processing-recipes/:id` |  | 1 |  |  |  |  |
| `POST /api/processing-recipes/:id/activate` |  | 1 |  |  |  |  |

### demandShaping.js (6 routes, 273 lines)

Mounted at /api/demand-shaping. Tables: DemandSuggestionEvent, Location, DispatchOperation.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/demand-shaping/suggestions` | yes | 2 |  | yes |  |  |
| `POST /api/demand-shaping/accept` |  |  |  |  |  |  |
| `POST /api/demand-shaping/dismiss` |  |  |  |  |  |  |
| `GET /api/demand-shaping/analytics` | yes |  |  | yes |  |  |
| `GET /api/demand-shaping/config` | yes |  |  |  |  |  |
| `PUT /api/demand-shaping/config` | yes |  |  |  |  |  |

### compressionMetrics.js (7 routes, 272 lines)

Mounted at /api/metrics/compression. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/metrics/compression` | yes |  |  |  |  |  |
| `GET /api/metrics/compression/trend` | yes |  |  |  |  |  |
| `GET /api/metrics/compression/branches` | yes |  |  |  |  |  |
| `GET /api/metrics/compression/csrs` | yes |  |  |  |  |  |
| `GET /api/metrics/compression/sla-risk` | yes |  |  |  |  |  |
| `GET /api/metrics/compression/export` | yes |  |  |  |  |  |
| `GET /api/metrics/compression/filters` | yes |  |  |  |  |  |

### intakePricing.js (6 routes, 196 lines)

Mounted at /api/pricing. Tables: Product, PriceLevel, CustomerPricingTier, AuditLog.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/pricing/calculate` | yes |  |  |  |  |  |
| `POST /api/pricing/tax-estimate` | yes |  |  |  |  |  |
| `GET /api/pricing/contracts` | yes |  |  |  |  |  |
| `GET /api/pricing/overview` | yes |  |  |  |  |  |
| `GET /api/pricing/price-list` | yes |  |  |  |  |  |
| `PUT /api/pricing/list-price/:productId` | yes | 2 | yes |  | yes |  |

### intakeProcessing.js (3 routes, 74 lines)

Mounted at /api/processing. Tables: ProcessingOperation, ProcessingTemplate.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/processing/operations` | yes |  |  | yes |  |  |
| `GET /api/processing/operations/:id` |  |  |  |  |  |  |
| `GET /api/processing/templates` | yes |  |  | yes |  |  |

### orders.js (10 routes, 513 lines)

Mounted at /api/orders. Tables: Order, OrderLine, OrderLineAllocation, Inventory, Coil, AuditLog, Shipment, User.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/orders` | yes |  |  |  |  |  |
| `GET /api/orders/credit-holds` | yes |  |  |  |  |  |
| `POST /api/orders/:id/credit-release` | yes |  |  |  |  |  |
| `GET /api/orders/closeout` | yes |  |  |  |  |  |
| `GET /api/orders/:id/closeout` | yes |  |  |  |  |  |
| `GET /api/orders/:id/cost` | yes |  |  |  |  |  |
| `GET /api/orders/:id` | yes |  |  |  |  |  |
| `POST /api/orders` | yes | 4 | yes | yes |  |  |
| `PUT /api/orders/:id` | yes | 5 | yes |  | yes |  |
| `POST /api/orders/:id/allocate` | yes | 4 | yes |  | yes |  |

### purchaseOrders.js (4 routes, 164 lines)

Mounted at /api/purchase-orders. Tables: Organization, Location, Order, OrderLine, AuditLog.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/purchase-orders/suppliers` | yes |  |  |  |  |  |
| `GET /api/purchase-orders/supply-position` | yes |  |  |  |  |  |
| `GET /api/purchase-orders/:id` | yes |  |  |  |  |  |
| `PUT /api/purchase-orders/:id` | yes | 3 | yes |  | yes |  |

### workOrders.js (11 routes, 385 lines)

Mounted at /api/work-orders. Tables: WorkOrder, Job, AuditLog, Coil, OrderLine, Inventory, DispatchJob.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/work-orders` | yes |  |  |  |  |  |
| `GET /api/work-orders/without-job` | yes |  |  |  |  |  |
| `POST /api/work-orders/make-missing-jobs` | yes | 4 |  |  | yes |  |
| `GET /api/work-orders/:id` | yes |  |  |  |  |  |
| `POST /api/work-orders` | yes | 7 | yes |  | yes |  |
| `PUT /api/work-orders/:id/release` | yes |  |  |  |  |  |
| `PUT /api/work-orders/:id/start` | yes |  |  |  |  |  |
| `PUT /api/work-orders/:id/complete` | yes | 2 | yes |  | yes |  |
| `PUT /api/work-orders/:id/hold` | yes |  |  |  |  |  |
| `PUT /api/work-orders/:id/release-hold` | yes |  | yes |  |  |  |
| `PUT /api/work-orders/:id/cancel` | yes |  |  |  |  |  |

### freight.js (16 routes, 439 lines)

Mounted at /api/shipments/freight. Tables: FreightCarrier, FreightCarrierRate, Shipment, ShipmentStop.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/shipments/freight/carriers` | yes |  |  | yes |  |  |
| `POST /api/shipments/freight/carriers` | yes | 1 |  |  |  |  |
| `PUT /api/shipments/freight/carriers/:id` | yes | 1 |  |  |  |  |
| `DELETE /api/shipments/freight/carriers/:id` |  | 1 |  |  |  |  |
| `POST /api/shipments/freight/carriers/:id/rates` | yes | 1 |  |  |  |  |
| `PUT /api/shipments/freight/rates/:rateId` | yes | 1 |  |  |  |  |
| `DELETE /api/shipments/freight/rates/:rateId` | yes | 1 |  |  |  |  |
| `GET /api/shipments/freight/shipments` | yes |  |  |  |  |  |
| `GET /api/shipments/freight/shipments/:id/quote` | yes |  |  |  |  |  |
| `PUT /api/shipments/freight/shipments/:id/carrier` | yes | 1 |  |  |  |  |
| `DELETE /api/shipments/freight/shipments/:id/carrier` | yes | 1 |  |  |  |  |
| `GET /api/shipments/freight/shipments/:id/route` | yes |  |  |  |  |  |
| `POST /api/shipments/freight/shipments/:id/stops` | yes | 1 | yes |  |  |  |
| `PUT /api/shipments/freight/shipments/:id/stops/order` | yes | 1 | yes |  |  |  |
| `PUT /api/shipments/freight/stops/:stopId` | yes | 1 |  |  |  |  |
| `DELETE /api/shipments/freight/stops/:stopId` | yes | 2 | yes | yes |  |  |

### shipments.js (15 routes, 671 lines)

Mounted at /api/shipments. Tables: Shipment, Order, Job, Invoice, AuditLog, Location, ShipmentItem, OrderLineAllocation, Coil, Inventory, MaterialMovement, OrderLine.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/shipments` | yes |  |  |  |  |  |
| `GET /api/shipments/ready-orders` | yes |  |  |  |  |  |
| `GET /api/shipments/shippable` | yes |  |  | yes |  |  |
| `GET /api/shipments/job-plans` | yes |  |  |  |  |  |
| `GET /api/shipments/:id` | yes |  |  |  |  |  |
| `POST /api/shipments` | yes | 1 | yes |  | yes |  |
| `PUT /api/shipments/:id` | yes | 1 |  |  |  |  |
| `GET /api/shipments/:id/items` |  |  |  | yes |  |  |
| `POST /api/shipments/:id/items` | yes | 1 | yes |  |  |  |
| `DELETE /api/shipments/:id/items/:itemId` | yes | 14 | yes | yes | yes |  |
| `PUT /api/shipments/:id/dispatch` | yes |  |  |  |  |  |
| `PUT /api/shipments/:id/deliver` | yes |  |  |  |  |  |
| `PUT /api/shipments/:id/lost` | yes |  |  |  |  |  |
| `PATCH /api/shipments/:id/status` | yes |  |  |  |  |  |
| `GET /api/shipments/:id/documents` | yes |  |  |  |  |  |

### invoices.js (8 routes, 82 lines)

Mounted at /api/invoices. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/invoices` | yes |  |  |  |  |  |
| `GET /api/invoices/aging` | yes |  |  |  |  |  |
| `GET /api/invoices/:id` | yes |  |  |  |  |  |
| `POST /api/invoices` | yes |  |  |  |  |  |
| `POST /api/invoices/:id/payments` | yes |  |  |  |  |  |
| `POST /api/invoices/:id/credit` | yes |  |  |  |  |  |
| `POST /api/invoices/:id/refund` | yes |  |  |  |  |  |
| `POST /api/invoices/:id/cancel` | yes |  |  |  |  |  |

### ledger.js (36 routes, 208 lines)

Mounted at /api/ledger. Tables: LedgerPeriod, JournalEntry.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/ledger/status` | yes |  |  |  |  |  |
| `GET /api/ledger/chart` | yes |  |  |  |  |  |
| `POST /api/ledger/chart/load-proposed` | yes |  |  |  |  |  |
| `PUT /api/ledger/accounts/:code` | yes |  |  |  |  |  |
| `PUT /api/ledger/mappings/:key` | yes |  |  |  |  |  |
| `POST /api/ledger/approvals` | yes |  |  |  |  |  |
| `GET /api/ledger/reports/:name` | yes |  |  |  |  |  |
| `GET /api/ledger/entries` | yes |  |  |  |  |  |
| `GET /api/ledger/entries/:id` | yes |  |  |  |  |  |
| `POST /api/ledger/entries` | yes |  |  |  |  |  |
| `POST /api/ledger/entries/:id/post` | yes |  |  |  |  |  |
| `POST /api/ledger/entries/:id/reverse` | yes |  |  |  |  |  |
| `DELETE /api/ledger/entries/:id` | yes |  |  |  |  |  |
| `PUT /api/ledger/entries/:id` |  |  |  |  |  |  |
| `PATCH /api/ledger/entries/:id` |  |  |  |  |  |  |
| `GET /api/ledger/periods` | yes |  |  |  |  |  |
| `POST /api/ledger/periods/:year/:month/close` | yes |  |  |  |  |  |
| `POST /api/ledger/periods/:year/:month/reopen` | yes |  |  |  |  |  |
| `POST /api/ledger/events/record-missing` | yes |  |  |  |  |  |
| `POST /api/ledger/events/:id/retry` | yes |  |  |  |  |  |
| `POST /api/ledger/events/:id/resolve` | yes |  |  |  |  |  |
| `POST /api/ledger/reconciliations` | yes |  |  |  |  |  |
| `GET /api/ledger/reconciliations` | yes |  |  |  |  |  |
| `GET /api/ledger/reconciliations/:id` | yes |  |  |  |  |  |
| `POST /api/ledger/cutover/dry-run` | yes |  |  |  |  |  |
| `POST /api/ledger/activate` | yes |  |  |  |  |  |
| `POST /api/ledger/sandbox/start` | yes |  |  |  |  |  |
| `PUT /api/ledger/settings` | yes |  |  |  |  |  |
| `POST /api/ledger/deactivate` | yes |  |  |  |  |  |
| `POST /api/ledger/resume` | yes |  |  |  |  |  |
| `GET /api/ledger/external-accounts/:provider` | yes |  |  |  |  |  |
| `PUT /api/ledger/external-accounts/:provider/:code` | yes |  |  |  |  |  |
| `GET /api/ledger/exports` | yes |  |  |  |  |  |
| `POST /api/ledger/exports` | yes |  |  |  |  |  |
| `GET /api/ledger/exports/:id/file` | yes |  |  |  |  |  |
| `POST /api/ledger/exports/:id/settle` | yes |  |  |  |  |  |

### creditRequests.js (8 routes, 267 lines)

Mounted at /api/returns/credit-requests. Tables: ApprovalRequest, Invoice, Order, AuditLog, ApprovalDecision.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/returns/credit-requests` | yes |  |  |  |  |  |
| `GET /api/returns/credit-requests/summary` | yes |  |  |  |  |  |
| `GET /api/returns/credit-requests/invoices` | yes |  |  |  |  |  |
| `GET /api/returns/credit-requests/:id` | yes |  |  |  |  |  |
| `POST /api/returns/credit-requests` | yes | 2 | yes |  | yes |  |
| `POST /api/returns/credit-requests/:id/approve` | yes | 5 | yes |  | yes |  |
| `POST /api/returns/credit-requests/:id/reject` | yes | 3 |  |  | yes |  |
| `POST /api/returns/credit-requests/:id/cancel` | yes | 2 |  |  | yes |  |

### returns.js (10 routes, 450 lines)

Mounted at /api/returns. Tables: Order, MaterialMovement, Inventory, InvoiceLine, Coil, QCHold, OrderLine, AuditLog, Invoice.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/returns` | yes |  |  |  |  |  |
| `GET /api/returns/summary` | yes |  |  | yes |  |  |
| `POST /api/returns/from-claim` |  |  |  |  |  |  |
| `GET /api/returns/eligible` | yes |  |  |  |  |  |
| `GET /api/returns/:id` | yes |  |  |  |  |  |
| `POST /api/returns` | yes |  |  | yes |  |  |
| `POST /api/returns/:id/receive` | yes | 9 | yes |  | yes |  |
| `POST /api/returns/:id/credit` | yes | 1 | yes |  | yes |  |
| `POST /api/returns/:id/inspect` | yes | 4 | yes |  | yes |  |
| `POST /api/returns/:id/cancel` | yes | 1 |  |  |  |  |

### taxRates.js (3 routes, 64 lines)

Mounted at /api/tax-rates. Tables: SalesTaxRate, Location.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/tax-rates` | yes |  |  | yes |  |  |
| `PUT /api/tax-rates/:state` |  | 1 |  |  |  |  |
| `DELETE /api/tax-rates/:state` |  | 1 |  |  |  |  |

### overrides.js (6 routes, 183 lines)

Mounted at /api/overrides. Tables: AuditLog.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/overrides` | yes | 1 |  |  | yes |  |
| `GET /api/overrides` | yes |  |  |  |  |  |
| `GET /api/overrides/count` | yes |  |  |  |  |  |
| `GET /api/overrides/audit` | yes |  |  |  |  |  |
| `GET /api/overrides/stats` | yes |  |  |  |  |  |
| `POST /api/overrides/:id/revoke` | yes | 1 |  |  | yes |  |

### salesDashboard.js (1 routes, 121 lines)

Mounted at /api/sales-dashboard. Tables: RFQ, Quote, User.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/sales-dashboard` | yes |  |  |  |  |  |

### dashboard.js (2 routes, 104 lines)

Mounted at /api/dashboard. Tables: Inventory, Order, QCHold, Coil, Shipment.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/dashboard` | yes |  |  |  |  |  |
| `GET /api/dashboard/kpis` | yes |  |  |  |  |  |

### customers.js (8 routes, 444 lines)

Mounted at /api/customers. Tables: Organization, AuditLog, CustomerPreference, CustomerPricingTier.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/customers` | yes |  |  |  |  |  |
| `GET /api/customers/preferences/list` | yes |  |  | yes |  |  |
| `GET /api/customers/:id` |  |  |  |  |  |  |
| `POST /api/customers` | yes | 1 |  |  |  |  |
| `PATCH /api/customers/:id` | yes | 3 | yes |  | yes |  |
| `GET /api/customers/:id/preferences` | yes |  |  |  |  |  |
| `PUT /api/customers/:id/preferences` | yes | 3 | yes |  | yes |  |
| `DELETE /api/customers/:id/preferences` | yes | 1 |  |  |  |  |

### rfqs.js (5 routes, 133 lines)

Mounted at /api/rfqs. Tables: RFQ, Organization, Quote.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/rfqs` | yes |  |  |  |  |  |
| `GET /api/rfqs/:id` | yes | 1 | yes |  |  |  |
| `POST /api/rfqs` | yes |  |  |  |  |  |
| `PATCH /api/rfqs/:id` | yes | 2 | yes |  |  |  |
| `POST /api/rfqs/:id/quotes` | yes |  |  |  |  |  |

### quotes.js (6 routes, 264 lines)

Mounted at /api/quotes. Tables: Quote, RFQ, Location, Order.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/quotes` | yes |  |  |  |  |  |
| `GET /api/quotes/:id` | yes |  |  |  |  |  |
| `POST /api/quotes` | yes | 1 |  |  |  |  |
| `POST /api/quotes/:id/send` | yes | 1 | yes |  |  |  |
| `POST /api/quotes/:id/reject` | yes | 4 | yes |  |  |  |
| `POST /api/quotes/:id/accept` | yes |  |  |  |  |  |

### workCenters.js (10 routes, 169 lines)

Mounted at /api/work-centers, /api/v1/work-centers. Tables: WorkCenter, Location, Job.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/work-centers` | yes |  |  | yes |  |  |
| `GET /api/work-centers/:id` |  |  |  |  |  |  |
| `POST /api/work-centers` | yes | 1 |  |  |  |  |
| `PATCH /api/work-centers/:id` | yes | 1 |  |  |  |  |
| `GET /api/work-centers/:id/schedule` | yes |  |  | yes |  |  |
| `GET /api/v1/work-centers` | yes |  |  | yes |  |  |
| `GET /api/v1/work-centers/:id` |  |  |  |  |  |  |
| `POST /api/v1/work-centers` |  | 1 |  |  |  |  |
| `PATCH /api/v1/work-centers/:id` |  | 1 |  |  |  |  |
| `GET /api/v1/work-centers/:id/schedule` | yes |  |  | yes |  |  |

### jobs.js (46 routes, 1358 lines)

Mounted at /api/jobs, /api/v1/jobs. Tables: Job, JobBoardPosition, WorkCenter, DispatchOperation, OrderLine, Order, WorkOrder, DispatchJob, WorkCenterType, DispatchTimeLog, AuditLog, User.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/jobs` | yes |  |  |  |  |  |
| `GET /api/jobs/overview` | yes |  |  | yes |  |  |
| `PUT /api/jobs/board-order` | yes | 1 | yes | yes |  |  |
| `GET /api/jobs/sla-risk` | yes |  |  | yes |  |  |
| `GET /api/jobs/:id` | yes |  |  |  |  |  |
| `POST /api/jobs` | yes | 1 |  |  |  |  |
| `GET /api/jobs/:id/material` | yes |  |  |  |  |  |
| `GET /api/jobs/:id/cost` | yes |  |  |  |  |  |
| `GET /api/jobs/:id/plan/defaults` | yes |  |  |  |  |  |
| `GET /api/jobs/:id/plan` | yes |  |  |  |  |  |
| `GET /api/jobs/:id/plan/change` | yes |  |  |  |  |  |
| `PUT /api/jobs/:id/plan/change` | yes | 7 | yes |  | yes |  |
| `POST /api/jobs/:id/plan` | yes | 3 | yes | yes |  |  |
| `POST /api/jobs/:id/status` | yes |  | yes |  |  |  |
| `PATCH /api/jobs/:id` | yes |  |  |  |  |  |
| `PATCH /api/jobs/:id/status` | yes |  | yes |  |  |  |
| `PUT /api/jobs/:id` | yes |  |  |  |  |  |
| `POST /api/jobs/:id/assign` | yes |  | yes |  | yes |  |
| `POST /api/jobs/:id/start` | yes |  | yes |  |  |  |
| `POST /api/jobs/:id/complete` | yes |  | yes |  |  |  |
| `POST /api/jobs/:id/ship` |  |  | yes |  |  |  |
| `GET /api/jobs/:id/history` | yes |  |  |  |  |  |
| `GET /api/jobs/stats/summary` | yes |  |  |  |  |  |
| `GET /api/v1/jobs` | yes |  |  |  |  |  |
| `GET /api/v1/jobs/overview` | yes |  |  | yes |  |  |
| `PUT /api/v1/jobs/board-order` |  | 1 | yes | yes |  |  |
| `GET /api/v1/jobs/sla-risk` | yes |  |  | yes |  |  |
| `GET /api/v1/jobs/:id` |  |  |  |  |  |  |
| `POST /api/v1/jobs` |  | 1 |  |  |  |  |
| `GET /api/v1/jobs/:id/material` |  |  |  |  |  |  |
| `GET /api/v1/jobs/:id/cost` |  |  |  |  |  |  |
| `GET /api/v1/jobs/:id/plan/defaults` |  |  |  |  |  |  |
| `GET /api/v1/jobs/:id/plan` |  |  |  |  |  |  |
| `GET /api/v1/jobs/:id/plan/change` |  |  |  |  |  |  |
| `PUT /api/v1/jobs/:id/plan/change` |  | 7 | yes |  | yes |  |
| `POST /api/v1/jobs/:id/plan` |  | 3 | yes | yes |  |  |
| `POST /api/v1/jobs/:id/status` |  |  | yes |  |  |  |
| `PATCH /api/v1/jobs/:id` |  |  |  |  |  |  |
| `PATCH /api/v1/jobs/:id/status` |  |  | yes |  |  |  |
| `PUT /api/v1/jobs/:id` |  |  |  |  |  |  |
| `POST /api/v1/jobs/:id/assign` |  |  | yes |  | yes |  |
| `POST /api/v1/jobs/:id/start` |  |  | yes |  |  |  |
| `POST /api/v1/jobs/:id/complete` |  |  | yes |  |  |  |
| `POST /api/v1/jobs/:id/ship` |  |  | yes |  |  |  |
| `GET /api/v1/jobs/:id/history` |  |  |  |  |  |  |
| `GET /api/v1/jobs/stats/summary` | yes |  |  |  |  |  |

### documents.js (7 routes, 346 lines)

Mounted at /api/documents. Tables: Document, DocumentLink, DocumentBlob, Heat.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/documents` | yes |  |  |  |  |  |
| `GET /api/documents/entity/:entityType/:entityId` | yes |  |  | yes |  |  |
| `GET /api/documents/:id` |  |  |  |  |  |  |
| `GET /api/documents/:id/download` | yes |  |  |  |  |  |
| `POST /api/documents/upload` | yes |  |  |  |  |  |
| `POST /api/documents/upload-multiple` |  |  |  |  |  |  |
| `DELETE /api/documents/:id` | yes | 3 | yes |  |  |  |

### quickSale.js (10 routes, 402 lines)

Mounted at /api/pos/quick-sale. Tables: Product, Order, Invoice, Payment, MaterialMovement, AuditLog, InvoiceLine.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/pos/quick-sale/items` | yes |  |  |  |  |  |
| `GET /api/pos/quick-sale/lookup` |  |  |  |  |  |  |
| `POST /api/pos/quick-sale/lookup` |  |  |  |  |  |  |
| `POST /api/pos/quick-sale/price` | yes |  |  |  |  |  |
| `POST /api/pos/quick-sale/process-payment` | yes | 7 | yes | yes | yes |  |
| `GET /api/pos/quick-sale/daily-stats` | yes |  |  | yes |  |  |
| `GET /api/pos/quick-sale/:saleId/receipt` | yes |  |  |  |  |  |
| `POST /api/pos/quick-sale/:saleId/void` | yes | 1 |  |  |  |  |
| `POST /api/pos/quick-sale/email-receipt` |  |  |  |  |  |  |
| `POST /api/pos/quick-sale/sms-receipt` |  |  |  |  |  |  |

### pos.js (57 routes, 1313 lines)

Mounted at /api/pos. Tables: Organization.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/pos/workflow/definition` | yes |  |  |  |  |  |
| `GET /api/pos/flows` | yes |  |  |  |  |  |
| `GET /api/pos/flows/:flowId` |  |  |  |  |  |  |
| `GET /api/pos/flows/:flowId/screens` |  |  |  |  |  |  |
| `GET /api/pos/flows/:flowId/screens/:screenId` |  |  |  |  |  |  |
| `GET /api/pos/components` | yes |  |  |  |  |  |
| `GET /api/pos/validation-rules` | yes |  |  |  |  |  |
| `GET /api/pos/validation/rules` | yes |  |  |  |  |  |
| `POST /api/pos/validation/field` |  |  |  |  |  |  |
| `POST /api/pos/validation/entity` |  |  |  |  |  |  |
| `POST /api/pos/validation/business-rules` |  |  |  |  |  |  |
| `POST /api/pos/validation/screen` |  |  |  |  |  |  |
| `POST /api/pos/validation/order` |  |  |  |  |  |  |
| `POST /api/pos/validation/quick-sale` |  |  |  |  |  |  |
| `POST /api/pos/validation/will-call` |  |  |  |  |  |  |
| `POST /api/pos/pricing/session` |  |  |  |  |  |  |
| `POST /api/pos/pricing/line` |  |  |  |  |  |  |
| `DELETE /api/pos/pricing/line/:lineNumber` |  |  |  |  |  |  |
| `POST /api/pos/pricing/discount/preview` |  |  |  |  |  |  |
| `POST /api/pos/pricing/discount/apply` |  |  |  |  |  |  |
| `POST /api/pos/pricing/refresh` |  |  |  |  |  |  |
| `GET /api/pos/pricing/:sessionId` |  |  |  |  |  |  |
| `POST /api/pos/pricing/estimate` | yes |  |  |  |  |  |
| `POST /api/pos/pricing/margin/validate` |  |  |  |  |  |  |
| `POST /api/pos/pricing/processing` |  |  |  |  |  |  |
| `POST /api/pos/pricing/quantity-breaks` |  |  |  |  |  |  |
| `GET /api/pos/sessions/:sessionId/screen` |  |  |  |  |  |  |
| `GET /api/pos/sessions/:sessionId/screen/validate` |  |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/screen/next` |  |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/screen/previous` |  |  |  |  |  |  |
| `GET /api/pos/sessions/:sessionId/progress` |  |  |  |  |  |  |
| `POST /api/pos/sessions` | yes |  |  |  |  |  |
| `GET /api/pos/sessions` | yes |  |  |  |  |  |
| `GET /api/pos/sessions/:sessionId` |  |  |  |  |  |  |
| `DELETE /api/pos/sessions/:sessionId` |  |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/suspend` |  |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/transition` | yes |  |  |  |  |  |
| `GET /api/pos/sessions/:sessionId/actions` |  |  |  |  |  |  |
| `GET /api/pos/sessions/:sessionId/customers/search` |  |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/customers/select` | yes |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/customers` |  |  |  |  |  |  |
| `POST /api/pos/division-flow` |  |  |  |  |  |  |
| `GET /api/pos/divisions/:divisionId/ship-tos` |  |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/division` |  |  |  |  |  |  |
| `GET /api/pos/sessions/:sessionId/tax-jurisdiction` |  |  |  |  |  |  |
| `GET /api/pos/sessions/:sessionId/products/search` |  |  |  |  |  |  |
| `GET /api/pos/sessions/:sessionId/products/:productId` |  |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/products/add` | yes |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/products/add-processed` |  |  |  |  |  |  |
| `PUT /api/pos/sessions/:sessionId/lines/:lineId` |  |  |  |  |  |  |
| `DELETE /api/pos/sessions/:sessionId/lines/:lineId` |  |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/pricing/discount` | yes |  |  |  |  |  |
| `DELETE /api/pos/sessions/:sessionId/pricing/discount/:discountId` |  |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/pricing/discount/:discountId/approve` |  |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/pricing/calculate` | yes |  |  |  |  |  |
| `POST /api/pos/sessions/:sessionId/pricing/recalculate` |  |  |  |  |  |  |
| `GET /api/pos/sessions/:sessionId/pricing` | yes |  |  |  |  |  |

### ai.js (9 routes, 335 lines)

Mounted at /api/ai. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/ai/providers` | yes |  |  |  |  |  |
| `GET /api/ai/usage` | yes |  |  |  |  |  |
| `POST /api/ai/chat` |  |  |  |  |  |  |
| `POST /api/ai/chat/stream` |  |  |  |  |  |  |
| `POST /api/ai/embeddings` |  |  |  |  |  |  |
| `POST /api/ai/test` |  |  |  |  |  |  |
| `POST /api/ai/analyze-product` |  |  |  |  |  |  |
| `POST /api/ai/quote-assistant` |  |  |  |  |  |  |
| `DELETE /api/ai/usage` |  |  |  |  |  |  |

### tts.js (3 routes, 193 lines)

Mounted at /api/ai/tts. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/ai/tts/voices` | yes |  |  |  |  |  |
| `GET /api/ai/tts/test` | yes |  |  |  |  |  |
| `POST /api/ai/tts/speak` | yes |  |  |  |  |  |

### aiAssistant.js (3 routes, 502 lines)

Mounted at /api/ai/assistant. Tables: AuditLog.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/ai/assistant` | yes |  |  |  |  |  |
| `POST /api/ai/assistant/confirm` |  | 1 |  |  | yes |  |
| `POST /api/ai/assistant/stream` |  |  |  |  |  |  |

### bomV1.js (9 routes, 734 lines)

Mounted at /api/v1/bom. Tables: BomRecipe.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/v1/bom/recipes` | yes |  |  | yes |  |  |
| `GET /api/v1/bom/recipes/:id` | yes |  |  |  |  |  |
| `POST /api/v1/bom/recipes` | yes | 1 |  |  |  |  |
| `PUT /api/v1/bom/recipes/:id` | yes | 1 |  |  |  |  |
| `POST /api/v1/bom/recipes/:id/activate` | yes |  |  |  |  |  |
| `POST /api/v1/bom/recipes/:id/transition` | yes |  |  |  |  |  |
| `POST /api/v1/bom/recipes/:id/clone` | yes | 1 |  | yes |  |  |
| `POST /api/v1/bom/recipes/match` | yes |  |  | yes |  |  |
| `POST /api/v1/bom/ai-suggest` | yes |  |  |  |  |  |

### optimizationV1.js (4 routes, 263 lines)

Mounted at /api/v1/ai/work-order-optimize. Tables: Job, WorkCenter.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/v1/ai/work-order-optimize/preview` | yes |  |  |  |  |  |
| `POST /api/v1/ai/work-order-optimize/apply` | yes | 1 | yes |  |  |  |
| `GET /api/v1/ai/work-order-optimize/analysis` | yes |  |  |  |  |  |
| `POST /api/v1/ai/work-order-optimize/simulate` | yes |  |  |  |  |  |

### analyticsV1.js (5 routes, 339 lines)

Mounted at /api/v1/analytics. Tables: Job, RFQ, Quote, Order, Organization, WorkCenter.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/v1/analytics/ops-forecast` | yes |  |  | yes |  |  |
| `GET /api/v1/analytics/rfq-funnel` | yes |  |  | yes |  |  |
| `GET /api/v1/analytics/margin` | yes |  |  |  |  |  |
| `GET /api/v1/analytics/work-centers/utilization` | yes |  |  | yes |  |  |
| `GET /api/v1/analytics/inventory/risk` | yes |  |  |  |  |  |

### shippingV1.js (4 routes, 117 lines)

Mounted at /api/v1/shipping, /api/v1/shipments. Tables: Shipment.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/v1/shipping/summary` | yes |  |  |  |  |  |
| `GET /api/v1/shipping` | yes |  |  |  |  |  |
| `GET /api/v1/shipments/summary` | yes |  |  |  |  |  |
| `GET /api/v1/shipments` | yes |  |  |  |  |  |

### eventsV1.js (4 routes, 139 lines)

Mounted at /api/v1/events. Tables: ExceptionEvent.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/v1/events/exceptions` | yes |  |  |  |  |  |
| `POST /api/v1/events/exceptions` |  | 1 |  |  |  |  |
| `POST /api/v1/events/exceptions/:id/acknowledge` |  | 1 |  |  |  |  |
| `GET /api/v1/events/exceptions/stats` | yes |  |  | yes |  |  |

### dispatchRoutes.js (16 routes, 872 lines)

Mounted at /api/v1/dispatch. Tables: WorkCenterType, WorkCenter, DispatchDivision, Location, DispatchOperation, Operator, Job.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/v1/dispatch/work-center-types` | yes |  |  | yes |  |  |
| `GET /api/v1/dispatch/work-center-types/:id` | yes |  |  |  |  |  |
| `POST /api/v1/dispatch/work-center-types` | yes | 1 |  |  |  |  |
| `PATCH /api/v1/dispatch/work-center-types/:id` | yes | 1 |  |  |  |  |
| `DELETE /api/v1/dispatch/work-center-types/:id` |  | 2 |  | yes |  |  |
| `GET /api/v1/dispatch/divisions` | yes |  |  |  |  |  |
| `POST /api/v1/dispatch/divisions` |  | 1 |  |  |  |  |
| `POST /api/v1/dispatch/work-centers` | yes | 1 |  | yes |  |  |
| `PATCH /api/v1/dispatch/work-centers/:id` | yes | 1 |  |  |  |  |
| `DELETE /api/v1/dispatch/work-centers/:id` | yes | 1 |  |  |  |  |
| `GET /api/v1/dispatch/locations` | yes |  |  | yes |  |  |
| `GET /api/v1/dispatch/work-centers` | yes |  |  | yes |  |  |
| `GET /api/v1/dispatch/operators` | yes |  |  | yes |  |  |
| `POST /api/v1/dispatch/run` | yes |  | yes |  |  |  |
| `GET /api/v1/dispatch/queue` | yes |  |  | yes |  |  |
| `GET /api/v1/dispatch/stats` | yes |  |  | yes |  |  |

### operationsRoutes.js (9 routes, 708 lines)

Mounted at /api/v1/operations. Tables: DispatchOperation, DispatchTimeLog, Operator, WorkCenter, Job, WorkCenterType.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/v1/operations` | yes |  |  |  |  |  |
| `GET /api/v1/operations/long-running` | yes |  |  | yes |  |  |
| `GET /api/v1/operations/time-entries` | yes |  |  | yes |  |  |
| `GET /api/v1/operations/:id` |  |  |  |  |  |  |
| `POST /api/v1/operations/:id/start` | yes | 3 | yes | yes |  |  |
| `POST /api/v1/operations/:id/pause` | yes | 1 | yes | yes |  |  |
| `POST /api/v1/operations/:id/complete` | yes | 2 | yes | yes |  |  |
| `GET /api/v1/operations/:id/time-logs` | yes |  |  | yes |  |  |
| `POST /api/v1/operations/:id/reassign` | yes | 2 | yes |  |  |  |

### orderHubRoutes.js (2 routes, 40 lines)

Mounted at /api/v1. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/v1/orders/:id/plan` |  |  |  |  |  |  |
| `POST /api/v1/orders/:id/mark-packaging` |  |  |  |  |  |  |

### aiOrderHubRoutes.js (2 routes, 652 lines)

Mounted at /api/v1/ai. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/v1/ai/parse-email-rfq` |  |  |  |  |  |  |
| `POST /api/v1/ai/quote-assistant` |  |  |  |  |  |  |

### ingestRoutes.js (1 routes, 462 lines)

Mounted at /api/v1/ingest. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/v1/ingest/email-rfq` |  |  |  |  |  |  |

### pipelineRoutes.js (10 routes, 417 lines)

Mounted at /api/v1/pipeline. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/v1/pipeline/stages` | yes |  |  |  |  |  |
| `POST /api/v1/pipeline/simulate` |  |  |  |  |  |  |
| `POST /api/v1/pipeline` |  |  |  |  |  |  |
| `GET /api/v1/pipeline/:id` |  |  |  |  |  |  |
| `POST /api/v1/pipeline/:id/advance` |  |  |  |  |  |  |
| `POST /api/v1/pipeline/:id/auto-advance` |  |  |  |  |  |  |
| `GET /api/v1/pipeline` | yes |  |  |  |  |  |
| `POST /api/v1/pipeline/:id/approve` |  |  |  |  |  |  |
| `GET /api/v1/pipeline/:id/analysis` |  |  |  |  |  |  |
| `POST /api/v1/pipeline/:id/pricing-recommendation` |  |  |  |  |  |  |

### stopWork.js (13 routes, 991 lines)

Mounted at /api/safety/stop-work. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/safety/stop-work` | yes |  |  |  |  |  |
| `GET /api/safety/stop-work/active` | yes |  |  |  |  |  |
| `GET /api/safety/stop-work/blocked-resources` | yes |  |  |  |  |  |
| `GET /api/safety/stop-work/:id` | yes |  |  |  |  |  |
| `POST /api/safety/stop-work` | yes |  |  |  |  |  |
| `PATCH /api/safety/stop-work/:id/status` |  |  |  |  |  |  |
| `POST /api/safety/stop-work/:id/steps/:stepId/complete` | yes |  |  |  |  |  |
| `POST /api/safety/stop-work/:id/evidence` | yes |  |  |  |  |  |
| `POST /api/safety/stop-work/:id/clearance` | yes |  |  |  |  |  |
| `GET /api/safety/stop-work/:id/audit` |  |  |  |  |  |  |
| `POST /api/safety/stop-work/validate-assignment` | yes |  |  |  |  |  |
| `POST /api/safety/stop-work/check-override` |  |  |  |  |  |  |
| `GET /api/safety/stop-work/stats/summary` | yes |  |  |  |  |  |

### safety.js (59 routes, 1222 lines)

Mounted at /api/safety. Tables: Location, User, WorkCenter, SafetyInspectionTemplate, SafetyTrainingCourse, SafetyPermit, SafetyIncident, SafetyWorkHours, SafetyCorrectiveAction, SafetyInspection, SafetyObservation, SafetyTrainingAssignment, SafetyAuditEvent, SafetyIncidentInvestigation, SafetyInjuryDetails, SafetyInspectionDefect, SafetyPermitSignoff, SafetyElectronicSignature, SafetyTrainingCompletion.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/safety/lookups` | yes | 1 |  | yes |  |  |
| `GET /api/safety/dashboard` | yes |  |  |  |  |  |
| `GET /api/safety/hours` | yes |  |  |  |  |  |
| `POST /api/safety/hours` | yes | 2 |  |  |  |  |
| `GET /api/safety/audit` |  |  |  |  |  |  |
| `GET /api/safety/incidents` | yes |  |  |  |  |  |
| `GET /api/safety/incidents/:id` | yes |  |  | yes |  |  |
| `POST /api/safety/incidents` | yes | 1 |  |  |  |  |
| `PATCH /api/safety/incidents/:id` |  | 2 |  |  |  |  |
| `POST /api/safety/incidents/:id/status` | yes |  |  |  |  |  |
| `POST /api/safety/incidents/:id/close` | yes |  |  |  |  |  |
| `POST /api/safety/incidents/:id/reopen` |  |  |  |  |  |  |
| `PUT /api/safety/incidents/:id/investigation` | yes | 4 |  |  |  |  |
| `PUT /api/safety/incidents/:id/injury` |  | 3 |  |  |  |  |
| `POST /api/safety/incidents/:id/corrective-actions` | yes | 1 |  |  |  |  |
| `GET /api/safety/corrective-actions` | yes |  |  |  |  |  |
| `GET /api/safety/corrective-actions/:id` | yes |  |  |  |  |  |
| `POST /api/safety/corrective-actions` | yes |  |  |  |  |  |
| `PATCH /api/safety/corrective-actions/:id` |  | 2 |  |  |  |  |
| `POST /api/safety/corrective-actions/:id/start` |  |  |  |  |  |  |
| `POST /api/safety/corrective-actions/:id/implement` | yes |  |  |  |  |  |
| `POST /api/safety/corrective-actions/:id/verify` | yes |  |  |  |  |  |
| `POST /api/safety/corrective-actions/:id/close` | yes |  |  |  |  |  |
| `GET /api/safety/inspection-templates` | yes |  |  | yes |  |  |
| `POST /api/safety/inspection-templates` | yes | 2 |  |  |  |  |
| `GET /api/safety/inspections` | yes |  |  |  |  |  |
| `GET /api/safety/inspections/:id` | yes |  |  | yes |  |  |
| `POST /api/safety/inspections` | yes | 2 |  |  |  |  |
| `POST /api/safety/inspections/:id/start` | yes |  |  |  |  |  |
| `POST /api/safety/inspections/:id/cancel` |  |  |  |  |  |  |
| `POST /api/safety/inspections/:id/complete` | yes | 2 |  |  |  |  |
| `POST /api/safety/inspections/:id/defects` |  | 2 |  |  |  |  |
| `PATCH /api/safety/inspection-defects/:id` | yes | 1 |  |  |  |  |
| `POST /api/safety/inspection-defects/:id/corrective-action` | yes | 1 |  |  |  |  |
| `GET /api/safety/permits` | yes |  |  |  |  |  |
| `GET /api/safety/permits/:id` | yes |  |  |  |  |  |
| `POST /api/safety/permits` | yes | 1 |  |  |  |  |
| `PATCH /api/safety/permits/:id` | yes | 2 |  |  |  |  |
| `POST /api/safety/permits/:id/submit` |  |  |  |  |  |  |
| `POST /api/safety/permits/:id/approve` | yes |  |  |  |  |  |
| `POST /api/safety/permits/:id/activate` | yes |  |  |  |  |  |
| `POST /api/safety/permits/:id/suspend` | yes |  |  |  |  |  |
| `POST /api/safety/permits/:id/resume` | yes |  |  |  |  |  |
| `POST /api/safety/permits/:id/close` | yes |  |  |  |  |  |
| `POST /api/safety/permits/:id/cancel` |  |  |  |  |  |  |
| `POST /api/safety/permits/:id/signoffs` | yes | 2 |  |  |  |  |
| `GET /api/safety/observations` | yes |  |  |  |  |  |
| `POST /api/safety/observations` | yes | 1 |  |  |  |  |
| `PATCH /api/safety/observations/:id` | yes | 1 |  |  |  |  |
| `POST /api/safety/observations/:id/close` |  | 1 |  |  |  |  |
| `POST /api/safety/observations/:id/corrective-action` | yes | 1 |  |  |  |  |
| `GET /api/safety/training/courses` | yes |  |  | yes |  |  |
| `POST /api/safety/training/courses` | yes | 1 |  |  |  |  |
| `GET /api/safety/training/assignments` | yes |  |  |  |  |  |
| `GET /api/safety/training/summary` | yes |  |  | yes |  |  |
| `POST /api/safety/training/assignments` | yes | 1 |  |  |  |  |
| `POST /api/safety/training/assignments/:id/complete` | yes | 3 |  |  |  |  |
| `POST /api/safety/training/assignments/:id/cancel` |  | 1 |  |  |  |  |
| `POST /api/safety/assistant` | yes |  |  |  |  |  |

### salesRoutes.js (6 routes, 295 lines)

Mounted at /api/sales. Tables: RFQ, Quote, User.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/sales/pricing/recommend` |  |  |  |  |  |  |
| `GET /api/sales/pricing/customer/:customerId/tier` | yes |  |  |  |  |  |
| `POST /api/sales/pricing/override` |  |  |  |  |  |  |
| `GET /api/sales/pricing/substitutions` | yes |  |  |  |  |  |
| `GET /api/sales/dashboard/stats` | yes |  |  |  |  |  |
| `GET /api/sales/dashboard/leaderboard` | yes |  |  | yes |  |  |

### executive.js (24 routes, 306 lines)

Mounted at /api/executive. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/executive/cockpit` | yes |  |  |  |  |  |
| `GET /api/executive/cockpit/:section` |  |  |  |  |  |  |
| `GET /api/executive/simulation/baseline` | yes |  |  |  |  |  |
| `GET /api/executive/simulation/scenarios` | yes |  |  |  |  |  |
| `POST /api/executive/simulation/scenarios` | yes |  |  |  |  |  |
| `PUT /api/executive/simulation/scenarios/:id` | yes |  |  |  |  |  |
| `POST /api/executive/simulation/run` | yes |  |  |  |  |  |
| `POST /api/executive/simulation/compare` | yes |  |  |  |  |  |
| `GET /api/executive/digital-twin` | yes |  |  |  |  |  |
| `GET /api/executive/forecast` | yes |  |  |  |  |  |
| `GET /api/executive/forecast/snapshots` | yes |  |  |  |  |  |
| `GET /api/executive/forecast/snapshots/:id` | yes |  |  |  |  |  |
| `POST /api/executive/forecast/snapshot` | yes |  |  |  |  |  |
| `GET /api/executive/decisions` | yes |  |  |  |  |  |
| `GET /api/executive/decisions/options` | yes |  |  |  |  |  |
| `GET /api/executive/decisions/stats` | yes |  |  |  |  |  |
| `GET /api/executive/decisions/report` | yes |  |  |  |  |  |
| `GET /api/executive/decisions/:id` |  |  |  |  |  |  |
| `POST /api/executive/decisions` | yes |  |  |  |  |  |
| `PUT /api/executive/decisions/:id` | yes |  |  |  |  |  |
| `PUT /api/executive/decisions/:id/status` | yes |  |  |  |  |  |
| `POST /api/executive/decisions/:id/outcome` | yes |  |  |  |  |  |
| `POST /api/executive/decisions/compare` |  |  |  |  |  |  |
| `POST /api/executive/ai/query` |  |  |  |  |  |  |

### onlineSettings.js (6 routes, 108 lines)

Mounted at /api/admin/online-settings. Tables: Location, AppSetting, AuditLog.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/admin/online-settings/rules` | yes |  |  |  |  |  |
| `PUT /api/admin/online-settings/rules` | yes |  |  | yes |  |  |
| `GET /api/admin/online-settings/cutoff-rules` | yes |  |  |  |  |  |
| `PUT /api/admin/online-settings/cutoff-rules/:locationId` | yes | 2 | yes |  | yes |  |
| `GET /api/admin/online-settings/processes` | yes |  |  |  |  |  |
| `PUT /api/admin/online-settings/processes` |  |  |  |  |  |  |

### integrations.js (5 routes, 97 lines)

Mounted at /api/admin/integrations. Tables: WebhookDelivery.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/admin/integrations` | yes |  |  |  |  |  |
| `GET /api/admin/integrations/checks` | yes |  |  |  |  |  |
| `GET /api/admin/integrations/deliveries` | yes |  |  |  |  |  |
| `POST /api/admin/integrations/deliveries/:id/replay` | yes |  |  |  |  |  |
| `POST /api/admin/integrations/run` | yes |  |  |  |  |  |

### adminLocations.js (8 routes, 255 lines)

Mounted at /api/admin/locations. Tables: Location, User, WorkCenter, Order, AuditLog, Organization, Operator, UserLocation.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/admin/locations` | yes |  |  |  |  |  |
| `GET /api/admin/locations/:id` | yes |  |  |  |  |  |
| `GET /api/admin/locations/:id/history` | yes |  |  |  |  |  |
| `POST /api/admin/locations` | yes | 1 | yes |  |  |  |
| `PUT /api/admin/locations/:id` | yes | 1 | yes |  |  |  |
| `POST /api/admin/locations/:id/deactivate` | yes | 4 | yes |  |  |  |
| `POST /api/admin/locations/:id/reactivate` | yes | 1 | yes |  |  |  |
| `DELETE /api/admin/locations/:id` | yes | 1 | yes |  |  |  |

### admin.js (3 routes, 51 lines)

Mounted at /api/admin. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/admin/seed-demo` | yes |  |  |  |  | requireRole('SUPER_ADMIN','TENANT_OWNER') |
| `POST /api/admin/seed-demo` |  |  |  |  |  | requireRole('SUPER_ADMIN','TENANT_OWNER') |
| `GET /api/admin/retention` | yes |  |  |  |  | requireRole('SUPER_ADMIN','TENANT_OWNER','ADMIN','BRANCH_MAN |

### dropTagRoutes.js (33 routes, 557 lines)

Mounted at /api/drop-tags. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/drop-tags` | yes |  |  |  |  |  |
| `GET /api/drop-tags/ready-to-print` | yes |  |  |  |  |  |
| `GET /api/drop-tags/templates` | yes |  |  |  |  |  |
| `GET /api/drop-tags/templates/:id` |  |  |  |  |  |  |
| `POST /api/drop-tags/templates` |  |  |  |  |  |  |
| `PUT /api/drop-tags/templates/:id` |  |  |  |  |  |  |
| `POST /api/drop-tags/templates/:id/preview` |  |  |  |  |  |  |
| `POST /api/drop-tags/templates/seed` | yes |  |  |  |  |  |
| `GET /api/drop-tags/:id` | yes |  |  |  |  |  |
| `POST /api/drop-tags/validate` |  |  |  |  |  |  |
| `POST /api/drop-tags` | yes |  |  |  |  |  |
| `POST /api/drop-tags/:id/validate` | yes |  |  |  |  |  |
| `POST /api/drop-tags/:id/print` | yes |  |  |  |  |  |
| `POST /api/drop-tags/:id/reprint` | yes |  |  |  |  |  |
| `POST /api/drop-tags/:id/apply` | yes |  |  |  |  |  |
| `POST /api/drop-tags/:id/void` | yes |  |  |  |  |  |
| `POST /api/drop-tags/packages` | yes |  |  |  |  |  |
| `POST /api/drop-tags/packages/:id/items` | yes |  |  |  |  |  |
| `POST /api/drop-tags/packages/:id/ready` | yes |  |  |  |  |  |
| `POST /api/drop-tags/packages/:id/seal` | yes |  |  |  |  |  |
| `POST /api/drop-tags/packages/:id/qc-release` | yes |  |  |  |  |  |
| `POST /api/drop-tags/packages/:id/qc-hold` | yes |  |  |  |  |  |
| `GET /api/drop-tags/packages/ready` | yes |  |  |  |  |  |
| `POST /api/drop-tags/listings` | yes |  |  |  |  |  |
| `GET /api/drop-tags/listings` |  |  |  |  |  |  |
| `GET /api/drop-tags/listings/:id` |  |  |  |  |  |  |
| `POST /api/drop-tags/listings/:id/tags` |  |  |  |  |  |  |
| `DELETE /api/drop-tags/listings/:id/tags` |  |  |  |  |  |  |
| `POST /api/drop-tags/listings/:id/print` |  |  |  |  |  |  |
| `POST /api/drop-tags/listings/:id/lock` |  |  |  |  |  |  |
| `POST /api/drop-tags/listings/:id/deliver` |  |  |  |  |  |  |
| `POST /api/drop-tags/listings/:id/close` |  |  |  |  |  |  |
| `POST /api/drop-tags/scans` |  |  |  |  |  |  |

### staff.js (15 routes, 787 lines)

Mounted at /api/staff. Tables: Operator, WorkCenterType, Location, WorkCenter, DispatchTimeLog, OperatorSkill, Shift.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/staff/operators` | yes |  |  | yes |  |  |
| `GET /api/staff/operators/:id` | yes |  |  |  |  |  |
| `POST /api/staff/operators` | yes | 1 | yes | yes |  |  |
| `PATCH /api/staff/operators/:id` | yes | 1 |  |  |  |  |
| `DELETE /api/staff/operators/:id` | yes | 1 |  |  |  |  |
| `GET /api/staff/operators/:id/skills` | yes |  |  | yes |  |  |
| `POST /api/staff/operators/:id/skills` | yes | 1 |  |  |  |  |
| `PATCH /api/staff/operators/:operatorId/skills/:skillId` |  | 1 |  |  |  |  |
| `DELETE /api/staff/operators/:operatorId/skills/:skillId` |  | 1 |  |  |  |  |
| `GET /api/staff/shifts` | yes |  |  | yes |  |  |
| `POST /api/staff/shifts` |  | 1 |  |  |  |  |
| `PATCH /api/staff/shifts/:id` |  | 1 |  |  |  |  |
| `DELETE /api/staff/shifts/:id` |  | 1 |  |  |  |  |
| `GET /api/staff/stats` | yes |  |  |  |  |  |
| `GET /api/staff/available` |  |  |  | yes |  |  |

### qcRoutes.js (11 routes, 550 lines)

Mounted at /api/qc. Tables: Job, JobInspection, Operator, WorkCenterType, AuditLog, DispatchJob, DispatchOperation.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/qc/queue` | yes |  |  |  |  |  |
| `GET /api/qc/stats` | yes |  |  |  |  |  |
| `GET /api/qc/inspections` | yes |  |  |  |  |  |
| `GET /api/qc/inspections/:id` | yes |  |  |  |  |  |
| `POST /api/qc/inspections` | yes | 1 | yes |  |  |  |
| `PATCH /api/qc/inspections/:id` | yes | 4 | yes |  | yes |  |
| `POST /api/qc/inspections/:id/pass` | yes |  |  |  |  |  |
| `POST /api/qc/inspections/:id/fail` | yes |  |  |  |  |  |
| `POST /api/qc/inspections/:id/rework` | yes |  |  |  |  |  |
| `POST /api/qc/inspections/:id/conditional` | yes |  |  |  |  |  |
| `GET /api/qc/inspectors` | yes |  |  | yes |  |  |

### supplierQuality.js (40 routes, 960 lines)

Mounted at /api/supplier-quality. Tables: Organization, SupplierProfile, SupplierCertification, IncomingInspection, SupplierNonconformance, Scar, User, SupplierContact, SupplierScorecard, SupplierApprovalEvent, Order, Heat, Coil, Grade, Location, MaterialMovement, OrderLine, QCHold, EightDStep.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/supplier-quality/summary` | yes |  |  | yes |  |  |
| `GET /api/supplier-quality/options` | yes |  |  |  |  |  |
| `GET /api/supplier-quality/suppliers` | yes |  |  |  |  |  |
| `POST /api/supplier-quality/suppliers` | yes | 2 | yes |  |  |  |
| `GET /api/supplier-quality/suppliers/:id` | yes |  |  |  |  |  |
| `PUT /api/supplier-quality/suppliers/:id` | yes | 2 | yes |  |  |  |
| `POST /api/supplier-quality/suppliers/:id/approval` | yes | 2 | yes |  |  |  |
| `POST /api/supplier-quality/suppliers/:id/contacts` | yes | 2 | yes |  |  |  |
| `PUT /api/supplier-quality/contacts/:id` | yes | 2 | yes |  |  |  |
| `DELETE /api/supplier-quality/contacts/:id` |  | 1 |  |  |  |  |
| `POST /api/supplier-quality/suppliers/:id/certifications` | yes | 1 |  |  |  |  |
| `PUT /api/supplier-quality/certifications/:id` |  | 1 |  |  |  |  |
| `DELETE /api/supplier-quality/certifications/:id` | yes | 1 |  |  |  |  |
| `GET /api/supplier-quality/receipts` | yes |  |  |  |  |  |
| `GET /api/supplier-quality/inspections` | yes |  |  |  |  |  |
| `GET /api/supplier-quality/inspections/:id` | yes |  |  |  |  |  |
| `POST /api/supplier-quality/inspections` | yes | 1 | yes |  |  |  |
| `PUT /api/supplier-quality/inspections/:id` | yes | 4 | yes |  |  |  |
| `POST /api/supplier-quality/inspections/:id/complete` | yes | 3 | yes |  |  |  |
| `GET /api/supplier-quality/nonconformances` | yes |  |  |  |  |  |
| `GET /api/supplier-quality/nonconformances/:id` | yes |  |  |  |  |  |
| `POST /api/supplier-quality/nonconformances` | yes |  | yes |  |  |  |
| `PUT /api/supplier-quality/nonconformances/:id` | yes | 2 |  |  |  |  |
| `POST /api/supplier-quality/nonconformances/:id/disposition` | yes | 2 | yes |  |  |  |
| `POST /api/supplier-quality/nonconformances/:id/close` | yes | 1 | yes |  |  |  |
| `GET /api/supplier-quality/scars` | yes |  |  |  |  |  |
| `GET /api/supplier-quality/scars/:id` | yes | 1 | yes |  |  |  |
| `POST /api/supplier-quality/scars` | yes |  |  |  |  |  |
| `PUT /api/supplier-quality/scars/:id` | yes | 2 |  |  |  |  |
| `POST /api/supplier-quality/scars/:id/issue` | yes | 1 | yes |  |  |  |
| `POST /api/supplier-quality/scars/:id/response` | yes |  | yes |  |  |  |
| `PUT /api/supplier-quality/scars/:id/steps/:step` |  |  | yes |  |  |  |
| `POST /api/supplier-quality/scars/:id/steps/:step/complete` | yes |  | yes |  |  |  |
| `POST /api/supplier-quality/scars/:id/steps/:step/reopen` | yes |  | yes |  |  |  |
| `POST /api/supplier-quality/scars/:id/effectiveness` |  |  | yes |  |  |  |
| `POST /api/supplier-quality/scars/:id/close` |  |  | yes |  |  |  |
| `POST /api/supplier-quality/scars/:id/cancel` | yes |  | yes |  |  |  |
| `GET /api/supplier-quality/scorecards` | yes |  |  | yes |  |  |
| `GET /api/supplier-quality/scorecards/supplier/:id` | yes |  |  |  |  |  |
| `POST /api/supplier-quality/scorecards/compute` | yes |  |  |  |  |  |

### customerQuality.js (27 routes, 645 lines)

Mounted at /api/customer-quality. Tables: CustomerClaim, CorrectiveActionRequest, User, Organization, Shipment, Invoice, MaterialMovement, Coil, Order, Heat, DocumentLink, Nonconformance, CarClaimLink, CarAction, Scar.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/customer-quality/summary` | yes |  |  | yes |  |  |
| `GET /api/customer-quality/options` | yes |  |  | yes |  |  |
| `GET /api/customer-quality/trace` | yes |  |  |  |  |  |
| `GET /api/customer-quality/claims` | yes |  |  |  |  |  |
| `GET /api/customer-quality/claims/:id` | yes |  |  |  |  |  |
| `POST /api/customer-quality/claims` | yes | 1 | yes |  |  |  |
| `PUT /api/customer-quality/claims/:id` | yes | 2 | yes |  |  |  |
| `POST /api/customer-quality/claims/:id/status` | yes |  |  |  |  |  |
| `POST /api/customer-quality/claims/:id/decision` | yes |  |  |  |  |  |
| `GET /api/customer-quality/claims/:id/returnable` | yes |  |  |  |  |  |
| `POST /api/customer-quality/claims/:id/return` | yes | 4 | yes |  |  |  |
| `GET /api/customer-quality/cars` | yes |  |  |  |  |  |
| `GET /api/customer-quality/cars/:id` | yes |  |  |  |  |  |
| `POST /api/customer-quality/cars` | yes | 2 | yes |  |  |  |
| `PUT /api/customer-quality/cars/:id` | yes |  | yes |  |  |  |
| `POST /api/customer-quality/cars/:id/claims` | yes | 1 |  |  |  |  |
| `DELETE /api/customer-quality/cars/:id/claims/:claimId` |  | 1 |  |  |  |  |
| `POST /api/customer-quality/cars/:id/actions` | yes | 1 |  |  |  |  |
| `PUT /api/customer-quality/cars/:id/actions/:actionId` | yes | 1 |  |  |  |  |
| `DELETE /api/customer-quality/cars/:id/actions/:actionId` |  | 1 |  |  |  |  |
| `PUT /api/customer-quality/cars/:id/steps/:step` |  |  | yes |  |  |  |
| `POST /api/customer-quality/cars/:id/steps/:step/complete` | yes |  | yes |  |  |  |
| `POST /api/customer-quality/cars/:id/steps/:step/reopen` |  |  | yes |  |  |  |
| `POST /api/customer-quality/cars/:id/verification` |  |  | yes |  |  |  |
| `POST /api/customer-quality/cars/:id/close` |  |  | yes |  |  |  |
| `POST /api/customer-quality/cars/:id/cancel` | yes |  | yes |  |  |  |
| `POST /api/customer-quality/cars/:id/scar` | yes | 3 |  |  |  |  |

### productionQuality.js (26 routes, 996 lines)

Mounted at /api/production-quality. Tables: WorkCenter, InspectionPlan, WorkCenterType, Job, Coil, Heat, Order, Organization, InspectionCharacteristic, InspectionRecord, TestResult, AuditLog, Nonconformance, QCHold, InspectionMeasurement, JobInspection, OrderLineAllocation, MaterialMovement, WorkOrder, Shipment, TraceEvent.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/production-quality/options` | yes |  |  | yes |  |  |
| `GET /api/production-quality/lookup` | yes |  |  |  |  |  |
| `GET /api/production-quality/plans` | yes |  |  |  |  |  |
| `GET /api/production-quality/plans/:id` | yes |  |  |  |  |  |
| `POST /api/production-quality/plans` | yes | 1 | yes |  |  |  |
| `PUT /api/production-quality/plans/:id` | yes | 5 | yes |  |  |  |
| `POST /api/production-quality/plans/:id/status` | yes | 1 |  |  |  |  |
| `DELETE /api/production-quality/plans/:id` |  | 1 |  |  |  |  |
| `GET /api/production-quality/records` | yes |  |  |  |  |  |
| `GET /api/production-quality/records/:id` | yes |  |  |  |  |  |
| `POST /api/production-quality/records` | yes | 1 | yes |  |  |  |
| `GET /api/production-quality/test-results` | yes |  |  |  |  |  |
| `POST /api/production-quality/test-results` | yes | 1 |  |  |  |  |
| `GET /api/production-quality/ncrs` | yes |  |  |  |  |  |
| `GET /api/production-quality/ncrs/:id` | yes | 3 |  |  |  |  |
| `POST /api/production-quality/ncrs` | yes | 3 | yes |  |  |  |
| `PATCH /api/production-quality/ncrs/:id` | yes | 2 | yes |  |  |  |
| `POST /api/production-quality/ncrs/:id/propose` | yes |  |  |  |  |  |
| `POST /api/production-quality/ncrs/:id/mrb` | yes | 1 |  |  |  |  |
| `POST /api/production-quality/ncrs/:id/close` | yes |  |  |  |  |  |
| `POST /api/production-quality/ncrs/:id/cancel` | yes |  |  | yes |  |  |
| `GET /api/production-quality/spc/series` | yes |  |  |  |  |  |
| `GET /api/production-quality/spc/chart` | yes |  |  |  |  |  |
| `GET /api/production-quality/dashboard` | yes |  |  |  |  |  |
| `GET /api/production-quality/trace/search` | yes |  |  |  |  |  |
| `GET /api/production-quality/trace` | yes |  |  |  |  |  |

### materialTrackingRoutes.js (9 routes, 492 lines)

Mounted at /api/material-tracking. Tables: Job, Package, DropTag, TraceEvent, Coil, JobInspection.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/material-tracking/stats` | yes |  |  |  |  |  |
| `GET /api/material-tracking/custody-log` | yes |  |  | yes |  |  |
| `POST /api/material-tracking/custody-log` | yes |  |  |  |  |  |
| `GET /api/material-tracking/jobs/:jobId/tags` | yes |  |  | yes |  |  |
| `GET /api/material-tracking/jobs/:jobId/packages` | yes |  |  | yes |  |  |
| `GET /api/material-tracking/jobs/:jobId/timeline` |  |  |  | yes |  |  |
| `GET /api/material-tracking/staging` | yes |  |  |  |  |  |
| `PATCH /api/material-tracking/staging/:jobId/ship` | yes | 1 | yes |  |  |  |
| `POST /api/material-tracking/log-status-change` |  |  |  |  |  |  |

### maintenanceOrders.js (9 routes, 255 lines)

Mounted at /api/maintenance-orders. Tables: MaintenanceOrder, Asset.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/maintenance-orders` | yes |  |  |  |  |  |
| `GET /api/maintenance-orders/stats` | yes |  |  |  |  |  |
| `GET /api/maintenance-orders/assets/list` | yes |  |  | yes |  |  |
| `GET /api/maintenance-orders/:id` |  |  |  |  |  |  |
| `POST /api/maintenance-orders` | yes | 1 | yes |  |  |  |
| `PATCH /api/maintenance-orders/:id` | yes | 1 |  |  |  |  |
| `PUT /api/maintenance-orders/:id/start` | yes | 1 |  |  |  |  |
| `PUT /api/maintenance-orders/:id/complete` | yes | 1 |  |  |  |  |
| `DELETE /api/maintenance-orders/:id` |  | 1 |  |  |  |  |

### assets.js (8 routes, 255 lines)

Mounted at /api/assets. Tables: Asset, AssetType, WorkCenter.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/assets` | yes |  |  |  |  |  |
| `GET /api/assets/stats` | yes |  |  |  |  |  |
| `GET /api/assets/types` | yes |  |  | yes |  |  |
| `POST /api/assets/seed-from-work-centers` | yes | 2 |  | yes |  |  |
| `GET /api/assets/:id` |  |  |  |  |  |  |
| `POST /api/assets` |  | 1 |  |  |  |  |
| `PATCH /api/assets/:id` | yes | 1 |  |  |  |  |
| `DELETE /api/assets/:id` |  | 1 |  |  |  |  |

### training.js (14 routes, 420 lines)

Mounted at /api/training. Tables: SafetyTrainingCourse, Location, SafetyTrainingAssignment, SafetyTrainingCompletion, Operator, WorkCenterType, OperatorSkill.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/training/courses` | yes |  |  | yes |  |  |
| `POST /api/training/courses` | yes | 1 |  |  |  |  |
| `PATCH /api/training/courses/:id` |  | 1 |  |  |  |  |
| `GET /api/training/people` | yes |  |  | yes |  |  |
| `GET /api/training/assignments` | yes |  |  |  |  |  |
| `POST /api/training/assignments` | yes | 2 | yes |  |  |  |
| `PATCH /api/training/assignments/:id` |  | 3 |  |  |  |  |
| `POST /api/training/assignments/:id/complete` | yes |  | yes |  |  |  |
| `POST /api/training/completions` |  | 1 | yes |  |  |  |
| `GET /api/training/expiring` | yes |  |  |  |  |  |
| `GET /api/training/summary` | yes |  |  |  |  |  |
| `GET /api/training/my` | yes |  |  |  |  |  |
| `GET /api/training/matrix` | yes |  |  | yes |  |  |
| `PUT /api/training/matrix/skill` | yes | 2 |  |  |  |  |

### contractors.js (19 routes, 418 lines)

Mounted at /api/contractors. Tables: Location, User, SafetyContractorCompany, SafetyVisitorSignIn, SafetyContractorWorker, ContractorInvitation.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/contractors/locations` | yes |  |  | yes |  |  |
| `GET /api/contractors/hosts` | yes |  |  | yes |  |  |
| `GET /api/contractors/companies` | yes |  |  | yes |  |  |
| `POST /api/contractors/companies` | yes | 1 |  |  |  |  |
| `PATCH /api/contractors/companies/:id` | yes | 1 |  |  |  |  |
| `POST /api/contractors/companies/:id/status` | yes | 1 |  |  |  |  |
| `GET /api/contractors/workers` | yes |  |  | yes |  |  |
| `POST /api/contractors/workers` | yes | 1 |  |  |  |  |
| `PATCH /api/contractors/workers/:id` |  | 1 |  |  |  |  |
| `POST /api/contractors/workers/:id/orientation` |  | 1 |  |  |  |  |
| `GET /api/contractors/invitations` | yes |  |  |  |  |  |
| `POST /api/contractors/invitations` | yes | 1 | yes |  |  |  |
| `PATCH /api/contractors/invitations/:id` | yes | 1 |  |  |  |  |
| `POST /api/contractors/invitations/:id/cancel` | yes | 1 |  |  |  |  |
| `GET /api/contractors/kiosk/lookup` | yes |  |  |  |  |  |
| `GET /api/contractors/sign-ins` | yes |  |  |  |  |  |
| `POST /api/contractors/sign-ins` | yes | 3 | yes |  |  |  |
| `POST /api/contractors/sign-ins/:id/sign-out` | yes | 2 |  |  |  |  |
| `GET /api/contractors/summary` | yes |  |  |  |  |  |

### maintenance.js (22 routes, 416 lines)

Mounted at /api/maintenance. Tables: PMTemplate, PMSchedule, Asset, MaintenanceOrder, MeterReading, SparePart, SparePartTransaction, User, MaintenanceOrderPart, DowntimeRecord.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/maintenance/pm-templates` | yes |  |  | yes |  |  |
| `POST /api/maintenance/pm-templates` | yes | 1 |  |  |  |  |
| `PATCH /api/maintenance/pm-templates/:id` |  | 1 |  |  |  |  |
| `GET /api/maintenance/pm-schedules` | yes |  |  | yes |  |  |
| `POST /api/maintenance/pm-schedules/generate-due` | yes |  |  |  |  |  |
| `POST /api/maintenance/pm-schedules` |  | 2 |  |  |  |  |
| `PATCH /api/maintenance/pm-schedules/:id` |  | 1 |  |  |  |  |
| `GET /api/maintenance/pm-schedules/:id/history` | yes |  |  |  |  |  |
| `POST /api/maintenance/pm-schedules/:id/generate` | yes |  |  |  |  |  |
| `POST /api/maintenance/meter-readings` |  | 2 | yes |  |  |  |
| `GET /api/maintenance/parts` | yes |  |  | yes |  |  |
| `GET /api/maintenance/parts/reorder` | yes |  |  | yes |  |  |
| `POST /api/maintenance/parts` | yes | 2 | yes |  |  |  |
| `PATCH /api/maintenance/parts/:id` |  | 1 |  |  |  |  |
| `GET /api/maintenance/parts/:id/transactions` | yes |  |  | yes |  |  |
| `POST /api/maintenance/parts/:id/issue` | yes | 4 | yes |  |  |  |
| `POST /api/maintenance/parts/:id/receive` | yes | 2 | yes |  |  |  |
| `POST /api/maintenance/parts/:id/adjust` | yes | 2 | yes |  |  |  |
| `GET /api/maintenance/downtime` | yes |  |  |  |  |  |
| `POST /api/maintenance/downtime` |  | 1 |  |  |  |  |
| `POST /api/maintenance/downtime/:id/end` |  | 1 |  |  |  |  |
| `GET /api/maintenance/dashboard` | yes |  |  |  |  |  |

### specInheritance.js (3 routes, 163 lines)

Mounted at /api/specs. Tables: OrderLine, Job, CustomerPreference.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/specs/resolve/order-line/:id` |  |  |  |  |  |  |
| `GET /api/specs/resolve/job/:id` |  |  |  |  |  |  |
| `GET /api/specs/customer/:customerId` | yes |  |  |  |  |  |

### opsCockpit.js (5 routes, 874 lines)

Mounted at /api/ops-cockpit. Tables: Job, WorkCenter, Order, Coil, Shipment, DispatchOperation, QCHold, MaterialMovement, Grade, AuditLog.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/ops-cockpit` | yes |  |  | yes |  |  |
| `POST /api/ops-cockpit/recommendations/accept` | yes | 3 |  | yes | yes |  |
| `POST /api/ops-cockpit/recommendations/dismiss` |  | 1 |  |  | yes |  |
| `POST /api/ops-cockpit/recommendations/explain` |  | 1 |  |  | yes |  |
| `GET /api/ops-cockpit/recommendations/history` | yes |  |  |  |  |  |

### printQueue.js (8 routes, 90 lines)

Mounted at /api/print-queue. Tables: Job.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/print-queue` | yes |  |  |  |  |  |
| `GET /api/print-queue/history` | yes |  |  |  |  |  |
| `GET /api/print-queue/:id/render` | yes |  |  |  |  |  |
| `POST /api/print-queue/:id/printed` | yes |  |  |  |  |  |
| `POST /api/print-queue/:id/skip` | yes |  |  |  |  |  |
| `POST /api/print-queue/trigger` | yes |  |  |  |  |  |
| `POST /api/print-queue/:id/reprint` |  |  |  |  |  |  |
| `POST /api/print-queue/trigger-shipment` | yes |  |  |  |  |  |

### partner/partnerAuthRoutes.js (1 routes, 49 lines)

Mounted at /api/v1/partner/auth. Tables: through a service or none.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/v1/partner/auth/token` | yes |  |  |  |  |  |

### partner/customerRoutes.js (14 routes, 266 lines)

Mounted at /api/v1/partner/customer. Tables: RFQ, Quote, Order, Shipment, Invoice, Document, DocumentBlob.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `POST /api/v1/partner/customer/rfqs` | yes |  |  |  |  |  |
| `GET /api/v1/partner/customer/rfqs` | yes |  |  |  |  |  |
| `GET /api/v1/partner/customer/rfqs/:id` |  |  |  |  |  |  |
| `GET /api/v1/partner/customer/quotes` | yes |  |  |  |  |  |
| `GET /api/v1/partner/customer/quotes/:id` | yes |  |  |  |  |  |
| `POST /api/v1/partner/customer/quotes/:id/respond` | yes |  |  |  |  |  |
| `GET /api/v1/partner/customer/orders` | yes |  |  |  |  |  |
| `GET /api/v1/partner/customer/orders/:id` | yes |  |  |  |  |  |
| `GET /api/v1/partner/customer/orders/:id/milestones` | yes |  |  | yes |  |  |
| `GET /api/v1/partner/customer/shipments` | yes |  |  |  |  |  |
| `GET /api/v1/partner/customer/shipments/:id` | yes |  |  |  |  |  |
| `GET /api/v1/partner/customer/invoices` | yes |  |  |  |  |  |
| `GET /api/v1/partner/customer/documents` | yes |  |  |  |  |  |
| `GET /api/v1/partner/customer/documents/:id/download` | yes |  |  |  |  |  |

### partner/supplierRoutes.js (9 routes, 77 lines)

Mounted at /api/v1/partner/supplier. Tables: Order, AuditLog.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/v1/partner/supplier/purchase-orders` | yes |  |  |  |  |  |
| `GET /api/v1/partner/supplier/purchase-orders/:id` | yes |  |  |  |  |  |
| `POST /api/v1/partner/supplier/purchase-orders/:id/acknowledge` | yes | 1 |  |  | yes |  |
| `POST /api/v1/partner/supplier/asn` |  |  |  |  |  |  |
| `GET /api/v1/partner/supplier/asn` |  |  |  |  |  |  |
| `POST /api/v1/partner/supplier/documents` |  |  |  |  |  |  |
| `GET /api/v1/partner/supplier/scars` |  |  |  |  |  |  |
| `POST /api/v1/partner/supplier/scars/:id/respond` |  |  |  |  |  |  |
| `GET /api/v1/partner/supplier/scorecard` |  |  |  |  |  |  |

### partner/carrierRoutes.js (7 routes, 177 lines)

Mounted at /api/v1/partner/carrier. Tables: Shipment.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/v1/partner/carrier/shipments` | yes |  |  |  |  |  |
| `GET /api/v1/partner/carrier/shipments/:id` | yes |  |  |  |  |  |
| `POST /api/v1/partner/carrier/shipments/:id/respond` |  |  | yes |  |  |  |
| `POST /api/v1/partner/carrier/shipments/:id/status` | yes |  |  |  |  |  |
| `POST /api/v1/partner/carrier/shipments/:id/pod` | yes |  |  |  |  |  |
| `POST /api/v1/partner/carrier/exceptions` |  |  |  |  |  |  |
| `GET /api/v1/partner/carrier/performance` | yes |  |  | yes |  |  |

### partner/webhookRoutes.js (7 routes, 327 lines)

Mounted at /api/v1/partner/webhooks. Tables: PartnerWebhook, WebhookDelivery.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/v1/partner/webhooks` | yes |  |  | yes |  |  |
| `POST /api/v1/partner/webhooks` | yes | 1 |  |  |  |  |
| `PUT /api/v1/partner/webhooks/:id` | yes | 1 |  |  |  |  |
| `DELETE /api/v1/partner/webhooks/:id` | yes | 1 |  |  |  |  |
| `GET /api/v1/partner/webhooks/:id/deliveries` | yes |  |  |  |  |  |
| `POST /api/v1/partner/webhooks/:id/test` | yes |  |  | yes |  |  |
| `POST /api/v1/partner/webhooks/:id/deliveries/:deliveryId/replay` | yes |  |  |  |  |  |

### partner/adminRoutes.js (9 routes, 437 lines)

Mounted at /api/v1/admin/partners. Tables: Partner, Organization, PartnerApiKey, PartnerApiLog.

| Route | Tested OK | Writes | Tx | No limit | Record | Own guard |
|---|:-:|---:|:-:|:-:|:-:|---|
| `GET /api/v1/admin/partners` | yes |  |  |  |  |  |
| `POST /api/v1/admin/partners` | yes | 1 |  |  |  |  |
| `GET /api/v1/admin/partners/:id` |  |  |  |  |  |  |
| `PUT /api/v1/admin/partners/:id` | yes | 1 |  |  |  |  |
| `POST /api/v1/admin/partners/:id/keys` | yes | 1 |  |  |  |  |
| `DELETE /api/v1/admin/partners/:id/keys/:keyId` | yes | 1 |  |  |  |  |
| `GET /api/v1/admin/partners/:id/usage` |  |  |  | yes |  |  |
| `GET /api/v1/admin/partners/:id/logs` | yes |  |  |  |  |  |
| `GET /api/v1/admin/partners/dashboard/summary` | yes |  |  |  |  |  |

