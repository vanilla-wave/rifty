---
area: distribution
status: draft
title: isolate-host suite rows that pin a wall-clock phase or bound red under extreme host load
created: 2026-11-22
why: A flaky red in the isolate-host lane costs PRs a rerun and hides real reds; each needs a scenario redesign, not a bigger bound.
sources: [docs/process/traps.md]
code: [packages/isolate-host/tests/pool-faults.test.ts, packages/isolate-host/tests/corpus.ts, packages/isolate-host/tests/limits.test.ts, packages/isolate-host/tests/protocol.test.ts, packages/isolate-host/tests/pool.test.ts, packages/isolate-host/tests/child-trust.test.ts, packages/isolate-guest/tests/embedder.test.ts]
---

## Context

Stand (PR #420, macOS arm64, 12 CPUs): `pnpm vitest run --project isolate-host`, 48 `yes` processes plus neighbouring sessions (their load is not controlled). Final product of #420 (`d057830c9`): 10 runs at load average 38–268, one more run discarded (an inspector-port clash from outside the suite). Baseline (`50c9d8bf1`): none of these red in 10 runs at load 40–186. External reviewers of #420 saw the same rows at load 250–309 with swap nearly exhausted. Every row is green in isolation, and #420 changed none of them. Counts are reds in the 10 final runs.

**The guest's output must land before a short deadline** (`stdout: ''` instead of its marker):
- `pool-faults` §4 "a builtin that ignores termination (default-comparator sort of 3e6 doubles)…" — 6/10. Building the 3e6-element array before `console.log('c')` outlasts `timeoutMs` 1500, so the deadline hits the setup, not the sort.
- `pool-faults` §4 "Atomics.wait forever…" — 2/10 for `'c'`; 1/10 a 5000 ms neighbour got only `'a0\n'`.
- `pool-faults` §4 "a busy loop…" — 1/10, plus 1/10 on its neighbours.
- `limits` "a synchronous busy loop is killed at the deadline…" — `'spin'` missing, 4/10.
- `pool-faults` "a cancelled call still running keeps its slot…" — `'c'` missing, 2/10.

Each row needs boot plus setup to finish within its `timeoutMs`. An output frame that is sent in time but read late by a starved consumer is also lost (declared: `isolate-host-starved-deadline-outcome`).

**Elapsed-time bounds:**
- `protocol` hostile rows `ms < 1000` — up to 16 rows in one run at load 268.
- `protocol` "a channel closed without a result…" — 4/10 (1019–4427 ms; reviewers 1382).
- `pool.test` idle worker `< 5000` — 1/10 (7131).
- `embedder` "performance.now() restarts with every call…" — 3/10.
- `limits` "1e6 one-byte writes…" and "a 256 MiB flood…" (`held` null) — 1/10 each; their consumer-RSS reading left in PR #598 (exact output now; the flood is 1 GiB).
- `limits` "empty writes…" — 120 s test timeout once.

**Parity rows whose observable is a time race:**
- `interval-keeps-its-period` (`g[0] < 275`). The period is observable only below the embedder's delivery latency: a worker stalled 170 ms in every 340 gives 342 ms gaps, which is exactly what re-arming from the end gives. Repro: SIGSTOP/SIGCONT the warm worker every 170 ms while `runCode` runs the row. Deterministic twin: `isolate-guest/tests/host-bridge.test.ts` on a fake host clock. The real-Node row stays the oracle.
- `event-loop-order` — 1/10. `setImmediate` against `setTimeout(…, 100)`: a loop whose first turn starts more than 100 ms late runs the timer first, in Node as in rifty, each independently.
- `interval-storm` (`termination: 'timeout'`) — 2/10.
- `slow-interval-keeps-pace` — 1/10.

**Whole-run collapse:** one run at load 268 took 693 s (normal ~230 s). In it, every `child-trust` status row ended with a non-exact outcome.

**Open question: `ERR_ISOLATE_HOST_WORKER_LOST (code 1, signal null)`** instead of `memory` (`pool-faults` "a resizable ArrayBuffer / a growable SharedArrayBuffer with written pages", reviewer log at load 250–309, swap nearly exhausted) and instead of `timeout` (the sort row, once). It was not seen on this stand (0 in 10). A worker that exits with code 1 is not a slow test: it is the worker's own process failing. The likeliest reading is that machine memory ran out and an allocation in the worker's own JS threw uncaught. That is unconfirmed: the worker's stderr is discarded by design (ADR-0563 §6), so the run does not name the throw. If it reproduces as a host-side throw on an allocation failure, it is a product finding (the worker should die as a lost worker with its RSS cause, not exit 1), not a row of this record.

Owner: next isolate-host test-hygiene pickup; trigger: any of them red in CI. Rule: `docs/process/traps.md` wall-clock-assertion-under-load (no bigger bound; an event, or a stall at the judged point).

2026-11-23 — PR #421 author run (macOS arm64, Node v24.16.0): five `pool-faults.test.ts`
rows failed — the four ADR-0563 §6 "worker lost with no culprit" rows and "a cancelled
call still running keeps its slot". Symptom: the test's `waitFor(() => children()…, 5000)`
(the child worker process appearing) timed out at 5000 ms, not the 60 s test timeout.
Conditions: load average ~65 from other sessions' work; reproduced 2/2 in the PR
worktree right after a `pnpm build:libs` + isolate-host rebuild and once in a fresh
`11b9397ee` worktree (the only vitest in it, others running elsewhere on the machine).
Not reproduced by the manager on a clean `11b9397ee` copy: 30/30 five runs, load 6–15
and 45–88 under 24 `yes` processes; main CI green. Cause unknown (memory or
process-creation pressure, not CPU load alone).

2026-11-26 — PR #474 review: `protocol` «accepted output is copied» takes its count at a
wall-clock 4.5 s into the call (a `setTimeout`, not an event). A flood not yet read by
then gives a green row on a consumer that keeps a holder per frame. Margin today: the
flood ends by ~0.2 s idle, ≤ 0.85 s under CPU saturation (reviewer's stand). Inherited,
not red yet; fix shape: take the count on an event (the last frame read), not a time.

2026-11-29 — PR #488 (linux-x64 WSL2, 20 CPUs): `protocol` hostile stub-child rows — `consumer
treats the child channel as hostile > output truncation reverted` red once in a sequential pass
(load ~10–30 from other sessions), green 20/20 alone; the PR #488 reviewer saw stub-child rows red
3/16 under 16 burners, `expected 1108…1777 to be less than 1000` (the `ms < 1000` bound above),
the same with the pre-PR pool. Not a product change of #488 (its worker changes do not run in a
stub child).


2026-11-25 — CI (ubuntu-24.04), PR #452 run 45604985387 attempt 1 at `073f7c9ff` (a diff that no
isolate-host module imports): `pool-faults.test.ts` «a guest that never ends and churns host timers
(ADR-0563 §7, §6) > intervals created and cleared in a loop: its own end (memory alone), neighbours
exact» red after 35966 ms — `expected [ { stdout: 'a0\nb0\n', …(2) }, …(2) ] to deeply equal […]`
(a neighbour's record differed); 1 failed of 12630 tests. Attempt 2 (failed jobs only, no change): green.
## Challenge

challenge: 2026-11-22 — finding capture; no premise critic (README §Challenge)

