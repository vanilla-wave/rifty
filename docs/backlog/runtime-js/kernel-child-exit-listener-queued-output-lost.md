---
area: runtime-js
status: draft
title: "A COI kernel child loses the output of work its 'exit' listener queues at a natural exit (a microtask, a tick re-enabled by clearing or deleting `process._exiting`)"
created: 2026-11-29
why: "Node runs what an 'exit' listener queues at a natural exit before the process ends and prints its output; on the COI Workbench the child's teardown races that work and its output is lost in most runs on both `main` and PR #486 — a silent difference in what a program prints."
sources: ["PR #486 outside review round 4, item 3 (manager-relayed, 2026-11-29)", docs/public/compat/process.md, docs/backlog/runtime-js/kernel-child-exit-writes-data-loss.md]
code: [packages/workbench/src/workers/node-entry-bootstrap.ts, packages/workbench/src/workers/node-program-lifecycle.ts, packages/runtime-js/src/builtins/process-lifecycle-events.ts]
---

## Context

Measured 2026-11-29, Chromium (Playwright headless shell), COI Workbench, each program as the shell
line `runOwnerCommand` runs (`tests/browser-unit/owner-node-process-lifecycle.spec.ts`'s harness,
a temporary copy with these cases), `L|` rows and status against live Node v24.16.0; load 6–24.
`main` = `eedba8c99`, head = branch `t3/isolate-exit-listener-rejection` (PR #486, its review round 4 fixes).

| program | Node | `main` | head |
|---|---|---|---|
| `node -e "process.on('exit',()=>{process._exiting=false;process.nextTick(()=>console.log('L\|tick'))})"` | `L\|tick`, 0 | `L\|tick` 1 of 6 | 1 of 6 |
| `node -e`, `delete process._exiting` then a tick that sets `exitCode = 3` and logs | `L\|tick`, 3 | 0 of 6 (exit 0) | 0 of 6 (exit 0) |
| `node f.cjs`, `_exiting = false` then a tick | `L\|tick`, 0 | 0 of 6 | 0 of 6 |
| `node f.cjs`, `delete process._exiting` then a tick | `L\|tick`, 0 | 0 of 4 | 0 of 4, then 2 of 4 |
| `node -e "process.on('exit',()=>{queueMicrotask(()=>console.log('L\|mt'))})"` | `L\|mt`, 0 | 0 of 4 | 1 of 4 (two runs of 4, each 1) |
| the same as `node f.cjs` | `L\|mt`, 0 | 0 of 4 | 0 of 4, then 0 of 4 |

The review measured the first row `main` 2 of 6, head 0 of 6, the second `main` 1 of 7, head 0 of 7,
and saw head equal to Node for the file entry of the first; the 6 runs above did not: a race on both, with
neither side reliably Node's. The child ends at its natural exit (`exitNodeProcessNaturally`:
`'exit'`, then the terminal at once) while the queued job's output is still on its way; why the
output, not only the job, is lost is not established. A synchronous write inside the listener
itself lands (`kernel-child-exit-writes-data-loss`'s control row).

Neighbours: `runtime-js/kernel-child-exit-writes-data-loss` (the same work's file writes lost; its shell
row shows the microtask's stdout printed — here it is mostly not; a shared cause is not established), `runtime-js/node-eval-work-queued-at-exit-runs`
(the opposite direction: work after `exit()` runs), the no-COI twins
`distribution/no-coi-exit-microtask-dropped` and `distribution/no-coi-exit-listener-tick-crash`, and
the isolate host, which runs this work as Node (PR #486;
corpus `exit-listener-clears-exiting-flag-natural`, `exit-listener-microtask-*-natural`). The parity
case `process/eval-exit-lifecycle` row `exiting-flag` (in-process kernel Worker) dropped exactly this
tick in PR #486 (commit `6b4713ee3`): with it the case passed 8 of 10 there. Compat: `docs/public/compat/process.md` row «Work an `'exit'`
listener queues» ⚠️.

Measured on the shell path only. Open: whether the output is cut at the child's stdout delivery or the job never runs; whether the
spawn path (`child_process.spawn('node', …)`) differs. Owner: runtime-js (kernel child lifecycle).
Trigger: a program that logs from work its `'exit'` listener queues, or the next change to the
kernel child's natural exit.

Dedup 2026-11-29: searched `docs/backlog` for «exit listener queues», «queued in an 'exit'», «teardown»
with «exit»; titles and `code:` of the neighbours above; `docs/process/traps.md`; `docs/adr/README.md`
§Declined concepts — no item on the stdout of this work on the COI kernel child.

2026-12-10 (exit-output-seal PR #763): the mechanism is placed for the spawn path. At a natural end the child
posts its end request as the `'exit'` listeners return. The microtasks they queued (Node runs them;
live Node 24.16.0, 3/3 runs) then race the parent's cut. After #759 the node-file row
`worker-threads-terminate-in-exit-listener-natural` no longer shows it (`terminate()` in a listener no
longer settles; 40/40 runs equal Node after the merge), so no row in a blocking lane carries the race.
A microtask an `'exit'` listener queues at natural end throws. Node 24.16.0 prints the listener's
lines and the report and exits 1. COI spawn ❌. The listener's lines always arrived. #763 R2,
2026-12-12, interleaved blocks of 10 per mode. Report and status 1 counts each out of 20,
plain / Worker. Load is the one-minute reading at each block's start and finish.

| Product | Report | Status 1 | Load by block |
| --- | --- | --- | --- |
| main `5b0b9550e` | 18 / 14 | 0 / 0 | 9.78–14.33, 13.54–14.62 |
| `eba6414ed` | 16 / 17 | 0 / 1 | 7.44–17.46, 13.44–17.65 |
| `7228ee29f` | 5 / 1 | 0 / 0 | 15.85–12.01, 14.05–14.64 |
| `7228ee29f` + late diagnostic repair | 18 / 16 | 1 / 0 | 20.52–16.74, 14.94–13.44 |

Order: main, eba, head, head, repair, main, repair, eba. Excluded three repair blocks ending
at load ≥24. The deterministic loss after drain is fixed (fault family `emits a late diagnostic
once …`). Reports arriving after terminal delivery and the winner of the status race remain open.

**Closes it:** a natural end posts its request only after the microtask drain that follows the
listeners, as Node; acceptance includes the queued line, that throw's report and its status 1.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
