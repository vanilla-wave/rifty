---
area: distribution
status: draft
title: The isolate guest's bundle has 252 characters above U+00FF, so V8 holds its 7.47 MB source as a two-byte string
created: 2026-11-30
why: Every guest isolate carries ~14.9 MB for the bundle's source text instead of ~7.5 MB; a trivial run needs `memoryLimitMb` 16 where 9 suffices, and the limit's edge moves by whole MiB when a few KB of code land.
sources: [docs/adr/distribution/0557-run-guest-code-in-a-disposable-child-process-holding-a-rifty-v8-isolate-isolated-vm.md, docs/public/compat/isolate-host.md]
code: [packages/isolate-guest/scripts/build-guest.mjs, packages/isolate-host/src/child/main.ts]
---

## Context

Found 2026-11-30 (PR #485, Linux x64, Node v24.16.0, isolated-vm 7.0.2), measured on
`packages/isolate-host/dist/guest.js` (7 470 590 B):
- the source has 252 characters above U+00FF (first: a `→` in a runtime-js comment that esbuild
  keeps in the unminified output), so V8 stores the whole string two bytes per character;
- smallest integer `memoryLimitMb` at which `runCode('console.log(1)')` runs: 16 as built; with those
  252 characters replaced by `?` (memory probe only: some are in string literals): 9;
- the limit is a step: `main`'s bundle padded with a 9 000 B comment still runs at 16, with 20 000 B
  it needs 17 — so a few KB of new guest code moves every run's floor by a MiB (PR #485's first
  fix for this: `host-async-hold.ts`; `pool-admission.test.ts` and `pool-faults.test.ts` rows run
  guests at 16 and went red on it, `termination: 'memory'`).

No behavior gap: Node has no counterpart of the limit. Not checked: macOS, the sandbox (`exec`) floor,
how much of the remaining 9 MiB is the one-byte text plus the runtime's own heap, whether the pool
rows at 16 should be pinned to the guest's floor. Not decided: escaping the wide characters in the
built bundle (esbuild `charset` or a pass over the output) vs none.

Dedup 2026-11-30: no item, ADR row or trap on the bundle's string width (searched «two-byte»,
«one-byte», «charset», «guest.js memory», «memoryLimitMb floor»); neighbour
`distribution/isolate-guest-load-cost-per-call` (time, not memory). Owner: none assigned. Trigger:
the next guest-bundle change that moves the floor, or a request to run guests below 16 MiB.

## Challenge

challenge: 2026-11-30 — not run (factual capture)
