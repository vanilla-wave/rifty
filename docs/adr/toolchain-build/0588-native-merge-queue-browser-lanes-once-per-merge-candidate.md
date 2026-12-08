# ADR 0588: Native merge queue: browser lanes once per merge candidate

Status: Accepted
Date: 2026-12

> TL;DR: merge = enqueue; PR runs are static + build + node, the browser lanes run once in the queue's `merge_group` run on the PR merged with current `main`, and a push to `main` whose SHA that run proved skips node + browser.

## Context

Epic `ci-throughput-5x` (map unit 10, M2). Until 2026-12-06 a merged PR paid a full ready run on its head, the manager's hand static check on the head merged with `main` (traps stale-base-static-red), then a full push-to-`main` run on a tree no PR run had seen (measured 11-29..12-06: 3.0 runner-h per merged PR on push runs). The org move (`rifty-labs`, Enterprise Cloud) brings GitHub's native merge queue. Capacity: quota 180, ≈ 12 jobs at once observed.

GitHub facts this rests on: a required check must be green on the PR head to enqueue; the queue tests a candidate commit (base + PR, merge method) on `merge_group` and, green, fast-forwards the base to that very commit; a push to a queued PR drops it; the queue's check timeout ejects with no CI red.

## Decision

1. Lanes by event (`ci.yml`, `CI gate` prints which it expects):
   - `pull_request` (draft or ready): change-scope, static, build, node. Its green gate admits the PR to the queue, no merge verdict. `ready_for_review` is no trigger: the mark would repeat the head's run with the same lanes.
   - `merge_group`: every lane on the candidate — the merge verdict. Change-scope diffs `merge_group.base_sha..head_sha` (what the PR adds to the queue's base): docs-only → static + build only, as on a PR; a missing base fails closed to every lane.
   - `push` to `main`: change-scope looks up a `merge_group` run of the same workflow file at the pushed SHA whose `CI gate`, static and build succeeded and whose node + browser jobs all succeeded (or all skipped: a docs-only candidate). Found → node + browser skip, the gate names that run. Same SHA ⇒ same tree; no run, another SHA (queue off, GitHub landing a different commit), an API error → the full gate. Static + build still run (≈ 7 runner-min): skipping them would put change-scope before the static stage on every PR run.
2. Enqueue = the GraphQL `enqueuePullRequest` with `expectedHeadOid` = the reviewed head (command: rifty-manager skill §Merge queue): it pins the reviewed head (GitHub refusing a moved head: Not yet seen, below), and no repo setting is added. `gh pr merge` and the T3 merge tool refuse here (auto-merge is off; traps automerge-no-required-checks); turning auto-merge on would let `gh pr merge` on a pending gate arm an enqueue of whatever head is there when it turns green.
3. Queue rule (ruleset `main`, applied by the manager): merge method `MERGE`, `ALLGREEN`, one PR per candidate (`max_entries_to_merge` 1), build concurrency 1, timeout 360 min. One PR per candidate keeps a red naming its PR; concurrency 1 because one candidate (≈ 22 jobs at once) fills ≈ 12 slots.
4. A queue red is a gating red: flake-sentry and `ci:report` read `merge_group` (`GATING_EVENTS`); I3 measures the candidate's run, I4 a queue merge by that run's gate on the landed commit; the report counts candidates by outcome. The manager owns the outcome (rifty-manager §Merge queue): PR-caused → review thread; non-PR → hold on its incident, enqueue again once the fix is on `main` (a re-enqueue without it: map Open questions); no verdict → read the run.
5. `ready-push.yml` stays: a push after the ready mark returns the PR to draft, and a draft cannot be enqueued, so an unreviewed head never reaches the queue. No lane reads the draft state any more.

## Consequences

- One full run per merged PR instead of two (≈ −3 runner-h/PR, est.); the manager's hand static check retires (the candidate runs the static stage on the merged tree).
- A browser break is found only in the queue: review rounds run the browser specs covering the diff locally before the ready mark (AGENTS.md DoD).
- Candidates are serial: ≈ 1440 / W merges a day (W ≈ 50 min → ≈ 28). Raising concurrency, batching, and flake-sentry's base for concurrency > 1 are open (map Open questions).
- A queue timeout ejects with no red: nothing files it; the manager reads the run.
- Proven pushes run no test lane, so a recurrence after a `flake:` fix is seen on queue runs only (no auto-reopen; flake-incidents.md).
- Docs-only candidates inherit `toolchain-build/ci-scope-doc-inputs-skip-tests`.
- Rollback leaves PR gates that are green without browser lanes: the rollback converts open PRs to draft before the rule goes and merges the revert of this ADR's change first (PR #588 body). That revert covers #596 too, reverted before #588 (#596 rewrites #588's lines; its `enqueuePullRequest` route needs the queue, while `gh pr merge` on a green gate works again without it).
- Proven by tests: lane conditions (structure), gate per event × lane result (exhaustive), proof rules, merge_group diff, sentry/report on `merge_group` runs.
- Observed on the first entries (2026-12-06, ruleset applied 19:21Z):
  - #588's candidate, run 47691057407 (`gh-readonly-queue/main/pr-588-…`): 24 jobs, every lane ran, all success, 19:22:37 → 19:55:11 (32.5 min wall beside other runs).
  - Landing SHA = candidate SHA: `main` = 7ca27dba9599192d28caeaf5f0766a11007c4f6b = that run's `head_sha`.
  - Push run 47694393688: change-scope `tree proven by merge_group run 47691057407`; node + browser jobs skipped (no runner); `CI gate` green, line `push: tree proven by merge_group run 47691057407 …`; 4.8 min wall, ≈ 8 runner-min (static, build, scope, gate).
  - flake-sentry woke on the `merge_group` run (`flake-sentry · CI run 47691057407`, job skipped on green).
  - #595 (docs-only) candidate, run 47694395572: change-scope `documentation-only merge-queue candidate`; node + browser jobs skipped, `CI gate` green (its expectation line read "every lane": fixed, the line now names a docs-only scope); landed as b3a5efc72 = its `head_sha`; that push run 47694810011 proven by it (`tree proven by merge_group run 47694395572`).
  - `gh pr merge 588 --merge` and the T3 merge tool refused (auto-merge off); `enqueuePullRequest` enqueued.
  - Not yet seen: a ready mark firing no run; a red candidate filed by flake-sentry; `enqueuePullRequest` refusing a stale `expectedHeadOid` (the schema documents the field, not the refusal).

## Corrections

- 2026-12-08 — §Decision 4 «non-PR → hold on its incident, enqueue again once the fix is on `main`»: a candidate red not from the PR's diff is enqueued again at once, at the same head; no hold, no wait for the fix (user 2026-12-08: «давай не устраивать бюрократии и сливать ПРы если красное не по их вине»). The agent that enqueued it reads the log first-hand, sees the red has a record and assigns the root fix apart (`docs/process/rules/flake-incidents.md` §A queue red; map Open questions).
