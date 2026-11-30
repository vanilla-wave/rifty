# Deferrals in the builtins and io, site by site (2026-11-30)

PR #486 review round 5. The status of a natural exit is read after the microtasks, so work that in
Node is no promise job must not run as one once the exit began. Every `queueMicrotask(`,
`Promise.resolve(…).then(` and `await null` shape in `packages/runtime-js/src/builtins` and
`packages/io/src` (69 matches of the search, tests aside, before the change) is below: through
`packages/io/src/deferral.ts`, or left raw with its reason. `pnpm check:deferrals` pins the raw ones.
Node's mechanism is read from its own sources (v24.16.0, `node --expose-internals` not needed:
`lib/`), not measured per site; the differential measures the starred ones.

| file | sites | Node's mechanism | kind |
|---|---|---|---|
| `crypto.ts` | `randomBytes`*, `randomFill`* callbacks | `randomFillJob` on the pool | pool |
| `crypto.ts` | `randomInt` callback* | pool refill, then `process.nextTick` | tick then pool |
| `util.ts` | `callbackify`* both callbacks | `process.nextTick` in the promise's reaction | tick |
| `fs-watch.ts` | `FSWatcher#close` → `'close'`* | `process.nextTick(emitCloseNT)` | tick |
| `fs-streams.ts` | a read stream's start* and aborted-signal abort; `destroy()` → `'close'` (both classes) | `constructNT` tick, then `fs.open` / `fs.close` | tick then pool |
| `fs-streams.ts` | next chunk; open's `'close'` / `'error'` / write and finish callbacks; `'drain'` | a pool completion | pool |
| `fs-streams.ts` | flush, `end()` → finish | `fs.write` on the pool; refused, the bytes are written at once (Node's join) | pool |
| `fs-streams.ts` | write-after-end, already-finished and destroyed callbacks and errors | `process.nextTick(cb, err)`, `errorOrDestroy` | tick |
| `fs.ts` | `fs.read(0)` refusal | pool | pool |
| `process-stdin-reader.ts` | `read(0)` callbacks; the pump (start, inherited) | pool; a handle's read | pool; task |
| `process-stdio-writer.ts`, `null-net-stubs.ts` | cursor / clear callbacks | the write callback's tick | tick |
| `null-net-stubs.ts` | `dns.lookup`, `dns.promises.lookup` (called back inside the call) | pool (`getaddrinfo`) | pool, refused at the call |
| `zlib.ts` | async codec callbacks (browser hosts) | pool | pool, checked at delivery |
| `child_process.ts` | a failed spawn's `'error'` / `'close'` | `process.nextTick(onErrorNT)` | tick |
| `child_process.ts` | a same-realm child's `'close'` | the child's handle | task, of the owner |
| `worker_threads.ts` | start, `'error'`, the fail path's `'exit'` | the worker's message port | task, of the owner |
| `readable.ts`, `callable-constructor.ts` | resume*, `'readable'`, `'end'`*, read-more, `'resume'`, `destroy()`, `toWeb` settle | `process.nextTick` | tick |
| `readable.ts` | a push's flow* | none: `addChunk` / `onEofChunk` emit at once, or not (`kSync`) | `once-exiting.ts` |
| `readable.ts` | the async iterator* | `read()`, then a `'readable'` tick | `next()` reads, then waits |
| `duplex.ts` | a late `end()` callback | `process.nextTick` | tick |
| `host-async-hold.ts` | `WebAssembly.compile` / `instantiate` of bytes* | a platform task | begun once ending, never settles |

Left raw (`ALLOWED` in `tools/checks/deferrals.mjs` carries the reason): the helper; `pipeline.ts`
(detaches rifty's own absorbers); four latched steps of `readable.ts`; `writable.ts`'s no-process
fallback; three `child_process.ts` and one `child_process-exec.ts` deliveries to *another* process of
the realm; `diagnostics_channel` (chains the caller's promise); `events.addAbortListener` and
`fetch/platform.ts` (Node's and undici's own microtasks); rethrows of a throw inside a delivered
completion (`fs.opendir`, `runNodeCallback`, `rethrowUndispatched`); the tick queue's drain;
`timers.ts`'s reference.

PR #494 (`signal` on fs, merged 2026-11-30) adds no deferral: its checks run inside the operation's own `ioTurn` turn, and
`rejected(error)` (`fs-io-turn.ts`) is a throw at the call, the async function's own promise job in Node.

Not covered: a write stream's open is a host timer, not a deferral here (top level after
`process._exiting = true`: Node opens nothing, rifty and `main` do — pinned). A promise built another
way (an `async` function awaiting a host promise) is not seen by the check; `fs.promises` and the fs
callbacks settle from `ioTurn`, an immediate, which the ended loop does not run.
