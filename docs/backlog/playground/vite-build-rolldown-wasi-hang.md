---
area: playground
status: draft
title: "`vite build` (Vite 8 + rolldown WASI) in a Workbench page sometimes never finishes"
created: 2026-12-06
why: 5 CI jobs (2026-11-26..12-01, main once) hung `vite build` to the 300 s test budget where it passes in 27.6–42.1 s; a rerun went green 3 of 3 — a product hang the user can hit, with no owner
user_story: As a developer building a Vite 8 project in the Workbench, I want `vite build` to finish or fail, but today it sometimes never returns
epic: ci-throughput-5x
sources: [CI jobs 139675035408 141246603543 141268850813 141613618291 142446833975, docs/backlog/kernel/coi-page-wasm-out-of-memory-after-many-children.md]
code: [tests/browser-unit/vite-build-failure-containment.fault.spec.ts]
---

## Context

`tests/browser-unit/vite-build-failure-containment.fault.spec.ts:77` — `Test timeout of
300000ms exceeded` inside `execLineOutcome(page, 'vite build')`: 2 jobs at `:138` (plain
build), 3 at `:156` (build with a late throw in worker teardown). The 33 green runs of
the window took 27.6–42.1 s: a hang, not slowness. Live `npm install` of Vite 8 with
the `@napi-rs/wasm-runtime@1.1.6` override, then rolldown on WASI.

| job | date | branch | SHA |
|---|---|---|---|
| 139675035408 | 11-26 | fs-callbacks-io-turn | 91475c9 |
| 141246603543 | 11-29 | isolate-pool-stdin-write-error | 8175fc6 |
| 141268850813 | 11-29 | isolate-exit-listener-rejection | ecb0815 |
| 141613618291 | 11-30 | main | f0d2b8e |
| 142446833975 | 12-01 | stream-core-node-sources-unwired | 8846056 |

All 5 on AWS-hosted runners (13 of 33 green runs were AWS; P ≈ 0.009 by chance) —
a signal, small sample. Cost: +4.5 min on the critical path and a full rerun each.
Source: CI analysis 2026-12-05 (browser red classification, cluster C4).

Unknown: where the build stops — rolldown WASI threads, the `@napi-rs/wasm-runtime` worker
pool, the owner worker, or the command's exit? A RED needs the hang reproduced at
will (an adverse order forced at the owner's boundary), not by looping
(`docs/process/traps.md` timer-judges-unread-io: reproduce by order, never by load).
