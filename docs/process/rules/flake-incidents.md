# Flake incidents — a red your diff doesn't explain

A gate verdict is a function of the tree (goal `docs/backlog/epics/ci-throughput-5x/goal.md` I2, I5). A red test the diff does not explain is an **incident**: it has an issue, an owner and a fix on `main`. The route to green is a fixed tree; the one bounded re-run below closes nothing; a queue red not from the diff is enqueued again (§A queue red).

## Your PR's run is red

Your PR's runs are its `pull_request` runs (static + build + node) and its merge-queue candidate's `merge_group` run (every lane, on the PR merged with current `main`; ADR-0588). A queue red ejects the PR; the agent that enqueued it routes it (§A queue red; `.agents/skills/rifty-manager/SKILL.md` §Merge queue).

1. Read each red test job: its failing test ids, or why it has none (timeout, crash, OOM). The diff explains the red → fix it in the PR, push. An `unclassified red` (no failing id, log gone) on your run is yours until the manager names a cause outside your diff: its signature spans the whole lane, so another branch red there proves nothing. Reproduce from the test file the log shows running last, then the lane's tests that exercise the code your diff touches, one file at a time; nothing reproduces (or nothing to run) → report the run link to whoever assigned the PR, who decides.
2. Otherwise find its incident: `gh issue list --label flake-sentry --state all`, title = `flake: <test id>` or `unclassified red: …`. flake-sentry files it minutes after the run ends. Each flake-sentry run (title `flake-sentry · CI run <id>`) re-files the whole window and its summary lists every red with the outcome; one replaced in the queue is covered by the next completed run, which lists your run too.
   - Summary says `not filed: red only on trees carrying this diff` (on a PR run) → it is yours until seen elsewhere: reproduce the test on the branch (single test file) and fix it. It does not reproduce → report the run link to whoever assigned the PR, who decides; no incident means no hold, and a re-run or an empty push is never the way out.
   - No completed flake-sentry run since your CI run lists your red, or its `Not filed` section names that signature → nothing filed it: the red is yours (step 1) until an issue exists; report the sentry run with it.
3. An incident (`flake:`, or `unclassified` whose cause the manager placed outside your diff) on a PR run → report it (issue or run link) to whoever assigned the PR and hold the PR. A `flake:` red may first take its one re-run (§The one re-run); refused, or red again → hold. A `flake:` hold ends when its fix reaches `main`: merge `main` into the branch once and push — that run is the verdict (the one catch-up merge, map M4). An `unclassified` hold follows the manager's route. A closed `flake:` issue is no hold once your branch carries `main` from after the close: the red is yours (step 1); report the run and issue links to whoever assigned the PR, who reopens it if the cause is outside your diff.

The test keeps running in its blocking lane and every attempt counts. A red turns green only through a fixed tree, the one re-run below, or a queue red's re-enqueue (§A queue red). Every other path is a re-roll the throughput report audits (I5): a re-run of the job or run by any other means (`gh run rerun`, the Actions UI, the rerun API, a journal comment written by hand), a push with no change, a fresh run with no change (close/reopen), a retry, a skip/`fixme`/quarantine, a raised bound or a widened outcome list.

## A queue red

User 2026-12-08: «давай не устраивать бюрократии и сливать ПРы если красное не по их вине». The agent that enqueued the PR:

1. Reads the failed job's log first-hand (a red browser lane: its trace artifact `playwright-report-<lane>[-<shard>]` too). flake-sentry's summary is one input, not the verdict: its `not filed: red only on trees carrying this diff` also covers a first sighting of an unstable test (`ai-mode.spec.ts:71` on #676's candidate, 2026-12-08: the PR never touched the chat).
2. Red from the diff → back to draft and to the review thread (§Your PR's run is red, step 1). A static/build red counts only when the diff or its merge with `main` explains it (a conflict); an install or download fault there is not the diff's.
3. Red not from the diff → enqueues the PR again at once, at the same head: no hold, no wait for a fix on `main`. This is the user's route, not a re-roll; `ci:report` counts it apart (map Open questions).
4. Sees the red has a record: its flake-sentry issue (`flake: <test id>` or `unclassified red: …`; a closed one is reopened: fix incomplete), else one filed by hand titled `queue red: <test id or lane>` (run link, the cause as far as read) — flake-sentry and `ci:rerun` know only their own issues (a body marker), so once flake-sentry files that id, the hand one is closed as its duplicate. Either way one line on it naming the PR and the run.
5. Assigns the root fix apart (its own thread and PR, §Incident rules); it gates nothing.

The route is by hand, the same for every agent that leads a PR to merge (user 2026-12-08: no automatic verdict, re-enqueue or owner yet; map Open questions). Where it fails, the evidence goes to issue #674.

## The one re-run: `pnpm ci:rerun`

User 2026-12-06 (goal Decisions): one job, only against an open incident first seen outside this PR, at most 48 h old, logged.

```sh
GITHUB_API_URL=<REST API root> GITHUB_SERVER_URL=<web root> GITHUB_REPOSITORY=<owner>/<repo> \
  GH_TOKEN=$(gh auth token) pnpm ci:rerun --pr <N> --job <red job id>
```

It re-runs that job (and the `CI gate` after it) only when all hold, read live; otherwise it prints the condition that failed and writes nothing:

- the PR is open, not a fork's; the job is a red test job of the newest `ci.yml` `pull_request` run (a `merge_group` candidate's red has none: the PR is out of the queue already) at the PR's head and branch, at attempt 1 (one re-run per run, ever: map M7), and the run's only red job;
- the job's log names failing test ids (none: an `unclassified` red, the manager's route), and each id has exactly one open `flake: <id>` issue that records this very job (flake-sentry files it minutes after the run ends), first seen ≤ 48 h ago on another branch than the PR's (first seen, never the open or reopen time).

Journal first: a comment on each incident naming the PR, run and job is written before the re-run is requested; a journal write that fails requests nothing. A re-run request that fails is noted under the entry with the run's attempt read back (attempt 1: the entry is voided and the re-run not spent — the command may be run again; a hand re-run after it is a re-roll). A re-run closes nothing: the issue stays open and its fix owed (§Incident rules), the red stays counted in I2, both attempts' hours in I1; the I5 audit counts it on its own line, not as a re-roll (map M6). Refused, or red again → step 3's hold.

Refused because the run has more than one red job, or the red has no failing test id (`unclassified`, log gone) → send the job's signature (lane, run link, the refusal line) to the manager, who reads the log first-hand and decides; no re-run by hand. Other refusals → step 3's hold or step 1.

## Incident rules

- **Fix first.** Count in 7 days ≥ 2 (the issue says **fix first**; never a `nightly` issue) → the next PR touching that test's area is its fix; other work on that area waits.
- **Fix = remove the input**: product fix, OS-boundary seam, recorded registry, event wait (I5). Its PR carries `Fixes #<issue>` and the failing test reproduced first (AGENTS.md §Fidelity).
- **Revert.** The issue names the PRs that changed the test file on `main` in the 72 h before first seen. When one of them brought the flaking test and no fix is on `main` 24 h after the issue opened → revert that PR (a revert PR, normal review and gate); its work returns together with the fix. Target time to repair: 2 h.
- **Unclassified** (`log gone`, `no failing test id`, ancestry undecidable) → the manager names the cause (crash, OOM, lost runner) and routes it to its area; once a test is known, the rules above apply.
- **Closed issue.** A red on a push to `main` (or a scheduled nightly) created after the close reopens it (fix incomplete); any other red is recorded with a comment (a PR run may test a stale merge ref, or be PR-caused). Cost: a recurrence seen only on PR or queue runs lives in the closed issue's comments until the first red push to `main` — and a push the queue proved runs no test lane (ADR-0588), so the ejected PR's agent (§A queue red, step 4) is what reopens it.

## How flake-sentry decides

`.github/workflows/flake-sentry.yml` runs `pnpm ci:sentry` after every CI run and scheduled nightly run that is not green, and after every push to `main` (each merge, green too), and re-files the whole 7-day window of both, so a missed or failed sentry run is healed by the next red or merge — no timer: in a quiet hour nothing re-files. Its API snapshot (cache) is saved only by a run woken by a push to `main`: GitHub denies the cache write to one woken by a `pull_request` or `merge_group` run (observed 2026-12-06), which restores the last merge's snapshot and reads the rest live. Rules are the throughput report's (`tools/ci/src/invariants.mjs` `classifyReds`), per failing test id:

- red within 7 days on a tree without this run's diff (another run of the same PR never counts: its branch, or its queue candidates `gh-readonly-queue/main/pr-<N>-…`) → issue `flake: <test id>`, one per id across shards and projects;
- log gone, no failing id, ancestry undecidable → issue `unclassified red: <reason> (<lane>)`;
- red only on trees carrying this diff → not filed, listed in the run summary;
- a fork's run → never filed, never evidence;
- `pull_request`, `merge_group` (the merge queue's candidate) and `push` runs are read (gating): the throughput report's `GATING_EVENTS`; scheduled `nightly` runs: next section.

## Nightly reds

`nightly.yml` (schedule) runs report-only lanes on `main`'s tree: a red there is registry drift or a regression on `main`, never a PR's. flake-sentry files every red job of a scheduled nightly run, no ancestry step:

- each failing test id → issue `nightly red: <test id>` (signature `nightly:<test id>`); red on later nights → the same issue bumped (count, comment), never a second;
- a failing test the lane reporter's registry-outage block names as running during an upstream failure (transport, 5xx, 429: its `during:` lines) → not filed per test but as the job's one issue `nightly red: job <job>: registry outage` (signature `nightly:job:<job>:registry-outage`, the first outage line as its assertion); the job's other failing ids are filed as themselves; an outage that reds no test (the client's retry saved it) files nothing;
- a red job with no failing id (lane-start error, lost runner, a timeout, a non-Playwright job like `isolate-host-edges`) → issue `nightly red: job <job> (no failing test id)`, shard suffix dropped.

Owner: whoever fixes the product, or updates the lock / compat matrix when the drift is real. No re-run, no hold (never **fix first**), no revert rule: the nightly gates nothing. **Closes by hand**, never on its own (the sentry has no close-on-green): with the fix's `Fixes #<issue>`, or when the drift is real, closed with a pointer to the compat ⚠️ row or backlog item the lane was updated to. A red of a scheduled nightly created after the close reopens it, as a push to `main` does: a close holds only once the night is green. A nightly run started by hand (`workflow_dispatch`) is not filed; one cancelled by hand files its jobs cancelled on a runner (no gate tells that from a timeout).

Issues are public: test id, one assertion line, branch, run links; a field naming an internal host is withheld (ADR-0583). A sentry failure (API limit, lost logs) reds only the flake-sentry run, never a PR. The snapshot prune leaves a snapshot it got a 5xx for to the next prune (a warning); any other prune failure reds the run.
