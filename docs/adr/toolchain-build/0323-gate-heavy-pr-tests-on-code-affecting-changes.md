# ADR 0323: Gate heavy PR tests on code-affecting changes

Status: Accepted
Date: 2026-07

> TL;DR: classify every PR with a first-party merge-base diff; run unit,
> parity, e2e, and browser-unit only for code-affecting changes, while one
> stable CI gate remains suitable for branch protection.

## Context

Docs-only PR #177 changed one backlog Markdown file but ran 14 test jobs:
2 unit/parity plus 12 browser/e2e, totaling 3,091 runner-seconds. Its useful
lint/docs gate failed while every heavy test passed. Some compatibility/ADR
honesty guards nevertheless lived inside the full unit run, so they cannot be
dropped with that matrix.

`pull_request.paths-ignore` is unsafe for a required workflow: GitHub leaves
the absent check pending. Job-level conditions conclude skipped jobs
successfully, but a false condition is evaluated before matrix expansion, so
matrix child names disappear. Requiring a child such as
`unit-and-conformance (run)` would therefore hang a docs-only PR.

## Decision

1. `CI` still triggers for every PR. A dependency-free `change-scope` job
   compares the event's base/head SHAs from their merge base with
   `git diff --name-only -z --no-renames BASE...HEAD`.
2. Only `docs/**` and conventional documentation files (`README.md`,
   `README.mdx`, `CHANGELOG.md`, `LICENSE`, `LICENSE.md`, `LICENSE.txt`,
   contributor/security docs, `AGENTS.md`, `CLAUDE.md`) are
   documentation-only. Any other or mixed path is code-affecting.
   `--no-renames` exposes both sides of source→docs moves. Empty or failed
   classification fails open to the heavy gate.
3. `unit-and-conformance`, `e2e-chromium`, and `browser-unit-chromium` run only
   for code-affecting PRs. Lint, typecheck, build, backlog, reference,
   generated-compat drift, and the focused source↔compat/ADR contract tests
   remain unconditional.
4. Pushes and merge groups always receive the full gate. One non-matrix
   `CI gate` runs with `always()`, accepts skipped heavy jobs only for a
   docs-only classification, and fails on every failed/cancelled dependency.
   If branch protection is enabled, require only `CI gate`, never matrix child
   contexts.

## Consequences

- Docs-only PRs avoid 14 test runners without weakening their documentation
  integrity checks; the focused contracts reuse the already-installed
  lint-job dependencies.
- Code PRs add one checkout-only classifier before heavy jobs; lint stays
  parallel with it.
- The allowlist is deliberately narrow: unknown config/content changes spend
  test capacity instead of silently weakening coverage.

## Corrections (active)

- 2026-11-24 — §4 `always()` → `!cancelled()` (manager, on user's "давай" to PR-scoped `concurrency` + `cancel-in-progress`): in a run cancelled by a newer push `CI gate` never starts, no runner (conclusion `cancelled`, not `skipped`); a failed or individually cancelled dependency in a live run still turns it red. push/merge_group runs get a per-run group, never cancelled.
- 2026-11-24 — §3 heavy lanes also skip on draft PRs (user's "да" to "heavy checks only on ready PR"; details: manager): condition adds `!github.event.pull_request.draft` (no PR payload on push/merge_group → full gate unchanged); `ready_for_review` runs the full gate on the head. Code-affecting draft → `CI gate` red ("draft PR: heavy lanes withheld") — never skipped/green, so a draft gate cannot pass protection; docs-only draft stays green. `converted_to_draft` not a trigger: an in-flight full run on that head finishes. Push/ready race (draft-era run queued after `ready_for_review`, same `ci-pr-N`) can leave the head light → gate red, fail-closed; recovery = fresh ready run. Branch protection + `main` ruleset disabled (2026-11-24): merge rests on the DoD `gh pr checks` bucket read. Superseded 2026-12-06: ruleset `main` requires `CI gate` from the github-actions app (non-strict; deletion, non_fast_forward).
- 2026-12-06 — §3/§4 static stage gates the heavy lanes (`t3/ci-stages`; brief from the user's 5× CI-throughput ask, mechanism: author on measured cost): heavy jobs `needs: [change-scope, lint-and-typecheck]` and run only on `needs.lint-and-typecheck.result == 'success'`; a red or timed-out static stage leaves them skipped (no runner) and `CI gate` red ("heavy lanes withheld behind non-green static stage") — never cancelled or absent. Waiting over cancelling: since 2026-11-24, 6 lint-red ready runs spent 9.0 heavy runner-h (1 of 6 also browser-red); cancel-on-red would still spend 1.9 h and end the gate `cancelled`; waiting costs +2.7 min wall p50 on green runs (255 runs replayed). The playground build crosses to the prod lane as an artifact (one build per run).
- 2026-12-06c — §3/§4 review rounds run static + node, the browser lanes once on the candidate (user's approval, epic ci-throughput-5x goal Decisions (2), map unit 11; mechanism: author): `unit-and-conformance` runs on drafts; the browser jobs skip on a draft and when change-scope's `bounce` is true — a `synchronize` of a ready PR whose push `tools/checks/ci-ready-push.mjs` cannot prove to be docs-only commits or conflict-free merges of base-branch commits (tree = git's own merge result; force push, unknown SHA, git error → bounce), or whose previous head (`before`) has no green `CI gate` (latest, github-actions app; `checks: read`): induction — a code push superseded by a quick docs push leaves its head with a cancelled gate, so the docs push bounces too (review round 1). `ready-push.yml` (`pull_request`: the PR's own classifier, the version its `ci.yml` run used; `pull_request_target` runs from the default branch only, so it agrees with no PR that edits the classifier and cannot be probed before merge; a fork's read-only token fails the conversion loudly, its gate red regardless) runs the same classifier on the same payload in a read-only job and converts the PR to draft with a comment in a second job that checks out and runs no PR code (token `contents: write` + `pull-requests: write`: `convertPullRequestToDraft` refuses less, probe PR #545; PR code in the same job could take the token through `$GITHUB_PATH`/`$GITHUB_ENV`). The pushed run withholds by itself: a `GITHUB_TOKEN` conversion triggers no workflow, so a `converted_to_draft` trigger could not cancel it. `CI gate` on a bounced run reds as on a draft; it is green only on a run with every applicable lane green, so the ready run is the only merge verdict, and the ruleset reads the gate on the head SHA: a head pushed after a green ready run has none until its own (withheld, red) run. Classifier died → `bounce` empty → browser lanes fail open, gate red on change-scope. Opt-in browser probe left out: no small fail-closed form (a dispatch workflow duplicates the browser jobs until they are reusable; a label outlives the round) — a mid-round browser verdict is a ready mark, undone before the next push. Cost: a draft push pays the node jobs it skipped; a bounced ready push pays static + node instead of the full gate (551 runner-h of browser lanes on review-round heads, 11-14..12-05).
