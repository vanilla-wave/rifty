---
area: toolchain-build
status: draft
title: tsx-loaded Node threads left exposed to the Node 24.14–24.18 abort on terminate mid-CommonJS-parse
created: 2026-10-05
why: Node 24.14.0–24.18.x aborts the whole process (exit 134) when a thread is ended while its ESM loader parses CommonJS; the parity kernel Worker no longer does that parse (#665), the threads below still do at every boot until the claimed Node is ≥ 24.19.0
sources: [https://github.com/nodejs/node/issues/63323, docs/backlog/toolchain-build/reference/node-cjs-lexer-terminate-repro.md, https://github.com/rifty-labs/rifty/issues/665, docs/backlog/distribution/reference/pr357-npm-repair-evidence.md, docs/backlog/toolchain-build/claimed-node-version-move.md]
code: [tools/node-parity-runner/src/kernel-worker-bundle.ts, tools/node-parity-runner/src/run-in-rifty.ts, tests/conformance/kernel/fs-range-read-ring.fault.test.ts, tests/conformance/kernel/sync-rpc.test.ts, packages/runtime-js/src/builtins/fs-io-turn.fault.test.ts]
---

## Context

Cause (the 2026-10-05 question, answered in #665): `FATAL ERROR: v8::ToLocalChecked Empty
MaybeLocal` in `node::cjs_lexer::Parse` (stack `cjsPreparseModuleExports`) is Node's own abort
when `Worker.terminate()` — direct, or cascading from the parent Worker's end — lands while the
thread's ESM loader parses CommonJS imported from ESM. nodejs/node#63323, fixed by #63885 in
v24.19.0. Plain-Node repro (an ESM entry importing 400 generated CommonJS modules, terminated
28–80 ms after construction; `reference/node-cjs-lexer-terminate-repro.md`): 24.16.0 direct 28/80,
cascade 32/60; 24.18.0 direct 25/80; 24.19.0 direct 0/80 (and 1000 terminates in one process),
cascade 0/60. Under `--import tsx` the parse runs at every boot (tsx's preload imports
`esbuild/lib/main.js`, CommonJS). CI: 1 abort in the last 60 parity jobs; locally 3 of 3 aborts
were the case Worker ending 20–21 ms after constructing kernel Workers still in boot (a guest
exiting beside unref'd Workers).

Closed for the parity kernel Worker (#665): it runs as one esbuild bundle without tsx, whose
first statement refuses a CommonJS import from ESM (`kernel-worker-bundle.ts`, rows in
`kernel-worker-bundle.test.ts`).

Still exposed — tsx threads, who ends each and when:

| thread | ended by | can it end inside a CommonJS-from-ESM parse? |
|---|---|---|
| parity case Worker (`run-in-rifty-worker.ts`, tsx) | `run-in-rifty.ts` `terminateThen`: after its result, or the 30 s case deadline (re-armed by progress) | its CommonJS-from-ESM parses: tsx's preload (esbuild) at boot, and `installSqliteMode`'s lazy `import('@riftydev/net/sqlite/engine')` (→ `sql.js`, CommonJS) per sqlite case. Every `import()` in its graph is awaited before the result is posted, so only the deadline can land inside one: the case is red already; the abort would turn one red case into a dead runner |
| `fs-range-read-ring.fault.test.ts` Workers (tsx) | `afterEach`, and after their message exchange | only when the row already failed before boot ended |
| `sync-rpc.test.ts` Workers (tsx, via `real-worker-lifecycle.ts`) | teardown after the row's body | only when the body threw before boot ended |
| `packages/runtime-js/src/builtins/fs-io-turn.fault.test.ts` Workers (tsx), `expectWedged`'s probe too | the row after their first message, `afterEach` | only when the row already failed (no message within its wait) |
| `kernel-worker-bundle.test.ts` row 1: the source entry under `--import tsx`, the bundle under a quoted `NODE_OPTIONS='"--import=tsx"'` | `terminate()` after the entry's refusal, thrown once its static graph (and the preload) loaded | only when the row already failed |

Not exposed: every other `--import tsx` launch in the repo (a child process, not a thread),
`sab-ring` fixtures (ESM importing builtins only), `real-worker-lifecycle` rows
(eval, or `--require` a CommonJS hold: no ESM→CJS parse), `node-host-rejection-events.test.ts`
(eval CommonJS), `worker_threads.test.ts` (rifty's own Worker), isolate-host (child processes),
Vitest (fork pool).

Declared limits of the kernel bundle (careless threat model; intent is not defended):
- the kernel Worker gets the host env minus `NODE_OPTIONS`: per-thread `NODE_OPTIONS` flags (e.g.
  `--enable-source-maps`) no longer reach kernel threads;
- the location check misses an aliased read (`const m = import.meta; m.url`) and reads no file on
  `LOCATION_BOUND`/`LOCATION_INERT` (e.g. `engine.ts`'s non-Node `import.meta.resolve`);
- the bundle's temp dir is removed on `exit`, not on a signal kill.

Kill condition: claimed Node ≥ 24.19.0 (`toolchain-build/claimed-node-version-move`); the bundle
stays (startup 1 050 → ≈250 ms per kernel Worker, `parity-physical-worker-startup-cost`).
Owner: parity harness / kernel conformance. Trigger: an exit-134 abort with this signature in a
lane other than parity, or the claimed-Node move.

## Challenge

challenge: 2026-12-08 — finding capture; no premise critic (README §Challenge)
