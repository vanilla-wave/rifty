---
kind: epic
status: draft
title: 5× the peak day's merged work with no CI-quota or flaky-test attention from the user
created: 2026-12-06
value: Agents merge 5× the busiest recent day's work while CI capacity and test stability stop being things the user has to think about — because a gate verdict depends only on the tree, and is computed once where it is needed.
user_story: As the maintainer, I want to run 5× the work of my most active days, but today a gate verdict reads the machine (wall-clock, RSS/heap, scheduler order, the live registry), a full 170 runner-min gate reruns on every ready push, and 20 concurrent jobs already sit at U 0.62 on the 1× peak.
tier: robust
---

## Outcome

User's words, verbatim:

- 2026-12-05: «в последнее время были попытки стабилизировать тесты. Мне кажется
  стабильность и ресурсы тестов и соответственно ci части одной проблемы. Разберись
  что можно сделать. Я хочу радикальный фикс корня проблемы, а не "стабилизировать
  флаки". Я хочу делать x5 от объема работы сделанного в самые активные дни из
  последних пару недель. Чтобы при это меня не беспокоили квоты ci и стабильность тестов»
- 2026-12-06: «В организацию пока не перезжаем, остальное делаем. Не уверен по поводу
  локального pr:check реши сам. Удалять не хочется но как будто он тяжелее чем должен»

Root (analysis 2026-12-05/06, GitHub Actions API, window 11-14..12-05): the gate
verdict is a sample, not a function of the tree — it reads wall-clock and RSS/heap on
4-vCPU runners whose speed varies 1.37–1.73×, scheduler order and the live npm
registry; no mechanism keeps such inputs out. The process pays for it in volume. Fix
both sides of one root: close those inputs by class; compute each verdict once.

5× = 95 merged PRs/day (peak 2026-11-29: 19) — user 2026-12-06 (Decisions).

## User scenario

Over a 14-day window ending at closure the user merges what agents produce and does none of:
rerun a red job, triage a flake, raise a timeout, wait on a CI queue, think about
the job quota. The throughput report (map: acceptance carrier) over those 14 days shows I1–I5
green; the user reads it, nothing else.

## Invariants

<!-- Measured by the map's acceptance-carrier report over GitHub Actions API data, 14-day rolling
     window, all workflows of the repo (CI + Netlify share the account's job pool;
     other repos of the account are not counted). Runner-hours = job completed −
     started, jobs with a runner only, rerun duplicates and queued-then-cancelled
     jobs dropped. I2/I5 count only gating runs: `pull_request`/`push` runs of the
     workflow carrying `CI gate`; nightly/probe/dispatch runs are reported apart. Test job = a browser- or
     node-lane job (not change-scope, lint or `CI gate`) that ran on a runner;
     skipped and never-started jobs don't count. Heavy run = a gating run in which
     ≥ 1 browser test job ran; heavy job = a test job of a heavy run; red run = a run
     with ≥ 1 red test job.
     Each false on main 6b22538ae (source: CI analysis 2026-12-05/06, corrected figures):
     I1 — 12.6 runner-h per merged PR after the draft gate (11-24..12-05), CI only;
          13.08 with Netlify (plan §5); 5× ≈ 1200
          runner-h/day vs ≈ 336 usable at S = 20; queue explodes past U ≈ 0.7.
     I2 — non-PR reds 20% of heavy runs after the draft gate (~14% without families
          already fixed); 10.5% on main runs of a tree identical to the PR's green head.
     I3 — green full run wall p50 50 min (p90 66).
     I4 — PR #461 merged 20 min after creation with its own CI red, main red 1 h 44 min.
          Ruleset `main` (id 17503857) active since 2026-12-06 — required `CI gate`
          (github-actions app), non-strict, no bypass actors — closes it by setting;
          no 14-day window proves it yet.
     I5 — `playwright.config.ts:49` `retries: process.env.CI ? 2 : 0`; 12 timeout raises
          in isolate-host tests; declared-race rows 19 → 81; budget/outcome-list fixes
          came back 3 of 3 (#420, #501, memoryLimitMb 9→10). -->

- I1. Runner-hours per merged PR × 95 ≤ 0.7 × 24 × S, where S is the account's
  concurrent-job cap measured by a saturation probe (S = 20 → ≤ 3.54 h/PR; S = 40 →
  ≤ 7.07 h/PR). An extrapolation: h/PR is measured at the window's pace (it grows
  with pace — plan phase 1, uncorrected: 9.24 at 1× → 10.41 at 5×) and U is modelled, so the
  scenario's "wait on a CI queue" is not observed by it; closing on this extrapolation is the
  user's answer of 2026-12-06 (Decisions).
- I2. Heavy runs with ≥ 1 non-PR red job ≤ 3% of heavy runs with ≥ 1 heavy job
  concluded success/failure (a run cancelled after that still counts); node-only
  runs' share is reported, no threshold (no baseline). Non-PR red: a red test job
  whose failing tests all pass when its own last step (every test job has it)
  re-executes them once with runner retries 0 (same job, SHA and context; the step
  never changes the job's verdict, its time counts in I1, it is not a retry); or
  whose failing test id reds within the window on a tree without this run's diff.
  Fail-closed: a red test job with no failing test id, or whose re-execution step did not complete,
  counts as non-PR, listed apart in the report. Complete here; the carrier
  implements it and re-measures the baseline with it (RED on today's main).
- I3. Green full gate run (the candidate's run) wall time p50 ≤ 25 min, created → `CI
  gate` completed.
- I4. Every commit reaching `main` had a green `CI gate` at that time — its PR head's,
  or its own if pushed directly.
- I5. A non-PR red is closed by removing its input (product fix, OS-boundary seam,
  recorded registry, event wait), never by retry, quarantine, raised bound or widened
  outcome list. In the window CI test-runner retries are 0 and the carrier's audit of
  merged diffs and runs (map unit 8) finds no unjustified signal. Signals: a re-roll —
  a re-attempt of a gating run (`run_attempt` > 1) whose previous attempt had a red
  test job; a PR's next gating run (heavy or
  node-only) after its red run whose diff since that red neither changes the PR's
  own files nor — when that red had non-PR reds — brings the `main` commits that
  closed their flake-sentry issues; a raised numeric
  test timeout/budget/`memoryLimitMb`, an added `test.slow`/`skip`/`fixme`, a widened accepted
  outcome list. Justified only by a line in the same diff: measured work growth
  (duration before/after) for a bound, a Node invariant + parity reference for an
  outcome, a capability read directly (`crossOriginIsolated`, `typeof
  SharedArrayBuffer`, browser name) for a skip under which the test still runs in
  ≥ 1 blocking lane — never a flag naming CI/runner/lane, never a run outcome.

## Decisions

- user 2026-12-06 (later that day; replaces "no move to an organization for now ⇒ no native merge queue"): the repo is in the organization `rifty-labs` since 2026-12-06 and GitHub's native merge queue is used (ADR-0588).
- user 2026-12-06: «RAM и подписка - отдельные куски задачи. Пока out of scope.» — CI
  capacity (GitHub Pro / an organization) and agent-session RAM are not in this goal for
  now. I1 stays as written: at the measured S = 20 this route cannot meet it (map Route);
  closing I1 waits on the separate capacity task.
- user 2026-12-06: «остальное делаем» answers the analysis summary's §План 1–4 minus
  the org move. Its text, condensed: (1) determinism at the
  input by class — `check:test-oracles` ratchet; seam for RSS/heap/clock/free moment
  + ≥ 1 real row at ≥ 2× margin; registry replay (live = canary, drift → ceiling);
  R5 fixes; revert instead of stabilizing; retry channels closed. (2) verdict once —
  staged static→node→browser; browser only on the candidate (ready after a clean
  review, push to ready → draft mechanically); integration once on main's exact
  future tree (merge queue — gone with the org); push to main on a tested tree
  skipped; docs-only → static; no catch-up merges; shards bu 5 / no-coi 2 / e2e
  light 4–5. (3) «≥ 40 slots mandatory», org + Team recommended over Pro + own train
  — whether «остальное» covers Pro + own train is unconfirmed (spend is
  confirm-first): answered 2026-12-06 — out of scope (above). (4) local — no heavy `pr:check`;
  static pre-push via `core.hooksPath`; fork cap; heavy work as a CI probe; the heavy
  lock only for measurements.
- user 2026-12-06, re-run of a failed job on a red the PR did not cause. Asked: «ограниченный
  или никакого? Рекомендую ограниченный: одна джоба, только по открытому инциденту, впервые
  замеченному вне этого PR и не старше 48 часов, с записью в журнал». Answer: «ок».
- user 2026-12-06, three clarifications asked together — (a) 5× counts merged PRs per day:
  95 against 19 on the peak of 2026-11-29; (b) the epic closes on a 14-day extrapolation,
  without really running two weeks at the 5× pace; (c) capacity (slots, subscription, RAM) is
  out of scope, so the 5× criterion does not close in this epic — it stays open on that
  criterion until a separate capacity task; the goal is not rewritten. Answer: «ок».
- user 2026-12-06, scheduled refresh of the registry snapshot: «мне кажется этого делать
  вообще не нужно. Как будто в целевой картине нужно периодически гонять набор тестов и все.
  Условно каждую ночь npm vs мы».
- user 2026-12-06, registry snapshots: «хранить снимки не кажется мне стратегически
  правильным решением»; asked about "gate lanes install from a committed lockfile; only
  immutable tarballs fetched with a hash check; nothing stored but lockfiles in git;
  resolution on live metadata is checked only by the nightly run": «я бы сказал, что пока так».
- user 2026-12-06: local `pr:check` — decision delegated («реши сам»); the manager's
  choice is recorded in `map.md`.
- user 2026-12-08, a PR that a red not from its diff ejected from the merge queue: «давай не
  устраивать бюрократии и сливать ПРы если красное не по их вине». It is enqueued again at
  once, at the same head; the root fix is assigned separately and does not gate the PR. For
  I5 that re-enqueue is not an unjustified signal (the report counts it apart: map).
- user 2026-12-08, the OPFS speed proof (a wall-clock measurement, documented as «примерно
  3.2×», #676), on moving it to the nightly: «перенести не против». It runs in the nightly
  lane only; its `test.skip` outside the nightly is the user's decision. For I5 that skip is
  not an unjustified signal.
- `tier: robust` — the gate is fail-closed: every reachable gate/lane/store fault
  (cancel, skip, timeout, cache miss, partial record) ends red or loud with a fault
  test; nothing spans crash/reload, so `production` buys nothing.
- rejected route: raise timeouts / widen accepted outcomes / retry until green —
  violates I5 and the Outcome («радикальный фикс корня, а не "стабилизировать флаки"»).
- rejected route: determinism without a topology change — ≈ 10.1 h/PR at 5×, U40 1.03
  (analysis plan, uncorrected), violates I1 at 20 and 40 slots.
- rejected route: self-hosted or spot runners in the blocking gate — RCE surface on a
  public repo / a new infra class of reds, violates I2.

## Challenge

challenge: 2026-12-05 — 8 problems (independent critic of the diagnosis, model
objections; each resolved into the corrected figures above)
- timing/resource reds are a residual bucket, 34 of 38 Node isolate-host oracles
  (~23 RSS/heap) → seam scoped to isolate-host first.
- browser `workers=1` is a product limit (owner starves on parallel cold boots), not
  instability → cross-machine shards, one boot per machine.
- flakes are incident-driven (a new flaky test hits every PR 1–3 days) → MTTR + revert.
- double counting across roots → classes counted once (I2 base 20%).
- "re-verifying green" was mostly 551 h of new code in review rounds → browser once
  on the candidate.
- inflated bases (15.6 h/PR, f 26.4%) → 12.6 h/PR, 20% / ~14%.
- the ladder needed a local unit gate it also dropped → only static pre-push.
- concentration: isolate-* branches 38.6% of runner-hours → separate node-isolate job.
Direction objections adopted: 20 slots reach 5× in no variant (map Open questions);
main unprotected (ruleset enabled 2026-12-06); e2e `retries: 2` hides flakes (I5).
