---
area: playground
status: draft
title: "`vite build` (Vite 8 + rolldown WASI) in a Workbench page sometimes never finishes"
created: 2026-12-06
why: 7 CI jobs (2026-11-26..12-07, main twice, one merge-queue ejection of #601) hung `vite build` to the 300 s test budget where it passes in 27.6–42.1 s; a product hang the user can hit unless hypothesis 0 (test harness) holds; cause not yet located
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

Rate on gating runs since the merge queue (2026-12-06 19:22Z): 1 (146329038345) in 26; 146193292355 is the
main push run created 17:33Z, before it.

## Where it stops (traces of the two newest jobs)

A build runs three kernel realms: the `vite` process and rolldown's two WASI threads
(`worker_threads`, nested Workers of the `vite` realm). In both reds the second thread's realm had
been spawned, then that thread realm stopped mid-boot and the `vite` realm made no further module
request or output (the traces carry no other signal from it):

- 146193292355: the thread realm loaded its static graph and never requested the lazy QuickJS chunk
  — it never got its init, which Chromium delivers to a starting nested Worker only through the
  parent's thread.
- 146329038345: the thread realm froze mid-graph of `node-entry-bootstrap` with 10 module requests
  never answered (`-1`), then 297 s of silence — the shape a blocked or terminated Worker leaves
  (standalone Chromium probe, 2026-12-07).

The traces cannot tell apart: the `vite` realm's thread is blocked; it ended and the command never
settled; it is alive, terminated the starting thread (a standalone probe of a live parent's
`terminate()` leaves the same unfinished module request) and awaits something that never settles.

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

Found on the way, a different defect (`docs/backlog/runtime-js/worker-threads-prompt-start-atomics-wait.md`): a guest that synchronously waits on its own
`worker_threads` Worker deadlocks — deterministic, Node returns in ~30 ms; the second thread above
is not needed by `vite`, so this is not shown to be #565.

## Hypotheses, ranked

0. Test harness, not product: Playwright auto-attaches every nested Worker paused
   (`Target.setAutoAttach` `waitForDebuggerOnStart`, playwright-core 1.60) and resumes it over CDP;
   both reds stop as a nested Worker starts. The route ruling above enabled interception on that same
   attach path, so it does not clear it. Falsify: the hang shape on a page Playwright does not attach
   to, or a snapshot showing the stuck Worker resumed and loading.
1. `vite`'s `process.exit(1)` while its second thread realm is starting: the exit/settle path does
   not complete (near `kernel/nested-worker-notice-drop-residuals`). After PR #614 an explicit
   `exit()` blocks in `Atomics.wait` until terminated, so a `vite` realm that called it does not
   answer a snapshot by design.
2. A sync-RPC from the `vite` realm to the owner left unanswered (ring wake lost), blocking it.
3. The `vite` realm stays alive but awaits something that never settles after the thread start
   fails or is terminated.
4. Anything else that stops the `vite` realm's thread right after it spawns a Worker.

## Observability

The spec attaches `hang-snapshot-<build>-*.json` when a build is still running 60 s in
(`tests/browser-unit/fixtures/hang-snapshot.ts`): Worker births/closes and requests in flight
(`base`), then per realm two reads — `realm-<n>-alive` (no import: did a task run there) and
`realm-<n>` (its process table, hidden threads, ending state; needs a dynamic `import()`). Reading:

- No `-alive` file, or one carrying `evaluateError` "…closed" (the context closing at the 300 s
  timeout rejects the read): no task ran there — its thread is blocked, OR the Worker never finished
  loading its module graph (Playwright evaluates in a Worker only after `Inspector.workerScriptLoaded`;
  match its URL in `base.pendingRequests`), OR it was terminated but is still listed
  (`docs/process/traps.md` nested-worker-notice-drop), OR (after #614) it called `exit()`.
- `-alive` present, `realm-<n>` missing: the realm runs tasks; the `import()` did not finish.
- The read is a task in the stuck realm and may release a lost wake: a `[hang-snapshot #565]` line
  in a green job's log is an occurrence too — grep green runs for it.

Probe run 47736570014 (6 jobs, this spec repeated, once) is the first read.
