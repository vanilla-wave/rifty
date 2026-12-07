---
area: playground
status: draft
title: "`vite build` (Vite 8 + rolldown WASI) in a Workbench page sometimes never finishes"
created: 2026-12-06
why: 7 CI jobs (2026-11-26..12-07, main twice, one merge-queue ejection of #601) hung `vite build` to the 300 s test budget where it passes in 27.6–42.1 s; a product hang the user can hit; cause not yet located
user_story: As a developer building a Vite 8 project in the Workbench, I want `vite build` to finish or fail, but today it sometimes never returns
epic: ci-throughput-5x
sources: [issue 565, CI jobs 139675035408 141246603543 141268850813 141613618291 142446833975 146193292355 146329038345, probe run 47736570014]
code: [tests/browser-unit/vite-build-failure-containment.fault.spec.ts, tests/browser-unit/fixtures/hang-snapshot.ts]
---

## Context

`tests/browser-unit/vite-build-failure-containment.fault.spec.ts` — `Test timeout of 300000ms
exceeded` inside `execLineOutcome(page, 'vite build')`. Green runs: 27.6–42.1 s, one build ≈ 4 s.
Since #592 the lane installs from the committed lock `tests/registry-locks/bu-vite8` (vite 8.0.16,
`@napi-rs/wasm-runtime` 1.1.6): the two newest reds ran fixed bytes; the five older ones installed live.

| job | date | ref | build that hung |
|---|---|---|---|
| 139675035408 | 11-26 | fs-callbacks-io-turn | ↓ |
| 141246603543 | 11-29 | isolate-pool-stdin-write-error | ↓ |
| 141268850813 | 11-29 | isolate-exit-listener-rejection | ↓ |
| 141613618291 | 11-30 | main | ↓ |
| 142446833975 | 12-01 | stream-core-node-sources-unwired | these 5: 2 expected-failure, 3 teardown-fault (per-job split not recorded) |
| 146193292355 | 12-06 | main push, shard 4 | teardown-fault build |
| 146329038345 | 12-07 | merge-group candidate of #601, shard 6 (EPYC 9V45) | first expected-failure build |

Rate on gating runs since the merge queue (2026-12-06 19:22Z): 2 in 26.

## Where it stops (traces of the two newest jobs)

A build runs three kernel realms: the `vite` process and rolldown's two WASI threads
(`worker_threads`, nested Workers of the `vite` realm). In both reds the second thread's realm had
been spawned, then within ~0–400 ms the `vite` realm stopped running JS:

- 146193292355: the thread realm loaded its static graph and never requested the lazy QuickJS chunk
  — it never got its init, which Chromium delivers to a starting nested Worker only through the
  parent's thread.
- 146329038345: the thread realm froze mid-graph of `node-entry-bootstrap` with 10 module requests
  never answered (`-1`), then 297 s of silence — the shape a blocked or terminated Worker leaves
  (standalone Chromium probe, 2026-12-07).

The traces cannot tell "the `vite` realm's thread is blocked" from "the `vite` realm ended and the
command never settled".

## Ruled out (2026-12-07)

- Registry drift: fixed lock bytes in both newest reds.
- Slow thread start: a Playwright route held the second thread's boot (entry module or Worker
  script, 0–1500 ms by 100 + 5 s) — 0 hangs in 34 builds; `vite` exits without waiting for it.
  Holding the first thread 5 s lengthens the build by 5 s and it finishes.
- Slow nested fs service: the `vite` realm serving its threads' sync fs 3 ms late (temporary seam,
  builds 22 s) — 0 in 6.
- Silent Worker death on memory: a dedicated Worker running out of memory crashes the page; the page
  here stayed alive.
- Local serial repeats (WSL2, 20 CPUs): 0 in 200 builds.

Found on the way, a different defect (own item): a guest that synchronously waits on its own
`worker_threads` Worker deadlocks — deterministic, Node returns in ~30 ms; the second thread above
is not needed by `vite`, so this is not shown to be #565.

## Hypotheses, ranked

1. `vite`'s `process.exit(1)` while its second thread realm is starting: the exit/settle path does
   not complete (near `kernel/nested-worker-notice-drop-residuals`).
2. A sync-RPC from the `vite` realm to the owner left unanswered (ring wake lost), blocking it.
3. Anything else that stops the `vite` realm's thread right after it spawns a Worker.

## Observability

The spec attaches `hang-snapshot-<build>-*.json` when a build is still running 60 s in
(`tests/browser-unit/fixtures/hang-snapshot.ts`): per realm whether it answers, its process table
and hidden threads, Worker births/closes, requests in flight. A realm whose file is missing never
answered — its thread is blocked. Every red from now on documents itself. Probe run 47736570014
(6 jobs, this spec repeated, once) is the first read.
