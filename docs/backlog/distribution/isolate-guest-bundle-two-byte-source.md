---
area: distribution
status: draft
title: 252 characters above U+00FF in the isolate guest's bundle make its source count two bytes per character in every isolate
created: 2026-11-30
why: ~14.9 MB of a run's memory limit is the bundle's source text where ~7.5 MB would do; a trivial run needs `memoryLimitMb` 16 (9 with a one-byte source), and the bundle sits a few KB from 17.
sources: [docs/adr/distribution/0557-run-guest-code-in-a-disposable-child-process-holding-a-rifty-v8-isolate-isolated-vm.md, packages/isolate-host/README.md, PR-485]
code: [packages/isolate-guest/scripts/build-guest.mjs, packages/isolate-host/src/child/main.ts]
---

## Context

Found 2026-11-30 in PR #485 (`674208646`, linux-x64, Node v24.16.0, isolated-vm 7.0.2), `guest.js`
7 470 590 B = 7 470 078 characters:
- 252 characters above U+00FF, all in comments esbuild keeps (0 inside a token by the TypeScript AST);
  esbuild already escapes strings and templates. V8 stores such a string two bytes per character and
  isolated-vm counts it: `externally_allocated` after `compileScript` 14 940 156 as built, 7 470 078 with
  the 252 replaced by `?` (the final-check reader's probe; one wide character put back → 16 again).
- Smallest integer `memoryLimitMb` at which `runCode('console.log(1)')` runs, 3/3: 16 as built, 9 one-byte.
  `packages/isolate-host/README.md` («Below ~16 the rifty runtime itself does not fit … 12 fails, 15 runs»)
  was written for a smaller bundle: 15 fails now, on `main` too.
- The floor is an integer, the cost is linear: 1 MiB per ~524 K characters two-byte, ~1 049 K one-byte.
  Headroom to 17 at `674208646` 5 937 characters, `main` ~9.5 K (the reader's bisection). `main` padded
  with a comment: 9 000 B → 16, 20 000 B → 17.
- Reach: CI run 46304664756 (`127619673`, +9.4 KB of guest code) went red in 5 rows that run guests at 16
  (`pool-admission` 4, `pool-faults` 1); three show a `memory` end, one a 60 s time-out, one a missing
  RSS sample. PR #485 then cut its own code to +3.6 KB (`host-async-hold.ts`); that is margin, not a fix.

## Remedy candidates (measured, none chosen)

Same inputs and options as `build-guest.mjs`, one change each. `warm` = `compileScript` from V8's code
cache, `cold` without; medians of 100 / 20, alternating, load 7 on 20 CPUs: single-run noise not measured.
Corpus = the 78 rows of `packages/isolate-host/tests/corpus.ts`, outcome equal to as-built with
`rifty-isolate-guest.js:<line>:<col>` masked (as-built against itself: 0 differ).

| build | bytes | gzip -9 | floor | cold / warm compile, ms | top-level run, ms | corpus rows that differ |
|---|---|---|---|---|---|---|
| as built | 7 470 590 | 1 592 391 | 16 | 117.6 / 4.35 | 15.1 | – |
| `charset: 'ascii'` (esbuild's default) | 7 470 590 | 1 592 391 | 16 | – | – | – |
| `charset: 'utf8'` | 7 467 037 | 1 592 928 | 16 (1 396 wide) | – | – | – |
| escape pass over the output (`\uXXXX`) | 7 471 346 | 1 592 269 | 9 | 114.3 / 3.52 | 15.5 | 0 |
| `minifyWhitespace` (drops comments) | 5 066 705 | 1 399 797 | ≤ 8 (the option's minimum) | 107.7 / 3.10 | 15.5 | 0 |
| `minify` | 4 565 230 | 1 341 732 | ≤ 8 | 103.8 / 2.85 | 15.8 | 4 |

What each must not change:
- esbuild's `charset` is not a remedy: it does not touch comments.
- Escape pass: today only comments hold wide characters, so no code changes. A blind pass would be wrong
  for a wide character in `String.raw` / a tagged template's raw text; it needs a guard (fail the build on
  a wide character inside a token), not only a replace.
- `minifyWhitespace`: guest-visible `String(fn)` of every runtime function shortens (`fs.readFileSync` 878 →
  649 characters; Node's own text differs from both) and `rifty-isolate-guest.js` positions move
  (`138420:16` → `772:6687`), so a worker stack is harder to read. Names unchanged.
- `minify`: renames functions and classes guests see (`setTimeout2` → `QG`, a `NotImplementedError` prints
  `Dr [NotImplementedError]`): not acceptable without `keepNames` (not measured).

Not checked: macOS, the sandbox (`exec`) floor, the whole isolate-host suite on any variant, a guard that
keeps the source one-byte, whether the pool rows should run guests above the floor.

Dedup 2026-11-30: no item, ADR row or trap on the bundle's string width («two-byte», «one-byte»,
«charset», «Below ~16», «memoryLimitMb»); neighbours `distribution/isolate-guest-load-cost-per-call`
(time), `distribution/isolate-host-code-longer-than-memory-limit-eighth-evalerror` (the guest's own code).
Owner: none assigned; trigger: the manager routes it after the open PRs, or the next guest-bundle change.

## Challenge

challenge: 2026-11-30 — not run (factual capture; candidates measured, no direction adopted)
