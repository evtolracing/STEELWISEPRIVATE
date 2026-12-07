# Dropdown audit (D-050, D-051)

Owner, 2026-12-05: "Any drop downs such as customers, materials etc anywhere in the system should populate the materials in a drop down to scroll and include search at top. Do a full audit on all modules to ensure this behaviour throughout."

## The rule as built

A dropdown that picks a record (customer, supplier, grade or material, product, branch, machine or work center, kind of machine, person, role, asset, stock item, order line, account, course, mill, claim, invoice, shipment, division, inspection plan, defect code) opens with the list showing, scrolls (at most 420 px tall), and has a search box at the top with the cursor in it. Every word typed has to appear in the item ("nucor tusc" finds "Nucor Steel Tuscaloosa"). Enter picks the first match. "All", "Any" and "None" stay at the top while searching. At most 200 items are drawn at once so a list of thousands stays quick; the search still reaches all of them, and the list says "Showing 200 of N. Type to narrow the list."

Built once in `src/frontend/src/components/common/SearchableSelect.jsx`: `SearchableTextField` replaces `<TextField select>` and `SearchableSelect` replaces `<Select>`, with the same props.

## What the audit found

The frontend has 385 dropdowns; 369 are on screens the app can reach (the other 16 are in 9 files nothing imports). 21 are Autocompletes, 348 are plain selects.

| Kind | Count | What was done |
|---|---|---|
| Plain select picking records | 126 | Moved to the searchable dropdown, in 64 files across every module. |
| Plain select over a short fixed list (status, priority, severity, unit, verdict, period, kind of test, source, disposition, reason) | about 222 | Left plain. Search adds nothing to a list of 2 to 12 words, and these already scroll. |
| Long fixed lists (US states, time zones, training categories, the recipe editor's machine list) | 4 | Moved to the searchable dropdown. |
| Autocompletes (type in the box itself) | 21 | All 13 reachable ones load their list before you type, open on a click, scroll and filter as you type. Left as they are. Customers on New Quote now load 100 at a time (was 25); the quality lookup (job, stock item, heat, order, customer) opens with 50 (was 12). |
| Search dialogs that showed nothing until 2 letters were typed | 3 | Fixed: Customer Look Up (order entry and mobile intake) lists accounts A to Z when it opens (100, then the server searches all); Material Picker's Catalog and Stock Search tabs list on open. Live Inventory now searches the server instead of filtering only the first 300 items it loaded. |
| Dropdowns that came up empty because their list was read wrongly | 1 screen | Staff Management (D-051): Location, Home Location and the shift Location pieced branches together from the work centers' answer and read it as `{ data }` when it is a plain list, so all three were always empty. They now load every active branch, and a failed load says so on the screen. |

## Left alone, and why

- Filters that offer only the values found in the rows on screen open empty when there are no rows, which is right: Competency Matrix branch, Asset Registry type, Parts category, Freight planner selling branch, Time Tracking location, work center and operator. They are listed in `qa/sim/ui-dropdowns.cjs` and the sweep reports them separately.
- `RecipeEditorPage` picks its work center and material grades from lists written into the screen, not from the database. It now searches, but the lists themselves are a separate finding for the recipe editor.
- The 9 unreachable files (old Order Board, RFQ pages, Inventory dashboard and others) were not changed.

## Server list sizes (real volumes)

The record lists come from the server in one read and are searched in the browser. The caps found: customers in quality 2,000; suppliers 1,000; people 500 (quality) and 2,000 (safety); work centers 1,000 to 2,000; inspection plans 500; New User's customer list 1,000. Order entry's customer look up and the stock and catalog pickers search the server, so they have no cap. A list over its cap would show only the first part. NOT VERIFIED at those volumes: the QA database has 80 branches, 280 work centers, 323 stock items and about 50 customers.

## Checks

- `qa/tools/dropdown-check.mjs` (in `run-gates.sh`): counts plain dropdowns over a list of records on reachable screens; must be 0. It counted 98 before the change.
- `qa/sim/ui-dropdowns.cjs`: in a real browser, opens 6 record dropdowns (supplier, PO grade, claim customer, receiving grade and location, staff location filter) and checks list shown before typing, search box at the top with the cursor, the list scrolls, typing narrows it, Enter picks; and that Customer Look Up lists accounts before typing. With `--sweep` it opens every record dropdown on every screen (46 on 37 screens) and fails on one that opens empty. 7 of 7 pass; 0 of 7 without the change.
- NOT VERIFIED in a browser: each of the 126 one by one. Dropdowns inside dialogs other than the 6 above were checked by the static check only.
