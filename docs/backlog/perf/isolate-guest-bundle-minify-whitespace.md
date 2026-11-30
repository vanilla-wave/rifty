---
area: perf
status: draft
title: Building the isolate guest's bundle with esbuild's `minifyWhitespace` would take it from 7.47 to 5.07 MB
created: 2026-11-30
why: Every guest isolate holds the bundle's text and every worker compiles it; a third of it is whitespace and comments.
sources: [docs/adr/distribution/0558-export-the-isolate-guest-bundle-and-bridge-contract-as-an-unstable-package.md, PR-485, PR-509]
code: [packages/isolate-guest/scripts/build-guest.mjs]
---

## Context

Measured 2026-11-30 at PR #485's `674208646` (linux-x64, Node v24.16.0, isolated-vm 7.0.2, esbuild 0.28.0),
before PR #509 made the bundle ASCII; one option changed over `build-guest.mjs`. Probe scripts not kept.
Corpus = the 78 rows of `packages/isolate-host/tests/corpus.ts` with `rifty-isolate-guest.js:<line>:<col>`
masked. Compile: `compileScript` without / from V8's code cache, medians of 20 / 100, one alternating run at
load 7 on 20 CPUs; run-to-run noise not measured. Floor: smallest integer `memoryLimitMb` at which
`runCode('console.log(1)')` runs, 3/3.

| build | bytes | gzip -9 | floor | cold / warm compile, ms | top-level run, ms | corpus rows that differ |
|---|---|---|---|---|---|---|
| as built | 7 470 590 | 1 592 391 | 16 (9 since PR #509) | 117.6 / 4.35 | 15.1 | - |
| ASCII escape pass (PR #509's kind) | 7 471 346 | 1 592 269 | 9 | 114.3 / 3.52 | 15.5 | 0 |
| `minifyWhitespace` | 5 066 705 | 1 399 797 | 8 (the option's minimum) | 107.7 / 3.10 | 15.5 | 0 |
| `minify` | 4 565 230 | 1 341 732 | 8 | 103.8 / 2.85 | 15.8 | 4 |

Cost of `minifyWhitespace`: guest-visible `String(fn)` of every runtime function shortens
(`fs.readFileSync` 878 → 649 characters) and `rifty-isolate-guest.js` positions collapse
(`138420:16` → `772:6687`), so a runtime frame in `err.stack` or a worker report is harder to read.
`minify` is not a candidate as is: it renames functions and classes guests see (`Dr [NotImplementedError]`).

Not measured: after PR #509; macOS; a sandbox `exec` floor; a run's peak memory; the isolate-host suite or
Node's own rows on the variant; `minify` with `keepNames`; an external source map for reports.

Dedup 2026-11-30: no item, ADR row, trap or declined concept on minifying the guest bundle («minifyWhitespace»,
«minify», «bundle size»); neighbour `distribution/isolate-guest-load-cost-per-call` (load time per call).
Owner: none. Trigger: the memory or start-up work on the guest bundle is picked up.

## Challenge

challenge: 2026-11-30 — not run (factual capture; no direction adopted)
