---
area: runtime-js
status: draft
title: `process.stdout|stderr` lack Node's Writable end surface (`end`, `writableEnded`, `destroy`)
created: 2026-09-23
why: rifty's process streams are an EventEmitter with `write` only; `process.stdout.end()` and `pipeline(src, process.stdout|stderr)` throw `TypeError` where Node ends the stream (pipeline ends it once, then un-destroys it)
sources: [docs/backlog/runtime-js/reference/readable-pipe-never-ends-process-stdio-evidence.md, docs/backlog/runtime-js/reference/worker-threads-stdio-streams-empty-exec-argv-evidence.md, docs/backlog/runtime-js/reference/readable-pipe-never-ends-process-stdio-final-green.json, docs/public/compat/streams.md]
code: [packages/runtime-js/src/builtins/process-stdio-writer.ts, packages/io/src/streams/pipeline.ts, packages/runtime-js/src/builtins/process-stdin-reader.ts]
---

## Context

REV-12 discovery (Final+GREEN concern, Scope) of
`runtime-js/reference/readable-pipe-never-ends-process-stdio-evidence.md`; pre-existing, not on
vitest's path. `NodeStdioWriter` (`process-stdio-writer.ts:18`) has no `end`,
`writableEnded`, `destroy`. rifty: `typeof process.stdout.end` →
`undefined`; `process.stdout.end()` → `TypeError: process.stdout.end is not a
function`; `pipeline(Readable.from(['p\n']), process.stdout, cb)` →
`TypeError: dest.end is not a function`. Node v24.16.0 (evidence P8–P11):
`end` is a function, `writableEnded` false; pipeline calls `stdout.end()` once,
cb `err=undefined`, stdout later `ended=false`; direct `end('x\n')` then
`write` → `ERR_STREAM_WRITE_AFTER_END`. Compat: `streams.md` `Readable.pipe` ⚠️
row names the `pipeline` throw.

REV-12 discovery (2026-09-25) of `runtime-js/reference/worker-threads-stdio-streams-empty-exec-argv-evidence.md`
(evidence §Discoveries): in the parity runner's `child-worker` parent,
`process.stdout.writable` is `undefined`; Node `true`.

Review discovery (PR #462, 2026-11-25, N2): `process.stdin.setEncoding` (`process-stdin-reader.ts`)
resolves names by its own `^utf-?8$` test, a third name point beside `normalizeEncoding`: `''` and
`'nope'` → `NotImplementedError('process.stdin.setEncoding(…)')`; Node v24.16.0 → utf8 and
`ERR_UNKNOWN_ENCODING`. Pre-existing on main. Fix: names through `normalizeEncoding` /
`unknownEncodingError` (`@riftydev/io`); other valid encodings stay the declared loud gap (compat
`process.md` «Flowing stdin»).

Review discovery (PR #482 round 1, S1, 2026-11-29): the stdio objects' `constructor.name` — a
MaxListeners warning names its target by it (`[EventEmitter]`). rifty: `process.stdout`/`stderr`
`EventEmitter`, `process.stdin` `NodeStdinEmitter`; Node v24.16.0 by fd type: `WriteStream`
(tty), `SyncWriteStream` (file), `Socket` (pipe), stdin `ReadStream`/`Socket`. Not renamed: no
one name is Node's, and the objects are not Node's stream classes. Out of
`events/emitter-constructor-names` (the other emitters' names are pinned there).

Unit 8b discovery (2026-11-29, programs `g-process-stdio.cjs`, `g-process-stderr-pipeline.cjs` in
`packages/isolate-host/tests/fixtures/streams-scenario/`): on every host `process.stdout`/`stderr`/`stdin`
are not `Stream`s (`isWritable` null, `Readable.from`/`compose` refuse them, `writableEnded`
undefined); `pipeline(src, process.stderr, cb)` throws `TypeError: dst.end is not a function` from
inside the pipeline (an uncaught error; in-process it ends the run). `addAbortSignal` + abort on one calls `stream.destroy`, which does not exist: a `TypeError` out of
the abort listener (Node destroys stdin, un-destroys the others after `ABORT_ERR`); `compose(o)` refuses it. Owner of those 8b pins: this item.
On Workbench with a file stdout (`node prog > out`, `tests/browser-unit/file-stdout.spec.ts` «unit 8b:
pipeline into file stdout, then a write»): `pipeline(src, process.stdout, cb)` ends it
(`writableEnded=true`; Node `false`), and a later `process.stdout.write('after\n', cb)` calls back with
no error while the bytes never reach the file — a silent loss (Node writes `after`).

## Next

Owner runtime-js; trigger: a claimed program calling `process.stdout.end()` or
`pipeline(…, process.stdout|stderr)`. Parity first: P8–P11 shapes as seeded
cases (end calls, cb args, post-pipeline writability, write-after-end error).

2026-12-01 (unit 8c-i, PR #516; `isolate-host/tests/stream-object-ops.json` holds every cell beside Node's).
`Readable.pipe(process.stdout)`'s `writableEnded` row of 8b is this item's (a member the object lacks).
- rifty's stdio objects lack `writable`/`readable` on every host. Node's core takes stdout as writable (`write` and `on`), then asks
  `isWritable`, null unless `typeof w.writable === 'boolean'`: a Duplex with no writable side, whose read never settles and whose write is
  `ERR_STREAM_WRITE_AFTER_END`. The isolate guest gives them Node's accessor (8b README §Decisions, exception); a host that takes the core
  in 8c-b needs the same or real streams. There it is on a prototype of the object's own: one level up where Node's is two, and that
  prototype owns only the accessor (Node's: the class's members).
- New lines of 8b's isolate rows: `compose(process.std*)` threw `ERR_INVALID_ARG_TYPE` → Node's Duplex for a file stdout (`same=false`;
  Node's pipe `same=true` needs a real Duplex), stdin → `NotImplementedError process.stdin.readable`; `isWritable`/`isReadable` null → true;
  `addAbortSignal` then abort `stream2.destroy…` → `stream.destroy is not a function`, `writable=true`.
- The missing `end` under Node's core: `compose`/`pipeline` into stdout or stderr throws uncaught (`throws uncaught, unsettled` in the table).
  New against main: `compose(new PassThrough(), process.stdout|stderr)` then `end()` (main threw `ERR_INVALID_ARG_TYPE` at the call).
- Still not Node's: `end`, `destroy`, `pipe` of stdout, `isReadable(stdout)` (null, Node false), stdin's pull APIs — its three cells that
  left Node's value: `finished(compose(stdin))` and `Duplex.from({ readable, writable: process.stdin })` shape and write.
- `Duplex.from({ readable: process.stdin, writable })` (a stdio transport): main constructs it and its write side works, as in Node; with
  Node's core it throws `NotImplementedError process.stdin.readable` at construction, since the core listens for `'readable'` at once and that
  is stdin's pull-API gap. 25 cells `lost` in `isolate-host/tests/stream-lifecycle.json` (5 of them main's `cb null` beside Node's `cb undefined`). Without the guest's `readable` member the write side
  works and 20 reads of `compose`/`Duplex.from` over stdin hang silently.
- A guest that sets `process.stdout.writable` (stderr; `process.stdin.readable`) to false itself and then reads or finishes a
  `compose`/`Duplex.from` over it: never settles (10 cells `hang`; Node settles, main threw). Measured: ignoring the `false` hangs 19 cells,
  answering undefined 25.
- The SDK (no-COI): `process.stdout.write(chunk, cb)` never calls `cb` (`no-coi-project-command.ts` replaces `write` with one that takes the
  chunk alone), so a Duplex over it never completes a write (`g-duplex-from-writable`, pinned; Node, Workbench, in-process, isolate: the callback).

2026-12-07: in the isolate guest `process.stdout`/`stderr` are Node's core streams of a pipe (`stdio-streams.ts`): `end`,
`destroy`, `pipeline`/`compose`/`finished` over them are Node's (`stream-lifecycle`: 314 of 360 cells each equal live Node,
the rest owned elsewhere); `g-process-stderr-pipeline` equals Node there. Browser hosts and stdin unchanged.
