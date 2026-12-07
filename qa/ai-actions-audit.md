# AI actions audit, 2026-12-07

The owner asked: "Do a full run audit and make sure AI processes are correct." Every AI-driven or automatic action in
STEELWISE was found in the code, run end to end on the local QA database (`steelwise_qa`, never production) and checked
for: does it do what its label says, does it follow the real workflow, does it change the right records and nothing
else, are permissions respected, and does the result show where it should.

Evidence: `qa/sim/ai-actions.mjs` (57 checks, run by `qa/tools/run-gates.sh`), `qa/sim/assistant-lookups.mjs`
(35 checks), `qa/sim/start-to-floor.mjs` (19 checks), `src/backend/test/aiActions.test.js` (5 tests).
Run against the code before the fixes, 13 of the checks failed; after them all pass (57 checks with AI-12 and AI-13). The full gate (`qa/tools/run-gates.sh`) ran in a cloud session on 2026-12-07: unit tests 803/803, build passes, every other step as before; two assistant checks that picked their test order from the first page of orders were repaired and pass on a fresh database and after three cycles.

## Each action and where it stands

| # | Action (where) | Verdict | What was checked |
|---|---|---|---|
| 1 | Assistant lookups (top bar robot, Qwen) | Works | Reads as the person who asked: same records, branch limits and refusals as the screens (assistant-lookups, 35/35). |
| 2 | Assistant changes with Confirm (order hold/confirm/cancel, credit release, job stage, shipment dispatch/deliver, quote send/accept/reject) | Works | Nothing changes until Confirm; only the person it was proposed to can confirm; a role the screen refuses is refused; a token works once; two audit rows. A job moved by the assistant now also queues its tag (fixed, see AI-08). Skipping the shop floor by hand is being fixed in "Fix Ops Cockpit expedite skipping shop floor". |
| 3 | Ops Cockpit: Rebalance bottleneck | **Fixed** | It changed only the machine named on the job; the job's steps stayed in the busy machine's Shop Floor queue, so nothing moved on the floor (AI-01). Now the waiting steps move to the target; a step being cut stays; offline, locked, other-kind and other-branch targets are refused with the reason. |
| 4 | Ops Cockpit: Expedite job | Being fixed elsewhere | Priority goes up and the status does not change in this run. The Waiting QC jump Eli saw, and the Shop Floor queue order, are owned by "Fix Ops Cockpit expedite skipping shop floor". |
| 5 | Ops Cockpit: Review allocated material | Works | Lists the allocated coils and changes none. |
| 6 | Ops Cockpit: Accept with modifications | **Fixed** | The edited action was logged but the original target was used (AI-02). The edited target is now the one used, under the same rules. |
| 7 | Ops Cockpit: answer after Accept | **Fixed** | Said "accepted and executed" even when nothing changed; a target at another branch did nothing silently (AI-03). Now it says what moved, or that nothing changed and why. |
| 8 | Ops Cockpit: Dismiss, Explain, History | **Fixed** | Worked, but the audit rows did not say who (AI-04). Explain works without the AI service (fallback text) and changes nothing. |
| 9 | Ops Cockpit: machine load figures | **Fixed** | A machine cutting a job read as idle (AI-05). The "utilization %", "queue hours" and "confidence %" were fixed formulas; on the owner's decision (2026-12-07, "Show honest counts") the screen now shows steps waiting and running per machine, and flags a long queue only against a same-kind machine at the same branch with at least three fewer (AI-12). |
| 10 | AI schedule optimizer: Preview, Analysis, What-if | Works | Changes nothing; reads only the person's branch. |
| 11 | AI schedule optimizer: Apply Schedule | **Fixed** | Any login could apply it, auditors and sales clerks included (AI-06). It changed only the job's machine and times, not the Shop Floor queue (AI-07). It ignored machines out of service (AI-09). It left no audit row. All fixed. |
| 12 | Run Dispatch (auto-placing waiting steps) | Works | Planners only, own branch only, online machines only, no job status changed. |
| 13 | Starting a job places its steps | Works | start-to-floor 19/19. |
| 14 | Daily background run | Works | Refuses a caller without the secret; does its work (partner events, clean-up, system checks and alerts); records when it ran; changes no job or step. `CRON_SECRET` is set on the production host (2026-12-07); the live run itself is NOT VERIFIED here. |
| 15 | Automatic tags on job moves | **Fixed** | Moves through the job route (the assistant, the job screens) queued no tag; the boards did (AI-08). One waiting tag per kind per job. |
| 16 | Routing suggestion (BOM "AI suggest") | Works, label note | Saves nothing. It is keyword rules, not an AI model. |
| 17 | Executive cockpit, forecast, digital twin, simulation | Works (light check) | Leadership only; answers from records. |
| 18 | Executive question box | Works as labelled | Says plainly it is not built and gives no figures. |
| 19 | AI usage reset | **Fixed** | Any login could reset the figures (AI-10). System administrators only now. |
| 20 | Price recommendation and price override API | **Fixed in part, decision needed** | No screen uses them. An override request was recorded as whoever the form named (AI-11, fixed: the signed-in person). See decision 3. |
| 21 | Demand shaping tips | Owned elsewhere | Eli decided on 2026-12-07 how discounts apply; being fixed in its own thread. |
| 22 | Order pipeline "auto-advance" | Not live | Demo scaffolding; no screen uses it. Its own thread waits on Eli. |

## Defects fixed in this change

| ID | Sev | What was wrong | Fix | Proof |
|---|---|---|---|---|
| AI-01 | P1 | Ops Cockpit Rebalance moved nothing on the Shop Floor. | `lib/queueMoves.js` moves the waiting steps with the job. | ai-actions: "queued steps are now in the idle saw's Shop Floor queue" |
| AI-02 | P2 | Accept with modifications used the original target. | The edited action is parsed. | ai-actions: "accept with modifications moves the work to the saw the person typed" |
| AI-03 | P2 | "Accepted and executed" when nothing changed. | `changedCount` and a true message; the screen warns. | ai-actions: "another branch's saw moves nothing and says why" |
| AI-04 | P2 | Cockpit audit rows had no user. | `userId` on accept, dismiss, explain. | ai-actions: two audit checks |
| AI-05 | P2 | A machine cutting a job read as idle. | IN_PROCESS steps counted. | ai-actions: "a saw with a step being cut shows as in use" |
| AI-06 | P1 | Anyone could apply the AI schedule. | `dispatch:edit` (permission matrix) and the scheduling roles (built-in rules). | ai-actions: auditor and clerk refused; unit test |
| AI-07 | P1 | Applied schedule moved nothing on the Shop Floor. | Steps of the machine's kind move with the job. | ai-actions: "not-started steps follow it" |
| AI-08 | P2 | No tag queued for moves through POST /api/jobs/:id/status. | Same print hook as the boards. | ai-actions: two tag checks |
| AI-09 | P2 | Apply ignored a machine out of service or locked out. | Locked machines are offline in Apply, as in Preview. | ai-actions: "cannot put work on a saw that is out of service" |
| AI-10 | P3 | Anyone could reset the AI usage figures. | System administrators only. | ai-actions; unit test |
| AI-12 | P2 | Ops Cockpit load showed made-up %, hours and confidence. | Counts of waiting and running steps; long queue judged against same-kind machines at the branch; no confidence figure. | ai-actions: four load checks (fail without the change) |
| AI-13 | P2 | Ops Cockpit "Day Completion Forecast" showed a made-up probability and best/expected/worst scenarios; with nothing due today it counted every open job as today's target. | Today's Jobs: open jobs due today by where they are, how many are past due, how many finished today, and the facts in the way (owner, 2026-12-07). | ai-actions: "today's jobs are counts" (fails without the change) |
| AI-11 | P2 | Price override recorded as whoever the form named. | The signed-in person. | ai-actions |

## Limits found, not changed

- The assistant counts at most 2,000 records when it groups (for example "top customers by orders"). With more orders than
  that its answer covers the first 2,000; the lookup result carries both numbers (`totalRecords`, `counted`). Seen on the QA
  database after the load runs (4,121 orders). Worth widening before a large branch goes live.

## Decisions for the owner

1. **Ops Cockpit figures**: decided 2026-12-07, show honest counts (done, AI-12). The day-completion "probability" is replaced by counts too (owner's "YES", 2026-12-07, AI-13).
2. **Expedite wording** "assign dedicated operator": nothing assigns an operator. For the expedite thread.
3. **Price recommendation and override API**: no screen uses them. Keep for a future screen, or retire.
