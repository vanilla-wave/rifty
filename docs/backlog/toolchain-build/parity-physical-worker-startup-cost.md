---
area: toolchain-build
status: draft
title: A physical parity child pays 0.7–1.7 s of harness Worker startup, most of its run in the two cases measured
created: 2026-11-29
why: The two physical-worker cases measured (`process/exit-lifecycle-child`, `worker_threads/exec-argv-startup`) spend most of their run loading the harness kernel worker through `--import tsx` — wall time of every lane run that includes them.
sources: [https://github.com/vanilla-wave/rifty/pull/502]
code: [tools/node-parity-runner/src/run-in-rifty.ts, tools/node-parity-runner/src/worker-env-kernel-worker.ts]
---

## Context

`NativeKernelWorkerAdapter` starts every physical child as
`new Worker(worker-env-kernel-worker.ts, { execArgv: ['--import', 'tsx'] })`, which resolves and
loads the kernel + runtime-js TS graph per child. Measured 2026-11-29 (WSL2, 20 CPUs, Node
v24.16.0, main `e4e5feaa9`, tagged timestamps at construct / online / module evaluated / init /
terminate):

| case | load | online → module evaluated (per child) | init → terminate (product child work) | Node per child |
|---|---|---|---|---|
| `process/exit-lifecycle-child` (12 forks) | 8–12 | 730–930 ms | 35–55 ms | ~25 ms (12 in 330 ms)¹ |
| `worker_threads/exec-argv-startup` (9 Workers) | ~9 | 1 017–1 658 ms | 313–1 339 ms | ~40 ms (9 in 370 ms)¹ |

¹ `runInNode` on the case with each guest `console.log` prefixed by `Date.now()` minus a start
stamp (throwaway probe, removed). `node-cli-eval` not measured.

Bare startup of the same module, 5 sequential Workers, load ~14.6: `--import tsx` 955–1 378 ms;
one esbuild bundle (`--bundle --platform=node --format=esm`, 7.7 MB) 240–790 ms (unverified
whether the bundle keeps `import.meta.url`-relative assets, e.g. QuickJS wasm, working).

Owner: toolchain-build (parity runner). Trigger: lane-speed work on `test:parity`. Since the
drain-cap fix (`case-bounds.ts`) this time no longer reaches the drain cap; the case
deadline is a 30 s wall-clock inactivity deadline, restarted by declared child constructions/exits.

2026-12-08 (#665, PR `t3/parity-runner-host-abort`): the kernel Worker now runs as one bundle
without tsx (`kernel-worker-bundle.ts`; the `--import tsx` launch above is gone), QuickJS/sql.js
wasm located from their own files: boot to its listener ≈1 050 → 170 ms locally (WSL2, load
1–3); the 20 `worker_threads` cases 54 → 30 s locally. With `ignoreAnnotations` (review r1: every
module Node evaluates, 302 → 479) ≈250 ms (load ≈5). Left: ≈250 ms vs Node's ~25–40 ms per
child. The parity lane's CI wall before/after is in that PR.
