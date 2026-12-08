---
area: toolchain-build
status: draft
title: A test file a lane excludes loses its rows green — what should CI gate compare executed ids with?
created: 2026-12-07
why: a careless speed-up that excludes a heavy test file (a lane `--exclude`, a workspace exclude) stops its rows with every gate green; the gate checks executed against what vitest listed, and the listing already lacks the file
epic: ci-throughput-5x
sources: [PR #641 review round 3, tools/ci/run-vitest-shard.mjs, tools/checks/ci-gate.mjs]
code: [tools/ci/run-vitest-shard.mjs, tools/checks/ci-gate.mjs, .github/workflows/ci.yml, vitest.config.ts]
---

## Question

Which source of "the tests that must run" should `CI gate` hold each lane's executed ids
against, so that a test file dropped from every lane by an exclude reds — and which excludes are
deliberate (another lane, a nightly) and must be declared where the check can read them?

## Context

- `tools/ci/run-vitest-shard.mjs:63` lists with the lane's own args (`vitest list --filesOnly
  …args`), so a lane filter in `ci.yml` (`node-run`: three `--exclude`s; `isolate-host`:
  `--project isolate-host`), a project exclude in `vitest.config.ts`, or a file no project's `include`
  matches is absent from `listed`.
- `checkTestIds` (`tools/checks/ci-gate.mjs`) reds executed ≠ listed (lost, twice, extra, zero)
  and structural faults (no report, shard totals); nothing compares with the disk: a file absent
  from both is no error.
- A deliberate move already exists: `tests/integration/pr-check.test.ts` is excluded from
  `node-run` and listed by `node-host-load` (`--project host-load`, a lane `CI gate` checks since
  #636). A check against the disk must tell such a move (listed by another lane) from a drop
  (listed by none).
- An in-file guard cannot see it: the excluded file never runs, and the guards that do run read
  the disk, where the file still is (exit-differential's partition row in each part).
- Pre-existing for any test file. PR #641 split exit-differential into 4 files with an obvious
  heaviest part (`places`, 2054 rows), which makes "move the heavy part out" more plausible;
  precedent of a deliberate move: Playwright specs to the registry nightly
  (`registryNightlyGrepInvert`, `tools/registry/src/lane-env.ts`).
- Threat model: a careless change, not intent.
