---
area: runtime-js
status: draft
title: Node's lib/zlib.js, whole, with crc32 and the engine entering the browser bundles, runs on the browser hosts once their Transform equals Node's on every zlib path (isolate half delivered)
created: 2026-11-24
why: Node's zlib classes are Transform subclasses — option validation, errored/closed, destroy → _destroy, readableFlowing are Transform state — so lib/zlib.js is faithful in rifty only on a Node-equal Transform
epic: node-zlib-on-every-host
sources: [docs/adr/runtime-js/0573-compute-node-zlib-with-a-wasm-build-of-node-s-own-deps-zlib-on-every-host.md, docs/backlog/runtime-js/reference/zlib-engine-probe/README.md, docs/backlog/runtime-js/stream-destroy-construct-hooks.md, docs/backlog/runtime-js/zlib-crc32.md, docs/backlog/runtime-js/zlib-trailing-bytes-after-stream-end.md, docs/backlog/runtime-js/zlib-class-call-shape.md, docs/backlog/runtime-js/zlib-web-compression-subset.md]
code: [packages/runtime-js/src/builtins/zlib.ts, packages/io/src/streams/transform.ts]
---

## Context

**Isolate half delivered 2026-12-06** (PR t3/zlib-isolate, with unit 2): Node's `lib/zlib.js` whole in the
stream core's generated set (ADR-0575), the engine bound by the isolate guest only (`check:arch`
`zlib-engine-reaches-the-isolate-guest-only`; browser bundles byte-identical). Entry measured in the
isolate: `zlib-diff` state 0/45, load 0/1 (`packages/isolate-host/tests/zlib-diff.test.ts`); exit there:
`zlib-programs.test.ts`, carrier 9/10 (`zlib-scenario.test.ts`). Done there: Acceptance 1–2 (isolate),
4 (isolate), 6's licence mark and compat ⚠️ memory-model row (`isolate-host.md`), 7. What remains below
is the browser half: the engine entering the Workbench/SDK bundles and leaving `CompressionStream`.

Unit 3 of the goal, after the streams goal's core (thread `t3/node-streams-goal`; the parts it needs
are in the map) and merged right after unit 2. Node v24.16.0's `lib/zlib.js` whole — the 7 classes as
callable legacy constructors over `ZlibBase`/`Zlib`, the 7 one-shots with callbacks and
`util.promisify`, the 7 `*Sync`, `create*`, `crc32` (its `binding.crc32` the engine's), `info`,
`params`/`reset`/`flush`/`close`, `_processChunk` and the internals pngjs reads — over unit 2's handle,
on every host. Here the engine enters the bundles for the first time. Today's browser
`Gzip`/`CompressionStream` path leaves `node:zlib` in the same step (ADR-0159/0178 superseded; no state
with two engines), and with it the isolate guest's `NO_ENGINE` reason. The `FinalizationRegistry` of
ADR-0573 §6 frees a dropped object's handle as Node's `MakeWeak` does. Absorbs `runtime-js/zlib-crc32`,
`runtime-js/zlib-trailing-bytes-after-stream-end`, `runtime-js/zlib-class-call-shape` and the rest of
`runtime-js/zlib-web-compression-subset`.

Entry criterion — the state group of `zlib-diff.mjs` (Node's `lib/zlib.js` verbatim from the pinned
tarball, identical to the binary's builtin source, over the probe handle; `stream.Transform` and the
stream helpers = Node's vs rifty's; everything else Node's) shows 0 differences between `port/N` and
`port/R`, or only rows already declared in compat `streams.md` with their number. The scenarios are
the paths I1–I4 promise, including guards that are equal today; the load group belongs to unit 4 (on the streams goal's route B it is 0/1, so unit 4 may become a guard).
Today on main (`results/zlib-diff.txt`): `port/N` = real Node in the state group 45/45 and the load group 1/1 (stable field: the `'drain'` count); state group `port/R` ≠ `port/N`
in 26/45 scenarios, 154 fields; load group 1/1 (one `'drain'` more):

| rifty `Transform` gap | scenarios hit | Node | rifty |
|---|---|---|---|
| `Symbol.asyncDispose` | surface | `function` | `undefined` |
| constructor option validation | `highWaterMark: -1`, `signal: 1` | `ERR_INVALID_ARG_VALUE`, `ERR_INVALID_ARG_TYPE` | compresses |
| `_destroy` never runs, so the handle never closes | sync error, `close()`, `close(cb)` ×3, missing dictionary, `rejectGarbageAfterEnd`, destroy mid-write | `_closed: true`, `_handle: null`; after a sync error `reset()` → `ERR_INTERNAL_ASSERTION`, the next `_processChunk` → `TypeError …writeSync` | handle open; `reset()` passes; the next `_processChunk` throws the previous `Z_DATA_ERROR` again |
| `autoDestroy` after `'end'` | every stream that ends | `destroy()` → `_destroy` → `'close'`, `destroyed: true` | no destroy, no `'close'` |
| `errored`, `closed`, `readableFlowing` | every scenario reading them | the error / `true`·`false` / `null`·`true` | `null` / `undefined` / `undefined` |
| `finished` on a closed stream | `close(cb)` before writing, after a write, «after an error» (the probe's label: the inflate's output is unread and held at its `highWaterMark`, so it has not ended; after a real stored error Node passes that error instead) | `ERR_STREAM_PREMATURE_CLOSE` | `cb()` |
| `write(chunk, '', cb)` (Node's `flush()` marker) | `flush()` default, `Z_SYNC_FLUSH`, `Z_FULL_FLUSH`, `Z_BLOCK`, `Z_PARTIAL_FLUSH`, `params()` | accepted with the default encoding | `ERR_UNKNOWN_ENCODING: ''`; the flush is lost and the output differs |
| `'end'` / `'finish'` order | inflate with a trailing tail | `'end'` before `'finish'` | `'finish'` before `'end'` |

Equal today, kept as guards: `chunkSize`/`windowBits`/`level`/`dictionary` validation, call without
`new`, `Inflate.call(this)` + `_processChunk`, `class extends DeflateRaw`, sync bytes and
`maxOutputLength`, the callback forms, `unzip`, dictionary round trip, `pipe`, async iteration,
`pipeline`, `finished` after end.

Carrier cases expected green after this unit: all ten — 1, 2, 3w, 3r, 4, 5a, 5b, 6, 7a, 7b. A
delegate's run of Node's verbatim `lib/zlib.js` over rifty's `Transform` (round 3 review) gave Node's
output for exceljs (5000 rows), unzipper, pngjs and pdfkit, the libraries' own streams being Node's.

## Acceptance

Draft until its dependency lands; seeds the compile:

1. Entry: `zlib-diff.mjs` state group = 0 differences on `main` (or only declared compat
   `streams.md` rows with their number) → I1, I3, I4
2. Exit: the same scenarios against the product `node:zlib` inside the isolate host and in a Chromium
   Worker of both browser hosts give real Node's results → I1–I4
3. All ten carrier cases green on every host → scenario, I5. Known carrier risk: on the Workbench
   the runner returns a step's output as one base64 line on terminal stdout (≈273 KB for
   `out.png`), unexercised while no step writes
4. `crc32` via Node's `lib/zlib.js` over the engine's `binding.crc32` (closes `runtime-js/zlib-crc32`) → I1
5. The engine compiles on the first call that needs it, never when the builtins load: a per-PR test on
   current Chromium instruments `WebAssembly.Module`, `Instance`, `compile`, `instantiate`,
   `compileStreaming`, `instantiateStreaming` and fails if importing the builtins creates any; a
   separate observation that the first zlib call compiles exactly once and later calls reuse the
   instance; a Chromium 108 floor-lane run recorded once in the PR body (manual: `browser-floor.yml` is
   dispatch-only) → ADR-0573
6. Before wiring, measured: whether `zlib` can leave the client generic eager graph with
   `require('zlib')` still synchronous; either way, a cap that `pnpm test:client-bundles` crosses is
   recomputed by `client-bundle-budget.mjs`'s rule (cleaned size × 1.5), with the new measurement and its
   cause in that file and the growth breakdown in the PR; the cap is not a stop condition; `check:esbuild-legacy-retirement` refuses any
   inline `AGFzbQ` base64 in package outputs but exact pins, so the engine enters with an exact pin of
   its base64 (bytes + sha256 of `zlib-engine/generated/sources.json`) and a line in ADR-0391 → ADR-0573
   The engine's licence record (`third-party-manifest.json`, `zlib-engine/generated`): the `unshipped`
   mark dropped 2026-12-06 (the isolate guest bundle carries the engine); the browser half adds its packages' notices.
   Compat ⚠️ row (`zlib.md`), one class (ADR-0573 §1 memory model): rifty copies the caller's buffers
   — input when a write is called, output when it ends — where Node uses them live: input changed
   during one operation's continuation writes (async `'data'` listener) or before an async write
   completes, `out` moved before completion, `SharedArrayBuffer`/resizable `ArrayBuffer`, `in`/`out`
   overlap and `params()` after `out` moved (via `_handle`); where Node aborts on a transferred buffer
   (`off + len > 0`), rifty reports `Z_STREAM_ERROR`. Listed in ADR-0573 §1, pinned in unit 2 where Node is deterministic.
7. Done 2026-12-06 (every host: the handle's): `runtime-js/tests/zlib-engine/dropped-handles.test.ts`
   — 5 × 300 dropped deflate handles hold 85.5 MB of wasm memory steady; without the registry 85.5 → 427 MB
8. ADR-0159/0178 marked superseded; compat `zlib.md`/`isolate-host.md` rows rewritten → ADR-0573

## Decisions

- 2026-12-06 — author, **temporary, manager-owned exception** (a fork Node's behaviour does not settle;
  reversible default): in the isolate an async write's work runs on the guest's `setImmediate` (one
  check-phase turn after the call) and calls back there; Node runs it on the thread pool and calls back
  from the poll phase when it finishes, a moment that depends on the machine. Every order the tests see
  equals Node's (`zlib-diff` state and load groups, `zlib-programs.test.ts`, the carrier); another
  callback ordered against the completion by timing alone may differ. Revisit with the browser half.

## Challenge

challenge: 2026-11-24 — reuses the goal's FIT challenge (goal.md §Challenge); re-cut after rounds 2 and 3 of the external review of PR #448
