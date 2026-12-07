---
area: toolchain-build
status: draft
title: A passed test whose time exceeds its own timeout reds its lane — the timeout could not fire
created: 2026-12-07
why: Vitest times a row only from its first macrotask turn, so a sync body, sync prefix or turn-less tail runs past its bound green; 22 rows did in CI (2026-12-07 scan), found only by hand from job logs
epic: ci-throughput-5x
sources: [docs/backlog/toolchain-build/tests-within-2x-of-timeout.md, docs/process/traps.md, PR #631, PR #636]
code: [tools/ci/run-vitest-shard.mjs, vitest.workspace.ts, tools/checks/test-oracles.mjs]
---

## Context

- Vitest 2.1.9 `withTimeout` is `Promise.race([fn(...args), new Promise(r => setTimeout(...))])`:
  the body runs before the timer is armed. No-fire mechanisms: (i) a fully sync body, (ii) the
  sync prefix before the first `await`, (iii) sync or microtask-only work after an `await`
  (trap `timeout-cannot-fire`).
- Multi-run scan, 2026-12-07 (616 node jobs, CPU model per job, bound resolved per row from its own
  commit): 70 rows past ½ of their bound on 7763; 22 ran green **past** it in some job. Each was found
  from logs by hand; #577's one-run list missed 4 of them.
- A static check (`check:test-oracles`) sees only (i) cheaply; (ii)/(iii) and "heavy" are
  runtime facts. The runtime comparison sees all three, and mechanisms nobody listed.
- Vitest 2.1.9 facts for the implementation (`@vitest/runner` `dist/index.js`):
  - the effective bound is kept only in `withTimeout`'s closure (`options.timeout ??
    runner.config.testTimeout`, suite options inherited); the task does not carry it;
  - `result.duration` spans `beforeEach` + body + `afterEach` + `onTestFinished`, so it is not
    the time the timer guards; a custom runner's `runTask(test)` (called in place of the body)
    can time the body alone.
- Playwright: `TestCase.timeout` and `TestResult.duration` reach a reporter's `onTestEnd`;
  its timeout covers the body + hooks + fixtures, as does `duration`. Its timer is also a JS
  timer in the worker, so a sync stretch blocks it the same way (unverified: probe first).

## Contract (manager, 2026-12-07)

- **Where**: every node Vitest project of `vitest.workspace.ts` (unit, isolate-host, host-load,
  …), in CI and locally, as a test runner/reporter, not a setup that each file opts into.
  Playwright: the same rule as a reporter if the probe above holds; otherwise named out of scope.
- **On a hit**: a passed row whose body time > its own effective timeout reds the lane's step,
  with one line per row: project, `file > title`, body time, bound, "the timeout could not
  fire" — a line flake-sentry classifies as its own class (not `FAIL` of the row).
- **Ratchet**: rows known open on the day it lands are pinned in a JSON beside the check,
  keyed project + file + title, each with its reason and owner; against the origin/main
  merge-base nothing may be added (as `check:test-oracles` pins). A pinned row that does not
  hit in a run is not red (it may hit only on a slow VM class); removing it is the fix's PR.
  Pinned today: `tools/checks/lockfile-registry.test.ts:770`, `:776` (sync repo scan,
  `lockfile-registry-scan-cost.md`) — re-checked at landing.
- No raised bound to silence a hit: the fix is a boundary that lets the timer fire, then a
  7763-measured bound (the measuring rule, `tests-within-2x-of-timeout.md`).

## Open fork

The bound's source (not on the task in Vitest 2.1.9): (a) the runner records each task's
effective timeout at collection (wrapping the collector), (b) a Vitest version whose task
carries it — verify, no upgrade for this alone, (c) a static resolver as the scan's — rejected
in advance: it misses computed bounds. Decided by a probe in the implementing PR.

Related, not the same: `isolate-host-sync-node-oracles` lists isolate-host's sync oracles by
reading the code (this check sees any of them that runs past its bound); a row or collection that
hangs never passes, so it is `ci-test-jobs-no-timeout`'s, not this check's.

Dedup: no match in `docs/backlog` (grep `timeout`, `duration`, `could not fire`),
`docs/process/traps.md` (`default-timeout-load-flake` raises a bound; `timeout-cannot-fire` is
this item's trap), the epic map or ADR §Declined concepts (2026-12-07).
