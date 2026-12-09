# tools/ci — throughput report

Acceptance carrier of `docs/backlog/epics/ci-throughput-5x` (map unit 8): goal I1–I5 over a
window of GitHub Actions data, by the goal's measurement comment.

```sh
GITHUB_API_URL=<REST API root> GITHUB_REPOSITORY=<owner>/<repo> GH_TOKEN=$(gh auth token) \
  pnpm ci:report [--from 2026-11-24T20:34:00Z] [--to 2026-12-04T19:30:00Z] [--days 14] [--slots 20]
```

Default window: the 14 whole UTC days before today. Exit 0 = I1–I5 green, 1 = an invariant red
or not computed, 2 = the window's runs/jobs incomplete (no verdict at all), 3 = the tool failed.

- Snapshot: one cache for every worktree, `$RIFTY_CI_CACHE` or `~/.cache/rifty/ci-throughput`
  (`--cache`). When a commit reached main is GitHub's activity log of `main` (each push or merge
  with its before/after), never a commit date or a run's creation. Finished resources (a completed attempt's jobs, merged diffs, commits, files at a SHA)
  are fetched once, ever. A job log is kept as its digest (`src/log-reader.mjs`), keyed by that
  file's source: a change to its rules re-reads the logs once. Lists that change (runs, PRs, main, runs of a SHA, an open
  PR's files, an unfinished attempt) are keyed by window; `--refresh` re-reads only those. The
  report prints the snapshot's fingerprint; same snapshot → same report. Re-run attempts that
  started after `--to` are ignored.
- Shared token: a cold 14-day window costs ~2–3k calls. No request is sent while the token has
  ≤ `--quota-floor` (default 1000 of 5000/h) left: the report stops with exit 2 and the next run
  resumes from the snapshot. A reply from a quota hour already over (sent before the reset, answered
  after; one hour's reset varies by ~1 s, hours are 3600 s apart) never lowers the new hour's count
  and gives back the reservation that count held for it.
  Rate limits wait (`retry-after`, reset, secondary ≥ 1 min) up to
  `--max-wait`, then exit 2.
- Loud: a main activity log with a gap (an update's `before` ≠ the older `after`), a rewrite
  (force push: a first-parent walk that never reaches `before`) or that stops short of the window, a page short of `total_count`, a run whose jobs are gone, a job with a runner but no
  times, a job of the gating workflow with no lane rule (`src/lanes.mjs` `GATING_LANES`), an
  in-progress run → exit 2. Except records GitHub left unfinished whose own fields show they are
  over, printed under «Read as final»: a job whose record carries its `conclusion`, runner,
  `started_at` and `completed_at` while `status` still says otherwise; a run `queued` with no job
  whose record and job list GitHub each served ≥ 24 h after its `updated_at`, read as not started
  (0 h) — an inference: GitHub states no bound for a queued run without jobs (a run's is 35
  days). Served = the reply's `date`, kept in the snapshot; an entry kept before dates were →
  incomplete until `--refresh`. A file/diff/run one invariant needs and the API does not serve (a
  patch GitHub omits for a large file, an expired run) → that invariant reads not computed, never
  green, and lists it as `! missing`. Never a shorter list, never a zero.
- A run is named by its workflow's `name:` (`GET /actions/workflows`), not its `run-name:`
  (flake-sentry's names the CI run it reads).
- I3 counts the candidate's run only: `merge_group` (ADR-0588); green heavy `pull_request` runs
  (full runs before the queue) are counted apart in a caveat.
- I1's S: `--slots`, default the goal's recorded 20 (measured 2026-12-05/06, before the repo moved
  to the org); the org's cap is unmeasured (no saturation probe; its runner limits need
  `admin:org`). I1 prints the observed peak of jobs at once and, when above S, the bound at it —
  information, never the verdict.
- Rules are code: lanes (`src/lanes.mjs`), failing test ids (`src/log-reader.mjs`), non-PR reds (`src/invariants.mjs`
  `classifyReds`), I5 signals (`src/audit.mjs`, merged diffs `src/diff-audit.mjs`). Each invariant
  prints its method's caveats.
- `added bound` (a runner budget added where the default applied) known limits — regex over the
  hunk, not an AST (`backlog/toolchain-build/diff-audit-added-bound-reads-ast`):
  - `.each`/`.for` whose table is multi-line or holds parentheses is no declaration (≈ 365 of the
    repo's 672 such calls, 2026-12-06): (a) a `{ timeout }` added to such a row is missed — inside
    I5's threat model (a careless timeout raise), open until that item; (b) a new such test
    ending `}, n)` signals falsely.
  - a hunk adding a new test and a budget to an existing one passes; a budget below the default
    signals; a closing `}, n)` / `}, { timeout })` whose call opens above the hunk counts (a
    timer's, `expect.poll`'s too); a name or expression as the closing budget is missed; options
    split over lines are missed, and joining such a split signals; a runner config's any
    timeout-named key counts (`webServer.timeout`, `actionTimeout`).

Not yet: I2's clause 1 (in-job re-execution step, a `ci.yml` change) — until it lands every red
test job counts non-PR (goal fail-closed) and the clause-2-only figure is printed beside it; the
saturation probe measuring S; I5's flake-sentry exception (a next run bringing the `main` commits
that closed its red's issues); I5's widened-outcome-list rule — I5 reads red or not computed,
never green, until it lands.

## Baseline vs the goal's figures

Window 2026-11-24T20:34Z..12-05, main 6b22538ae era (snapshot `c1f4f65260dffb7d`, 2026-12-06):

| | report | goal comment | gap |
|---|---|---|---|
| I1 | 13.31 h/PR, CI only 12.83 (78 PRs) | 13.08 / 12.6 | #492 (stacked, merged through #472) not counted: 79 → 78 PRs, +1.3%; rest = window edges |
| I2 | 26.3% (96/365); clause 2 alone 18.4% | 20% | 26.3%: goal fail-closed, no clause-1 step yet. 18.4 vs 20: the analysis's rule is not recorded — unexplained |
| I3 | p50 47, p90 66 min (n 183) | p50 50, p90 66 | unexplained: no variant (push runs, single attempt, all browser lanes, first green attempt) moves p50 past 47; the analysis's rule is not recorded |
| I4 | 1 of 78 (#461) | #461 | none |

## flake-sentry

`.github/workflows/flake-sentry.yml` → `pnpm ci:sentry --run <id> [--all] [--dry-run]` (`src/sentry*.mjs`)
after every CI run that is not green: every red test job of the 7-day window, classified per failing
test id by `classifyReds` above, opens or bumps one public issue per non-PR signature (label
`flake-sentry`; rules for agents: `docs/process/rules/flake-incidents.md`). Gating = `pull_request`,
`merge_group` (merge queue candidate, ADR-0588) and `push` runs (`src/model.mjs` `GATING_EVENTS`);
the report's `Merge queue` line counts candidates: passed, ejected PR-caused / non-PR / no
verdict, PRs re-enqueued after an ejection. The issue body carries
its state (deflated in the last marker: every job of the last 8 days, the newest 20 in full), so
`--all` re-filing the window is idempotent and heals a sentry run
that failed or was replaced in the queue; duplicates from a race fold into the lowest number. Dry:
reads the real issues, prints what it would write.

Same-change rule known limits (a run of the same change is never non-PR evidence; change = branch,
a queue candidate's = its PR's `head_ref` from the PR list, closed PRs included): two PRs on one
branch within the window are one change (evidence between them lost, as before the queue); a
candidate whose PR the list lacks keeps its `gh-readonly-queue/…` branch (its own rebased red may
file); a fork PR's `head_ref` can be `main`, merging its candidate with main's pushes (no filing).

## ci:rerun

`pnpm ci:rerun --pr <N> --job <id>` (`src/rerun.mjs`): the one re-run of a red the PR did not cause
(rules and conditions: `docs/process/rules/flake-incidents.md` §The one re-run). The incident is the
flake-sentry issue whose state records that job; its first occurrence must be shown and on another
branch. Journal first: the comment (marker `<!-- ci:rerun:{pr,run,job} -->`) is posted before the
re-run is requested; a failed request is noted with the attempt read back, attempt 1 voiding the
entry (`<!-- ci:rerun-void:… -->`). Exit 0 requested, 1 refused (nothing written), 3 failure. The
report's I5 counts apart an attempt 2 that re-ran only the job a live marker names (`audit.mjs`
`reRolls`, map M6). Known limits (threat: careless use, not forgery): a marker is trusted as
written; a void note that fails to post leaves its entry live.
