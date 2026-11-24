---
area: runtime-js
status: draft
title: fs.ReadStream / fs.WriteStream are stream.Readable / stream.Writable
created: 2026-11-24
why: rifty's fs streams are hand-rolled EventEmitters, so a late `'data'` listener silently gets nothing, `for await` / `pause` / `resume` throw, and `instanceof stream.Readable` is false where Node inherits the whole Readable/Writable surface
sources: [docs/backlog/runtime-js/fs-stream-close-method-missing.md, docs/public/compat/fs.md]
code: [packages/runtime-js/src/builtins/fs-streams.ts, tools/compat-matrix-generator/fs-matrix.js]
---

## Context

Discovered during `runtime-js/fs-stream-close-method-missing` (2026-11-24; scratch parity
cases, Node v24.16.0 vs rifty @ 82a7738c7, sync-mirror path). `FileReadStream` /
`FileWriteStream` (`fs-streams.ts`) extend `EventEmitter`, not `Readable` / `Writable`.

Silent wrong behavior — a read stream emits `'data'` whether or not anyone listens:

```
const rs = fs.createReadStream('l.txt');           // 'hello'
setTimeout(() => rs.on('data', (c) => (s += c)), 20);
node:  late data listener got: "hello"
rifty: late listener after 50ms got: ""            (no 'end' either)
```

Measured on PR #434's head (`be58aff2e` code), Node v24.16.0, all three read paths (sync
mirror, `installMemoryFs`, workbench `SyncMirrorVfs`) unless a row says otherwise; reviewer
scripts `xreview-434-r2-claude/sc-hops.mjs`, `sc-windows.mjs`, `xreview-434-r3-codex/sc-focused.mjs`,
`xreview-434-r3-claude/sc-throw-ready.mjs`, `xreview-434-codex/late.mts` + `nextTick`/`setImmediate`/`pipe`,
re-run by the PR author. `REQ` = the `close(cb)`/`destroy()` call; "hops" = microtasks.

### Read steps are microtasks (declared class)

rifty's read stream advances by microtask continuations (open a microtask after create; each
read step, `highWaterMark: 0`'s end, a directory's `EISDIR` one microtask after the previous —
one guarded loop, `FileReadStream.pump`); Node's are I/O turns, and some end-of-read events
come on a `nextTick` (faster than a microtask). With a `'data'` listener on a regular file, a
request synchronously in a `'ready'`/`'data'` handler or one hop after it behaves as Node
(parity `fs/read-stream-close` rows sit on that boundary); a directory and `highWaterMark: 0`
diverge already at one hop (rows below):

| situation (`'data'` listener) | Node v24.16.0 | rifty |
|---|---|---|
| file, `close(cb)` 2 hops after `'ready'` | `REQ\|close\|cb(PREMATURE)` | `data\|REQ\|close\|cb(PREMATURE)` (one chunk) |
| one-chunk file, ≥3 hops, `nextTick`, `setImmediate`; `const s = await open(); await null; s.close()` | `REQ\|close\|cb(PREMATURE)` | `data\|end\|close\|REQ\|cb()` (multi-chunk: one more chunk per hop, `cb(PREMATURE)` until EOF) |
| `const s = await open(); s.close()` (`open` awaits `'ready'`) | `REQ\|close\|cb(PREMATURE)` | `data\|REQ\|close\|cb(PREMATURE)` |
| directory, ≥2 hops after `'ready'` | `REQ\|error:EISDIR\|cb(EISDIR)\|close` | `error:EISDIR\|close\|REQ\|cb(EISDIR)` |
| `highWaterMark: 0`, ≥1 hop after `'ready'` | `ready\|end\|REQ\|close\|cb()` (end on a tick) | `ready\|end\|close\|REQ\|cb()` at 2+ hops; `ready\|REQ\|close\|cb(PREMATURE)` at 1 hop |
| `close()` a hop after `'end'` | `end\|REQ\|close\|cb()` | `end\|close\|REQ\|cb()` (`'close'` timing, below) |

### No paused-mode buffer (not a `stream.Readable`)

rifty reads whether or not anyone consumes, and drops what no listener takes; Node's
`Readable` does not read until a consumer flows it and buffers until then. Not a timing
window — a missing mechanism:

| situation (no `'data'` listener at the time) | Node v24.16.0 | rifty |
|---|---|---|
| file, `close(cb)` ≥3 hops / `nextTick` / `setImmediate` / a timer after `'ready'` | `REQ\|close\|cb(PREMATURE)` | `end\|close\|REQ\|cb()` |
| `highWaterMark: 0`, `close(cb)` ≥2 hops or a `nextTick` after `'ready'` | `REQ\|close\|cb(PREMATURE)` | `end\|close\|REQ\|cb()` |
| directory, no listener at all | `open\|ready` (no read, no error) | `open\|ready\|error:EISDIR\|close` |

Late consumers — `'data'`+`'end'` listeners, or `pipe(createWriteStream(…))`, attached after
N `await Promise.resolve()` / a `nextTick` / a `setImmediate` / a 20 ms timer, 5-byte file
(Node: `hello` + `'end'`, pipe copies, in every row). The thresholds differ per path:

| attached after | sync mirror (parity runner, sync-RPC fs, dev-server child) | async `openReadable` (`installMemoryFs`) |
|---|---|---|
| 0–1 awaits | `hello`, end, pipe copies | `hello`, end, pipe copies |
| 2 awaits | `""`, end, pipe empty | `hello`, end, pipe copies |
| 3 awaits | `""`, no end, pipe empty | `""`, end, pipe empty |
| ≥4 awaits, `nextTick`, `setImmediate`, a timer | `""`, no end, pipe empty | `""`, no end, pipe empty |

Each further step loses one more chunk on a multi-chunk file.

### Separate rules (declared, not timing)

- `emitClose:false` second `close(cb)`: rifty applies one rule (Node's `onclosed`: the error, else
  no arguments). Node chooses by `closed`, which flips only after its async `fs.close`; rifty's
  `closed` flips a microtask after `destroy()`, so one rule without a separate "fd closed"
  moment is wrong in some window. After the real close (`close(cb1)` in `'ready'`, a 20 ms
  timer, `close(cb2)`): Node `cb2(ERR_STREAM_PREMATURE_CLOSE)`, rifty `cb2()` (on round 1's
  `c80a278b4` this row matched and the zero-hop one did not). Missing file, both calls pre-open:
  Node `cb2()|error:ENOENT|cb1(ENOENT)`, rifty `error:ENOENT|cb1(ENOENT)|cb2(ENOENT)`.
- A read error in flight when `close()`/`destroy()` is called is dropped: Node waits for the
  read and closes with its error. Directory, `'data'` listener, request a hop after `'ready'`:
  Node `REQ|error:EISDIR|cb(EISDIR)|close` (destroy: `REQ|error:EISDIR|close`), rifty
  `REQ|close|cb(PREMATURE)` (destroy: `REQ|close`, the error lost).
- `ReadStream#close(cb)` inside the `'data'` of a decoder's flushed tail (`encoding` set, a
  split char at EOF): Node `end|cb()|close`, rifty `end|close|cb()`. Node's end-of-stream
  `onend` rule calls back on `'end'` when the stream is already destroyed; rifty's close
  callback waits for `'close'` only.
- A throw from an `'open'`/`'ready'` listener: regular file — rifty turns it into the stream's
  `'error'` (`error:boom|close`), Node keeps it uncaught and reads on (`uncaught|data|end|close`);
  directory — both uncaught, then Node emits `error:EISDIR|close`, rifty's stream hangs (no
  `'error'`/`'close'`); `highWaterMark: 0` — Node `uncaught|end|close`, rifty uncaught then hangs.
  File and directory as on `main`; `highWaterMark: 0` changed in PR #434 round 2 (on `main`:
  `error:boom|close`).

Absent or different public members (`typeof` / value right after create, Node | rifty):

- both: `instanceof stream.Readable` / `Writable` true | false; `stream.isReadable(rs)`
  true | null; `pending` true | undefined; `fd` null | undefined; `mode` 438 | undefined;
  `autoClose` true | undefined; `errored` null | undefined.
- ReadStream: `pause`, `resume`, `read`, `setEncoding` (`runtime-js/fs-readstream-set-encoding`),
  `unpipe`, `unshift`, `wrap`, `isPaused`, `push`, `[Symbol.asyncIterator]`, `iterator`, `map`,
  `filter`, `toArray` function | undefined; `pipe` own, not `Readable#pipe`
  (`runtime-js/fs-readstream-pipe-node-options`); `bytesRead` 0, 5 at `'end'` | undefined;
  `flags` 'r' | undefined; `start` undefined | a function (private method leaks); `end`
  Infinity | undefined; `readable`, `readableEnded`, `readableHighWaterMark`, `readableFlowing`,
  `readableAborted`, `readableDidRead`, `readableEncoding`, `readableLength`,
  `readableObjectMode` | undefined.
- WriteStream: `cork`, `uncork`, `setDefaultEncoding` function | undefined; `bytesWritten`
  0 | undefined; `flags` 'w' | the parsed-flags object; `pos` undefined | 0 (private field
  leaks); `writable`, `writableEnded`, `writableFinished`, `writableHighWaterMark`,
  `writableLength`, `writableNeedDrain`, `writableObjectMode`, `writableCorked` | undefined.
- `stream.finished(rs, cb)` success: cb gets 0 arguments | 1 (`null`) —
  `runtime-js/stream-pipeline-finished-callback-args`. `stream.pipeline(rs, ws, cb)` copies.
- `destroy(err)` ignores `err` on both streams until `'end'`/`'finish'` (after autoDestroy
  Node ignores it too, `'close'` still ahead: `end|REQ|close`) (Node: `'error'` with it, then
  `'close'`; `errored` = it): pre-open existing file → rifty `open|ready|close`, missing file →
  rifty `error:ENOENT|close` (Node `error:mine|close`), after `'ready'` → `close`; `errored`
  undefined (Node `null`, then the error). Scratch case, Node v24.16.0.
- The open is a microtask after create (read-step class): a callback Node delivers a tick after
  a pre-open `close()` lands after rifty's `'ready'` (`emitClose:false` + `close(cb)` twice
  pre-open: Node `cb2|ready`, rifty `ready|cb2`; missing file: see Separate rules).
- `'close'` follows `'end'` / `'finish'` in the same tick; Node emits it after the async
  `fs.close` (a `closed` read or `WriteStream#close(cb)` between microtasks differs; e.g. the second
  `close(cb)` with `emitClose:false` sees `closed=true`, Node `false`).

Async iteration (also probed by `isolate-library-probe/gen/diag-fsread.cjs`): `for await (const c
of rs)` → rifty `TypeError: … is not async iterable`; exceljs `xlsx.read(stream)` iterates when
`Symbol.asyncIterator` exists and falls back to `pipe` otherwise (`xlsx.js:247-253`).

Not declared: compat fs.md's `createReadStream` row is ⚠️ but named only `pipe` and `close`.
Same as Node: `path` (the given path), `destroy`, `write`/`end` overloads. Same root as
`fs-readstream-set-encoding` and `fs-readstream-pipe-node-options` (no inherited
`Readable.prototype`). Dedup: grep `fs-streams.ts` / `ReadStream` over
`docs/backlog`, `docs/process/traps.md`, ADR §Declined — only those two siblings.

Owner: runtime-js (fs streams). Carrier undecided (subclass `@riftydev/io` streams vs
keep and complete the EventEmitter classes) — the unit's first decision. Trigger: a package
consuming an fs read stream by `for await`, a late `'data'`/`pipe`, `pause`/`resume`, or a
`readable*`/`writable*`/`bytes*` member; the next library-compat stop on fs streams.
