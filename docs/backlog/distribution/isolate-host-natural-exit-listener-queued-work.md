---
area: distribution
status: draft
title: Isolate host — at a natural exit a throw an 'exit' listener queues keeps exit 0
created: 2026-11-22
why: At a natural exit Node fails the run (exit 1, `[eval]:1` diagnostic) on a throw in a microtask an 'exit' listener queued; the isolate host keeps exit 0 with a headerless report.
sources: [docs/public/compat/isolate-host.md, docs/backlog/runtime-js/node-eval-work-queued-at-exit-runs.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-guest/src/guest/entry.ts]
---

## Context

2026-11-29 (`isolate-host-rejection-in-exit-listener-exits-0`): a natural exit now emits `'exit'`
behind `_exiting` and reads the status after the listeners' microtasks and rejections (guest
`status`, ADR-0557 dated line 2026-11-29) — the `.then`/`await` hops, an `exitCode`/`exit()` there and
the output after an `exit()` inside a listener are Node's (corpus `exit-listener-*-natural`,
`exit-in-exit-listener-at-natural-exit-queued-microtask`); since PR #486 round 1 `process.nextTick` queues nothing once exiting, as Node (corpus `exit-listener-next-tick-*-natural`). The case in
this item, a throw in a microtask, has Node's status since PR #486 round 7 (`exitCode ?? 1`, 'uncaughtException' listeners,
exit differential `exitThrow:*` 120 of 120). Left: no `[eval]:1` diagnostic in its report (no eval projection). History below.

Sandbox (ADR-0568): a member of the lifecycle class, compat ⚠️ (row "A run's lifecycle and exit status", measured in `reference/isolate-host-sandbox-lifecycle-class.md`). Owner: distribution (isolate host). Trigger: the capture-at-terminal probe (`distribution/isolate-host-sandbox-capture-at-process-terminal`), or a sandbox consumer finding a file written by an `'exit'` listener's microtask.

PR #416 verify review 2026-11-22, `node -e` v24.16.0, natural exit (no `exit()`):

- `.then` chain a1→a2→a3 queued in an `'exit'` listener: Node all three, host `a1`; an async listener with three
  `await`s: Node `a b c d`, host `a b`.
- `process.exitCode = 6`, `exit(5)` or a throw in a listener-queued microtask, the first hop included
  (`Promise.resolve().then(() => process.exit(4))`: Node 4, host 0): Node 6 / 5 / 1 with the `[eval]:1` diagnostic;
  host 0, stderr empty (a throw via `queueMicrotask`: stderr `Error: L`). Same at `50c9d8bf1`. Since PR #421 the
  `queueMicrotask` throw prints the runtime's fatal report (`Error: L`, its `[eval]:1:55` frame, trailer; no header), status still 0 (`guest-seam.test.ts`).
- An `exit()` or throw inside a listener at a natural exit: the microtask queued before it still prints — the runtime
  does not report that the exit happened during `emit('exit')`, so the guest's output drop (`entry.ts`) keeps the
  natural-exit allowance. Corpus ceiling `exit-in-exit-listener-at-natural-exit-queued-microtask`.
- `process.nextTick` queued in a listener: Node prints nothing, host `nt` (same at `50c9d8bf1`).

Cause (first two): `child/main.ts` takes the status at the reaction to the guest's `run()` promise
(isolated-vm `result: {promise: true}`); that reaction is one hop into the guest's microtask queue, so later hops
run after the result is reported and their output and status are lost. The `nextTick` form: rifty runs the tick
queue from a microtask; Node's natural exit runs no tick queue after `'exit'`. Corpus ceilings
`exit-listener-microtask-chain-natural`, `exit-listener-microtask-exit-code-natural`,
`exit-listener-next-tick-natural` (`packages/isolate-host/tests/corpus.ts`, both lanes). The status of the first hop is
lost too: `settle()` reads it synchronously, before that hop. Fix direction: stop rifty's dispatchers after the
terminal, or let the host take the result only after the isolate's microtask checkpoint ends. Browser hosts (measured 2026-11-29, PR #486 round 3, Chromium, `main` `b8008af5d` vs this branch; programs of the
PR #491 review, `runtime-js/reference/next-tick-order/` once landed): a promise step an `'exit'` listener queues
after the natural exit still loses its output and its write in the no-COI SDK (`exit` without `mt`, no file, 3/3)
and a file write it makes is lost for a Workbench child started by `child_process.spawn('node', …)` (`before`
without `mt`, 5/5) — on both, unchanged by PR #486; a `nextTick` it queues no longer runs (Node's `_exiting`
check), so one touching `fs` no longer ends the SDK command `failed` with a crashed worker (main 3/3, now exit 0
as Node; rows `exit-listener-tick-fs-*` in `tests/no-coi/no-coi-process-exit-status.spec.ts`).

## Challenge

challenge: 2026-11-22 — finding capture; no premise critic (README §Challenge)
