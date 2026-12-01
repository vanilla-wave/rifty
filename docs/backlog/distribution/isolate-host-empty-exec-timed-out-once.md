---
area: distribution
status: draft
title: An empty `exec` of a sandbox without a template ended `timeout` at 30 s once, not reproduced
created: 2026-12-01
why: One run of `template-generated.test.ts` on PR #517's `2215a34c1` (linux-x64, 2026-12-01) had the plain sandbox's empty run end `termination: 'timeout'` with no output at its 30 s deadline while the template sandbox's beside it exited 0; a call that hangs once is a call a consumer can lose.
sources: [docs/backlog/distribution/isolate-host-starved-deadline-outcome.md, docs/adr/distribution/0563-run-runcode-in-a-pool-of-long-lived-worker-processes-each-hosting-many-isolates.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/src/pool.ts, packages/isolate-guest/src/guest/entry.ts]
---

## Context

Seed 149 of 150, the last op (an empty file, `memoryLimitMb` 64, `timeoutMs` 30 000) of two sandboxes run at once on a pool that had run ~1 500 execs, killed
ones among them; `over` `{"stdout":"","stderr":"","exitCode":0}`, `plain` `{"stdout":"","stderr":"","exitCode":null,"termination":"timeout"}`. The file took 131 s
against 103 without it: the call did wait 30 s. Seed 149 itself holds no killed run. The other suites of that hold were green; machine load not recorded at that moment.

Not reproduced (2026-12-01, under the machine lock, no hang in any): seeds 144–149 × 20; the 150 seeds × 6; a stress of empty and 55 KB runs with killed ones beside them (both kinds of sandbox at once, 1, 3 and
4 lanes) 56 784 execs on `2215a34c1` and 55 496 on `main` 851b2c8b8; `runCode` killed on a cold worker at 20–270 ms beside another call, 120 on each build. So neither whether the layer takes part nor what hangs is known; the
hung call had no template.

What the review of PR #517 established (its own figures, 2026-12-01; no raw here):

- A synchronous `dispose` stalling the worker (PR #517 disposes an unwound isolate in `report()`, `main` before it did in `setImmediate`): **not confirmed** — ≈ 55 900 probed runs on the PR's head, 0 hung,
  `dispose` ≤ 23 ms, loop stall ≤ 51 ms; `main` alike. A rare isolated-vm deadlock (rarer than 1 in ~50 000) is not excluded: `~IsolateEnvironment` holds isolated-vm's global
  `isolate_allocator_mutex` during `isolate->Dispose()` and `new Isolate` waits for it (read; measured ≤ 32 ms).
- A candidate with this exact signature exists on both builds: the **consumer** process not scheduled for the length of the deadline after the first result — libuv runs the expired deadline timer before
  it reads the frames (`timeoutMs` 2 000, two empty execs, a 2.3 s synchronous stall after the first result: `main` 1 of 8, PR #517 2 of 8). That is the declared
  `distribution/isolate-host-starved-deadline-outcome`.
- The machine was under heavy memory pressure that day (`/proc/pressure/memory` full ≈ 2 635 s since boot, ~97 GiB swapped out). Which of these it was is not proven.

2026-12-01 (PR #516, on a tree without PR #517, linux-x64): two adjacent rows of `stream-core.test.ts` («hangs of the tick order») ended at vitest's 60 s test limit in one
run of five test files, outside the machine lock (what else ran was not recorded); whether the isolate call or the live Node child (`spawnSync`, its limit 60 s too) held them was not
recorded. The same programs alone: 600 isolate `exec`s (3 and 8 concurrent) and 1500 Node runs (4 and 16 concurrent), none slow; ten more runs of the same five files, none.

## Question

What held that call. A design question for whoever owns this next, not a decision: for an unwound run the worker now disposes first and reports after, so a call whose `dispose` hung would lose its own reply (its frame is
written after), where before the reply had been sent and the next calls of that worker would suffer; «reply, then dispose, then the sample» would keep both — the reply sent, the judgement after the dispose — at the cost of a
retire-vs-new-call ordering. Owner: distribution (isolate host). Trigger: a second one, with the worker's threads (`/proc/<pid>/task/*/stat`, `wchan`) read before the deadline, and the consumer's (event-loop delay, `schedstat`, `/proc/pressure/memory`).

## Challenge

challenge: 2026-12-01 — none yet (factual capture; the review's findings added the same day, checked by a fresh reader, its corrections folded)
