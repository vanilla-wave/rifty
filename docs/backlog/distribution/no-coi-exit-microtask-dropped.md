---
area: distribution
status: draft
title: "Data loss: a no-COI command drops what a promise job queued in an `'exit'` listener prints and writes"
created: 2026-11-29
why: "Node runs a promise job an `'exit'` listener queues at a natural exit, so its output and its file writes land; a no-COI SDK command reports `exit 0` without either — a write Node makes, lost silently"
sources: ["PR #491 outside review round 2 (manager-relayed, 2026-11-29)", docs/backlog/runtime-js/next-tick-order-as-node.md, docs/backlog/runtime-js/reference/next-tick-order/README.md]
code: [packages/workbench/src/workers/no-coi-project-command.ts, packages/workbench/src/workers/no-coi-toolchain-worker.ts]
---

## Context

Reproducer `docs/backlog/runtime-js/reference/next-tick-order/programs/exit-listener-microtask-write.cjs`:
writes `witness.txt` = `before`, then an `'exit'` listener logs `exit` and queues
`Promise.resolve().then(() => { log('mt'); fs.appendFileSync('witness.txt', ',mt') })`.

| host | stdout | `witness.txt` after the run | status |
|---|---|---|---|
| Node v24.16.0 (`node-oracle.sh`) | `exit,mt` | `before,mt` | 0 (300/300) |
| no-COI SDK (`sdk-probe.spec.ts`, `sandbox.fs.readFile` after the command) | `exit` | `before` | 0, `status: exited`, `worker: retained` (5/5, +5; review 3/3) |
| isolate `runCode` / `exec` | `exit,mt` | `exec`: `before,mt` | 0 (5/5) |
| COI Workbench | `exit,mt` | lost or raced: `runtime-js/kernel-child-exit-writes-data-loss` | 0 |

Chromium 148, main `b8008af5d` + PR #491 (and its head `2123177c0`).

Controls on the SDK (5/5 each): the same listener appending synchronously instead
(`exit-listener-sync-write.cjs`) — `exit`, `before,sync`, as Node; a promise job queued there that stats
`.` (`exit-listener-microtask-stat.cjs`; Node `exit,mt,stat-ok`) — `exit`, exit 0, no crash; one that
throws (`exit-listener-microtask-throw.cjs`; Node `exit,mt`, exit 1) — `exit`, exit 0. So the job is
dropped, not run late as a tick queued there is (`distribution/no-coi-exit-listener-tick-crash`). The same command keeps a write made after `exit()` in a
tick (`exit-in-tick.cjs`: `before,p`), so the loss is specific to work queued from an `'exit'`
listener; whether a tick queued there runs at all is visible only by a crash
(`distribution/no-coi-exit-listener-tick-crash`).

Compat: `docs/public/compat/process.md` row «Work an `'exit'` listener queues …» ⚠️ (and the
`'exit'` event row, now ⚠️).

Dedup (2026-11-29): `distribution/isolate-host-natural-exit-listener-queued-work` (the isolate host
keeps only the first hop — here the SDK keeps none), `runtime-js/process-exit-listener-effects`
(throw / `exitCode` in a listener), `distribution/no-coi-command-natural-exit-reassigned-exit`
(the natural exit's status), `runtime-js/node-eval-work-queued-at-exit-runs` (the opposite: work
that should not run): none owns this. No match in traps / declined concepts.

## Question

At which point does the no-COI command's natural exit stop running the realm's microtasks — before
the `'exit'` listeners' promise jobs, or at teardown — and what must wait for them to keep Node's
output and writes? Owner: distribution (no-COI command lifecycle).

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
