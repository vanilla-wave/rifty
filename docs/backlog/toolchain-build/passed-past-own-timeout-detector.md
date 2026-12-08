---
area: toolchain-build
status: draft
title: A passed Playwright test whose time exceeds its own timeout reds its lane — the timeout could not fire
created: 2026-12-07
why: Vitest times a row only from its first macrotask turn, so a sync body, sync prefix or turn-less tail runs past its bound green; 22 rows did in CI (2026-12-07 scan), found only by hand from job logs
epic: ci-throughput-5x
sources: [docs/backlog/toolchain-build/tests-within-2x-of-timeout.md, docs/process/traps.md, PR #631, PR #636, PR #647]
code: [tools/ci/test-ids-reporter.mjs, tools/ci/run-shard.mjs]
---

## Context

- Vitest: closed by #647 (2.1.9 → 3.2.7). From 3.2.0 `withTimeout` takes `startTime` before the
  body and, when a row or hook settles, reds it if `now() - startTime >= timeout` (vitest
  #2920). A hung sync call still never settles (trap `timeout-cannot-fire`). Its hooks are now
  timed too: each suite's beforeAll/afterAll seconds (≥ 0.05 s) land in the node lanes'
  `test-ids-*` artifacts as `hooks` (`tools/ci/vitest-ids-reporter.mjs`), the data a re-scan of
  hooks against their bounds reads (#647's table: first runs).
  A worker blocked ≥ 60 s fails the run naming no file (birpc's fixed RPC timer; trap
  `vitest-worker-blocked-60s`): each file's longest event-loop gap lands there as `loopGaps`, with
  the shard's `cpu` (`tools/ci/vitest-loop-gap.ts`), and `CI gate` prints a notice over 40 s.
- Playwright 1.60.0 probe (#647, `timeout: 1000`): a sync 3 s body, an async body with a sync 3 s
  tail after `await`, and a sync 3 s `beforeAll` all pass green; only a tail that yields one more
  turn reds ("Test timeout of 1000ms exceeded").
- What a reporter sees: `test.timeout` is the effective bound (`test.setTimeout` in the body,
  `slow()` ×3 reflected); `result.duration` = body + beforeEach/afterEach (not `beforeAll`) — but
  afterEach and fixture teardown run in their own "After Hooks" slot with their own bound
  (Playwright 1.60 worker: `duration = defaultSlot + afterHooksSlot`); a
  `beforeAll hook` step's duration is visible, its own timeout is not (`test.setTimeout` inside
  the hook changes it unseen).

## Contract (manager, 2026-12-07)

- **Where**: every Playwright lane, as the reporter `run-shard.mjs` already loads
  (`test-ids-reporter.mjs`), not a config each lane opts into.
- **On a hit**: a passed test whose `result.duration` > its `test.timeout` reds the lane's step,
  one line per test: project, `file > title`, duration, bound, "the timeout could not fire".
- `beforeAll`/`afterAll`: out of scope, their bound is not visible to a reporter.
- No raised bound to silence a hit: the fix is a boundary that lets the timer fire, then a
  7763-measured bound (the measuring rule, `tests-within-2x-of-timeout.md`).

## Open

Rollout (manager): browser lanes run only in the merge queue, so a test already past its bound
would eject the first candidate — notices first, then red.
- Notices ship (`t3/playwright-past-timeout-detector`): `run-shard.mjs` prints one
  `::notice title=passed past its own timeout::` per passed attempt whose timed part
  (`result.duration` minus its "After Hooks" step, less the afterAll hooks that step also spans)
  exceeds its `test.timeout` (> 0), read at the attempt's end; no such step → a "not judged"
  notice, never the raw duration (`test.setTimeout` / `test.slow()` in the
  body counted; rows `tools/ci/test-ids-reporter.test.ts`). The lane stays green.
- First reading, candidate 47947592442 (main de981c829), every browser job: 0 hits. Highest
  ratio: e2e `owner-shell-prettier-eslint` 227.7 / 420 s (0.54; JSON report); browser-unit,
  no-coi and landing from the list lines, hosted from the test-ids record; all ≤ ½ of their bound.
- Open: the manager reads the notices on 10 queue candidates, then decides red.
- Known miss: a named `test.afterAll('name', …)` is not told from a named afterEach by its step,
  so a group's last test loses that hook's time from its timed part (a miss, not a false hit).

Related, not the same: `isolate-host-sync-node-oracles`; a test that hangs never passes, so it
is `ci-test-jobs-no-timeout`'s.

Dedup: no match in `docs/backlog` (grep `timeout`, `duration`, `could not fire`),
`docs/process/traps.md` (`timeout-cannot-fire` is this item's trap), the epic map or ADR
§Declined concepts (2026-12-07).
