---
area: toolchain-build
status: draft
title: Which tests run within 2× of their timeout — can the recorded durations list them?
created: 2026-12-06
why: a row whose normal work sits within 2× of its timeout reds on a slow runner with no code cause (main run 47627986935); the row is one instance, the class is unlisted
epic: ci-throughput-5x
sources: [CI run 47627986935, PR #537, PR #544, docs/backlog/epics/ci-throughput-5x/goal.md]
code: [tools/ci/test-durations.json, tools/ci/vitest-ids-reporter.mjs, tools/ci/test-ids-reporter.mjs, tools/ci/run-shard.mjs, tools/ci/shard-plan.mjs, packages/workbench/src/glue/dep-snapshot-companion-producer.contract.test.ts]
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

Not here: fixing this row or raising its timeout (a raised bound is an I5 signal); the fix of each
listed row is removing its input (goal I5).

Dedup: no match in `docs/backlog`, the epic map, `traps.md` or ADR §Declined concepts
(grep `dep-snapshot-companion`, `timeout`, `durations`, 2026-12-06).
