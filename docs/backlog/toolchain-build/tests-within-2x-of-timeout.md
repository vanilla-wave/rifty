---
area: toolchain-build
status: draft
title: Which tests run within 2× of their timeout — can the recorded durations list them?
created: 2026-12-06
why: a row whose normal work sits within 2× of its timeout reds on a slow runner with no code cause (main run 47627986935); the row is one instance, the class is unlisted
epic: ci-throughput-5x
sources: [CI run 47627986935, CI run 47643432403, PR #537, PR #544, PR #577, docs/backlog/epics/ci-throughput-5x/goal.md]
code: [tools/ci/test-durations.json, .github/workflows/ci.yml, tools/ci/vitest-ids-reporter.mjs, tools/ci/test-ids-reporter.mjs, tools/ci/run-shard.mjs, tools/ci/shard-plan.mjs, packages/workbench/src/glue/dep-snapshot-companion-producer.contract.test.ts]
---

## Question

Can the recorded test durations (the shard duration files of #537/#544) list every test whose
normal run time is within 2× of its timeout — the class this red belongs to — and if not, what
must be recorded so they can?

## Context

Main run 47627986935 (found by the manager, 2026-12-06):
`packages/workbench/src/glue/dep-snapshot-companion-producer.contract.test.ts > … [fault:
sibling-drift] produces executable Rollup from the caller ordinary npm lock` timed out at
5000 ms after 5156 ms, no code cause. Runner speed varies 1.37–1.73× (goal Root), so a test
whose work takes > ~2.9 s against a 5 s timeout reds by machine, not by tree (goal I2, I5).

What is recorded today (2026-12-06, main 9dd518c8c): `tools/ci/test-durations.json` holds one
number per test **file** per lane, no timeout. Node lane (`node-run`): `vitest-ids-reporter.mjs`
writes only the file's whole worker time (e.g. `[unit] › …/dep-snapshot-companion-producer.contract.test.ts`:
22 s). Playwright lanes: `test-ids-reporter.mjs` already writes `{ id, unit, start, end, status }`
per test, and `run-shard.mjs` (`unitDurations`) folds it to the file. Open: what must be recorded,
and where, to set each test's run time beside its effective timeout (config default, per-test
override) in every lane.

## Measured list (#577, green `main` run 47643432403, head 9dd518c)

50 rows (28 tests) above ½ of the timeout that applies to them (Vitest 49 rows / 27 tests,
Playwright 1, parity 0); 29 rows (16 tests) ran past the timeout itself, yet green — a timer
that never got an event-loop turn (sync or microtask-only work) or excess in hooks: no working
hang guard, a group of its own. #577 fixed the companion-producer file (`:108`, `:128`, `:140`);
`t3/near-timeout-rest` fixed `vite-like-dev.test.ts:63` (#600: the first test to preload the
compiler chunk paid vite-node's transform of it, 2.7–5.0 s in CI, EPYC 7763 4.5 / 5.01 s; the
chunk now loads natively, `vitest.workspace.ts`); **24 tests left**, below. Method, timeout
resolution per lane and caveats: #577's PR body.

Rule for a fix (manager, 2026-12-06): a row's budget is measured on samples that include the
slowest VM class (EPYC 7763; each test job prints its CPU model since #577); a row over ≈ 1.7 s
on a fast VM under the 5 s default is already inside 2×. Classes seen 2026-12-06/07 (per job:
median of its files' time ÷ that file's 9V74 median; 172 + 16 `run` jobs): EPYC 7763 ×1.28 (53
jobs), Xeon Platinum 8370C ×1.23 (6, the closest to 7763), Xeon Platinum 8573C ×1.11 (16), EPYC
9V74 ×1.00 (70), Xeon 6973P-C ×0.95 (1), EPYC 9V45 ×0.82 (16): 7763 ≈ ×1.56 a 9V45 job, still
the slowest.

### Vitest — a row past its timeout, green
| test (file:line) | row | CI s | timeout s | max/timeout |
|---|---|---|---|---|
| `tests/integration/workbench-packed-consumer-contract.test.ts:177` | reports a deliberate consumer source type error | 11.7 | 5 | 2.35 |
| `tools/checks/lockfile-registry.test.ts:695` | passes with no exemption: corpus seeds on npmjs, recorded ev (2 rows) | 6.2, 5.9 | 5 | 1.24 |
| `apps/landing/src/public-snippets.test.ts:48` | type-check against the current public SDK contract | 5.5 | 5 | 1.09 |
| `packages/isolate-host/tests/url-legacy.test.ts` | stack-edge-with-owner | 61.7 | 60 | 1.03 |

### Vitest — between ½× and 1× of the timeout
| test (file:line) | row | CI s | timeout s | max/timeout |
|---|---|---|---|---|
| `packages/isolate-guest/tests/embedder.test.ts` | console-log-values | 34.7 | 60 | 0.58 |
| `tests/integration/runtime-smoke-child.test.ts:104` | keeps timeout primary and waits for exit after a timeout-pha | 2.5 | 5 | 0.50 |
| `tests/integration/runtime-smoke-child.test.ts:100` | uses SIGKILL after the child ignores SIGTERM and rejects onl | 2.5 | 5 | 0.50 |

(`url-legacy` guest row 60 s declared; `embedder` `console-log-values` pays the memoized sync
`runCorpus()` for its describe, under `execFileSync`'s own 180 s, so the 60 s timer cannot fire.)

### Playwright
| test | lane | CI s | timeout s | max/timeout |
|---|---|---|---|---|
| `owner-shell-prettier-eslint.spec.ts:19` npm install -> npm run format/lint executes real installed CLIs | light 2 | 215.4 | 420 | 0.51 |

Parity runner: none (max 11.5 s of 30 s).

Not here: fixing the rows or raising a timeout (a raised bound is an I5 signal); the fix of each
listed row is removing its input (goal I5).

Dedup: no match in `docs/backlog`, the epic map, `traps.md` or ADR §Declined concepts
(grep `dep-snapshot-companion`, `timeout`, `durations`, 2026-12-06).

## After `t3/near-timeout-rows-2` — 16 tests fixed, 8 left

The tables above hold only what is left (#577's numbers); today's numbers and the next step: §Left.

### Fixed by `t3/near-timeout-rows-2` (CI: 172 `unit-and-conformance (run…)` jobs 2026-12-06/07)
- **Byte arrays through Vitest's generic `toEqual` walk** — ~1.6 s per MiB, synchronous, so no
  macrotask turn and no timeout can fire (probe: shims row, install 0.7 s, then 41 s of
  assertions with 0 ticks of a 50 ms interval). Fix: `tools/ci/vitest-byte-equality.ts` (setupFiles)
  compares same-class byte arrays by bytes; tree snapshots keep `Uint8Array`, not number arrays.
  `installer-shadow-shims` `:719`/`:766` (7763 max 81.8 s → whole file 4.2 s locally),
  `installer.contract` `:610` (20.5 s → file 5.9 s), `embedded-source-authority` `:295`/`:329`
  (21.7 s → file 3.7 s), `sync-rpc-fs-relay` `:74` (5.2 s → < 0.5 s), `installer-sass-embedded`
  `:1013` (54.6 s of 60 s → < 0.5 s; its 60 s file budget removed). Left with work of their own,
  budgets measured (≥ 2×): `replay-authority` `:1044` (66.2 s → 3.6 s at CPUQuota=50%, 8 s),
  `playground-project-catalog` `:1552` (15.2 s → 5.6 s, 12 s).
- **Sync child process** (`execFileSync`: the timer cannot run): `arch-boundaries` `:390`, `:284`,
  `:380`, `:218`, `:249` and every other row (each ≈ 3 s on 7763). Fix: the child runs async, so
  the timeout fires, and the row's process group (check-arch + its `spawnSync` depcruise) is
  killed after it (mutant: a hanging depcruise → `Test timed out in 10000ms`, no process left);
  budgets from 7763 maxima (3.0 → 10 s, 13.7 → 30 s, 19.1/19.8 → 40 s, 21.8 → 45 s, 52.6 → 110 s).
  On 7763 after the change (2 jobs: queue candidate of #631 47783963750, PR run 47795806260):
  `:390` 48.9 s / 110 (0.44), `:284` 22.0 / 45 (0.49), `:249` 19.7 / 40 (0.49), `:380` 18.3 / 40
  (0.46), `:218` 13.0 / 30 (0.43), every other row ≤ 2.9 / 10 (0.29): none inside 2×.
- **The row's own work, inside 2× of 5 s**: `playground-legacy-catalog-migration.fault` `:2299`
  (5.8 s on 7763 → 12 s; the rows yield no macrotask turn: the budget guards a promise that never
  settles), `dep-snapshot` `:362` (4.5 s → 10 s).
- **Load generator in the pool**: `tests/integration/pr-check.test.ts` (real `git push`es, each a
  static stage of `pnpm run` lanes) → own Vitest project `host-load`, run alone after the pool.
  Beside it the companion contract file took 34.9–39.7 s on 7763 (13 jobs) vs 27.3–28.7 s (9).

### Left
7763 numbers after #631 (runs carrying it, 2026-12-07; `owner-shell`: queue candidates since #618).

| test (file:line) | 7763 max / timeout | why it stays | next step (owner) |
|---|---|---|---|
| `tools/checks/lockfile-registry.test.ts:770`, `:776` | 11.3, 9.9 / 5 s (3 jobs; 12.6, 13.3 before) | tool slowness: the check's own sync whole-repo scan | `toolchain-build/lockfile-registry-scan-cost.md` (question; unassigned) |
| `apps/landing/src/public-snippets.test.ts:48` | 7.3 / 5 s (2) | sync in-process `ts.createProgram` (the subject): the timer cannot fire inside it | a near-timeout follow-up: the compile in a child process, so the row's timeout guards it (manager assigns) |
| `tests/integration/workbench-packed-consumer-contract.test.ts:177` | 14.8 / 5 s (3) | same: sync in-process type check of the packed consumer | same follow-up as `public-snippets` |
| `packages/isolate-host/tests/url-legacy.test.ts` stack-edge-with-owner | 61.1 / 60 s (1; 8573C 44.6, 9V74 39.7) | still past its timeout after #621 | isolate-host tests' owner (#621's line) |
| `packages/isolate-guest/tests/embedder.test.ts` console-log-values | 39.0 / 60 s (1), 0.65 | memoized sync `runCorpus()` (`execFileSync`, own 180 s) | isolate-host tests' owner (#621's line) |
| `tests/integration/runtime-smoke-child.test.ts:100`, `:104` | 2.5 / 5 s (3) | the product's 2 s SIGTERM grace: 2.5 s on every class (wall time, not CPU); async, so its timeout guards | none: no VM class moves it |
| `owner-shell-prettier-eslint.spec.ts:19` (light 2) | 219.2 / 420 s (3), 0.52; 9V45 147–150 | one install + format + lint of real CLIs | e2e lane owner (#618's line): inside 2× on 7763 |

Found on the way, not in #577's list (one run): `dep-snapshot.test.ts:327` "replays the real
LightningCSS tarball offline" — 3.3–5.8 s on 7763 (26 jobs before #631, green past its 5 s
timeout: its timer got no turn), 6.0 s on 8370C, 3.9–4.1 s after #631 (2 jobs, 0.82): inside 2×,
not fixed here. `:201` is 2.4 s on 7763 (0.48). #577's list came from one run; rows it missed are
expected wherever one run's VM class was fast.
