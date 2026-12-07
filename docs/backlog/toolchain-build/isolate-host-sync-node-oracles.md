---
area: toolchain-build
status: draft
title: Isolate-host tests whose Node oracle still runs sync, outside its row's bound
created: 2026-12-07
why: a sync oracle (`spawnSync`) runs before Vitest arms the row's timeout, so a hung or slow oracle is under no bound; PR t3/isolate-host-url-legacy-bound made the rest async and left these
sources: [PR t3/isolate-host-url-legacy-bound, docs/backlog/toolchain-build/tests-within-2x-of-timeout.md, vitest.workspace.ts]
code: [packages/isolate-host/tests/closure-files.ts, packages/isolate-host/tests/node-events-suite.ts, packages/isolate-host/tests/streams-scenario.ts, packages/isolate-host/tests/exit-differential-cells.ts, packages/isolate-host/tests/stream-core.test.ts, packages/isolate-host/tests/stream-objects.test.ts, packages/isolate-host/tests/stream-lifecycle.test.ts, packages/isolate-host/tests/support.ts]
---

## Context

Vitest arms a row's timeout once the row's synchronous prefix returns: a `spawnSync` Node oracle
before the row's first `await` runs outside the bound (the row's duration counts it, the bound
cannot fire over it). The PR converted every other isolate-host/isolate-guest oracle to async
(`tests/support.ts` `childRun`). Left, by group — margin = row bound / row max on EPYC 7763
(10 isolate-host `merge_group` jobs on 7763, 2026-12-06/07, main before the PR, so the time
includes the sync prefix; Vitest prints rows over 300 ms only):

| Group | Why still sync | Worst row (7763 max / bound) | Margin |
|---|---|---|---|
| `closure-files.ts:107` `inNode` (via `package-closure.ts`: library-*, zlib-*, require-esm, text-decoder, buffer-legacy, web-api-scenario, url-legacy parseurl row; zlib-scenario's `beforeAll`) | loaded by Playwright specs (via `streams-scenario.ts`), which must not import `support.ts` (vitest); a local async `spawn` without vitest is possible | zlib-programs `large.js = Node` 20.5 s / 180 s | 8.8× |
| `node-events-suite.ts:137` `inNodeSuite` (`:218` has Playwright callers only) | same file loaded by Playwright specs | `test-event-capture-rejections.js` 0.59 s / 180 s | 305× |
| `streams-scenario.ts:272` `inNode` | loaded by Playwright specs; also `tests/integration/node-streams-differential.test.ts`, `tools/node-parity-runner/cases/stream/consumer-guards.test.ts` | consumers `g-process-stdio` 12.2 s / 240 s | 19.6× |
| `exit-differential-cells.ts:745` `runNode` (own spawnSync timeout 10 s) | also a plain Node probe (`docs/backlog/distribution/reference/isolate-host-exit-differential-probe.mjs`) and `tools/node-parity-runner/cases/stream/hand-written-core.test.ts` | `poison:*/arrayIterator` 5.0 s / 60 s | 11.9× |
| Collection-time lists: `stream-core.test.ts:219` `listed` (`:227`, `:369`), `:509` stdio receivers; `stream-objects.test.ts:113`; `stream-lifecycle.test.ts:43` | build the row list | — | no bound applies at collection |

No row is within 2× today. Fully sync rows (no `await` at all), where no bound can fire whatever
it is: `library-exceljs.test.ts:79`, `:94`; zlib-scenario's `beforeAll(runOracle)`.

A hang at collection is bounded by nothing in Vitest (no per-file timeout); `ci.yml`'s jobs set no
`timeout-minutes` (GitHub's default 6 h).

Related: `tests-within-2x-of-timeout.md` (near-timeout class; its «timer cannot fire» rows).

## Question

Should these oracles run async too (a vitest-free async spawn shared by the Playwright-loaded
files; the collection-time lists bounded by a child `timeout`), or is the measured margin enough
for a group whose oracle is not the row's subject?

Dedup: no match in `docs/backlog`, `traps.md`, ADR §Declined concepts (grep `spawnSync`,
`synchronous prefix`, `cannot fire`, 2026-12-07).
