---
area: playground
status: draft
title: "Why rifty makes rolldown's WASI threads park more often than Node does (binding ≤ 1.3.3 park panic, #565)"
created: 2026-12-06
why: 7 CI jobs (2026-11-26..12-07, main twice, one merge-queue ejection of #601) hung `vite build` to the 300 s test budget where it passes in 27.6–42.1 s; a probe (2026-12-07) showed a wasm trap in a rolldown WASI thread that rifty turned into a hang (no Worker `'error'`) — the hang half is fixed; the trap is the binding's wasm parker panicking on any park (≤ 1.3.3; fixed at 1.3.4: the product default 8.4.1 runs it since 2026-12-09, ADR-0592; no gate row builds ≤ 1.3.3 since 2026-12-09); open: why rifty reaches a park ~1 in 45 CI builds and Node 0 in ~3196
user_story: As a developer building a Vite 8 project on rolldown's WASI binding ≤ 1.3.3 (e.g. a project declaring Vite 8.0.16, the default until 2026-12-09) in the Workbench, I want `vite build` to succeed as often as on Node, but rifty's threads park where Node's do not and the build fails
epic: ci-throughput-5x
sources: [issue 565, CI jobs 139675035408 141246603543 141268850813 141613618291 142446833975 146193292355 146329038345, probe runs 47736570014 47741276485, Node oracle runs 47746266684 47749003063]
code: [tests/browser-unit/vite-build-failure-containment.fault.spec.ts, tests/browser-unit/fixtures/hang-snapshot.ts, tests/registry-locks/bu-vite8/package-lock.json]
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

Rate since the merge queue (2026-12-06 19:22Z): 1 (146329038345) in 15 completed `merge_group` runs
that ran browser-unit, to 2026-12-07 02:23Z (push runs and 47694395572 skipped it); 146193292355 is the main push run created 17:33Z,
before it.

## Where it stops (traces of the two newest jobs)

A build runs three kernel realms: the `vite` process and rolldown's two WASI threads
(`worker_threads`, nested Workers of the `vite` realm). In both reds the second thread's realm had
been spawned, then that thread realm stopped mid-boot and the `vite` realm made no further module
request or output (the traces carry no other signal from it):

- 146193292355: the thread realm's last requests are its runtime-wasi static graph; it never
  requested the QuickJS chunk or `node-entry-bootstrap`, which the other two realms fetched
  ~30–45 ms after the same point; 0 requests pending. Fits a realm that never got its init (Chromium delivers it to a starting nested Worker
  only through the parent's thread) and one that got it and blocked before the chunk.
- 146329038345: the `node-entry-bootstrap` graph stops with 10 module requests never answered
  (`-1`), then 297 s of silence. Fits a blocked or terminated Worker (standalone Chromium probe,
  2026-12-07) and a dev server that stopped answering (the job log has no server output).

The traces cannot tell apart: the `vite` realm's thread is blocked; it ended and the command never
settled; it is alive, terminated the starting thread (a standalone probe of a live parent's
`terminate()` leaves the same unfinished module request) and awaits something that never settles.

Shown once since (probe 2, job 146372786187; §Cause), and the CI traces fit it: thread 1 trapped;
its `failure` exit SIGTERMed the starting thread 2 (`terminateDescendants` of the pid both threads
share) and the `vite` realm awaited an `'error'` that never came. The seven CI reds captured no trap.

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

## Cause (2026-12-07)

Two halves; the second is open.

1. **rifty turned a thread's trap into a hang — fixed** (PR `t3/worker-thread-error-event`). A
   rolldown WASI thread that traps dies; Node gives its parent Worker `'error'`, emnapi's
   wasi-threads handler prints `worker (tid = N) sent an error! <msg>`, terminates the pool and
   rethrows, and `vite` exits 1. rifty emitted only `'exit'` 1 (the stack on the thread's stderr);
   the pool listens to `'error'` only, so `vite` awaited forever. Now `'error'` arrives as Node's
   (compat process.md); the spec's first check per build, `not.toContain('sent an error!')`, makes
   such a build a red that names the trap instead of a 300 s timeout.
2. **The trap — cause open.** Node traps too, but with another signature; whether rifty's
   trap is the same upstream defect, or rifty-caused (WASI I/O, thread reuse), is not shown. Node oracle
   (`reference/rolldown-wasi-node-oracle/`: same project and two configs as the spec, builds in
   one process, Node v24.16.0, WASI binding forced, 2 threads per build; 6 CI jobs, stop at the
   first trap):
   - lock `bu-vite8` (vite 8.0.16, rolldown + `@rolldown/binding-wasm32-wasi` 1.0.3,
     `@napi-rs/wasm-runtime` 1.1.6, `@emnapi/*` 1.10.0 / wasi-threads 1.2.1, run 47746266684):
     4 traps in ~3196 builds — EPYC 7763 3/2433, 9V74 1/763; locally (i5-13600KF) 0/1300.
     `worker (tid = 43) sent an error! memory access out of bounds`, `wasm-function[15114]`
     under 12149 → 21780 → 33426 → 2240 → 232; `vite` exits 1 after ~290 ms.
   - newest (vite 8.4.1, rolldown + binding 1.3.4, bundled `@emnapi/core`/`runtime` 2.0.0,
     wasi-threads 2.2.0, `@napi-rs/wasm-runtime` 1.2.6, `@tybys/wasm-util` 0.10.3 — the bundle
     makes the 1.1.6 override inapplicable, run without it; run 47749003063): 0 in 6000
     (9V45 3000, 9V74 2000, 7763 1000). At the 8.0.16 rates ≈3.9 traps expected on the shared
     classes, P(0) ≈ 0.02; 9V45 has no 8.0.16 baseline.
   - rifty's one captured stack (probe 2) differs: `unreachable` in `wasm-function[34023]`
     (a lone `unreachable`; 33836/33832/33834/33831 `call; unreachable` adapters; caller 21715 —
     Rust panic → abort), thread 1's second start after reuse. Its panic line is lost to
     `runtime-wasi/node-wasi-stdio-fd-routing`. Not shown to be the same defect as Node's.

Open, one line each:
- The gating rate (2 hangs in 26–30 gating runs) is several times the probes' (3 in 321 spec runs:
  2/209, 1/112) and nothing explains it.
- rifty's one stack differs from Node's four: rifty's trap may be rifty-caused; its panic line
  (lost to `runtime-wasi/node-wasi-stdio-fd-routing`) would name it.

PR #671 (2026-12-08) left the gate on binding 1.0.3: on 1.3.4 a kernel worker outlived `vite build`
(3 of 15 probes). Cause (2026-12-09): 1.3.4's `'exit'` listener `terminate()`s its threads and Chromium
dropped their termination notices (ADR-0548 Correction 2026-12-09, which fixes it). Containment runs
`bu-vite-8.4.1` since (closes #565); Workbench lifecycle since #688; the default `DEFAULT_VITE8_VERSION`
moved to 8.4.1 with the Vite-helper row and the baked vite8 snapshot (ADR-0592). e2e `npm-lock-replay`
#254 and `vitest-run` moved to 8.4.1 after (2026-12-09): no gate row builds binding ≤ 1.3.3.

## The trap named (2026-12-07/08)

The first red carrying the guest's stderr (queue candidate 47924109563, #635): `thread '<unnamed>' (4)` and
`'tokio-rt-worker' (3)` panicked at `parking_lot_core-0.9.12/src/thread_parker/wasm.rs:26:9: Parking not
supported on this platform`, then `worker (tid = 45) sent an error! unreachable`.

- Guest defect: parking_lot_core 0.9.12 on `wasm32-wasip1-threads` (stable, no `nightly`) compiles
  `wasm.rs`, whose `prepare_park` panics; any lock still held after the spin (3 `spin_loop` + 7
  `sched_yield`), and any `Condvar::wait`, panics. 0.10.0 (2026-10-21) routes `target_os = "wasi"` to the
  pthread parker. Parker per binding (`strings` of the `.wasm`): ≤ 1.2.15 (incl. 1.0.3 = Vite 8.0.16)
  only 0.9.12 `wasm.rs`; 1.2.16–1.3.3 (Vite ≤ 8.4.0) both; 1.3.4 (Vite 8.4.1), 1.4.0 only 0.10.0 `unix.rs`.
  Fix = binding ≥ 1.3.4 (Vite 8.4.1; 8.4.0 freshly resolved: its `rolldown ~1.3.2` reaches 1.3.4); the
  gate runs it since 2026-12-09.
- Not rifty's `sched_yield` (local, i5-13600KF ×20, WSL2, load 1–8, one process): under rifty the
  rolldown threads call it 0–2 times per build, never 7 in a row (25 builds); under Node about 35 per
  build, 57 spin exhaustions in 30 builds, none panics. Node with only `sched_yield` made rifty's `() => 0`:
  0 panics in 300 builds on 4 CPUs and 300 on 1 CPU.
- Not the thread's fs latency alone: per-call wall time under rifty (6 builds; I/O thread) —
  `path_filestat_get` median 320 µs (Node 2.4), `path_open` 580 (7.2), `fd_filestat_get` 275 (0.8);
  `poll_oneoff` never called under either. Node with rifty's median put after each such call: 0 in 100;
  with the p99: 0 in 100; p99 + no-op yield: 0 in 100.
- Open (the item stays for it): what makes rifty reach a park (about 1 in 45 CI builds; 0 in ~225 local
  rifty builds) — a scheduling difference other WASI guests may meet. The gate no longer meets it (since 2026-12-09); a user who pins a binding ≤ 1.3.3 does, and so does every Vite 8 playground project saved before 2026-12-09 (it keeps 8.0.16 until Reset).

Upstream: fixed in binding 1.3.4; a draft for the older lines lives outside the repo, not posted.

## Observability

The spec attaches `hang-snapshot-<build>-*.json` when a build is still running 60 s in
(`tests/browser-unit/fixtures/hang-snapshot.ts`): Worker births/closes and requests in flight
(`base`), then per realm two reads — `realm-<n>-alive` (no import: did a task run there) and
`realm-<n>` (its process table, hidden threads, ending state; needs a dynamic `import()`); the
`owner-health` read adds the command in flight: its output so far and which of `exitCode`, `exited`,
`close` settled (did `vite` print its error, did the exit reach the terminal). Reading:

- No `-alive` file, or one carrying `evaluateError` "…closed" (the context closing at the 300 s
  timeout rejects the read): no task ran there — its thread is blocked, OR the Worker never finished
  loading its module graph (Playwright evaluates in a Worker only after `Inspector.workerScriptLoaded`;
  match its URL in `base.pendingRequests`), OR it was terminated but is still listed
  (`docs/process/traps.md` nested-worker-notice-drop), OR (after #614) it called `exit()`.
- `-alive` present, `realm-<n>` missing: the realm runs tasks; the `import()` did not finish.
- The read is a task in the stuck realm and may release a lost wake, so a build that settles after
  the snapshot fired prints `[hang-snapshot #565] <build> settled` and a GitHub `::warning::`
  (`returned|threw <ms>`), and carries a `hang-snapshot-565` annotation: an occurrence even on a
  green row — or merely a build slower than 60 s; nothing recorded tells the two apart. A red row
  prints it too, as `threw` at ~300 000 ms (the page closing at the timeout rejects the command).

Probe run 47736570014 (6 jobs, this spec repeated, once; commit 1d15e1a4 = the first version of
the snapshot, without `-alive`, `lineInFlight` or the settle report) is the first read.
