---
area: distribution
status: draft
title: Isolate host — whether a program near or over its memoryLimitMb completes or ends `memory` depends on GC timing
created: 2026-12-09
why: A service owner sizes `memoryLimitMb` to bound a tenant; the same program at the same limit sometimes completes and sometimes ends `memory`, and some complete well over the limit.
user_story: As a service setting `memoryLimitMb` per run, I want a program over its limit to end `memory` every time and one under it to complete every time, but today the outcome near the limit is a coin.
sources: [packages/isolate-host/README.md, docs/adr/distribution/0557-run-guest-code-in-a-disposable-child-process-holding-a-rifty-v8-isolate-isolated-vm.md, docs/backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc.md]
code: [packages/isolate-host/src/child/main.ts]
---

## Context

Found in the cross-review of PR #744 (2026-12-09), on `main` `0295d0daa`, unchanged tree; linux-x64 WSL, Node v24.16.0,
isolated-vm 7.0.2. Probe: `runCode` of `const k = []; for (…n) k.push(new Array(len).fill(i)); console.log(k.length)`, 4 at
once, 40 calls a cell, machine lock, load 5–11.

- Limit 64, 64 KiB arrays: 75–90 MiB of live data completed 32–38 of 40 (over the limit), 60 MiB 37–40 of 40, 48 MiB 40.
- Same shape, bisection (2 runs each): about 135–145 MiB kept at 92–96, about 80 at 112, about 93 at 128.
- 1 MiB arrays: about 250 MiB at 256, 119–121 at 128; small arrays (128 B): about 82 at 128, 187 at 256 (bisection).

Mechanism (isolated-vm `src/isolate/environment.cc`, read, not traced): the threshold is `memory_limit + misc_memory_size`,
misc being `heap_size_limit − memoryLimit` at creation (the young generation's share); a full-GC epilogue
(`MarkSweepCompactEpilogue`) over it re-enters itself as forced and terminates. `NearHeapLimitCallback` raises V8's limit by
1 GB, so after V8's own limit only V8's GC heuristics decide when the next full GC runs: the run ends by whichever comes first —
the program's end or that GC. (`HeapCheck` checks against `memory_limit` alone, only around isolated-vm API calls.) PR #744's
young generation from a limit of 128 carves V8's old-generation limit below the threshold, which moves the outcome by shape, both ways (README §API
`memoryLimitMb`: at 128, 200 MiB live in 64 KiB arrays completed 15 of 40, `main` 0; 3 900 strings of 32 KiB 0 of 40, `main` 39).
The bisections above are not monotonic in the limit (92–96 keep more than 112 and 128 for 64 KiB arrays; reproduced in two runs
each): another sign the outcome is timing, not a size rule.

README §API states the limit as approximate in both directions with these figures (PR #744); the worker's RSS ceiling
(B + 3 × the limits) still bounds the process (four 200 MiB programs at 128: worker peak 1 010 of 1 792 MiB, no worker lost).
User: nothing to isolated-vm (2026-12-07) — rifty side only.

## Question

- Is an exact admission needed by a user scenario (a service billing or isolating by `memoryLimitMb`), or is «approximate,
  bounded by the RSS ceiling» the contract? If exact: what on rifty's side can decide it (a heap check rifty runs itself, a
  smaller V8 limit) without a native module (the 2026-11-19 decision, `isolate-host-unhandled-rejection-lost-to-gc` §Mechanism
  sweep) — not yet probed.
