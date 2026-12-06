---
area: toolchain-build
status: draft
title: I5 diff audit's added-bound rule misses a timeout added to ~365 of 672 parametrised test calls
created: 2026-12-06
why: The rule finds runner budgets by regex over a hunk; `.each`/`.for` rows with a multi-line or computed table are invisible — a careless timeout raise on them passes I5 unseen, and a new such test can signal falsely.
epic: ci-throughput-5x
blocked_by: []
sources: [docs/backlog/epics/ci-throughput-5x/goal.md, docs/backlog/epics/ci-throughput-5x/map.md]
code: [tools/ci/src/diff-audit.mjs, tools/ci/src/audit.test.ts]
---

## Context

Goal I5: the carrier's audit of merged diffs finds no unjustified raised bound (map unit 8). PR #577 added the `added bound` rule (`tools/ci/src/diff-audit.mjs` `runnerBudget` / `declBudget` / `calleeAt` / `declaresTest`): a runner budget — a test/group's options, a last argument closing a test/hook call, `test.setTimeout`, `testTimeout:`, `configure`/`setConfig({ timeout })` — added where the default applied is a signal unless a measured before/after line justifies it.

It reads declarations by regex over the hunk text alone. Observed at #577 head 164a2750e (the author's cross-review, rounds 1–4, run in the author's T3 session, not posted on the PR; probes reproduce with `auditDiff` on the hunks below):

- `.each`/`.for` is recognised only with a table opened and closed on one line with no parentheses inside (`[[…]]` is fine): ≈ 307 of the repo's 672 `it|test.each|for` calls (grep 2026-12-06). The other ≈ 365 — a multi-line table closed by `])(…`, a computed table (`Object.entries(m)`, `makeCases()`, `rows.filter((r) => r.ok)`; e.g. `tools/node-parity-runner/src/node-cli-eval-invocation.test.ts:133`) — are not declarations to it:
  - (a) a `{ timeout }` added to such an existing row is missed (`-  ])('row %s', async (n) => {` → `+  ])('row %s', { timeout: 30_000 }, async (n) => {` → no signal). Inside I5's threat model (a careless timeout raise): open until this item.
  - (b) a new parametrised test of those shapes ending `}, n)` is not counted as a new test → a false `added bound`.
- Each of #577's four review rounds found new parsing gaps of the same rule (renamed title + budget, a new `describe` wrapping existing rows, operation timeouts and timers counted, `it.each(…)(…)`) — the regex-over-hunk shape keeps leaking; the ci-throughput-5x manager stopped further regex rounds (2026-12-06; limits recorded in `tools/ci/README.md` and the I5 caveat in `tools/ci/src/report.mjs`).
- `diff-audit.mjs` is 799 lines (limit 800, `pnpm check:file-size`): no room for another shape.

Other known limits of the rule (#577 body): a hunk adding a new test and a budget to an existing one; a budget below the default signals; a closing `}, n)` whose opener is above the hunk counts (a timer's too); a name/expression as the closing budget; options split over lines.

## Question

- How should the rule read declarations so the parametrised shapes stop leaking? Candidate (manager, 2026-12-06; no spike yet, so not a decision): the post-image file — the audit's source already serves `file(path, ref)` (`tools/ci/src/source.mjs:38`) and `diff-audit.mjs` already imports `typescript` — parsed to an AST, the hunk's changed lines mapped onto `it`/`test`/`describe`/hook calls; the rule in its own module. Open in it: removed budgets need the base file too; a file not served stays `unreadable`, never clean.
- May I5 read green while gap (a) is open (a printed caveat), or does (a) hold I5 at not computed until this item closes? `goal.md` is user-owned — owner: user. Today I5 cannot read green anyway (widened-outcome-list rule not built, `report.mjs`).

## Challenge

<!-- Advisory premise challenge, fresh independent critic — README §Challenge. -->

challenge: 2026-12-06 — final written-result check: 4 problems (brackets vs parentheses and rows vs calls; a source the PR does not hold; a candidate carrier worded as a decision; the I5-green user fork omitted) — all fixed in this draft.
