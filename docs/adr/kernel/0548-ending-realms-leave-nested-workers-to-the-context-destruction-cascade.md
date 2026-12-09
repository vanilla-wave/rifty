# ADR 0548: Ending realms leave nested Workers to the context-destruction cascade

Status: Accepted
Date: 2026-10-25

> TL;DR: a realm that an ancestor kill is ending never calls `Worker.terminate()`
> on its nested Workers; it retires their rifty channels and its own termination
> ends their threads.

## Context

Chromium 148 (`branch-heads/7778`, `third_party/blink/renderer/core/workers`):
a child's termination notice (`DidTerminateWorkerThread` →
`WorkerThreadTerminated`) is posted to the parent context's `kInternalDefault`
queue. A parent's `PrepareForShutdownOnWorkerThread` (after `terminate()`, or
at the end of a `close()` task) disposes that queue, dropping a queued notice.
`num_child_threads_` never reaches 0, so the parent — and every ancestor
waiting on it — keeps its thread and isolate until the renderer dies. A child
terminated by its parent's own context destruction posts after the runners
switched to `CleanupTaskRunner`, so it is never dropped. No script-visible
signal follows the notice.

Standalone repro (page → parent → child, no rifty): parent terminates child
then stays busy, page terminates parent: 20/20 parents retained, renderer OS
threads 15 → 54 without CDP. Page terminates the busy parent instead: 0/20 with
1 or 8 children. KerfDesk PR #1288 reports the same drop.

ADR-0333 orders an ancestor kill child-first: realm R terminates its federated
child C, publishes `process.settle` through a blocking ring call, then its
owner cuts and terminates R about one task later — the drop's exact shape.
CI: Workbench close retained the owner and reopened Vite
(`workbench-vite-lifecycle.spec.ts`, 4 of 4 browser-unit reds 2026-10-23..25);
closing a Workbench over a live Vite run retained two Workers 6/10 locally.

## Decision

- `control:kill-tree` carries a required `cascade` boolean: the sender is
  committed to ending the realm that hosts the target — the route's physical
  owner or one of its tree ancestors has an admitted kill, or the sender's own
  realm is ending.
- A realm receiving `cascade: true` latches `ProcessManager` one-way as ending.
  The terminal sequence is unchanged (fence, child-first signal, cut, drain,
  `exit`/`close`, settlement — ADR-0333); only the physical end becomes
  `SpawnWorkerResult.release()`: input closed, ring detached, listeners
  removed, error guard kept, no `terminate()`. Every frame an ending realm
  sends carries `cascade: true`.
- A live realm (owner root, a parent outliving its killed child) still calls
  `terminate()` at once.
- Correction to ADR-0326 §Finite process: for a Worker of an ending realm, the
  physical termination proof is the committed ancestor termination of its host
  realm; `terminate()` returning never proved thread release.

## Consequences

- A released child stays a fenced zombie (ring, ports and input closed) until
  its host ends: one owner task, bounded by the 1 s descendant deadline plus
  Chromium's 2 s forcible termination of a busy host.
- Residuals (`backlog/kernel/nested-worker-notice-drop-residuals`): a guest
  kill or a child's natural exit just before its realm ends; a nested child
  that self-closes; `spawnKernelWorker` rollback; Workbench shutdown over a
  live run at the owner level; the support probe Worker.
- Kill condition: Chromium delivers a child's termination notice queued before
  its parent's shutdown. Re-run
  `docs/backlog/kernel/reference/nested-worker-notice-drop-repro` on each
  Chromium bump (`explicit-busy` retained → workaround still needed).
- Proof: `tests/browser-unit/nested-worker-retirement.spec.ts` (RED 21 retained
  Workers per run; green) and the unchanged zero-Worker assertion in
  `workbench-vite-lifecycle.spec.ts`.

## Correction — 2026-12-09 (a realm's own exit)

A process's `'exit'` listeners that `terminate()` its Workers hit the same drop: rolldown's WASI
binding ≥ 1.3.4 does so at every `vite build` exit (`__disposeWasiBindingAtExit`), and the realm is
ended ~60–110 ms later. Vite 8.4.1, local: 15 of 52 builds kept the `vite` realm (CDP: no answer to
`Runtime.evaluate`/`Debugger.enable`); the same binding with that listener cut 0 of 12; plain guest
(two idle `worker_threads` Workers, `terminate()` in `'exit'`, `exit()`) 20 of 20.

- Kernel: a realm-wide exit mark (`markRealmExiting`, a `globalThis` key like #614's spawn latch: a
  production realm holds two kernel copies). A process whose parent ends its realm after its exit
  (`awaitTermination`) sets it when its end begins (`exit()`, natural, fatal) and clears it when the
  end is called off (a throwing `'exit'` listener makes `exit()` throw, Node; a canceled fatal
  report). While set, `endWorker` releases and the mark keeps it; the call-off runs each kept
  `endWorker` again, which terminates unless an ancestor kill ended the realm meanwhile. Kept in the
  mark, not left to the terminal's finish: a quiet child's SIGTERM (`child.kill()`) finishes inside
  the exit (#688 review).
- Cost: a released Worker's JS runs until the realm ends; rifty's channels are cut, its
  `SharedArrayBuffer` writes and browser APIs are not (Node stops it at `terminate()`).
- Inputs of `endWorker`: this ADR's latch (an ancestor kill, one-way) and the mark (the realm's own
  process, reversible). One chokepoint; no other caller decides release.
- Not covered (residual, `backlog/kernel/nested-worker-notice-drop-residuals`): a Worker ended, or one
  that exits by itself, shortly before the end begins. A signal's default action runs no guest code
  in rifty (no listener but `SIGUSR2`), so it ends no Worker first.
- Proof: browser-unit `worker-end-at-process-exit.fault` (red on main: `exit()` 3/3, a Worker's own
  `exit()` 3/3), e2e-prod `worker-exit-shapes` `exl.cjs` (red on main), kernel
  `process-manager-tree.fault` (the mark set by another kernel copy; a SIGTERM finished inside the
  exit; an ancestor kill before the call-off keeps the release), browser-unit
  `worker-end-at-process-exit.fault` called-off row (parked threads and a parked `fork` child killed
  with `kill()` end while the process lives on), node-file
  `worker-threads-terminate-in-exit-listener-*` (the released Worker writes, prints and posts nothing).
