---
area: distribution
status: draft
title: Concurrent template sandbox runs on macOS are not re-measured after the admission and stdin fixes
created: 2026-11-25
why: The ~12 % reruns at 4–8 template runs at once were measured on macOS only; both their causes are fixed and carried (PRs #488, #489) but the platform where they fired is not re-measured, so the README/compat numbers for macOS are from before the fix.
sources: [docs/backlog/epics/isolate-host-live-sandbox/goal.md, ADR-0563, PR-460-external-review, PR-488]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/scripts/measure-template.mjs]
---

## Context

The external review of PR #460 (macOS, four-library template, default limits) counted 37 / 15 / 5 / 14
reruns in series of 740 at 8 at once, 12 of 96 at 4; medians 1.5–2.8 s against 0.8–1.1 s. Two causes:
the RSS watchdog losing a worker for what finished runs left resident (fixed by PR #488, ADR-0563
Corrections 2026-11-29; carriers `tests/pool-admission.test.ts`, platform-independent) and an
`ENOBUFS` writing states, then swallowed (fixed by PR #489: stdin writes are bytes, a refused one is
named; `tests/pool-stdin-faults.test.ts`). On linux-x64 neither showed: 0 of 240 before and after
PR #488.

Left: on macOS, `node --expose-gc packages/isolate-host/scripts/measure-template.mjs <artifact>
--concurrent 8 --rounds 20` (and 4): reruns via `poolReruns()`, medians; then the README §Sandbox
template paragraph and the compat row «Concurrent runs over a template» carry the macOS numbers
after both fixes. A rerun count above 0 there is a new finding (a cause neither fix names).

Owner: distribution (isolate host). Trigger: a macOS host with the four-library artifact.

## Challenge

challenge: 2026-11-29 — none yet (rewritten as the remainder of PR #488)
