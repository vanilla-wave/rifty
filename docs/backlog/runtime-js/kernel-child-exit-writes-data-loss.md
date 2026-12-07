---
area: runtime-js
status: draft
title: "Data loss: a file a Workbench kernel child writes from work queued at or after its exit is lost when the child was spawned by `child_process` (and races from the shell for work an `'exit'` listener queues)"
created: 2026-11-29
why: "Node writes the file and it is there when the child closes; on the COI Workbench a write made after `exit()` in a tick, or by work an `'exit'` listener queues, is printed as done but is not in the file afterwards (spawn path, every run, also for a later independent read) — a silent data loss; from the shell a write after `exit()` lands, one from work an `'exit'` listener queues lands 2 of 3"
sources: ["PR #491 outside review round 2 (manager-relayed, 2026-11-29)", docs/backlog/runtime-js/next-tick-order-as-node.md, docs/backlog/runtime-js/reference/next-tick-order/README.md]
code: [packages/workbench/src/workers/node-program-lifecycle.ts, packages/runtime-js/src/internal/event-loop-keepalive.ts]
---

## Context

Reproducers (`docs/backlog/runtime-js/reference/next-tick-order/programs/`), each writes `witness.txt` =
`before` first, then appends from the work named. COI Workbench (Chromium 148, main `b8008af5d` +
PR #491): the shell path is `node <file>` from the Workbench shell, the file then read by a later
`node -e`; the spawn path is `spawn-runner.cjs` (a `child_process.spawn('node', …)` child, as the
node-file carrier runs programs), the file read when the child closed, 200 ms later, and by a later
`node -e` from the shell (3 runs each: `before`, so not a stale view in the parent). Node v24.16.0:
`node-oracle.sh`, 300/300.

| program (the late work appends) | Node | Workbench, spawn path | Workbench, shell path |
|---|---|---|---|
| `exit-in-tick.cjs`: a promise queued before `exit(0)` in a tick (`,p`) | `t1,exit`, `before` | `t1,exit,p`, `before` at close and 200 ms later (5/5, +5; node-file carrier the same) | `t1,exit,p`, `before,p` (3/3, 5/5; review 3/3) |
| `exit-listener-microtask-write.cjs`: a promise job an `'exit'` listener queues at a natural exit (`,mt`) | `exit,mt`, `before,mt` | `exit,mt`, `before` (5/5, +5) | `exit,mt`, `before,mt` 2 of 3 and 4 of 5, else `before` (review: 1 of 3 landed) |
| `tick-in-exit-listener-write.cjs`: a tick an `'exit'` listener queues (`,tick`; Node never runs it) | `exit`, `before` | `exit,tick-in-exit`, `before` (5/5, +5) | `exit,tick-in-exit`, `before,tick` 2 of 3, 4 of 5 |
| control `exit-listener-sync-write.cjs`: the `'exit'` listener appends synchronously (`,sync`) | `exit`, `before,sync` | `exit`, `before,sync` at close and 200 ms later (5/5) | `exit`, `before,sync` (5/5) |

2026-12-07 (#614): row 1 no longer reaches the write — `exit()` blocks the child, the promise never runs (spawn
path: node-file COI pin `node`, witness `before`; shell path not re-measured), unless the child has terminated a
Worker it spawned (`runtime-js/node-eval-work-queued-at-exit-runs`).

The second row is a write Node makes and rifty loses; the control shows that a synchronous write
inside the listener itself lands on both paths — only work queued at or after the exit loses its write. The first and third are writes of work Node
never runs (`runtime-js/node-eval-work-queued-at-exit-runs`, `runtime-js/next-tick-order-as-node`
row 19): the loss there hides that work in the file but not in stdout. The isolate host keeps every
such write (`exec`: `before,p`, `before,mt`, `before,tick`); the no-COI SDK keeps the first and drops
the second (`distribution/no-coi-exit-microtask-dropped`).

Compat: `docs/public/compat/process.md` row «Work an `'exit'` listener queues …» ⚠️ (and the
`'exit'` event row, now ⚠️).

Dedup (2026-11-29): `runtime-js/node-eval-work-queued-at-exit-runs` (work queued at `exit()` still
runs — here its write is lost), PR #486 (the isolate: such work runs to the end), `runtime-js/process-exit-listener-effects` (an `'exit'`
listener's throw and `exitCode`): none owns a lost write. No match in traps / declined concepts.

## Question

Where is the write lost on the spawn path (the later shell read rules out only a stale view in the
parent), and why does the shell path keep a write after `exit()` but race for work an `'exit'`
listener queues? Owner: runtime-js (kernel child lifecycle). Not measured: Chromium 108, a write
from a timer the listener queues, larger writes.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
