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

5× = 95 merged PRs/day (peak 2026-11-29: 19).

## User scenario

Over any 14 consecutive days the user merges what agents produce and does none of:
rerun a red job, triage a flake, raise a timeout, wait on a CI queue, think about
the job quota. The throughput report (map: acceptance carrier) over those 14 days shows I1–I5
green; the user reads it, nothing else.

## Invariants

<!-- Measured by the map's acceptance-carrier report over GitHub Actions API data, 14-day rolling
     window, all workflows of the repo (CI + Netlify share the account's job pool;
     other repos of the account are not counted). Runner-hours = job completed −
     started, jobs with a runner only, rerun duplicates and queued-then-cancelled
     jobs dropped. Heavy run = a run with browser lanes.
     Each false on main 6b22538ae (source: CI analysis 2026-12-05/06, corrected figures):
     I1 — 12.6 runner-h per merged PR after the draft gate (11-24..12-05); 5× ≈ 1200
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
  ≤ 7.07 h/PR).
- I2. Non-PR reds ≤ 3% of completed heavy runs. Non-PR red: a red job whose failing
  test signature reds on a tree without this PR's diff within the window, or on the
  same SHA turns green with no commit (classifier rules of the analysis, ported by
  the map's acceptance carrier).
- I3. Green full gate run (the candidate's run) wall time p50 ≤ 25 min, created → `CI
  gate` completed.
- I4. Zero commits on `main` whose PR head lacked a green `CI gate` at merge time.
- I5. A non-PR red is closed by removing its input (product fix, OS-boundary seam,
  recorded registry, event wait), never by retry, quarantine, raised bound or widened
  outcome list: in the window CI test retries are 0, no merged diff raises a test
  timeout/budget or adds an accepted outcome without a Node invariant and parity
  reference, no test is skipped for flaking.

## Decisions

- user 2026-12-06: no move to a GitHub organization for now ⇒ no native merge queue.
- user 2026-12-06: the rest of the analysis plan is approved — browser gate once on the
  candidate; OS-boundary seam for RSS/heap/clock with ≥ 1 real row per property at
  ≥ 2× margin; registry replay in the gate with a live canary; wall-clock perf
  thresholds leave the blocking gate only after count-based rows exist;
  revert-not-stabilize for a newly flaky test.
- user 2026-12-06: local `pr:check` — decision delegated («реши сам»); the manager's
  choice is recorded in `map.md`.
- `tier: robust` — the gate is fail-closed: every reachable gate/lane/store fault
  (cancel, skip, timeout, cache miss, partial record) ends red or loud with a fault
  test; nothing spans crash/reload, so `production` buys nothing.
- rejected route: raise timeouts / widen accepted outcomes / retry until green —
  violates I5 and the Outcome («радикальный фикс корня, а не "стабилизировать флаки"»).
- rejected route: determinism alone at 20 slots — ≈ 10 h/PR at 5× (analysis 2026-12-06), violates I1.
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
