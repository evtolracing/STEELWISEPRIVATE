# Daily diagnostics tickets

Raised by the daily run (`qa/DAILY-DIAGNOSTICS.md`). Severity uses the directive's levels: P0 critical, P1 high,
P2 medium, P3 low. Status: open, fixing, fixed in PR n, false alarm (with the reason), with another thread.
"Seen" dates are Pacific.

| # | First seen | Last seen | Where | What | Found by | Sev | Status |
|---|---|---|---|---|---|---|---|
| D-001 | 2026-12-01 | 2026-12-01 | Online Orders → Order Board | 5 accepted web orders have a sales order but no job, so they are in New Orders and never reach the Order Board (WEB-2026-5341 / SO-04212, WEB-2026-5342 / SO-04222, WEB-2026-5343 / SO-04235, WEB-2026-5345 / SO-04253, and one more). Accepting a web order (`src/backend/src/routes/onlineOrders.js`) makes the order and no job. | handoff checks | P1 | with another thread (Order Board fixes) |
| D-002 | 2026-12-01 | 2026-12-01 | Order Board | The Overdue, Hot and In Progress counts look like switches and cannot be pressed (`pages/ModernOrderBoardPage.jsx` tiles, `components/jobs/ModernKanbanBoard.jsx` chips). | controls sweep (counts that look pressable) | P2 | with another thread (Order Board fixes) |
| D-003 | 2026-12-01 | 2026-12-01 | Live site, AI assistant | The assistant failed for a user at 9:00 PM Pacific on 2026-11-30: the AI provider (DeepSeek) answered 402 Insufficient Balance. The provider account needs credit, or the assistant must say plainly that it is unavailable. | Vercel runtime errors | P1 | open: needs the owner (provider account) |
| D-004 | 2026-12-01 | 2026-12-01 | Stock item page (`/units/:id`) | The history of stock items moved off the shelf reads "Demo stock taken off the shelf: replaced by the working inventory", which a prospect will read as demo data. The note comes from the working inventory data pack's retire step. | screens sweep | P2 | open |
| D-005 | 2026-12-01 | 2026-12-01 | Role dashboard (`/role-dashboard`) | The job rows (e.g. JOB-04278-1, J-200218) look pressable and pressing them does nothing. | controls sweep | P2 | open: to confirm in the code |
| D-006 | 2026-12-01 | 2026-12-01 | Credits and approvals (`/customer-quality/credits`) | The "Waiting for approval" tile goes to the page it is already on, so pressing it does nothing; it should filter to the waiting credits. | controls sweep, confirmed in the code | P3 | open |
| D-007 | 2026-12-01 | 2026-12-01 | Retail counter (`/pos/retail`), NCRs (`/production-quality/ncr`) | "Search" with an empty search box does nothing and says nothing. | controls sweep | P3 | open: to confirm (may be intended) |
| D-008 | 2026-12-01 | 2026-12-01 | Customers (`/customers`) | The core data walk-through did not find the pack's customers (Grand River Fabricating, Cascade Standard, Capital City Welding) on the first page of Customers. | core data walk-through | P2 | open: to confirm (may be the list's order) |
| D-009 | 2026-12-01 | 2026-12-01 | Test suites (not the app) | Three walk-throughs fail on the nightly test data before they reach what they test: shop floor to shipping waits for a COMPLETE button that never shows, one safety inspection step times out, and supplier quality needs three free supplier receipts the fixture data does not have. Until each is repaired or shown to be an app defect, the nightly report lists them as "suite setup", not as app defects. | module walk-throughs | P2 | open |
