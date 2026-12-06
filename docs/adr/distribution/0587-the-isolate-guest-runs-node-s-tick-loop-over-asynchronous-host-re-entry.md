# ADR 0587: The isolate guest runs Node's tick loop over asynchronous host re-entry

Status: Accepted
Date: 2026-12

> TL;DR: In the isolate guest a `process.nextTick` drains as Node's callback scope closes (each host call, each callback the runtime delivers from a promise job); a tick queued outside every scope makes the embedder re-enter the isolate with an asynchronous call once the checkpoint is over — never `applySync`, which lets a spinning tick hold the worker and lose its neighbours.

## Context

`backlog/runtime-js/next-tick-order-as-node` (rules R1–R6, candidate B): rifty ran a tick as one more
microtask plus a `Promise.prototype.then` patch, so a tick queued in a promise job, after `await` or in an
async iterator ran before later promise jobs; Node's stream core over it hung where Node calls back (12 fs
stream lifecycle cells, 6 hangs; 110 midway cells; 118 of 2629 stream programs; `stream-core.test.ts`).
isolated-vm 7.0.2 ends every host→isolate task with a full microtask checkpoint and offers no hook after
it: "the queue is empty" is the moment the host's call returns, so the step after it is a host call.

The goal's 2026-12-05 entry (`epics/node-streams-as-in-node/goal.md` §Decisions) points at the
synchronous re-entry, after a check of its risk. The check (`reference/next-tick-order/spin-hold-probe.mts`,
2026-12-06, load 14–28; a spinning program with a 2 s deadline and two neighbours on its pool worker, each
`setTimeout(log, 300)` with a 10 s deadline):

| re-entry | `await null; nextTick(() => { for (;;); })` | a tick re-queuing itself from a promise job | neighbours elsewhere |
|---|---|---|---|
| main (no re-entry) | — | spinner `memory` 1.5–1.8 s | 0.6–0.8 s / 2.7–3.0 s |
| 1. `applySync` | both neighbours lost (`timeout` at their own 10.2 / 12.3 s), the worker killed | neighbours 3.1–5.0 s (the heap limit ends it) | as main |
| 2. `applySync` bounded by the remaining deadline | neighbour 1 at 2.5 s; one whose deadline precedes the spinner's is lost; needs the deadline in the worker protocol | — | — |
| 3. `apply` (async) | as main (0.86–0.98 s) | as main | as main |

## Decision

Variant 3 (the manager's, 2026-12-06; the user may overturn): a guest must not stall or lose other
sandboxes' calls on its worker — the embedder's guarantee; 1 and 2 trade it.

1. Guest bundle only (`isolate-guest/scripts/next-tick-loop.mjs`, anchors checked at build): runtime-js's
   tick queue arms no microtask and the `then` patch is gone (its in-realm `child_process` caller throws);
   `runNodeCallback` and io's pool and task completions (`deferPool`, `deferTask`, `deferTickThenPool`: async
   `crypto` among them) are callback scopes. Every other bundle is unchanged byte for byte.
2. `tick-loop.ts`: a callback scope drains the ticks when the outermost one closes (R1) — `run`,
   `runFile`, `fire`, `rejection`, `ticks`, and `runNodeCallback` (an fs completion the runtime delivers
   from a promise job is Node's callback from the loop). A tick queued outside every scope calls the host's
   `ticksQueued` (an isolated-vm `{ ignored: true }` callback: queued before the running call's result).
3. Embedder (`child/main.ts`, README §Turns): calls into an isolate are turns, one at a time; after each,
   while `ticksQueued` came, `ticks` by `Reference.apply`, then the rejections reported meanwhile as one
   `rejection(reasons[])` — Node's `processTicksAndRejections` (R2, R3). `run` returns nothing; `ended()`
   hands out the run's status promise.

## Consequences

- Every row of the item's table is Node's in `runCode` and `exec` (`isolate-host/tests/next-tick-order.test.ts`)
  but row 18's `exec` write (`runtime-js/node-eval-work-queued-at-exit-runs`: V8's checkpoint, not the tick
  order); the stream, fs-stream, exit-differential and `node:events` pins of this owner are gone. `Promise` is
  V8's.
- Price, paid only by a tick queued inside a promise job the host re-enters for: ≈ 55 µs per re-entry —
  1e4 awaits on ticks ≈ 0.55 s (main and Node ≈ 11 ms; quiet, 2026-12-06; `applySync` ≈ 42–74 ms at load ~28).
  Real programs (the `c-*` carriers, pdfkit, exceljs through streams): within noise of main (item §Isolate half).
- A scope with no tick queued takes no step: an allocation between a listener's rejection and isolated-vm's read
  of its weak record lost reports (`distribution/isolate-host-unhandled-rejection-lost-to-gc`).
- isolated-vm decides a rejection is unhandled at the end of each host call, Node once its tick loop has no
  tick left: a rejection handled later in that loop, after a re-entry (a tick a promise job queued, an `await` a
  stream's ticks resolve), is reported, exit 1, where `main` was Node's — RED rows, to the user
  (`distribution/isolate-host-rejection-handled-across-host-calls`). Rejections reported together run their
  listeners before their microtasks, as Node (was one per task:
  `distribution/isolate-host-rejections-delivered-one-per-task`).
- A spinning tick ends as its own culprit; neighbours keep their result (`pool-faults.test.ts`, «a spinning
  tick on a shared worker»).
- Return condition for 1 or 2: the slowdown hurts real programs and an embedder accepts the hold (or runs
  one isolate per worker).
- Browser hosts and in-process keep the microtask and the patch (the item's other half).
