---
area: distribution
status: draft
title: An empty `exec` of a sandbox without a template ended `timeout` at 30 s once, not reproduced
created: 2026-12-01
why: One run of `template-generated.test.ts` on PR #517's `2215a34c1` (linux-x64, 2026-12-01) had the plain sandbox's empty run end `termination: 'timeout'` with no output at its 30 s deadline while the template sandbox's beside it exited 0; a call that hangs once is a call a consumer can lose.
sources: [docs/adr/distribution/0563-run-runcode-in-a-pool-of-long-lived-worker-processes-each-hosting-many-isolates.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/src/pool.ts, packages/isolate-guest/src/guest/entry.ts]
---

## Context

Seed 149 of 150, the last op (an empty file, `memoryLimitMb` 64, `timeoutMs` 30 000) of two sandboxes run at once on a pool that had run ~1 500 execs, killed
ones among them; `over` `{"stdout":"","stderr":"","exitCode":0}`, `plain` `{"stdout":"","stderr":"","exitCode":null,"termination":"timeout"}`. The file took 131 s
against 103 without it: the call did wait 30 s. Seed 149 itself holds no killed run. The other suites of that hold were green; machine load not recorded at that moment.

Not reproduced (2026-12-01, under the machine lock, no hang in any): seeds 144–149 × 20; the 150 seeds × 6; a stress of empty and 55 KB runs with killed ones beside them (both kinds of sandbox at once, 1, 3 and
4 lanes) 56 784 execs on `2215a34c1` and 55 496 on `main` 851b2c8b8; `runCode` killed on a cold worker at 20–270 ms beside another call, 120 on each build. So neither whether the layer takes part nor what hangs is known; the
hung call had no template.

## Question

What held that call. Owner: distribution (isolate host). Trigger: a second one, with the worker's threads (`/proc/<pid>/task/*/stat`, `wchan`) read before the deadline.

## Challenge

challenge: 2026-12-01 — none yet (factual capture; no final check run)
