---
area: toolchain-build
status: draft
title: CI test jobs set no timeout-minutes — a hung test file holds a runner (and the merge queue) for 6 h
created: 2026-12-07
why: a test file that hangs where no Vitest bound applies (collection-time await, a fully sync row) ends only at GitHub's 6 h job limit; on a merge-queue candidate it holds the queue that long
epic: ci-throughput-5x
sources: [PR t3/isolate-host-url-legacy-bound, .github/workflows/ci.yml, GitHub docs (workflow syntax timeout-minutes; GitHub-hosted runners), CI job 146594140431 log, .github/workflows/nightly.yml, actions/runner src/Runner.Worker/JobExtension.cs @cf65f3ec:588-593, actions/runner src/Runner.Worker/JobExtension.cs @cf65f3ec:888-930, docs/backlog/toolchain-build/isolate-host-sync-node-oracles.md]
code: [.github/workflows/ci.yml, packages/isolate-host/tests/support.ts, packages/isolate-host/src/pool.ts]
---

## Context

Facts (2026-12-07, main + PR t3/isolate-host-url-legacy-bound):

- `.github/workflows/ci.yml`: no job sets `timeout-minutes` (grep), so each job runs up to
  GitHub's default 360 min (GitHub docs). `nightly.yml` sets them («≥2x the slowest shard … a hang never burns
  6 h», `:45`); `ci.yml`, which runs every PR and every merge-queue candidate (`merge_group`), does not.
- Vitest (2.1.9) bounds rows and hooks only: no per-file or collection timeout (`teardownTimeout`
  bounds Vitest's own close on exit).
  A file awaiting a hung child at collection, or a fully sync row, is under no Vitest bound
  (`isolate-host-sync-node-oracles.md` lists the isolate-host ones).
- The runner's «Cleaning up orphan processes» (printed in isolate-host job logs, e.g. job 146594140431) kills only
  processes whose environment carries the job's `RUNNER_TRACKING_ID` (actions/runner
  `JobExtension.cs` @cf65f3ec: set at `:588–593`, matched at `:888–930`). A child spawned with
  `env: {}` — the isolate-host Node oracles and workers (19 spawn sites in 16 files of
  `packages/isolate-host/tests`, `tests/support.ts` `nodeEval`/`nodeSequence` and the test
  worker `wire.ts:46` among them; the product pool's workers, `src/pool.ts:219–220`) — lacks it and is not killed by that step. On `ubuntu-24.04` GitHub-hosted runners the VM is
  discarded after the job (GitHub docs), which ends it.

Steps bounded so far (no job is): `CI gate` «Download executed test ids», 5 min — first bounded
on a hang seen in CI (the action held 175 s after its download finished, job 146723191374; a trip
is the artifact service, not the PR); `unit-and-conformance` host-load step, 10 min; `e2e-chromium`
packed step, 28 min (≥2× its ~820 s on EPYC 7763).

Not measured: a test-file hang observed in CI; the merge queue's own limit on a candidate's checks.

## Question

What bounds a CI test job today, end to end — and what should?

- What is the merge queue's own check timeout for a `merge_group` candidate today (ruleset /
  branch protection setting), and does a hung candidate eject only at the job's 6 h?
- If `ci.yml` jobs get `timeout-minutes`, per lane from which durations (the recorded
  `tools/ci/test-durations.json`, the slowest CPU class EPYC 7763), at what margin?
- Does a self-hosted runner, if ever used, need children that keep `RUNNER_TRACKING_ID`?

Not designed here: the rest stays open.

Dedup: no match in `docs/backlog`, the `ci-throughput-5x` map, `traps.md`, ADR §Declined concepts
(grep `timeout-minutes`, `RUNNER_TRACKING_ID`, `orphan`, 2026-12-07).
