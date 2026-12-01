---
area: perf
status: draft
title: A third of the isolate guest's 7.47 MB bundle is whitespace, comments and syntax esbuild can shorten
created: 2026-11-30
why: Every guest isolate holds the bundle's text and every worker compiles it; a third of the bytes goes with `minifyWhitespace` (measured), which changes what guests see of rifty's functions and frames.
sources: [docs/adr/distribution/0558-export-the-isolate-guest-bundle-and-bridge-contract-as-an-unstable-package.md, docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, PR-485, PR-509]
code: [packages/isolate-guest/scripts/build-guest.mjs]
---

## Context

Measured 2026-11-30 at PR #485's `674208646` (linux-x64, Node v24.16.0, isolated-vm 7.0.2, esbuild 0.28.0),
before PR #509 made the bundle ASCII; one option changed over `build-guest.mjs`. Probe scripts not kept.
Corpus = the 78 rows of `packages/isolate-host/tests/corpus.ts` with `rifty-isolate-guest.js:<line>:<col>`
masked; which 4 rows differ under `minify` was not recorded. Compile: `compileScript` without / from V8's code cache, medians of 20 / 100, one alternating run at
load 7 on 20 CPUs; run-to-run noise not measured. Floor: smallest integer `memoryLimitMb` at which
`runCode('console.log(1)')` runs, 3/3 — too few runs for a rare refusal (`exec` at 11 MiB was refused ~1 % of the
time, PR #485). No probe command was kept; the top-level run's sample count was not recorded.

| build | bytes | gzip -9 | floor | cold / warm compile, ms | top-level run, ms | corpus rows that differ |
|---|---|---|---|---|---|---|
| as built | 7 470 590 | 1 592 391 | 16 (9 since PR #509) | 117.6 / 4.35 | 15.1 | - |
| non-ASCII characters escaped (not PR #509's transform, which writes one `?` per comment character) | 7 471 346 | 1 592 269 | 9 | 114.3 / 3.52 | 15.5 | 0 |
| `minifyWhitespace` | 5 066 705 | 1 399 797 | 8 (the option's minimum) | 107.7 / 3.10 | 15.5 | 0 |
| `minify` | 4 565 230 | 1 341 732 | 8 | 103.8 / 2.85 | 15.8 | 4 |

Cost of `minifyWhitespace`: guest-visible `String(fn)` of most runtime functions shortens (measured:
`fs.readFileSync` 878 → 649 characters; the generated Blob, encoding and event-target sources are whitespace-minified
already, `host-async-hold.ts` masks its wrappers' `toString`) and `rifty-isolate-guest.js` positions collapse
(one frame `138420:16` → `772:6687`, function not recorded), so a runtime frame in `err.stack` or a worker report is harder to read.
`minify` is not a candidate as is: it renames functions and classes guests see (`Dr [NotImplementedError]`).

Since PR #486 round 8 the build empties esbuild's `// <module path>` lines (16 KB): the text has over 15 KB before the 9 MiB floor, the names 3–4.

Floor and names (2026-11-30, PR #486 on `main` `1368f9c92`): the floor is a step, not the text alone. V8 keeps the bundle's
top-level names captured by a closure in one hash table; past a power of two its compile costs +67 KB (`used_heap_size`
1 963 → 2 030 KB on `main` with 65–68 more such names; 20 000 bytes of text change nothing, 40 000 do), and `runCode` then
needs 10 MiB. PR #486 added 78 and crossed it; 17 of them became reads of io's `primordials` object, and the merged bundle
is 5–10 names below it. The next PR that adds a dozen top-level names to `guest.js` meets the same row (`limits.test.ts`, 9).

The template layer (2026-12-01, PR #517 at `dab5881b3`, `guest.js` 7 597 536 B): `runCode` fails at 9 and passes at 10 (100 runs each), `exec` fails at 11, passes at 12; on
`main` 851b2c8b8 9 and 11 passed. With 16 KiB of comment that `main` fails at 9 (0 of 20; 8 KiB: 20 of 20; 10 not run), with 22 KiB `exec` still passes at 11 (20 of 20): text suffices for
`runCode`'s step; whether the names' step was crossed too, and what moved `exec`, is not separated. The review's own measurement: that head built with `minifyWhitespace` is 5.17 MB (7.60) and passes `runCode` 9 and `exec` 10 and 11, 20 of 20 each;
`Function.prototype.toString`, stacks and frames not checked; its script and raw runs are not in the repo.

Not measured: after PR #509 (but the paragraph above); macOS; a run's peak memory; the isolate-host suite or
Node's own rows on the variant; `minify` with `keepNames`; an external source map for reports.

Already considered: PR #509's body weighed `minifyWhitespace` and did not take it (it changes `Function#toString` and
every stack line and column). ADR-0575 measured a minified `guest.js` and keeps identifiers when minifying.

Dedup 2026-11-30, corrected by a fresh reader the same day: no item, trap or declined concept on minifying the guest
bundle; ADR-0575 as above; neighbours `distribution/isolate-guest-load-cost-per-call` (load time per call) and
`runtime-js/isolate-error-stack-runtime-frames` (runtime frames a guest sees).
Owner: none. Trigger: the memory or start-up work on the guest bundle is picked up.

## Challenge

challenge: 2026-11-30 — not run (factual capture; no direction adopted)

Cause of the step, 2026-12-01 (unit 8c-i, PR #516; `runtime-js/reference/stream-core-isolate/floor.mjs`, linux-x64, 4 runs a
row at `memoryLimitMb: 9`): the limit is charged for the bundle's text as an external string (`externally_allocated_size` =
the file's bytes). Main `0c56bb4d6` (7 575 592 B, 2 937 captured names) runs with a comment of 8 192 B added and not with
12 288 B; with the stream core (7 745 447 B, 2 884 names, `used_heap_size` 2 025 624 → 2 007 760) it does not run; the whole
bundle whitespace-minified (5 267 418 B) runs at 8, and padded back to 7 575 592 B at 9. So the names' table, above, is not
what moved here. Unit 8c-i moves the floor to 10; whole-bundle whitespace minification would return it to 8.
That build minified the inserted core's text too (about 100 KB of it). Such a minification must run before the insertion of the
core's text (`withStreamCore`) or skip that text, or the row of 229 functions' `String(fn)` (`isolate-host/tests/stream-core.test.ts`,
`functions`) goes red. Confirmed ×100 by the isolate track, 2026-12-01: 7.60 → 5.17 MB brings `runCode` under 9 MiB.
