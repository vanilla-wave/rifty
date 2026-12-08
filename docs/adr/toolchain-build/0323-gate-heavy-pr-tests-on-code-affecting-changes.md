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
- 2026-12-06b — §3/§4 heavy lanes wait on the static stage only (`t3/ci-wall-25`, epic ci-throughput-5x I3): `pr:check --stage build` + the playground-dist upload leave `lint-and-typecheck` for a `build` job beside it; only `e2e-deploy` (prod + hosted + landing + cold-start smoke, the artifact's one consumer) `needs` it and runs only on `needs.build.result == 'success'`. `CI gate` requires `build` success on every event (draft and docs-only too); a non-green build withholds `e2e-deploy` and reds the gate by name. Trade: the other heavy lanes start ~4.5 min earlier on every run; a build red behind a green static (4 of 1000 CI runs 11-22..12-06, all `check:es-floor`) now spends the heavy lanes it used to withhold.
- 2026-12-06c — §3/§4 review rounds run static + node, the browser lanes once on the candidate (user's approval, epic ci-throughput-5x goal Decisions (2) «push to ready → draft mechanically», map unit 11; mechanism: author): `unit-and-conformance` (both `run` shards, isolate-host, parity) and `build` (static-class checks: `check:arch`, `backlog:check`, publish build) run on drafts, and `CI gate` checks the `run` shards' file list there too; the browser jobs (`e2e-chromium`, `e2e-deploy`, `browser-unit-chromium`, `no-coi-chromium`) and `build`'s playground-dist upload skip on a draft and when change-scope's `bounce` is true — an `opened` or `synchronize` event of a non-draft PR, read from the payload alone. `ready-push.yml` (same events, `pull_request`) converts such a PR to draft with a comment; it checks out and runs no PR code, so its `contents: write` + `pull-requests: write` token (`convertPullRequestToDraft` refuses less, probe PR #545) never meets PR code; a fork's read-only token fails the conversion loudly, its gate red regardless. Every push bounces, docs-only and `main` merges (M4) included: a keep-ready path needs the last admitted head, which a per-push payload lacks — `before..after` alone let a quick docs push carry a cancelled code push ready, and a green-gate baseline breaks M4 (its previous gate is red by definition) and reads several check suites per SHA (review rounds 1–2); every new head but the deletion gets a review anyway, on the draft. A docs-only PR's gate stays green; it bounces too and needs a ready mark. The pushed run withholds by itself: a `GITHUB_TOKEN` conversion triggers no workflow, so a `converted_to_draft` trigger could not cancel it. `CI gate` on a bounced run reds as on a draft; it is green only on a run with every applicable lane green, so the ready run is the only merge verdict, and the ruleset reads the gate on the head SHA: a head pushed after a green ready run has none until its own (withheld, red) run. Opt-in browser probe left out: no small fail-closed form (a dispatch workflow duplicates the browser jobs until they are reusable; a label outlives the round) — a browser verdict comes from a candidate's ready run only; a red the PR caused returns it to draft, the fix takes a review round and the next candidate its own ready mark. Cost: a draft push pays the node jobs it skipped; a bounced ready push pays static + node instead of the full gate (551 runner-h of browser lanes on review-round heads, 11-14..12-05); an M4 merge pays static + node once more and a ready mark.
- 2026-12-06d — §3/§4 superseded for the browser lanes by ADR-0588 (native merge queue, epic ci-throughput-5x unit 10): a PR run (draft or ready) runs static + build + node and its green gate admits to the queue; the browser lanes run in `merge_group` only; `ready_for_review` and change-scope's `bounce` go (no lane reads the draft state); `ready-push.yml` stays so an unreviewed head cannot be enqueued; §4 "push and merge groups always receive the full gate" now: merge groups by their docs-only scope, a push the queue proved skips node + browser.
- 2026-12-07 — §3/§4 a merge_group candidate's lanes start beside its static stage (`t3/candidate-lanes-early`, epic ci-throughput-5x I3; decision: manager, on the author's measurement): on `merge_group` `lint-and-typecheck` skips and `static-queue` runs the same steps (YAML anchor `static-steps`: one definition) with no dependents; a lane takes a skipped `lint-and-typecheck` as a go under `merge_group` only. `CI gate` requires its event's job of the pair green and the other skipped: `static-queue` on `merge_group`, `lint-and-typecheck` on every other event; a skipped or cancelled required one is red. PR and push runs keep the 2026-12-06 wait (same jobs, needs, order). Why: the candidate's PR head passed the static stage already; the candidate's can go red only on a semantic conflict with main — 0 of 45 `merge_group` runs (2026-12-06..07). Gain: lanes start at ≈ +12 s instead of ≈ +140 s (+226 s before the blob:none checkout): ≈ 2.1 min off every candidate. Trade-off, accepted at that rate: a static-red candidate ejects only when `CI gate` concludes after its last lane, ≈ 14.6 min instead of ≈ 2.5 (≈ 12 min of queue wall, the queue builds one candidate at a time), and its lanes burn ≈ 184 runner-min (`merge_group` runs are never cancelled). Not built: a second required check (a fast ejection still leaves the lanes on runners) or a canceller. Revisit when `pnpm ci:report` «static stage red» reaches 2 candidates in a week.
