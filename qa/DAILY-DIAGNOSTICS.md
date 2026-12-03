# Daily diagnostics

A scheduled task runs this every night at 1:32 AM Pacific, in the project thread "Run daily system diagnostics".
That thread is also where the tickets it raises are worked. This file is the runbook the run follows.

## What runs, and where

Nothing is clicked, typed or created on the live site. The live site is the master copy that customers get, and it
holds the records loaded for the demo; a test order or a test customer on it would be seen.

| Part | Where | What it finds |
|---|---|---|
| `qa/tools/daily-diagnostics.sh` | a local copy of the live site, rebuilt each night from the same migrations and data packs (`qa/tools/build-live-copy.sh`) | broken handoffs between modules, broken data, failing unit tests, lint and build errors, screens that fail to open or show made-up words, dead buttons, tabs, switches, filters and dropdowns, and the module walk-throughs failing |
| Vercel runtime errors, last 24 hours | the live site, read only | errors real users hit (server failures, outside services failing) |
| `qa/tools/handoff-checks.mjs` with `HANDOFF_READ_ONLY_URL` | the live database, through a read-only login, **only if the owner makes one** | records stuck between modules on the live site itself |

The local copy has the live site's code and the demo records, but not what people have entered on the live site
since. The read-only live check closes that gap once the owner sets it up (a Supabase role with SELECT only, its
address saved as the environment secret `HANDOFF_READ_ONLY_URL`). Until then the run says the live data is not checked.

## The new checks

- **Controls sweep** (`qa/sim/ui-controls-sweep.cjs`): on every screen, presses each tab, switch, toggle, filter
  chip, menu button and dropdown and types into each search box, and flags any that changes nothing. Buttons whose
  words say they change records (save, send, delete, approve, ship, …) are left to the walk-throughs. It also lists
  counts that look pressable but are not, such as "13 overdue" on the Order Board. `--self-test` proves on a small
  page that a dead "Overdue" switch is caught.
- **Handoff checks** (`qa/tools/handoff-checks.mjs`): web orders accepted but never on the Order Board, jobs on
  cancelled orders, jobs shipped with no shipment, deliveries never invoiced, invoices paid but not marked paid, and
  more. "Defect" checks fail the run; "watch" checks are queues reported so a growing pile is seen.

## How the run uses models (credit)

The scripts do the checking; models only read what failed.

1. The run session starts the script and waits. It does not read the logs itself.
2. The Vercel runtime errors come back long (one entry per failed request); a **Haiku** subagent groups them by
   route and cause. For each failed step, a **Haiku** subagent reads that step's log and returns each problem as one line: screen or
   module, what was pressed or checked, what happened, and how to repeat it.
3. Flags from the controls sweep and anything that looks like a real defect go to one **Sonnet** subagent, which reads
   the screen's code and sorts each into real defect (with file and line) or false alarm (with the reason).
4. The run session compares the result with `qa/daily-tickets.md`, adds new tickets, closes ones that no longer show,
   and writes the report. Opus-level work is kept to that and to fixing tickets.

## Each night

```bash
PGPASSWORD=password qa/tools/daily-diagnostics.sh /mnt/project-files/daily-diagnostics/$(date -u +%F)
```

The whole run takes about 45 minutes: start it in the background with a 2-hour time limit.

Then the Vercel runtime errors of the `steelwise` project (team `team_H45U1NxgE2Ani8UBNyOTJXQI`, project
`prj_XjH0OxWU3k4xyknnbUVa2kPwhkSD`) for the last 24 hours, then the triage above, then the report: what is new, what
was fixed, what is still open, in under 120 words, with the ticket list attached.

Sunday nights also run the full gate (`qa/tools/run-gates.sh`) on the fixture QA database.

## Tickets

`qa/daily-tickets.md` holds one row per problem: number, first seen, last seen, where, what, severity (directive
levels), status (open, fixing, fixed in PR n, false alarm). A ticket is fixed on a branch of its own with a check that
fails without the fix (CLAUDE.md), and merged only when the owner says so. A false alarm gets its reason and a change
to the check so it stops being raised.
