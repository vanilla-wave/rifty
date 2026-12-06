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
chunk now loads natively, `vitest.workspace.ts`); **24 tests left**, below. Method, timeout resolution per lane and caveats: #577's PR body.

Rule for a fix (manager, 2026-12-06): a row's budget is measured on samples that include the
slowest VM class (EPYC 7763, ≈ ×1.45 a 9V45 job; each test job prints its CPU model since #577);
a row over ≈ 1.7 s on a fast VM under the 5 s default is already inside 2×.

### Vitest — a row past its timeout, green
| test (file:line) | row | CI s | timeout s | max/timeout |
|---|---|---|---|---|
| `packages/npm-client/src/installer-shadow-shims.test.ts:766` | materializes a transitive registry-twin recipe on fresh AND  | 55.6 | 5 | 11.11 |
| `packages/npm-client/src/installer-shadow-shims.test.ts:719` | materializes esbuild over its exact registry twin on fresh + | 49.9 | 5 | 9.97 |
| `packages/npm-client/src/installer-shadow-recipe-v2-replay-authority.contract.test.ts:1044` | [fault: poisoned-cache / provenance-lie] replays the exact r (2 rows) | 40.8, 38.8 | 5 | 8.16 |
| `tests/integration/arch-boundaries.test.ts:390` | the real codebase passes check:arch | 31.1 | 5 | 6.22 |
| `packages/npm-client/src/internal/shadow/installer.contract.test.ts:610` | [fault: quota-perm-fail / torn-state] keeps a 'EACCES' 'bin' (6 rows) | 13.7, 13.2, 12.1, 11.8, 11.4, 10.5 | 5 | 2.74 |
| `tests/integration/arch-boundaries.test.ts:284` | flags a way to the core through its one importer, a tool or  | 13.1 | 5 | 2.62 |
| `packages/npm-client/src/installer-shadow-recipe-v2-embedded-source-authority.contract.test.ts:295` | [fault: poisoned-cache/provenance-lie] current-protocol nest (2 rows) | 12.5, 12.3 | 5 | 2.50 |
| `packages/npm-client/src/installer-shadow-recipe-v2-embedded-source-authority.contract.test.ts:329` | [fault: sibling-drift/provenance-lie] generic Eddy root adop (2 rows) | 12.3, 12.1 | 5 | 2.46 |
| `tests/integration/arch-boundaries.test.ts:380` | resolves cross-package subpath exports (madge blindspot regr | 12.2 | 5 | 2.43 |
| `tests/integration/arch-boundaries.test.ts:218` | flags a production module reaching the Node stream core by c | 11.8 | 5 | 2.36 |
| `tests/integration/workbench-packed-consumer-contract.test.ts:177` | reports a deliberate consumer source type error | 11.7 | 5 | 2.35 |
| `packages/workbench/src/workers/playground-project-catalog.contract.test.ts:1552` | 'saveScratch trusted × quota-report' survives every 'quota-r (9 rows) | 8.8, 7.7, 5.5, 5.4, 5.0, 4.8 … | 5 | 1.76 |
| `tests/integration/arch-boundaries.test.ts:249` | flags an importer of the selection module other than the gue | 8.5 | 5 | 1.70 |
| `tools/checks/lockfile-registry.test.ts:695` | passes with no exemption: corpus seeds on npmjs, recorded ev (2 rows) | 6.2, 5.9 | 5 | 1.24 |
| `apps/landing/src/public-snippets.test.ts:48` | type-check against the current public SDK contract | 5.5 | 5 | 1.09 |
| `packages/isolate-host/tests/url-legacy.test.ts` | stack-edge-with-owner | 61.7 | 60 | 1.03 |

### Vitest — between ½× and 1× of the timeout
| test (file:line) | row | CI s | timeout s | max/timeout |
|---|---|---|---|---|
| `packages/workbench/src/workers/playground-legacy-catalog-migration.fault.test.ts:2299` | 'first ref covers journal/copy/promote…' (4 rows) | 3.6, 3.3, 3.1, 2.8 | 5 | 0.73 |
| `packages/workbench/src/glue/dep-snapshot.test.ts:362` | [fault: poisoned-cache] rejects missing tar replay closure b (2 rows) | 3.2, 2.8 | 5 | 0.64 |
| `packages/npm-client/src/installer-sass-embedded-substitution.contract.test.ts:1013` | materializes the exact official closure at root and replays  (2 rows) | 36.8, 34.4 | 60 | 0.61 |
| `packages/isolate-guest/tests/embedder.test.ts` | console-log-values | 34.7 | 60 | 0.58 |
| `packages/runtime-js/src/ipc/sync-rpc-fs-relay.test.ts:74` | a grandchild multi-chunk read costs exactly one owner reques | 2.6 | 5 | 0.51 |
| `tests/integration/runtime-smoke-child.test.ts:104` | keeps timeout primary and waits for exit after a timeout-pha | 2.5 | 5 | 0.50 |
| `tests/integration/runtime-smoke-child.test.ts:100` | uses SIGKILL after the child ignores SIGTERM and rejects onl | 2.5 | 5 | 0.50 |

(`installer-sass-embedded-substitution`: file `vi.setConfig({ testTimeout: 60_000 })`;
`url-legacy` guest row 60 s declared; `embedder` `console-log-values` pays the memoized sync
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
