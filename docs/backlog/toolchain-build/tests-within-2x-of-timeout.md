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
chunk now loads natively, `vitest.workspace.ts`); **24 tests left** then (3 now: §Left). Method,
timeout resolution per lane and caveats: #577's PR body.

Rule for a fix (manager, 2026-12-06): a row's budget is measured on samples that include the
slowest VM class (EPYC 7763; each test job prints its CPU model since #577); a row over ≈ 1.7 s
on a fast VM under the 5 s default is already inside 2×. Classes seen 2026-12-06/07 (per job:
median of its files' time ÷ that file's 9V74 median; 172 + 16 `run` jobs): EPYC 7763 ×1.28 (53
jobs), Xeon Platinum 8370C ×1.23 (6, the closest to 7763), Xeon Platinum 8573C ×1.11 (16), EPYC
9V74 ×1.00 (70), Xeon 6973P-C ×0.95 (1), EPYC 9V45 ×0.82 (16): 7763 ≈ ×1.56 a 9V45 job, still
the slowest.

A bound guards only work that gives its timer a turn: Vitest 2 calls the body before it arms
the timer (`Promise.race([fn(), timer])`), so a sync body is never timed, a sync prefix is not
counted and sync/microtask-only work after an `await` gives the timer no turn (trap
`timeout-cannot-fire`). Such a row first gets a boundary — the sync work in a child process
awaited async, or a macrotask turn every N inputs in the test's own loop (never in product
code) — then its measured bound; a row whose subject is the in-process sync call stays,
recorded with its numbers and this reason. Vitest ≥ 3.2 reds a row or hook that settles past its bound (#647); Playwright: `passed-past-own-timeout-detector`.

### Vitest — a row past its timeout, green
None left: `tools/checks/lockfile-registry.test.ts:695` (later `:770`, the tree scan; 6.2, 5.9 s of 5)
was removed by #647 (below).

### Vitest — between ½× and 1× of the timeout
| test (file:line) | row | CI s | timeout s | max/timeout |
|---|---|---|---|---|
| `tests/integration/runtime-smoke-child.test.ts:104` | keeps timeout primary and waits for exit after a timeout-pha | 2.5 | 5 | 0.50 |
| `tests/integration/runtime-smoke-child.test.ts:100` | uses SIGKILL after the child ignores SIGTERM and rejects onl | 2.5 | 5 | 0.50 |

(#577's list also had `embedder` `console-log-values` at
34.7 / 60 s: wrong bound, the row declares 240 s (`}, 240_000`), so it was 0.14 — off the list.)

### Playwright
| test | lane | CI s | timeout s | max/timeout |
|---|---|---|---|---|
| `owner-shell-prettier-eslint.spec.ts:19` npm install -> npm run format/lint executes real installed CLIs | light 2 | 215.4 | 420 | 0.51 |

Parity runner: none (max 11.5 s of 30 s).

Not here: fixing the rows or raising a timeout (a raised bound is an I5 signal); the fix of each
listed row is removing its input (goal I5).

Dedup: no match in `docs/backlog`, the epic map, `traps.md` or ADR §Declined concepts
(grep `dep-snapshot-companion`, `timeout`, `durations`, 2026-12-06).

## After `t3/near-timeout-rows-2` — 8 tests left (6 rows); after `t3/timeouts-that-can-fire`, #638 and #647 — 3 (2), beside recorded rows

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
  On 7763 after the change, max of 3 jobs (queue candidate of #631 47783963750, PR runs
  47795806260, 47801571347; lines as of today): `:441` 20.5 s / 40 (0.51), `:316` 22.5 / 45
  (0.50), `:250` 18.9 / 40 (0.47), `:451` 50.6 / 110 (0.46), `:281` 13.4 / 30 (0.45), every other
  row ≤ 3.0 / 10 (0.30): `:441` and `:316` at the edge of 2× — watched, not re-budgeted.
- **The row's own work, inside 2× of 5 s**: `playground-legacy-catalog-migration.fault` `:2299`
  (5.8 s on 7763 → 12 s; the rows yield no macrotask turn: the budget guards a promise that never
  settles), `dep-snapshot` `:362` (4.5 s → 10 s).
- **Load generator in the pool**: `tests/integration/pr-check.test.ts` (real `git push`es, each a
  static stage of `pnpm run` lanes) → own Vitest project `host-load`, run alone after the pool.
  Beside it the companion contract file took 34.9–39.7 s on 7763 (13 jobs) vs 27.3–28.7 s (9).

### Fixed or bounded by `t3/timeouts-that-can-fire` (multi-run scan: 616 node jobs since #577, bound per row from its own commit)
7763 maxima: that scan, then 13–14 node `run` jobs since #631 (2026-12-07), the larger; lines as
of the PR head. Each: RED first with a hanging or slowed mutant — before, green past its bound or failed only at
a child's own limit; after, `Test timed out` at the bound, no process left.
- **In-process sync compiles → child process** (`tests/integration/typescript-diagnostics.mjs`,
  killed in `afterEach`): `public-snippets` `:57` (7763 max 8.2 s in-process, child +≈ 10 % →
  20 s), `workbench-packed-consumer-contract` `:183` (28.7 s, 20.1 since #631's plan → 70 s).
- **Sync child**: `no-coi-project-command-retire` (all 9 rows `spawnSync(tsx)`) → async in its own
  process group; ≤ 1.8 s a row, the first ≤ 3.9 s → 10 s. The first row pays tsx's transform of
  the runtime-js/vfs graph: a fresh VM's tsx cache is cold (`TSX_DISABLE_CACHE=1` reproduces it:
  1.1 → 2.2 s locally a row) — not a defect of the row.
- **Sync loops → a macrotask turn every N inputs in the test's loop**: `patch-differential` `:970`
  (6.9 s, green past 5 → 15 s), `:986` (3.9 → 10 s), `ci-gate.test` exhaustive `:320` (≈ 972 000
  reducer calls; ≤ 7.1 s on 7763 since #631, 8370C 4.2 and 9.0 s → 20 s, 2× the sample max; 2.8 s
  locally, not "under a second"). The bound guards the loop's total, not one hanging sync call.
- **Own work, async** (its timer can fire): `run-in-rifty` `:153` — three disposable Worker boots
  (`runInDisposableWorker`), each checking the options inside the Worker; 3.8 s → 10 s.
  `dep-snapshot` `:202` (2.9 s → 10 s), `npm-shell-update-parity` `:18` (13 rows, ≤ 2.7 s a row →
  10 s). Option,
  not taken (manager): check those options on the host before the boot (row → ms) — moves where
  the gold-standard runner throws, so not for a test's speed.
- **Bounded by #638, cause open** (isolate-host author): `url-legacy` stack-edge-with-owner (61.1 s
  of 60 on 7763) — its Node oracle runs async (the timeout can fire), bound 125 s: 2.03× the 7763
  maximum 61.7 s (oracle + guest; 10 jobs 2026-12-06/07 + #577's list, `url-legacy.test.ts`
  `// physical:`). The time is the guest's: it recurses 8.3× Node's depth (isolate thread's stack),
  so 8.3× its calls at the edge — filed as `distribution/isolate-host-guest-stack-depth-not-nodes`,
  not fixed; isolate oracles still sync: `isolate-host-sync-node-oracles`.
- **A repeat of the static stage, removed**: `internal-hosts.test.ts:77` — the whole-tree scan
  (43.5 s of 120 on 7763, 38 jobs; 23.8 s, 1.0 GB locally; sync, no working timer) was
  `checkInternalHosts` over `repoPaths()`, the same function and tracked paths as
  `check:internal-hosts`, which the static stage runs on every event (`lint-and-typecheck`: no
  `if:`, `pr:check --stage static` whole input, no docs-only skip; merge_group 47808512534:
  `✓ check:internal-hosts (77.7s)`) and `CI gate` requires (`lint-and-typecheck` = success, every
  event). ADR-0583 stays held by that job; the list-shape row and the fixture rows stay.
- **A repeat of the static stage, removed (#647)**: `lockfile-registry.test.ts:770` — the
  whole-tree scan (11.3 s of 5 on 7763; 5.5 s, 1.55 GB locally; sync) was `checkLockfileRegistry`
  over `repoPaths()`, the same function and tracked paths as `check:lockfile-registry`, which
  `pr:check`'s static stage runs on every event (whole input, docs-only too; merge_group
  47808512534: `✓ check:lockfile-registry (30.0s)`) and `CI gate` requires. The CLI row
  (`:776` on main) keeps its green line (one clean lock in a temp repo) and its red half, and adds
  a red for 0 carriers scanned (the tree row's `carriers > 0` sanity, now in the CLI). Scan cost:
  `lockfile-registry-scan-cost`.

### Left
7763 numbers after #631 (runs carrying it, 2026-12-07; `owner-shell`: queue candidates since #618).
Recorded rows (no change) carry `—` as next step.

| test (file:line) | 7763 max / timeout | why it stays | next step (owner) |
|---|---|---|---|
| `tests/integration/runtime-smoke-child.test.ts:100`, `:104` | 2.5 / 5 s (3) | the product's 2 s SIGTERM grace: 2.5 s on every class (wall time, not CPU); async, so its timeout guards | — (the product's grace) |
| `packages/ts-language-service/src/` `service.test.ts:18`, `worker/host-fs-rpc.test.ts:108`, `config-diagnostics.test.ts:105`, `worker/service-endpoint.test.ts:69`, `:454` | 2.5, 2.9, 2.2, 2.1, 1.8 / 5 s (3–4; before #631 up to 3.1, 0.63) | sync in-process language-service work (the subject is the in-process API): a timer cannot fire inside it | — (manager: no worker boundary invented for a test) |
| `tests/integration/arch-boundaries.test.ts:441`, `:316` | 20.5 / 40, 22.5 / 45 s (3), 0.51 / 0.50 | at the edge of 2× after #631 (above) | — (watched, no new number) |
| `owner-shell-prettier-eslint.spec.ts:19` (light 2) | 219.2 / 420 s (3), 0.52; 9V45 147–150 | one install + format + lint of real CLIs | e2e lane owner (#618's line): inside 2× on 7763 |

Left the list: `embedder` console-log-values (39.0 s on 7763 of its 240 s, 0.16; see the note
under the tables above).
