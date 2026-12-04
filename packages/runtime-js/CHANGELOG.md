# Changelog

- `util.inspect`/`console` list no string keys of a Buffer or typed array longer than 65536 elements (the dense arrays' limit; was `Object.keys` at any length): `console.log({ body: Buffer.alloc(16 << 20) })` and an unhandled `'error'` holding it print at once (were 2 s in-process, the end of an isolate run by memory). Not printed past the limit: such an array's own extra string keys (`buf.foo = 1`; Node prints them, so did rifty), and `N more keys` is counted from its `length` (`backlog/runtime-js/inspect-long-typed-array-extra-keys`). At or below it nothing changes.
- An exit-shaped value a guest throws with no exit begun ends with 1, whatever `exitCode` is preset (PR #486 round 8).
- A rethrown `NaN` is taken once (`Object.is`): `nextTick(() => { throw NaN })` reported nothing in the isolate. The exit-signal check is total (a revoked Proxy or a throwing `code` getter is no signal). `util.callbackify` validates its function and its callback at the call (`ERR_INVALID_ARG_TYPE`); `readline`'s cursor helpers take a missing stream, as Node (PR #486 round 7).
- What Node does inside a call is done once the process is exiting too (PR #486 round 6; differential family `site`): argument checks of `dns.lookup`, `readline` cursor helpers (before anything is written), `randomBytes`' callback and the file streams' path (`ERR_INVALID_ARG_TYPE` at the call, every host; were none), option getters of async WebAssembly, a numeric address in `dns.lookup` (a tick for the callback, at once for the promise), zero-length `randomBytes` / `randomFill`, a `randomInt` from the cache. `readline` callbacks get `null`, `callbackify`'s falsy reason `ERR_FALSY_VALUE_REJECTION`, as Node.
- The first fatal's status stays: a second uncaught error finds the process gone; a guest `prepareStackTrace` that sets `exitCode` in the report decides the status, as Node (`afterReport`) (PR #486 round 6).
- Once the process is exiting nothing Node runs from a task runs: async `crypto.random*`, `util.callbackify`, `fs.watch` `'close'`, file streams, `dns.lookup`, cursor callbacks, stdin reads, worker and child events go through io's deferral helper (were microtasks that a natural exit's status waited for: `randomBytes` in an `'exit'` listener set the exit code; PR #486 round 5). `pnpm check:deferrals`. A file stream written there keeps its bytes.
- A fatal's status is recorded before anything that can throw, and the exit signal, the exit code's coercion, the pool join and `nextTick`'s argument error use captured primordials: `Number.isInteger`, `Object.assign`, an iterator or `Object.defineProperty` a guest replaced no longer turn a crash into exit 0 (PR #486 round 5). `coerceExitCode` / `toUint8ExitCode` live in `process-exit-code.ts`.
- `nextTick`'s `_exiting` check, the lifecycle slot read, the active process lookup (`node:process` included) and the status's uint8 reduction reach no intrinsic a guest can replace (were `Reflect.get`, `Boolean`, the identity `WeakMap`'s `get`, `Math.trunc`): a lying `Reflect.get`/`Boolean` replaced around `nextTick` dropped the tick, a throwing one threw from it (PR #486 review round 4; corpus `next-tick-reflect-get-*`, `next-tick-boolean-replaced`). `readNodeProcessFatalExitCode` keeps a fatal whose `'exit'` listeners left `exitCode` unset (`undefined` → status 1) apart from no fatal (`null`).
- `process.nextTick` refuses a non-function with Node's `ERR_INVALID_ARG_TYPE` (was a later `TypeError` when the tick ran) and queues nothing once the process is exiting (`exit()`, a fatal, a natural exit's `'exit'`), as Node's `_exiting` check: a tick queued in an `'exit'` listener no longer prints or sets the status. `process._exiting` is Node's own enumerable accessor (was `undefined`): `exit()` and the fatal handler emit `'exit'` only while it is false and set it, `nextTick` reads it, and a guest may write it, as in Node; rifty's own end of the process (immediates, fs completions) does not read it. `terminateNodeProcess(process, fallback)` (`/internal`) ends a drain-only host's process with `exitCode ?? fallback` without `exit()`'s second `'exit'`. Parity `process/eval-exit-lifecycle`. In the no-COI SDK a tick an `'exit'` listener queued that touches `fs` no longer ends the command `failed` with `Worker crashed: … ENOENT` (now exit 0, as Node; `tests/no-coi/no-coi-process-exit-status.spec.ts` rows `exit-listener-tick-fs-*`).
- A natural exit is `exitNodeProcessNaturally(process)` (`@riftydev/runtime-js/internal`) on every host — the kernel `node <file>`/execSync children, worker threads, the no-COI project command, toolchain bins and child workers, the isolate guest (`beginNodeProcessNaturalExit` + `terminateNodeProcess(process, 0)`): Node's `EmitProcessExitInternal`, the `_exiting` field set directly and `'exit'` emitted whatever the property holds, then `exitCode ?? 0`. Was the captured `exit()`, whose `'exit'` a guest's write of `_exiting` gated: `process._exiting = true` at top level suppressed the natural `'exit'` (PR #486 round 3). The pool is joined before and after `'exit'`, as `exit()` joined it. A fatal rejection after an `-e` run's drain keeps the eval's `[eval]` decoration (`setFatalEvalRejection`, reset with the eval source). `readNodeProcessFatalExitCode(process)`: the fatal's status as its `'exit'` listeners left it.
- The active-process lookup reads intrinsics only through io's shared primordials (`pnpm check:primordials-only`, a lint over four files). `util.inspect` is unchanged by `node:events` (`src/repl/inspect-rows.test.ts`: 274 rows).
- A guest's replaced `globalThis.Promise` or `WeakMap.prototype.get` makes no `addListener` throw. Parity `events/inspect-intrinsics-replaced`, `process-util-replaced`, `intrinsics-reached`; binding mutation runner `tests/node-events-binding-mutants.test.ts`.
- `process.constructor.name` is `process`, as Node's (was `NodeProcess`): a MaxListeners warning on `process` names `[process]`, `util.inspect(process)` heads `process {`. Parity `events/emitter-constructor-names`, replayed on the isolate, Workbench and SDK; stdio's names stay rifty's (`backlog/runtime-js/process-stdio-writable-end-surface`).
- `node:events` is `@riftydev/io`'s Node v24.16.0 `lib/events.js` (ADR-0580): `require('events')` returns its exports as they are; `addAbortListener` and `events.once` are Node's own (replacing the hand copies). runtime-js binds its `util.inspect`/`format` into it before guest code. `NodeProcess#removeAllListeners` and `Worker#removeAllListeners` overrides are gone (Node's file emits the `'removeListener'` they re-applied; `worker.removeAllListeners()` without arguments clears all again, the override had forwarded one `undefined`). `FSWatcher` retirement, child stdio after the parent ended and a same-realm Worker port close stay silent (`retireEventEmitterListeners`). The fatal report applies Node's `kEnhanceStackBeforeInspector` (`Emitted 'error' event … at:`). A MaxListeners warning names its emitter as Node for the forms listed in parity `events/max-listeners-emitter-types`. `async_hooks.AsyncResource#asyncId`/`triggerAsyncId` throw `NotImplementedError` (were absent).
- `host-async-hold.ts` (new, internal `installWebAssemblyHold`): the hold's core — `hold`, classifiers, `Function#toString` mask, async WebAssembly — split from the browser holds in `host-async-keepalive.ts` (same exports and behaviour), so the isolate guest loads no Blob/WebSocket/BroadcastChannel code.
- `installHostAsyncKeepalive` reads `EventTarget` only for a target with a `WebSocket`: a realm without one may have no `EventTarget` at install.
- Keepalive state (ADR-0152/0529): reached from the realm captured at load, not the `globalThis` binding read at each `ref()` — a guest rebinding `globalThis` around a call or a timer dropped the ref (`WebAssembly.compile`: Node `compiled true`, here exit 0 empty; `setTimeout` the same). Rows `… globalThis rebound …` in isolate `async-wasm.test.ts`. Made at load, it also no longer reads a guest-replaced `Function.prototype.bind`: `fs.readFile`'s callback around one reads the file as Node's (`cb abc`; was the guest's error, the declared row `fs/io-turn-replaced-bind`). A throwing `Function.prototype.bind` no longer fails a run at its first ref: `bind` thrower + `process.stdout.write('1\n')` or a timer → `1`/`2`, exit 0 as Node (was exit 1; corpus rows `bind-thrower-then-*`).
- Host-async keepalive (ADR-0529): the hold's decision and ref use captured primordials only and no syntax through a prototype (a guest-replaced array iterator dropped `WebAssembly.compile`'s hold: Node `settled`, here exit 0 empty); the keepalive slot is created at load (its lazy creation ran `Object.defineProperty`/`bind` inside a hold). The held copy reads the guest's species only where Node's method does (`Blob#text`/`bytes`), not for `Blob#arrayBuffer`/SubtleCrypto/WebAssembly (plain `%Promise%` in Node; on `main` their copy read it — by its code, not run). Not exact for `subtle.digest`: Node reads `Promise.prototype.constructor` twice, this PR 0 times, `main` once (Chromium, measured by the PR #485 review). Declared: a guest `then` on a held WebAssembly result that never calls back holds the run (`backlog/runtime-js/host-async-hold-thenable-result`). Isolate poison/thenable rows, browser-unit `webassembly-poison-contract`, `held-promise-species`.
- Host-async keepalive (ADR-0529): whether a call is held is decided before it runs — an `options.builtins` getter that detached or resized the bytes inside `WebAssembly.compile`/`instantiate` dropped the hold while V8's job ran (Node `compiled true`; here exit 0, empty). A missing argument reads as `undefined` (a guest `Array.prototype[1]` getter dropped `instantiate(bytes)`'s hold). `hold` reads no `Promise[Symbol.species]` (a throwing getter dropped the hold; a non-Promise species made `compile` return a non-Promise). Isolate `async-wasm.test.ts`, browser-unit cases `webassembly-compile-options-detach`, `webassembly-instantiate-options-resize`, `webassembly-species-untouched` vs live Node.
- Host-async keepalive (ADR-0529): a `WebAssembly.compile`/`instantiate` V8 settles inside the call — `instantiate(Module, …)`, an argument error (non-buffer, DataView, SharedArrayBuffer, empty/detached bytes, non-object imports) — holds no ref and keeps Node's microtask order (`wasm p1 p2 p3`; was `p1 wasm p2 p3`). Browser-unit case `webassembly-settle-order`, isolate `async-wasm.test.ts` vs live Node.
- The vm offset projection on a hooked `.stack` read calls `Reflect.get`/`Reflect.defineProperty`, `Array.isArray`, `String`, `Number`, `String.prototype` `lastIndexOf`/`slice`/`startsWith`, `RegExp.prototype.exec`, `String.fromCharCode` and `Number.parseInt` captured at load and copies the trace by index (no guest iterator or `Array.prototype` setter); a filename's escapes are encoded and decoded by loops over captured methods, not a regex `replace` (a guest's `RegExp.prototype[Symbol.replace]` / `exec`).
- A reused no-COI realm puts back the value of an `Error.prepareStackTrace`/`stackTraceLimit` slot whose attributes cannot go back (a sealed or non-configurable but writable slot): the realm still retires, no value is reported lost. `lostValue` names the slot and the case (frozen after a change, deleted while `Error` is not extensible, a non-configurable accessor).
- Legacy `url` errors pass their message to `super()`: with no function in `Error.prepareStackTrace` at the first read (deleted, non-function, locked, a frozen `Error`) their stack reads `TypeError: <message>` (was `TypeError`; Node prints `[CODE]` too, ADR-0581 declared). The realm owner a guest can reach is frozen and takes no projection from its caller; it and the vm projection call `WeakMap`/`WeakSet` methods and `bind` captured at load. `Object.getOwnPropertyNames(Error)` lists `prepareStackTrace` in Node's place. A fatal error whose `message` getter throws prints Node's hint only (was `Error`). `captureNodeProcessGlobals` returns `{ unrestored, retire }` and compares whole descriptors and `Error`'s extensibility: an attribute-only change is put back, one that cannot go back (frozen, sealed, non-extensible `Error`) asks the host to retire the realm. `ToolchainCommandResult.retire`: with `requiresTermination`, the command completed and its effects stand.
- Every realm rifty creates (kernel Node workers incl. `worker_threads`, the REPL worker, the isolate guest via `installRealmStackHook`) starts with Node 24's `Error.prepareStackTrace` (`ErrorPrepareStackTrace`, data property, Node's descriptor and source text) before guest code (ADR-0581): `stack` is formatted on its first read, so a message or name set after `super()` or before that read appears (was the header at construction: `Error` for `super(); this.message = 'late'`), and a hook chaining to or restoring the default gets Node's. A realm that has the slot (Node's: the in-process host) keeps it. After `delete Error.prepareStackTrace` or a non-function in it V8's own format returns (compat ❌ modules.md).
- A realm reused for in-place `node` processes (the no-COI toolchain owner) restores `Error.prepareStackTrace` and `Error.stackTraceLimit` as each process ends (`captureNodeProcessGlobals`, now `internal/node-process-globals.ts`): the next process starts with Node's default, not the last guest's hook. The stack hook's owner and `kIsNodeError` are realm-wide (`Symbol.for`-keyed `globalThis` slots), so a second bundle's copy of runtime-js in the same realm shares them.
- Legacy `node:url` errors carry the realm's `kIsNodeError`: their stack reads `TypeError [ERR_INVALID_ARG_TYPE]: The "urlObject" argument …` as Node (was `TypeError`).
- One owner of the slot (`internal/error-stack-hook.ts`): ADR-0450's offset accessor moved there and reads back the realm default itself; the ADR-0136 source-map window formats a slot without a function as Node's default (its own `renderDefaultStack` is gone).
- `ioTurn` registers its process-end step once its turn exists: a throw while scheduling it (a guest's throwing `Function.prototype.bind` read by `setImmediate`'s keepalive) no longer ends the process with `ReferenceError: Cannot access 'turn' before initialization`, exit 1 (Node exit 0); the callback still gets the guest's error (`backlog/runtime-js/post-guest-paths-use-replaceable-intrinsics`).
- `options.signal` of `fs.readFile`/`writeFile`/`appendFile` and their `fs.promises` forms is checked as Node v24.16.0 (was ignored): `validateAbortSignal` (an object with `aborted`; `{}` is `ERR_INVALID_ARG_TYPE`; fs/promises' second, unnamed check gives Node's `ERR_INTERNAL_ASSERTION`), `checkAborted` at the call (the callback form calls back inside the call), a write's before the write (aborted: the open alone, so `w` leaves the file empty), a caller's-fd read's before the read (aborted: no bytes, as Node's), a path read's at completion. One body with or without a signal; a path read still makes main's one store call (`readFileSync`); an abort wins over a directory's `EISDIR` under a non-writing flag and a non-readable flag's `EBADF` (after Node's open), any other store failure is reported as it is. A call without a signal is main's except, towards Node: a non-int32 number as a path and a caller's fd passed to a promise form are `ERR_INVALID_ARG_TYPE` (`fs.promises.readFile(fd)` worked on main and is refused, as in Node); `promises.readFile(…, { encoding: 'buffer' })` of a directory, with `w`/`a` or of a missing file with a creating flag is `ERR_UNKNOWN_ENCODING`; `promises.readFile` with an encoding calls `Buffer.alloc` live (`StringDecoder`), as Node's. `ioTurn(operation, checks)`: one function runs a submitted call — checks, then operation — for its turn and for the process end. Parity `fs/file-signal`, matrix `fs/file-signal-live-equals-none`, `fs-signal-vfs-calls.test.ts`. Not Node, declared (`backlog/runtime-js/fs-async-op-io-rounds`): an abort after the operation's first host turn is too late for a write or an fd read; the operation runs whole (Node checks before each 512 KiB chunk: a write and an fd read check a fixed number of times, a path read as often as Node's on bytes already read); a write reads its signal before its open; a read takes its bytes before Node's late reads; a store failure other than those is reported even when aborted.
- `events.once` reads `Array.isArray` and `Promise` as at load (Node's primordials): a guest's replacement changes nothing (`events/once-signal`).
- `events.once(emitter, name, options)` is Node v24.16.0's `lib/events.js` `once` (took no `options`): `options.signal` rejects with `AbortError` (`ABORT_ERR`, `cause`), an `EventTarget` emitter works, a bad emitter/options/signal rejects with Node's `ERR_INVALID_ARG_TYPE`; no listener is left after any outcome. Parity `events/once-signal`.
- Callback `fs.appendFile(path, data[, options], cb)` and `fs.rm(path[, options], cb)` exist, over their `fs.promises` forms through `ioTurn` (were `undefined`: `TypeError: fs.appendFile is not a function`); `rm`/`rmSync` refuse non-object options and non-boolean `recursive`/`force` at the call (`ERR_INVALID_ARG_TYPE`). Declared: `appendFile`'s data types (`backlog/runtime-js/fs-write-data-argument-types`). Parity `fs/append-file-rm-callbacks`, order rows in `fs/callback-turn-order`.
- The async `fs` APIs (callbacks, `fs.promises`, `Dir`; not `fs.read(0)`, stdin's path: `backlog/runtime-js/fs-read-stdin-turn`) go through one `ioTurn(op)`: the operation runs in a host turn (an immediate) and settles in the next I/O completion turn (on a Node host its poll phase, a `MessagePort`), as Node's threadpool round trip — a chain of fs calls yields to timers (256 reads of 64 KiB under a 0 ms interval: ticks on every host, were 0), ticks, promises and the immediates queued beside a call run before its completion, an immediate queued in a completion runs before a due 0 ms timer (in-process; the browser hosts run the timer first — a regression on Workbench/SDK for a `promises.readFile` callback, which gave Node's order on main — the isolate either by race; where Node races — a call from a timer, an immediate or the main module completes before or after the next check phase — rifty gives the late order, from a timer in-process also `I,cb,T`, which Node never gave: `backlog/runtime-js/loop-phase-of-current-turn`), and the caller's bytes are read when the operation runs (`writeFile`/`fs.promises.writeFile` + `fill` right after the call or in a microtask: Node's `9,9,9`). Each async API reads its arguments when Node's JS layer does (`fs-arguments.ts`): the same option fields, through the same accessors (a prototype, non-enumerable or getter field as Node; `appendFile`'s for-in copy, `rm`/`cp`'s spreads), at the call — a later change of the options object is not the operation's — except the fields Node reads after a step (`promises.readFile`'s `encoding`, callback `realpath`'s, which now encodes: `'buffer'` gives a Buffer); the path is validated at the call (`fs.rm(123, cb)`: `ERR_INVALID_ARG_TYPE`, thrown), string data encoded there, a view's bytes read when the write runs; a callback that is not a function throws at the call (`ERR_INVALID_ARG_TYPE`, Node's `makeCallback`; it ran the operation and then threw at completion); `fs.fstat(fd, { bigint: true }, cb)` is `NotImplementedError('fs.fstat.bigint')`; `opendir`'s `bufferSize` is validated as Node's (`ERR_OUT_OF_RANGE`/`ERR_INVALID_ARG_TYPE`; 0 gave no entries). Node's arities (`fs.read.length` 6, `fs.promises.readFile.length` 2, …). `Dir` reads one batch of `bufferSize` (32) entries per request, a read the buffer answers on `process.nextTick`, calls during a request queued behind it, the closed-handle errors as Node's `dir.js`. Was a microtask chain, with `fs.promises.*` (and the callback forms built on them) running at the call. The process end (`exit()`, a fatal error) runs the operations in flight with no callback (Node joins its pool; `fs.write(fd)` + `exit()` keeps the data). Declared: one round trip per call (`backlog/runtime-js/fs-async-op-io-rounds`). Parity `fs/callback-turn-order`, `fs/callback-phase-order`, `fs/async-arguments-at-call`, `fs/dir-read-turns`; Workbench/SDK carrier rows, isolate `tests/fs-io-turn.test.ts`.
- `setImmediate` drives its queue with the host's own turn where it has one (a Node host's `setImmediate`, the isolate bridge's), else `MessageChannel` (Chromium), else `setTimeout(0)`. Was `MessageChannel` wherever it existed: a Node `MessagePort` drains up to 1000 messages per loop turn, so a chain of immediates starved timers there. A process already ending (`exit()`, a fatal error) runs no queued immediate, as Node (a host turn could land before the terminal: the isolate's `fatal-with-queued-in-callback` printed `immediate` 1 run in 8). Each immediate's turn is bound to it: a cleared immediate's turn runs nothing (it ran the next one early, ahead of a due timer).
- Chromium 108–113: every runtime-js realm (Workbench owner, `node` child, `worker_threads` Worker) installs `MessagePort` `ref`/`unref`/`hasRef` again; it threw `message-port-ref: no native detached getter` at install, so the COI Workbench owner exited at boot (code 1). The transfer probe is the module's own fixed-length 1-byte `ArrayBuffer`, read through the native `byteLength` getter (0 exactly when detached), not `ArrayBuffer.prototype.detached` (Chrome 114); it is built from the load-time `ArrayBuffer`, so a guest-replaced global is no longer constructed by a port transfer (Node constructs none; case `transfer-ignores-guest-array-buffer`). Same outcome on every version; executed on Chromium 108.0.5359.29 and 148 (`tests/browser-unit/message-port-ref-keepalive*.spec.ts`).
- `util.TextEncoder`/`util.TextDecoder` are bound under other module names (same values): no bundle symbol is named like the isolate guest's classes (ADR-0577).
- `invalidArgTypeMessage` (Node v24.16.0's `ERR_INVALID_ARG_TYPE` message, moved from the legacy `url` bindings) is exported from `@riftydev/runtime-js/internal` for the isolate guest's `TextDecoder` (ADR-0577); no behaviour change.
- Guest writes read a view as Node does, through load-time intrinsics (`builtins/view-bytes.ts`, now shared with `string_decoder`): a detached or out-of-bounds view writes nothing (was `TypeError: Cannot perform Construct on a detached ArrayBuffer`); a patched `slice`/`subarray`/species or a replaced global `Uint8Array`/`DataView`/`ArrayBuffer` no longer reaches the store (was: the shared memory again, or the guest's function called); `writeFileSync`/`appendFileSync`/`writeFile(cb)`/`writeSync`/`write` take the length from JS `byteLength`, `fs.promises.writeFile`/`appendFile` and `WriteStream.write` all three JS members, as Node's sources (parity `fs/write-view-bytes-intrinsics`, `write-view-bytes-patched-intrinsics`). `writeSync`/`write` accept any ArrayBufferView. An `ArrayBuffer`/`SharedArrayBuffer` as write `data` is Node's `ERR_INVALID_ARG_TYPE` (was: stored, `readFileSync` a view of the store; parity `fs/write-array-buffer-refused`); an Array or other object is copied as its elements (was: the object itself kept, mutating it changed the file); numbers/`null` as on main (`backlog/runtime-js/fs-write-data-argument-types`). A truncating write copies before open creates the file, so a refused copy leaves none.
- `fs.writeFileSync`/`appendFileSync`/`writeFile`/`fs.promises.writeFile`/`appendFile` copy the raw bytes of any TypedArray/DataView (offset and SharedArrayBuffer views included) into the store, once (a string's encoding is not copied again; append and `r+` merges build their own bytes): the file no longer shares memory with the program's buffer, so refilling it after the write (pooled `Buffer.allocUnsafe`, a WASI in-place `fd_write` back into it) leaves the file and the buffer apart, as in Node. Was the buffer itself on the memory store (in-process, isolate): a write after completion changed the file. `Uint16Array`/`Float64Array`/`BigInt64Array`/`DataView` data wrote element values or nothing (Workbench: `btoa` threw); now their bytes. Expected change: a mutation in the caller's turn after `promises.writeFile`/`writeFile(cb)` now leaves the file as at the call on those hosts too (Node writes it: `backlog/runtime-js/fs-callbacks-io-turn`, `fs-async-op-io-rounds`). Parity `fs/write-read-buffer-ownership`, `write-array-buffer-view-kinds`, `async-write-buffer-moment`, `write-shared-array-buffer-ownership`, `read-stream-chunk-ownership`.
- `node:string_decoder` is Node v24.16.0's: `lib/string_decoder.js` over a port of `src/string_decoder.cc` (same 7-byte state). Every encoding and spelling Node's `normalizeEncoding` maps (utf8, utf16le/ucs2, latin1/binary, ascii, base64, base64url, hex) decodes with Node's per-write output at chunk boundaries (split utf8 and invalid sequences, surrogate pairs, base64 remainder, odd utf16le byte), `end(buf)`, `text`, `lastChar`/`lastNeed`/`lastTotal`; `''`/`null`/`undefined` → utf8; unknown name → `ERR_UNKNOWN_ENCODING`, a non-view → `ERR_INVALID_ARG_TYPE`, a foreign `this` → `ERR_INVALID_THIS`. A view's bytes are read through load-time `%TypedArray%`/`DataView` getters, as Node's native read: an own or inherited `length`/`subarray`/`slice`, a subclass, a patched `TypedArray.prototype` do not change the output. A view over a detached or shrunk-out-of-bounds buffer reads as no bytes (was a `TypeError` for every view). Was utf8 only (`NotImplementedError` for every other name, also for an unknown one). Parity `string_decoder/encodings-split`.
- `fs.readSync`/`fs.read(fd)` move only the requested range on every host: one `readFileRangeSync` per call, no per-call `statSync` (ADR-0576). Was the whole file per call: 16 MiB in 64 KiB calls moved 4 311 744 512 B (Workbench 20.7–25.1 s, SDK 0.62–0.67 s; now 21–23 ms and 3 ms, `readFileSync` 19–20 ms and 4 ms; Chromium medians, epic `results/chromium-fd-4b`). The owner's `fs.readChunk` answers with a positional read of its store (was a whole-file read per chunk, `perf/fs-rpc-chunk-perf` read half). `SyncRpcFsSync.readFileRangeSync` splits at `FS_RPC_CHUNK`, each piece the file at its exchange (a write between them shows in later pieces, as on `main` and in Node). `ChunkedReadSource` → `ReadFileHeadSource` (head only), `readChunkReplyOf` removed. `bigint` positions as Node 24.16.0 (`validatePosition`: `-1n` = fd position, out of range `ERR_OUT_OF_RANGE`; number positions get Node's codes and messages too); `fs.read(fd, …, 8n, cb)` was read at the fd position (silently). Node's order in `readSync`: offset, position, then a zero length returns 0 without touching the fd (a directory, write-only or closed fd included; were `EISDIR`/`EBADF`); not yet Node's: the buffer bounds are checked after the fd (a write-only or closed fd with a length past the buffer is `EBADF`, Node `ERR_OUT_OF_RANGE`; `runtime-js/fs-read-argument-errors-not-node`); `fs.read` (stdin too) throws a bad position synchronously (was in the callback). Parity `fs/read-positional`.
- `events.addAbortListener(signal, listener)` exists, Node v24.16.0's `internal/events/abort_listener.js`: an aborted signal runs the listener in a microtask with no arguments (also after dispose; queued through the `queueMicrotask` captured at load), otherwise once on `'abort'`; returns a null-prototype `Disposable`; `ERR_INVALID_ARG_TYPE` for a non-signal or non-function. Declared (compat ⚠️): on every host an earlier listener's `stopImmediatePropagation()` hides the abort (Node's internal `kResistStopPropagation`); on the browser hosts a listener's throw reaches `uncaughtException` inside `abort()`. Parity `events/add-abort-listener`, browser hosts via the node-file carrier.
- `dist/THIRD_PARTY_NOTICES.md` lists the upstream code generated into the package (undici 7.25.0 MIT, TypeScript 5.9.3 Apache-2.0 with `ThirdPartyNoticeText.txt`, Node v24.16.0 `url`/`querystring` MIT, each with what rifty changed); every dist JS file with code ends with a link line to it (37 of 58; re-export-only files carry none). Was: no undici notice, TypeScript's short header only.
- `util.format('%s', v)` picks Node v24.16.0's branch: `String(v)` (so its own or inherited user `toString`/`Symbol.toPrimitive`, and a throw from it) unless the `toString`/`Symbol.toPrimitive` is a V8 built-in's (Node's 47 `builtInObjects` names, not `Buffer`/`URL`: `Buffer`, typed arrays, `URL` print their `toString`), else inspect at depth 0 (also when the prototype walk ends in null: a vm context's array, a `getPrototypeOf` trap); `-0` prints `-0`. Was inspect for every object; parity `util/format-percent-s`. Changed for a Proxy whose trap throws on the `toString`/`Symbol.toPrimitive` read: `%s` now throws it (Node and the previous rifty print the target; declared, `backlog/runtime-js/format-inspect-proxy-traps`); a vm `Date`/`Error` prints `String()` (Node inspects; `backlog/runtime-js/vm-membrane-percent-s-branch`).
- `node:url` legacy API (`Url`, `parse`, `resolve`, `resolveObject`, `format`) and `node:querystring` are Node v24.16.0's own `lib/url.js`/`lib/querystring.js`, generated from pinned vendored sources (ADR-0574, `pnpm url-legacy:generate`, `check:url-legacy-drift`): every call of Node's own url/querystring tests gives Node's record (a `Url` with 12 keys, `null` for absent parts, `path`, Node's errors), DEP0170 once; DEP0169 is never emitted (no caller detection, the user's choice; declared). Was a `new URL` approximation with a regex fallback: 905/1 314 calls differed (`resolve('/foo/bar/baz', 'quux')` → `'quux'`, `format(string)` threw), and every call in the isolate guest. `toASCII` of a non-ASCII or `xn--` hostname label takes the `URL` captured at load plus ada's punycode round trip (declared residual on Chromium, compat modules.md); with no `URL` at load it throws `NotImplementedError('url.toASCII')`. `url.domainToASCII`, `domainToUnicode`, `urlToHttpOptions` throw `NotImplementedError('url.<member>')` (were absent); `url.format(URL, options)` throws `NotImplementedError('url.format.options')` where an option changes the output (it ignored them).
- `declareNoEsmLoader(gap)` (`@riftydev/runtime-js/internal`): a host without an ES module loader declares it with its named gap; every ES module load then throws it, and `require` is Node's with `--no-require-module` — no `module-sync` condition, no ESM detection for `require`, `ERR_REQUIRE_ESM` (Node's message and `NodeError` shape), `process.features.require_module` `false` (now Node's getter). `import()` from CommonJS by id resolves as `import`. Undeclared by default: no host's behaviour changes.
- A module that calls or constructs a computed read of a tracked global (`new global[k](…)`, `global[k](…)`, `?.(…)`, `.call|apply|bind`) loads and runs as in Node (es-abstract `IsDetachedBuffer`, typed-array-length/-byte-offset/-byte-length, so `typedarray.prototype.slice`, `traverse` and exceljs's main entry); it threw `module-loader.{cjs,esm}-global-function-assignment` at load. A key that is `'Function'` at runtime throws that ceiling at the read (ADR-0444 key check; Node constructs). A module holding such a read and `with` or any call of the identifier `eval` throws `module-loader.{cjs,esm}-dynamic-function-scope` at load (either can shadow the key check). Parity `modules/global-computed-read-callee-{cjs,esm}`.
- `zlib.constants` has Node's shape: Node's key order (also of the legacy top-level constants), null prototype, every key read-only and non-configurable (was alphabetical, `Object.prototype`, writable). `./internal` exports `ZLIB_CONSTANTS`/`ZLIB_CODES` for the isolate guest's `zlib`.
- `./internal` exports `describeReceived` (Node's `ERR_INVALID_ARG_TYPE` tail) and `inspect`, for the isolate guest's Node-shaped `http`/`net` errors.
- `process.umask` exists (also `import { umask } from 'node:process'`): it reads the mask the VFS creates under, `0`, as new files/dirs report 0o100666/0o40777 (one constant `VFS_UMASK` in `fs-stats.ts` feeds both); `umask(0)`/`umask('0')` returns the previous mask, any other valid mask throws `NotImplementedError('process.umask(mask)')`; argument errors as Node 24.16.0 (class, code, message), except how a long string or a null-prototype object prints in `Received …` (`backlog/runtime-js/inspect-default-format-gaps`); in a `worker_threads` Worker no `ERR_WORKER_UNSUPPORTED_OPERATION` yet (`backlog/runtime-js/worker-process-setters-not-refused`). Was `TypeError: process.umask is not a function`. Parity `process/umask-*`.
- `clearTimeout`/`clearInterval` of a `Timeout` handle follow Node v24.16.0's `clearTimeout`: it is unenrolled only while its `_onTimeout` is set, after writing `_onTimeout = null` (a nulled timer cleared and given its callback back keeps running; a getter returning a falsy value is never written, one returning a function throws on the write as in Node, at another frame); numeric ids, string ids and plain objects are not Node's yet (`backlog/runtime-js/timeout-state-not-node`); a timer with no `_onTimeout` at its tick is destroyed unrun, as `listOnTimeout` (an interval held the process forever; main threw `TypeError`); `clearImmediate()` inside the immediate's own callback leaves `_onImmediate` until it returns (Node). `-e`'s error projection reads `stack` once. The CJS rewrite's helper names skip names the file spells with `\u` escapes (`const \u0024r000000 = 7` broke `Function(…)`).
- Callback frames read as Node's (corpus rows per way rifty calls user code, ADR-0571): a `setImmediate` callback runs with the `Immediate` as `this` (`at Immediate.<anonymous>`; was `Object.fn`, `this` an internal record), `setImmediate` returns that `Immediate` and `_onImmediate` is `null` after it runs or is cleared; a `nextTick` callback is called plainly (`at <file>:…`; was `Object.fn`); `clearTimeout`/`clearInterval` null the handle's `_onTimeout`, so a cleared interval's throwing arrow reads `Timeout.<anonymous>` (was `Timeout._onTimeout`). The CJS rewrite of `Function` uses a same-length helper name: columns after it on its line are Node's (were 7 off). Where the Node fatal report is installed, an `-e` error whose `stack` getter throws is left to the report (Node's `name: message` + hint; it reported the getter's error).
- Where the Node fatal report is installed (isolate guest), an uncaught `MODULE_NOT_FOUND` from a `node <file>` entry is reported as the loader's error in Node's shape, its frame included; it printed a text stand-in built for `err.stack` hosts, doubled (`[Error: … { code … }] { code … }`).
- `fs.utimes*` with a time past 2^63 ns stores Node 24.16.0's darwin value, sign included: a numeric string below −2^63 s wraps to the top as libuv does (`'-1e306'` stored −Infinity, then −2^63 ns); otherwise ±2^63 ns. Node on Linux refuses these with `EINVAL` — compat ⚠️; parity `fs/path-nul-and-utimes-edge-times` compares them exactly on darwin hosts.
- `fs.utimes*` with a numeric string as Node: a negative one is that time (it was now), `''` is 0, `'Infinity'` is now (it threw `ERR_INVALID_ARG_TYPE`); parity `fs/path-nul-and-utimes-edge-times`.
- `fs.utimes*`/`futimes*` store Node 24.16.0's times: an invalid `Date` keeps the time (it stored NaN), a negative number is now, a huge time saturates at 2^63 ns (it stored Infinity-scale values); parity `fs/path-nul-and-utimes-edge-times`.
- A NUL in an fs path throws Node's `ERR_INVALID_ARG_VALUE` (`The argument 'path' must be a string, Uint8Array, or URL without null bytes. Received '…'`) instead of creating the name; `existsSync` answers `false` for such a path, as Node.
- `fs.symlink`/`symlinkSync`/`link`/`linkSync` and `fs.promises.symlink`/`link` are named loud members: a call throws `NotImplementedError('fs.<name>')` instead of `TypeError: … is not a function` (the VFS has no links, ADR-0050; ADR-0443 correction 2026-11-22).
- In the isolate guest (`./internal` `installNodeFatalReport()`, called by its entry; every other host keeps main's fatal text, ADR-0445 2026-11-23) a fatal error prints Node's report (`builtins/fatal-report.ts`, Node's ReportFatalException) without its `<file>:<line>` header — on no path (ADR-0445 2026-11-22 correction: V8's message location is not readable from JS): the error as Node inspects it at depth 5 (own props, `[cause]`, `[Circular *1]`, accessors as `[Getter]` never run at any depth, `<N empty items>`, `NotFound [Error]`, `[Error: x]`, `[Error]` past depth 5), user frames only (rifty's runtime frames dropped; a direct `eval` frame keeps its module as origin), the `--trace-uncaught` hint for a primitive, `null`/`undefined` and a throwing `stack` getter, the error's stack alone where inspecting it throws, and the `Node.js <version>` trailer. CommonJS frames keep native line numbers (the wrapper prefix shares line 1; the factory reads `Object.<anonymous>`; ADR-0450 2026-11-22); a CJS compile failure stays main's `ModuleLoadError` naming the file; a missing module is a plain `Error` keeping its frames, `code`, `requireStack` (was a printed-form `stack`). `./internal` exports `fatalReportText` (replaces `formatThrown`). Parity: `tests/{no-coi,browser-unit}/node-file-parity.spec.ts`, `packages/isolate-host/tests/node-file.test.ts`. CJS compile validates the source alone as a function body (a stray `}` no longer runs the rest of a file, ADR-0450 correction); a legal leading `-->` comment loads again and a CJS file keeps its BOM as Node reads it (`\uFEFF#!` is a SyntaxError, as in Node; ADR-0450 2026-11-22 N3). Cost: every CJS module compiles twice — compile CPU on 3061 real npm files 552 → 716 ms (+30%), reviewers' measurements 403 → 869 ms (real modules) and +33% load on a synthetic tree (ADR-0450 2026-11-22 cost line).
- `util.inspect`/`console` no longer run getters: an accessor reads `[Getter]`/`[Setter]`/`[Getter/Setter]` (Node's default `getters: false`; `getters: true` prints `[Getter: <value>]`), and a run of array holes reads `<N empty items>`, found from the own index keys as Node does (`new Array(2 ** 32 - 1)` prints at once). A Buffer's extra props are read as Node's custom inspect does; the fatal report (`customInspect: false`) never runs them.
- `node <file>` runs its CommonJS entry as Node's main module: `require.main` (also through `createRequire`) and `process.mainModule` are the entry module, its `id` is `.` and `parent` null; a reused in-process process drops a previous run's `mainModule`. An ES module entry leaves both unset, as Node. Loader-internal `importNodeMain`; a 3061-module require load measures unchanged (median 104 vs 103 ms).
- A process with no control port (isolate guest, no-COI command) ends an eval terminal claimed before its drain through that drain: `process.exit(n)` from a promise callback, `queueMicrotask` or `nextTick` of the synchronous `-e` run exits n, and an uncaught throw there reaches the drain's fatal path, instead of parking the drain forever with `process exit requires an active control port` on stderr. Kernel children (control port) unchanged (ADR-0342 correction 2026-11-22).
- `./internal` exports `formatThrown`, the fatal report's text for a thrown value, so the isolate host prints a guest's uncaught throw as rifty's fatal exit does (ADR-0557 §6).
- `./internal` exports `captureNodeProcessGlobals(evaluates)` for a host running Node processes in place in a reused realm: hides the console `require` mirror for the process and, for `-e`/`-p`, snapshots the globals Node's `[eval]` defines (`require`, `module`, `exports`, `__filename`, `__dirname`; one list with the installer); its restore returns the realm and names a binding it could not return.
- `./internal` exports `terminateFatal` and `isNodeProcessExiting` so an in-process host (no-COI project command) runs the process's fatal terminal for a dispatched no-listener entry/eval throw. `NodeProcessExit.fatal` restores `exitCode` as the fatal `'exit'` listeners left it before printing, then reads the status after the report as Node's TriggerUncaughtException does: a task between dispatch and terminal cannot change it, a `stack` getter's write still counts (ADR-0445 correction 2026-11-18). Unchanged for the realm traps, which run both at once.
- A fork child's IPC `'message'` hold follows `'newListener'`/`'removeListener'` meta-listeners with Node's ref count (`control.refCounted()`; `removeAllListeners` releases one ref per removed listener, as Node's per-listener `'removeListener'`, so a guest hook removing listeners mid-add keeps the hold; after `removeAllListeners()`/`removeAllListeners('newListener')` a later listener does not hold), as Node's `setupChannel` (ADR-0448 correction): `process` keeps the inherited `on`/`addListener`/`off`/`removeListener` (`=== EventEmitter.prototype.*`), and `EventEmitter.prototype.on.call(process, 'message', fn)` holds too. `process.stdin` aliases `on` to its flow-starting `addListener` (Node's Readable shape); `readline` close detaches its input through `removeListener`.
- Nested-Worker fs relays forward `fs.readFileHead`/`fs.readChunk` upstream (`ChunkedReadSource`, `readFileHeadReplyOf`/`readChunkReplyOf`) instead of re-reading the whole file per relayed request: a grandchild 14 MB read drops from 6.9 s to 0.14 s locally (esbuild-wasm service start under Vite; ADR-0365 correction).
- Every guest `process` (owner, kernel and no-COI children, same-realm child) carries Node's own `Symbol.toStringTag` brand: `String(process)` is `[object process]`, so brand-based Node detectors (pdfjs-dist / pdf-parse `isNodeJS`) take their Node branch; the same-realm child's `process` also owns `versions` (ADR-0345).

- Forward `control:kill-tree` `cascade` to the descendant authority; a missing or non-boolean bit is a loud self-exit (ADR-0548).

- Preserve Buffer chunks on process.stdin after merging shared descriptor reads with no-COI children.

- Preserve immediate fork disconnect and send ordering; match Node24 parent-disconnect terminal events.

- Transport complete numeric Stats fields from VFS; upstream no-COI esbuild can resolve build files.

## [Unreleased]

- `util.inspect`/console print negative zero as `-0`, as Node.
- The spec-less process's fd 1/2 resolve a byte sink per write: `setDefaultProcessOutputSink` (`./internal`) routes the exact bytes (isolate host, ADR-0557); unset keeps the console fallback. `./internal` also exports `handleRealmUncaughtError`/`handleRealmUnhandledRejection` for a realm without `error`/`unhandledrejection` events.
- `node:zlib` ceilings name their way out: every export throwing `NotImplementedError` carries a reason with its working async alternative — `*Sync` → the async one-shot (`zlib.inflateSync` → `zlib.inflate(buf, cb)` / `util.promisify(zlib.inflate)`), unimplemented streams → buffer then the one-shot, `unzip*` → `gunzip`/`inflate` by header — or states there is none (brotli, zstd, `crc32`). `notImpl`/`unsupportedClass` require the reason; the closed 37-export table is pinned against the module's actual throwing exports. Ceiling reason corrected from "no honest sync path" to "not implemented yet; engine choice tracked in backlog" (ADR-0159 / ADR-0178 correction 2026-11-18).

- Node decode surfaces keep a leading UTF-8 BOM: `fs` encoded reads and `createReadStream({ encoding })`, `string_decoder`, `readline`, `process.stdin.setEncoding`, `execSync` encoded output, `digest('utf8')`, Buffer paths, spec-less default process stdout/stderr. One-shot decodes use io `bytesToString`; COI `execSync` failure message carries the child stderr verbatim (no trim). `stream/consumers` `text()`/`json()` follow Node: string chunks verbatim, byte chunks through one default `TextDecoder` as they arrive. Module loader unchanged (`.json`, `package.json`, ESM still strip, as Node).

- Guest Fetch instances and `markAsUncloneable` graphs throw Node's `DataCloneError` (code 25) on `structuredClone`, realm/`MessagePort`/`Worker`/`parentPort`/`BroadcastChannel` `postMessage` (kernel and same-realm workers): tags on ordinary objects and real Errors throw as Node, intrinsics ignore theirs; nested data properties, spoofed prototypes, Map/Set entries and Error `cause` included. One side-effect-free admission walk (`internal/clone-marks.ts`, realm-global marks shared across bundles) runs ahead of the native clone, which always gets the original graph; wrapped clone surfaces touch only captured primordials and forward a read transfer list as a primordial-only iterable. Declared gaps: a tag behind a getter is not seen (compat ❌); a tag on a host object is honoured where Node ignores it, and a getter deleting a later tagged sibling still throws (compat ⚠️) (ADR-0541).

- Child stdin retains only dispatched transport writes; corked buffers no longer keep an unreferenced parent alive, including a corked successor after an active write.

- Async explicit process exits retain their drain status without leaking an internal exit signal as a browser error (ADR-0445).

- CJS with a standalone first-line strict directive preserves source positions without a stack hook, including frozen guest hooks; stock esbuild validation points at original source. Other CJS shapes retain the recorded +2-line gap.

- File stdout initializes lazily through the current fs.writeSync; inherited child output uses captured descriptors (ADR-0544).

- fs consumes real stdio descriptors; kernel stdin supports synchronous reads, async reads share process.stdin consumption. hrtime and crypto retain platform sources when guests replace the globals (stock esbuild-wasm 0.21).

- Stock Node guest prerequisites: stdio write callbacks/encoding; ChildProcess and pipe references; synchronous named workerData/execFileSync refusals; complete VFS-backed numeric Stats (ADR-0540).
- Early Fetch preload no longer caches the fallback `node:process`: child IPC, stdio and Worker construction observe the seeded child process. JS Fetch classes serialize own enumerable properties through advanced IPC as Node (ADR-0541).

- Pre-aborted Fetch preserves abort priority and unstarted body cancellation; collected Responses leave retained errored bodies undisturbed. Locked bodies with custom cancel reject `fetch.abortBodyState`; active upload abort retains Node's continued-read behavior (ADR-0541).

- `process.emitWarning` supports string/Error overloads, nextTick events, default stderr and deprecation controls; lowercase `Request` method `patch` now warns once instead of crashing. Warning-file redirection remains a named unsupported feature (ADR-0541).

- Guest `fetch()`/`new Request()` reject relative URLs as Node (`TypeError` "Failed to parse URL …"), no browser-base-URL exception. Rifty infrastructure resource I/O (wasm, lib.d.ts, npm/eddy, owner assets) goes through `@riftydev/io` `fetchHost`; `node:http` egress through `fetchNodeNetwork` (ADR-0541).

- Native Node embedding no longer stays alive after importing the immediate scheduler: its MessagePort references follow pending immediates; cold QuickJS preload exits normally.

- Node guest `Request`/`Response`/`Headers`/`FormData` now use undici 7.25.0 (Node 24.16.0): Hono header retention, multipart/File bodies, clone/tee, locking/bodyUsed and detached reads match live Node. One network stream/ref replaces native Body wrappers; unsupported browser wire headers/dispatchers/opaque responses reject explicitly. VM headers preserve semantic Proxy identity. ADR-0541.
- Wait for child bootstrap readiness before transferring init ports; dynamic host wrappers retain startup messages.

- No-COI Node children use isolated Workers and live owner FS via SW; support child ref/unref, transported stdin Buffers, spec stdio write callbacks and async fs.read(0) (ADR-0539).

- `os.homedir()` keeps an explicitly empty `HOME` (`''`), as Node; `os.tmpdir()` still falls through empty `TMPDIR`/`TMP`/`TEMP`.

- `os.userInfo().homedir` is the account home `/home/rifty` regardless of `$HOME`, as Node (ADR-0531); stale exit-signal rejections recorded before a reused process's reset are dropped too.

- An exit signal from an earlier invocation of a reused process (no-COI) no longer ends the current one when its late `unhandledrejection` arrives: after a failed `vite build`, the next build runs (ADR-0530 correction).

- Guest location (ADR-0531): `process.cwd()`, module paths and diagnostics use the public project root (default `/home/project`); `os.tmpdir()`/`os.homedir()` follow `TMPDIR`/`HOME` as Node (default `/tmp`, `/home/rifty`), both existing and writable; a cross-mount rename fails `EXDEV`.

- **Breaking:** `trackKeepalivePromise` is no longer exported (ADR-0530): its only consumer was the removed Vite CAC hook; detached work keeps the loop through its own counted handles.

- `installHostAsyncKeepalive()` (ADR-0529): a pending Blob/File body read, `fs.openAsBlob` result read, `WebAssembly.compile`/`instantiate`, `SubtleCrypto` call or in-guest `Response`/`Request` Body consumer (clones and `Response.json()` included) holds the child realm until it settles, a global `WebSocket` until its `close`, a `BroadcastChannel` until `close()` (Node's `ref()`/`unref()` added) — such programs no longer exit silently before printing Node's result. Guest-stream bodies and unread `blob.stream()` hold nothing; constructor identity and method names stay Node's. Declared gaps: native-internal body stream reads, `navigator.locks`.

- Carry the sandbox registry connection on command requests (toolchain protocol v6). Error cause projection avoids guest accessors, bounds prototype inspection and retains native DOMException details; failed serialization no longer strands runBin on a cause getter.

- Forward native startup/snapshot progress with existing peer/request guards; distinguish observed OPFS contention under the host deadline and retain native causes (ADR-0486).

- Advanced IPC captures optional Float16Array behind an explicit availability guard, preserving its value table on capable hosts and ES2022 startup without it (ADR-0481).

- Advanced IPC refuses own/inherited view constructor accessors before dispatch instead of sending stale bytes; data constructors and Buffer branding remain (ADR-0480).
- Rejected Worker construction leaves owner stdio listeners untouched: snapshot env before piping; keep workerData after stdio/id allocation, undo pipes when its getter or stdio setup fails. `env: null` inherits the parent environment, as in Node.
- `fork` spreads `execArgv` before compiling startup options, preserving Node's TypeError for non-iterables.

- `awaitDrain` settles with the active process's first exit terminal (`exit()`, a fatal rejection, a throwing `uncaughtException` listener), not only a recorded rejection (ADR-0445 note 2026-09-25): an in-process host without a control port (no-COI command, runBin) now sees exit 7 / an in-handler `exit(n)` instead of draining on to a natural exit 0, and no later task of that process runs. `activeRefs` is on `./internal`.
- A runtime fatal exit (no-listener unhandled rejection, throwing `uncaughtException` listener) keeps the error it ended the process for as the exit signal's `cause` (ADR-0445), so an in-process host still names a declared gap behind it.
- `vm.constants` is Node's frozen null-prototype pair of symbols (`USE_MAIN_CONTEXT_DEFAULT_LOADER`, `DONT_CONTEXTIFY`), also a named ESM export; `createContext` / `runInNewContext` / `Script#runInNewContext` with `DONT_CONTEXTIFY` throw `NotImplementedError('vm.createContext.DONT_CONTEXTIFY')` after Node's option validation, so jsdom under vitest `environment: 'jsdom'` fails named instead of a bare `TypeError` (ADR-0464).
- The inherited-stdin hook key is registered (`Symbol.for('rifty.runtime-js.process-stdin-inherit.v1')`): in a production realm the process and `child_process` are separate runtime-js copies, so a default-stdio `fork` fell back to a `'data'` listener on the parent's stdin and held the parent forever after the child exited.
- `fork` and `worker_threads.Worker` start children with Node's `-r`/`--require`, `-C`/`--conditions` and `--experimental-import-meta-resolve` (separate and `=` spellings; vitest 4.1.11's pool `execArgv`), ADR-0449: one compiler (`internal/node-startup-options.ts`) names every other token in `NotImplementedError('worker_threads.Worker.execArgv' | 'child_process.fork.execArgv')` before a thread id, hold or spawn (a Worker's operand errors are Node's `ERR_WORKER_INVALID_EXEC_ARGV`, a truthy non-array `ERR_INVALID_ARG_TYPE`; same-realm non-empty options throw `….same-realm`). Node entry bootstrap moves to v6: program and worker-thread launches carry the exact tokens (`process.execArgv`), the pre-entry hook installs one realm record, the resolver adds the user conditions to every resolution, `runNodeEntry` runs preloads from the cwd before the entry, and `import.meta.resolve(spec, parent)` honours `parent` under the flag. Worker inherits its parent thread's launch options; fork defaults to the public `process.execArgv` minus the eval pair (`builtins/process-public.ts` is the one `node:process` selection). `Worker#stdout`/`stderr` are Node's Readables (`builtins/worker_threads-stdio.ts`), auto-piped into the parent's process streams unless `stdout`/`stderr: true`, ended right before `'exit'`; `stdin` is `null`, `stdin: true` throws `worker_threads.Worker.stdin`; the non-Node `'stdout'`/`'stderr'` Worker events are removed. v5 envelopes are rejected.
- A live `worker_threads.Worker` holds its parent (ADR-0446, `internal/worker-reference.ts`): own `Symbol(kHandle)` / `Symbol(kPublicPort)` reference objects (`ref`/`unref`/`hasRef`, one keepalive ref each), `Worker#ref()`/`unref()` through both and returning `undefined` (was the Worker), the public port referenced by `'message'` listeners and released by `removeAllListeners`, both released and `null` before `'exit'`; napi-rs's `ref` neutering keeps rolldown's pool from holding its parent. In a kernel worker realm, `parentPort` is referenced by its `'message'` listeners / `onmessage` and `ref()`, released by their removal, `unref()` or `close()`. A failed start or peer error emits `'error'`, then `'exit'` 1 a microtask later, releasing both holds even when the `'error'` has no listener (it is the parent's uncaught exception first, also for a peer error, which the kernel's teardown used to rethrow after `'exit'`, and a same-realm load failure that used to reject; no `'exit'` if it ended the parent; Node's `'exit'` placement here varies with loop timing, rifty takes an unloaded Node run's order). `execSync` honours `encoding` (any but `'buffer'` returns a string, as Node's `spawnSync`).
- A Worker child inheriting stdin (fork's default stdio) reads the parent's input through the stdin reader instead of a `'data'` listener, so the parent's `process.stdin` stays unread and no longer holds the parent after the child closes (Node's shared fd 0; `builtins/process-stdin-inherit.ts`).
- `fork(…, { serialization: 'advanced' })` works (vitest 4.1.11 forks pool): each message is the sending realm's structured clone over the existing IPC lane, with Node's v8-serializer rules where the browser differs (views copied to exactly their bytes, `Buffer` brand kept, SharedArrayBuffer and refused values throw Node's plain `Error`); platform objects, detached buffers and an own accessor beside a view throw `NotImplementedError('child_process.serialization.advanced.<kind>')` (ADR-0448, `internal/node-ipc-advanced.ts`). `serialization` is validated as Node's `ERR_INVALID_ARG_VALUE` in `spawn`/`fork`; top-level `send()` refusals in both serializations carry Node's `Received …` text; an advanced fork child is held by its `'message'` listener like JSON. Node entry bootstrap moves to v5 (`launch.ipc: 'advanced'`); v4 and older are rejected.
- Node process lifecycle (ADR-0445, `builtins/process-lifecycle-events.ts`): uncaught errors (timers, `setImmediate`, fs/zlib/`util.callbackify` callbacks, `nextTick`, the entry) and unhandled rejections reach `uncaughtExceptionMonitor`/`uncaughtException`/`unhandledRejection` listeners before any terminal path, with Node's origins and `UnhandledPromiseRejection` wrap; no listener → `'exit'` 1 then the existing loud path, a rejection's stderr + exit request (`exitCode ?? 1`) at the trap, so an `exit()` in a task that runs after it never overrides it (a callback queued before Chromium's `unhandledrejection` task still runs first); a throwing listener → stderr + status 7. `exit()` follows Node: `'exit'` once, no argument = `exitCode`, status read after the listeners, one kernel exit request. `NodeProcess.exitCode` is `number | undefined` (unset reads `undefined`); new `resetNodeProcessExit(process)` on `./builtins/process`. `awaitDrain` settles one host task after the first zero-ref sample, so a late Chromium `unhandledrejection` never lets the drain settle as a clean exit 0.

- `fs.statfsSync`, `child_process.spawnSync` and `process.memoryUsage` (+ `memoryUsage.rss`) exist with Node's descriptor, so vitest 4.1.11 / tinyexec named imports link and `process.memoryUsage.bind(process)` works; every call throws `NotImplementedError('<module>.<member>')` (ADR-0443, `builtins/loud-members.ts`). The internal `StatOptions` type moved from `fs.ts` to `fs-stats.ts`; `tests/published-dts.test.ts` builds the package d.ts and type-checks it without `@types/node`.

- Register `node:path/posix` / bare `path/posix` as `require('node:path').posix` itself; `node:path/win32` stays an unregistered builtin miss.

- `process` owns `cwd`/`chdir`/`hrtime`/`uptime`/`exit`/`kill` (writable, enumerable, configurable) and an enumerable non-configurable `exitCode` accessor, as Node: `import { cwd } from 'node:process'` links, detached `exit`/`kill` act on their process; the `stdout`/`stderr` writer moved to `builtins/process-stdio-writer.ts`.
- CJS/ESM Function guards admit global writes/defines/deletes with non-folding computed keys (vitest 4.1.11, undici); the key is checked at Node's coercion and only `'Function'` throws the existing ceiling, at the write (ADR-0444). `delete` operands that are not references, and `delete globalThis?.Function`, no longer bypass the guard.
- Node child realms give `MessagePort` Node's `ref`/`unref`/`hasRef`: a referenced port is a counted keepalive handle until unref or either pair end closes (emnapi napi async work, rolldown wasm32-wasi). Global and `worker_threads` `MessageChannel` are one recording Proxy; moving a referenced pair or referencing a split pair throws by name (ADR-0447).
- `vm.runInThisContext` / `vm.Script` honour int32 `lineOffset` / `columnOffset` in stacks and guest `Error.prepareStackTrace` CallSites via one owned stack-hook accessor; offsets validate as Node on every `vm` entry point; sandbox offsets stay named gaps (ADR-0450).

- `vm.runInThisContext` / `vm.Script` name a script by its own `sourceURL` comment as Node does (offsets dropped from line/column, kept on enclosing getters); `Script` sandbox runs check the context before the offset gap; a frozen `Error` is a named gap (ADR-0450).

- A vm script evaluated while V8 formats another stack (inside a stack hook or a formatter's getter) gets the same own-`sourceURL` / filename naming: V8 skips the probe's hook there, so the name comes from V8's own rendering of the probe frame (ADR-0450).
- Sort copied recovery/toolchain snapshots with ES2022 builtins; preserve input order and deterministic output.

- Reject failed toolchain storage boot through structured terminal errors; preserve native cause without misreporting a Worker crash (ADR-0476).
- Preserve native WebAssembly identity in no-COI guests; remove lexical Memory guards and reject unsupported toolchain Worker construction synchronously (ADR-0470).

- Clarify capability sufficient as passive Worker/ServiceWorker presence, not startup proof.

- Emit canonical legacy/corrupt OPFS startup diagnostics before readiness; never expose native corruption payloads (ADR-0432).

- Retire invocation watcher and promise-timer abort callbacks with their existing timer owner (ADR-0422).

- Add structured FS RPC with checked persistence receipts (console eval keeps reporting evaluation only), console-only eval result typing and command protocol v5; preserve recovery mutations and clear completed Node invocation timers.
- Carry fatal toolchain cause on its terminal frame; allow the serialized owner to take a reported rejection without clearing handles (ADR-0423).

- Carry validated snapshot requests and optional-registry saved opening through existing toolchain operation/recovery ownership.

- Carry preboot storage options through native Worker metadata; configured handshake timeout terminates pending workers/calls and ignores late readiness (ADR-0419).

- Migrate Node entry bootstrap to v4 for optional host SQLite configuration; reject prior versions atomically (ADR-0416).

- Reject unreadable acquired OPFS preload through Worker-error settlement, including pending eval/fs calls; unavailable-root memory fallback stays intact.

- Toolchain protocol v3 adds validated open activation and composes the guarded Worker filesystem before module loading.

- Remove esbuild-specific realm API/key; exact CJS identity now belongs to registry (ADR-0384).
- Drain accepts a caller-owned live-handle query; listening ports prevent early completion/eval flush while terminal failures still win (ADR-0385).

- Resolve VM overrides from native Worker construction metadata before boot;
  rewrite skips QuickJS preload. No-COI toolchain realm defaults to rewrite,
  generic remains quickjs; existing env/global precedence retained (ADR-0383).

- Load the real TypeScript eval classifier only after Acorn rejects the source;
  JavaScript-only workers no longer eagerly download it with ESM splitting.
  Compiler chunk load failures throw with their original cause (ADR-0380).
- Keep `autoDiscoverTsconfigPaths` behind explicit `await preloadTsconfigPaths()`;
  unprepared opt-in throws `TSCONFIG_NOT_READY`, explicit maps remain immediate.
  ADR-0382 overturns ADR-0380 D1 after finding the existing example consumer.
- Generate a pinned, lexically browser-scoped real compiler so late loading
  cannot mistake installed Node globals for a native host (ADR-0381).

### Fixed

- Successful no-COI restore labels recovery with its current backend, preserving acknowledged bytes through repeated OPFS/memory transitions.

- No-COI writes reuse untouched recovery bytes; same-OPFS restore omits file payloads while preserving detached snapshots and backend-flip recovery.

### Added

- Toolchain protocol v2 supports exact resident-bin start plus a host-held
  binding/file activation snapshot restored into a replacement Worker
  (ADR-0377); v1 peers fail during handshake.

- Runtime Worker protocol carries the ADR-0375 toolchain handshake and
  install/run-bin results through its existing correlation owner, including
  exact protocol/backend decoding and Worker crash/disposal/clean-close
  settlement.

- **Measured child-FS sync-RPC hot path.** The completed one-hop/binary-request
  goal carries baseline, post-I1, and post-I2 two-lane Chromium artifacts while
  retaining strict owner freshness and no child cache.

- **Binary hot owner-FS requests (ADR-0366).** `exists`, `stat`, `statOrNull`,
  `readFileHead`, and `readChunk` now send exact UTF-8 path/range payloads via
  `KernelSyncApi.callBinary`; readdir and every mutation remain JSON.

- **Single-hop small-file owner reads (ADR-0365).** Supervised children now
  receive total size + the first 256 KiB in one binary `fs.readFileHead`
  response. Empty and small `readFileSync` calls use one sync-RPC round-trip;
  larger reads continue from the first unread offset, with no cache or bypass.

- **QuickJS host asset bootstrap API (ADR-0352).**
  `@riftydev/runtime-js/install-process` exports `QUICKJS_WASM_URL_ENV` so a
  browser host can publish its bundler-owned WASM URL before Node pre-entry.
- **Node 24 synchronous `require(ESM)` (ADR-0348).** Plain-JS graphs now share
  one import/require job with Node namespace, `"module.exports"`, TLA, cycle,
  race, resolver, and statically detected CJS re-export semantics;
  `process.features.require_module` is `true`.
- **Vite builtin named imports.** `node:fs/promises` exports its shared
  `fs.constants`; `node:util` exports `formatWithOptions`, threading the existing
  inspect-options contract through Node's formatting rules, and Node 24's
  `parseEnv` with exact dotenv parsing semantics; `node:worker_threads` exports
  the real host `MessageChannel` constructor with exact global identity;
  `node:child_process` exports spawn-owned `execFile` with Node callback,
  error, timeout, `maxBuffer`, encoding, and custom-promisify semantics.
- **Exact Node v24.0.0 `process.release` identity (ADR-0345).** Every owner and
  spawned process gets an isolated, descriptor-faithful non-LTS release object.
- **Node 24 CommonJS eval identity (ADR-0339).** `node -e` and `node -p` run
  one loader-owned, unwrapped `[eval]` script with entryless argv, exact
  `execArgv`, cwd-anchored resolution, detached cache identity, and natural-exit
  result printing. Explicit `--input-type=commonjs` retains that identity while
  disabling Node's implicit TypeScript stripping.

- **Finite eval drain handoff (ADR-0342).** Runtime consumers can release a
  pending eval drain when a listened-server branch wins; later exit, error, or
  rejection still prints and terminates exactly once.

- **Worker-backed `child_process` plan and Node IPC (ADR-0326).** Recursive
  `spawn`/`fork` runs a fresh owner-FS Worker with validated stdio/default-JSON
  IPC and nodemon's finite `ps`/`SIGUSR2` forms; other forms stay loud gaps.
- **One CJS module record owns Node metadata and lifecycle (ADR-0325):**
  parent/children, cycles, cache identity, `loaded`, and failed-load unlink.

- Owner `fs.*` sync-RPC handlers now publish every write, mkdir, remove,
  metadata update, rename, and copy through the optional shared VFS mutation
  guard; async guards defer the reply while unguarded calls stay synchronous
  (ADR-0276).
- **Flowing process stdin and Node TTY resize (ADR-0225/0230).** Seeded
  `process.stdin` now has real pause/resume, split-UTF-8 decoding, explicit
  ordered EOF/end, and stream-returning `setEncoding`. TTY stdout/stderr expose
  live `columns`/`rows`/`getWindowSize()` and emit stream `resize` before
  process `SIGWINCH`; logical IPC disconnect no longer kills that control path.
- Realm-local exact esbuild CJS-outer slot with typed publish/read APIs. The
  runtime owns identity across Vite imports without cloning esbuild's API
  object (ADR-0226).

### Changed

- The repo-only loader composition seam accepts exact builtin overrides for one
  installed-bin generation (ADR-0378); normal public loader behavior is
  unchanged.
- Contextual loaders bind `node:module.createRequire` to their own generation
  instead of replacing the realm-global ordinary-loader fallback (ADR-0379).

- The repo-only `./internal` composition seam now ships in packed JS and
  declarations for the SDK + Workbench no-COI Worker; the public root still
  exposes no toolchain controller or protocol.

- Sandbox toolchain controller/protocol stays on the repo-only internal seam;
  the published runtime root exposes no admission-bypassing control plane.

- **Entry-scoped runtime bindings (ADR-0371).** Node-entry v3 validates and
  freezes exact `{adapterId, packagePath}` rows in its existing clone metadata;
  recursive launches inherit them without a new channel or process-visible
  environment field.

### Fixed

- Toolchain request snapshots copy own data descriptors instead of invoking
  inherited iterators or Proxy getters; acknowledged root-relative writes use
  the same root-normalized path as the Worker VFS.

- Sandbox toolchain `WebAssembly.Memory` preserves native descriptor getter
  order/cardinality and consumes stateful `shared` once before its named gap.

- The toolchain realm applies WebIDL ToBoolean to `WebAssembly.Memory`'s
  `shared` descriptor through its lexical guard, so truthy numbers/strings join
  literal true without replacing the Worker-global constructor.

- Toolchain peer clean-close, dispose and crash settle pending eval, fs and
  toolchain calls through one owner. CJS, ESM, REPL and installed bins reject
  own/inherited/accessor shared WebAssembly memory before native construction
  while non-shared native identity remains unchanged.

- Selected toolchain Worker realms warn once for same-realm
  `child_process.spawn`; `os.cpus()` and `availableParallelism()` report one.
  Generic explicit no-COI sandboxes retain their prior hardware report and no
  new spawn warning. Multiline async REPL expressions settle before
  `runtime.eval()` resolves; toolchain boot captures native timers before the
  dynamic runtime entry installs tracked timer globals.

- Same-realm spawned children now bind one private Node-compatible console to
  their stdout/stderr pipes; global console and both module aliases share it.

- Worker-realm TextDecoder compatibility now keeps its unconditional patch in
  non-isolated browser realms while safely passing private inputs when the
  `SharedArrayBuffer` global is absent.

- Owner-backed `fs.*` calls now rehydrate the `VfsError` prototype erased by
  SyncRpc's JSON error frame before reaching `node:fs`, preserving exact Node
  `code`/`errno`/`syscall`/`path` shaping for missing, directory, and
  traversal-through-file reads.

- Kernel-backed `worker_threads.Worker.terminate()` now uses an immediate
  physical kill, preventing emnapi pthreads from running after their creator
  has torn down shared N-API state during a failed Vite build.

- Runtime-global QuickJS and live Express/SQLite smokes now run in bounded
  physical children, keeping guest process globals and `MessagePort` handles
  out of Vitest's task-update IPC realm.
- Detached fetch keepalive now makes Chromium's
  `WebAssembly.compileStreaming` / `instantiateStreaming` an unconditional
  whole-realm, Promise-rejected `NotImplementedError` gap. Arbitrary
  Response/PromiseLike internal-slot consumption can no longer bypass
  keepalive tracking or silently hang a finite child (ADR-0158 correction).
- `node:stream` core constructors are callable like Node: legacy inherited
  receivers receive their non-default options and usable stream state, while
  no-`new`, modern subclassing, prototype, and static identity stay intact
  (ADR-0353). This restores memfs-backed webpack asset reads.
- Browser QuickJS preload now threads the host-published URL and owner-fetched
  tracked bytes through upstream `wasmLocation` / `wasmBinary`, cancelling HTTP
  fault bodies before exact failure. It shares one promise/module across
  duplicate same-realm bundles, drops a rejected promise so boot can retry, and
  keeps native package artifact resolution and explicit location-only overrides
  after guest Worker globals replace `process` (ADR-0352).
- `installNodeRuntime` returns QuickJS readiness only for Node workers selecting
  that engine; WASI and rewrite workers remain synchronous (ADR-0351).
- Static direct `eval('(specifier) => import(specifier)')` importers now stay on
  the constructing CJS/ESM module's VFS resolver, including importers created
  inside the routed `Function` constructor. Indirect, aliased, global, and
  dynamic-scope eval forms retain their directed ceilings.
- Routed `Function` analysis no longer mistakes ordinary opaque calls in
  generated Tapable hook bodies for derived Function-constructor execution;
  statically known import-bearing constructor arguments remain loud.
- **Webpack `vm.createContext` policy parity.** Context names are accepted as
  metadata, and the QuickJS realm now enforces Node's
  `codeGeneration.strings` / `codeGeneration.wasm` controls without changing
  guarded intrinsic descriptors, statics, prototypes, or native-source shape.
  First contextification owns the policy; option access order and validation
  codes match Node. The rewrite opt-in stays loud when either disabled policy
  cannot be enforced.
- Public `spawnRuntime` Worker crashes now stay owned by the runtime controller
  after it rejects pending calls and publishes stderr/exit, instead of also
  rethrowing the same error into the creator global.
- **`path.join` preserves Node's trailing-separator identity.** Dot-relative and
  directory joins now retain a final `/`, so Vite `base: './'` emits usable
  `./assets/*` references instead of `.assets/*`; `path.normalize('.')` also
  remains relative instead of inheriting the VFS root sentinel.

- Trusted process identity now survives duplicated production Worker bundles,
  so recursive children keep the owner PID authority and publish preview state
  (ADR-0334).

- Same-realm `child_process` now preserves the child's trusted `process`
  identity through async callbacks, child-bound builtins, nested children, and
  `worker_threads`; owned async work keeps the child live until it settles.

- A kernel-backed `worker_threads.Worker` now surfaces physical peer death as
  `error` followed by `exit(1)` instead of remaining permanently live.

- Recursive `execSync` workers reject physical peer death instead of leaving
  the parent SAB call blocked forever.

- Root-dispatched `execSync` children stay on the local process authority;
  nested serving realms still federate through their published upstream.

- Worker-backed `child_process` no longer falls back beside the parent for a missing cwd entry.

- **TS transform provenance matches ADR-0316.** `transformSource` remains a
  provider-neutral async injection seam: Node parity supplies exact host
  `esbuild@0.28.0`, while Workbench product esbuild is proved separately through
  the registry-owned browser adapter. runtime-js does not invoke a bundled
  preview1 guest or own product esbuild bytes.

- Caught CJS `MODULE_NOT_FOUND` errors now expose Node's `Error` name while
  retaining `code`, message, and `requireStack`; internal directed loader errors
  keep the `ModuleLoadError` name.

- **CJS specifiers stay path-only.** `require()`/`require.resolve()` never URL-
  dispatch a string: URL-looking names use the ordinary alias, `baseUrl`, file,
  and package pipeline. They can load a matching filename/package; an ordinary
  miss is `MODULE_NOT_FOUND`, never `UNSUPPORTED_PROTOCOL`. ESM keeps WHATWG
  case-insensitive URL semantics (parity `modules/require-url-specifier-strings`).

- **Bare resolution follows Node's ordered candidate pipeline.** Each generated
  `node_modules` directory applies package `exports`, raw file resolution, then
  directory resolution. Loose files beat same-name directories, exports targets
  are exact and terminal, nested `node_modules/node_modules` paths are skipped,
  trailing directory segments do not extension-load, and `main: "."` falls back
  to the package index. Blocked exports report `ERR_PACKAGE_PATH_NOT_EXPORTED`
  (parity `modules/require-bare-file-package`).
- Bare file-vs-directory selection uses the captured string suffix primordial;
  guest mutation of `String.prototype.endsWith` cannot alter resolution.

- **tsconfig `baseUrl` follows TypeScript's full path grammar.** One TypeScript-
  owned predicate now excludes URL roots, drive roots, UNC/backslash roots, and
  dot-relative names while retaining opaque/single-slash schemes and drive-
  relative names. A real-TypeScript differential suite covers Classic, Node10,
  Node16, NodeNext, and Bundler; `paths` aliases remain independent.

- **Worker entry validation has one Node-ordered boundary.** String entries must
  be absolute or start `./`/`../`, relative paths snapshot construction-time cwd,
  invalid strings throw `ERR_WORKER_PATH`, invalid types throw
  `ERR_INVALID_ARG_TYPE`, and URL objects outside the supported `file:`/`data:`
  schemes throw `ERR_INVALID_URL_SCHEME` before a thread id is allocated. File
  URL objects (including cross-realm/Node URL-shaped values) keep decoding; data
  URL objects are accepted synchronously then hit the explicit execution gap.
  `eval: true` is likewise loud, never treated as a path (backlog
  `runtime-js/worker-eval-data-url-entry`).

- Node-entry program and worker-thread bootstrap metadata can carry one
  validated host-only remote-FS root. Nested `worker_threads` and recursive
  Node entries inherit it while guest argv, cwd, and environment stay public.

- **Parent `worker_threads.Worker` events are EventEmitter-only (ADR-0270).**
  Assigned `onmessage`/`onerror` expandos stay inert like Node instead of
  receiving every frame a second time. This prevents emnapi's Node bridge from
  spawning duplicate pthreads with one `startArg`; MessagePort callbacks remain
  supported.

- **Node-compatible `require.extensions` suffix dispatch (ADR-0294).** One
  shared table now publishes loading state before accessor reads, selects the
  longest registered basename suffix, and falls back to the current `.js` hook.
  Selection, validation, and invocation ignore poisoned guest primordials;
  replacements own JSON/text, and the replaceable `.node` default loudly
  rejects native addons. Exact thrown values, retry cleanup, and
  `_compile(source, filename)` anchoring match Node.

- **POSIX path/file-URL conversion now has one runtime owner.** `node:url`
  resolves relative paths against runtime cwd, preserves trailing separators,
  encodes reserved bytes and lone surrogates like Node, and reports Node error
  codes for host/scheme/encoded-separator failures. Filesystem, module, Worker,
  resolver, and `import.meta` paths reuse the same codec instead of silently
  decoding or emitting different identities. Public scheme dispatch is
  ASCII-case-insensitive without changing the rest of the specifier.

- **Node-entry launch roles no longer leak through `process.env` (ADR-0267).**
  A versioned URL-entry bootstrap carries the cloned host runtime snapshot plus
  each fresh program/worker-thread role. Recursive `execSync` and
  `worker_threads.Worker` now keep omitted/explicit guest env snapshots exact;
  a valid Node-entry protocol outranks guest WASI-shaped keys, while worker
  thread id/data and TTY metadata stay out of band. Versioned payload, launch,
  and terminal records reject extra fields before use.

- **Dedicated URL entries can apply validated PTY launch metadata before user
  code without reconstructing `process` (ADR-0267/0272).** Custom entries start
  non-TTY, then use one exact-own typed snapshot; former `RIFTY_TTY_*` names
  remain ordinary guest data. Live resize stays intact, and a resize racing the
  URL import is retained on the process instance and wins over the older launch
  grid even when kernel and URL entry use separate bundle copies.

- **Every Node stdin entry path keeps unsupported pull/raw APIs loud.** The
  runtime-owned seeded reader now throws surface-specific `NotImplementedError`
  for readable listeners, `read`, `pipe`, async iteration, and `setRawMode`,
  while preserving real flowing data, EOF, pause/resume, and UTF-8 decoding.

- **Fallback child-process stdout/stderr declare their push-fed read hook.**
  Handle/Worker events remain the only producer while the base Readable now
  correctly loud-throws for genuinely missing `_read` implementations.

- **CJS imports now share one cached import job and record-owned
  namespace.** `default`/`module.exports` preserve the exact outer, named
  values snapshot once, require/import order and in-flight self-imports converge
  on the final exports, failures stay cached only for import, and coherent
  invalidation starts a new generation.

- **PR #115 root-cause round (2026-07-06), class kills over point fixes:**
  - `open(2)` flag×target error lattice pinned WHOLE against real Node
    (parity `fs/open-flag-target-matrix`): `O_CREAT|O_DIRECTORY` is `EINVAL`
    before any target inspection (was ENOTDIR/EEXIST/ENOENT/OK per target;
    verified node v24 linux AND darwin).
  - Gap-throw ordering rule (observable-order axis): `NotImplementedError`
    fires only where Node would SUCCEED. `fs.watch` on a missing target is
    `ENOENT/watch` even with `encoding:'buffer'`; an invalid encoding VALUE is
    `ERR_INVALID_ARG_VALUE` before existence; the stat-family `bigint` gap
    (`statSync`/`lstatSync`/`fstatSync` previously ignored it SILENTLY while
    promises threw — sibling-drift) now fires at the one `shapeStats`
    boundary, after ENOENT/EBADF.
  - `fs.watch(path, null, listener)` accepted (Node default options);
    `watchFile` interval validated by Node's uint32 rule
    (`ERR_OUT_OF_RANGE` for NaN/fractional/Infinity/negative, 0 valid).
  - `fs.watchFile` listeners receive the SAME `Stats` class `statSync`
    returns (extracted to `fs-stats.ts`) — the bespoke `StatsLike` twin
    (number `mtime`, no `mtimeMs`/`isSymbolicLink`) is gone.
  - Stream string-options overload honored end-to-end
    (`createReadStream(p,'utf8')` emits strings, `createWriteStream(p,
    'base64')` decodes string writes, per-write encoding overrides, `end`
    inherits the default); invalid options/encodings rejected synchronously
    Node-shaped. Parity `fs/stream-string-options-encoding`.
  - Write-stream `destroy()` reworked onto Node's write-DISPATCH boundary
    (parity `fs/write-stream-destroy-events`, all micro-timings + file
    contents): pre-open/inside-open-turn writes are discarded silently (no
    bogus `'error'` that crashed `ws.write(data, cb); ws.destroy()` via the
    no-listener throw), an in-flight burst LANDS its bytes and emits
    `'error'`, a flushed stream closes clean. The prior sequence was a
    frozen-assumption conformance test born with the code.

- **`writeFileSync` numeric `O_DIRECTORY` flags no longer bypass open
  preflight.** The w-family fast path now rejects a regular file before writing
  when `O_DIRECTORY` is present, preserving the old contents instead of silently
  overwriting.
- **PR #115 final review sweep (2026-07-06):** pathless fd/opendir syscalls now
  omit the `path` property entirely; `rmSync(path, { recursive:true,
  force:true })` suppresses ENOTDIR-through-file like Node; `createWriteStream`
  no longer persists pre-open queued writes before `open`/`ready`; and watcher
  overloads validate `options`/`listener`/`interval` synchronously. Pre-aborted
  `fs.watch({ signal })` now queues `close` after construction, and
  `watchFile({ bigint:true })` loudly throws `NotImplementedError` instead of
  returning number-shaped Stats.
- **PR #115 review blocker (2026-07-06):** flagged `readFileSync` /
  `writeFileSync` now preserve Node's open-before-access-error ordering:
  exclusive read flags report `EEXIST/open`, write-only read flags still create
  or truncate before `EBADF/read`, and read-only write flags report missing /
  path-through-file failures at `open` before `EBADF/write`.
- **PR #115 final review fix (2026-07-06):** `createReadStream(directory)` now
  matches Node's open-success/read-failure order: `open`/`ready` fire, then a
  pathless `EISDIR` error with syscall `read`, followed by `close`.
- **PR #115 handoff round 3 (2026-07-06):** remove-family kind gates at the fs
  layer (the generic VFS `rmSync` removes any empty-or-file path; sibling of
  the `rmdirSync` ENOTDIR gate) — `unlinkSync(dir)` is `EISDIR, unlink '<dir>'`
  (Linux-ABI errno persona, matching FS_ERRNO + WASI `E_ISDIR`; darwin Node
  says EPERM — conformance-pinned; was: silently DELETED an empty directory),
  and plain `rmSync(dir)` is Node's `ERR_FS_EISDIR` SystemError (positive
  errno 21, `force` does not suppress, a non-empty dir is the SAME error — was:
  ENOTEMPTY, or silent delete when empty). Shell `rm` and WASI
  `path_unlink_file`/`path_remove_directory` were already gated (sweep).
- **PR #115 second-handoff fix round (2026-07-05, Node-probed + parity-pinned):**
  - ONE shared open(2) preflight backs `openSync` + flagged
    `readFileSync`/`writeFileSync`/`appendFileSync` (four hand-rolled copies had
    drifted): flagged directory reads are `EISDIR, open '<dir>'` (were
    read-shaped pathless), `appendFileSync(dir, {flag:'ax'})` is `EEXIST`
    (O_EXCL existence check wins), and `writeFileSync(..., {flag:'r+'})`
    preserves the tail beyond the written data (was: truncated the file).
    `writeFileSync`/`appendFileSync` = one impl, default flag apart.
  - fd-level errors are PATHLESS like Node — enforced inside `fsError` itself
    so no call site can regress; bad-fd `EBADF` carries the failing op's
    syscall (was synthetic `'fd'`); `ftruncateSync` on a non-writable fd is
    `EINVAL` (was pathful `EBADF`). Parity: `fs/error-shape-errno-syscall`
    (+16 probes).
  - `createReadStream` abort/destroy order: a pre-aborted `signal` emits
    `error|close` then still `open|ready` (Node completes the open; a missing
    target's ENOENT is swallowed — abort error only); abort after `end` is a
    no-op; pre-open `destroy()` emits `open|ready|close`. Parity:
    `fs/read-stream-abort-destroy`.
  - `WriteStream` accepts any TypedArray/DataView chunk (raw bytes) and renders
    Node's `ERR_INVALID_ARG_TYPE` text for invalid ones; second `end(chunk, cb)`
    errors BOTH end-callbacks + the stream (pre-open discards buffered data —
    the file stays empty; post-open the in-flight first chunk still lands);
    chunkless `end(cb)` after 'finish' is `ERR_STREAM_ALREADY_FINISHED`.
    Parity: `fs/write-stream-chunk-kinds-end-semantics`.
  - `watchFile`/`watch` compare existence+kind, not only size/mtime (OPFS
    zero-size/zero-mtime entries made missing↔existing and file↔dir
    transitions invisible); a missing-at-start target gets Node's single
    zeroed listener call; a file↔dir swap is a `rename` event. Parity:
    `fs/watchfile-transitions`.
- **PR #115 post-push review follow-up:** append-mode `createWriteStream`
  flushes now append to the current EOF instead of rewriting a stale whole-file
  snapshot, preserving interleaved external writers like real Node. Append
  streams also reject existing directory targets on open even when no chunks are
  written. `fs.watchFile(path, undefined, listener)` now rejects with Node's
  `ERR_INVALID_ARG_TYPE` instead of leaking an accidental TypeError.
- **PR #115 review follow-up:** `createWriteStream` now rejects same-tick
  write-after-`end()` before bytes can mutate; `r+` stream open through a file
  reports `ENOTDIR`; `fs.watch` throws Node-shaped `ENOENT` for a missing target;
  `readlinkSync`/`realpathSync` keep `ENOTDIR` through-file fidelity; fd-backed
  read/write/stat/truncate/time ops route backend failures through the fs error
  boundary; `fs.watch(path, 'buffer', cb)` now hits the same loud unsupported
  encoding guard as the object-form overload; `statSync(path,
  { throwIfNoEntry:false })` suppresses path-through-file `ENOTDIR` probes like
  Node; read streams with `highWaterMark: 0` still open/stat the target before
  ending; and pre-open write/end callbacks now receive open failures instead of
  false success. Additional local review pass: `appendFileSync(...,
  { flag:'r+' })` now requires an existing target and writes from offset 0
  instead of silently creating/appending; write streams no longer silently accept
  unsupported `signal`; pre-open write-after-`end()` callbacks now beat the
  later `open`/`ready` events like Node; `copyFileSync(COPYFILE_EXCL)` reports a
  missing source before an existing destination; and `cpSync` fast/edge paths
  keep destination traversal errors Node-shaped instead of leaking raw VFS
  errors or misattributing them to the source. Queued `createWriteStream`
  `write`/`end` callbacks now fire before `finish` or open-failure `error` /
  `close`, matching Node's observable callback fences.
- **Node-shaped fs errors everywhere (review 2026-07-05).** A single
  VfsError→Node translation boundary (`fs-errors.ts` `withSyscall`) wraps every
  `node:fs` entry point: errors now carry `errno`, `syscall`, `dest` (two-path
  ops) and Node's exact message rendering, with `err.path` reported AS PASSED
  (relative stays relative). Previously the most common path
  (`readFileSync` ENOENT) leaked a raw `VfsError` with no errno/syscall —
  libraries switching on `err.errno` misbehaved. Contract: parity case
  `fs/error-shape-errno-syscall` (28 probes vs real Node).
- **`rmdirSync` on a file no longer silently DELETES it** — Node parity ENOTDIR.
- **`createReadStream`/`createWriteStream` resolve relative paths against
  `process.cwd()`.** They previously hit `/<path>` — a program at
  `/workspace` streaming `./data.csv` read or wrote the wrong file.
- **`createWriteStream` honors `flags`.** `{flags:'a'}` silently OVERWROTE the
  file (logger data loss); now 'a'/'ax'/'wx'/'r+' behave like Node incl.
  truncate-at-open for 'w', EEXIST error events for exclusive flags, and
  write-through per burst so a long-lived logger's file is readable before
  `end()`. Unsupported options (`fd`, `fs`, `start`, `autoClose:false`) are
  loud `NotImplementedError`s, never silently accepted. Contract: parity case
  `fs/streams-flags-relative-cwd`.
- **`fs.watch` `recursive:true` actually watches the subtree** (was silently
  non-recursive → vite-style watchers missed every nested change); events carry
  the relative subpath; default is `false` (Node parity). `persistent:false`
  unrefs the poll timer; `encoding:'buffer'` is a loud gap.
- **`fs.watchFile` Stats report the real `isFile()`/`isDirectory()`** (was
  hardcoded file=exists, directory=false).
- **Review fix round 2026-07-05 (PR #115 review + handoff):**
  - `createWriteStream` `write`/`end` accept Node's callback overloads
    (`write(chunk, cb)`, `end(cb)`, `end(chunk, cb)`). Previously a function in
    the chunk slot was overlaid as an array-like — `end(cb)` wrote a NUL byte
    into the file and silently dropped the callback; `write(chunk, cb)` threw
    "Unsupported encoding". Same-tick write-after-`end()` before finish errors
    the callback and emits `'error'` (`ERR_STREAM_WRITE_AFTER_END`);
    post-finish writes error the callback only; post-destroy writes error the
    callback only (`ERR_STREAM_DESTROYED`); invalid chunk types throw synchronously
    (`ERR_INVALID_ARG_TYPE`) — all verified against real Node. Parity probes
    added to `fs/streams-flags-relative-cwd`.
  - `createWriteStream` participates in Node-style backpressure from
    `highWaterMark`, including writes queued before the async open.
  - Write streams bind their resolved target at open (Node binds the fd): a
    `process.chdir` mid-stream no longer retargets a relative-path stream.
  - `createReadStream` honors `emitClose:false` (was a silently-ignored option)
    and emits `'close'` after `'error'`/`destroy()` by default (Node order);
    `highWaterMark: 0` is accepted like Node (empty stream + immediate 'end')
    instead of a Node-divergent throw.
  - Read-stream `encoding` decodes incrementally (utf8 streaming decoder;
    utf16le/base64 remainder carry) — a multibyte char split across chunk
    boundaries no longer minted U+FFFD.
  - Open-preflight paths (`openSync`, flagged `readFileSync`/`writeFileSync`,
    `fs.promises.access`) report `ENOTDIR` when traversing through a file
    instead of collapsing to `ENOENT` (strict probe; the non-throwing
    `statSyncOrNull` keeps its ADR-0083 resolver contract). Parity probes in
    `fs/error-shape-errno-syscall`.
  - `FS_ERRNO` covers the full `VfsErrorCode` set (added `EPERM`/`EIO`/
    `EDQUOT`) so no VFS error crosses the boundary without `errno`; compile-time
    exhaustiveness guard in `fs-errors.test.ts`.
  - `fs.watch`/`fs.watchFile` resolve relative paths via the shared fs-path kit
    (was a private `globalThis.process.cwd()` re-implementation).

### Added

- **`node:stream` exposes `compose` + `Duplex.from` + `Readable.wrap`** —
  `require('node:stream').compose(a, b)`, `Duplex.from(src)`, and
  `readable.wrap(legacyStream)` (Node v16, owned by `@riftydev/io`) now resolve.

- **`node:stream` Readable carries the async-iterator helpers** —
  `readable.map`/`filter`/`forEach`/`reduce`/`toArray`/`take`/`drop`/`flatMap`/
  `some`/`every`/`find`/`iterator` (v17→v22, owned by `@riftydev/io`), so
  `require('node:stream').Readable.from([...]).map(fn).toArray()` works (incl.
  `{ concurrency, signal }`).

- **`node:stream` exposes the Writable/Duplex WHATWG bridge** —
  `Writable.toWeb`/`Writable.fromWeb` and `Duplex.toWeb`/`Duplex.fromWeb` (Node
  v17, owned by `@riftydev/io`) — so `require('node:stream').Writable.toWeb(w)`
  etc. resolve, completing the read-half bridge already shipped. `Duplex` now
  also exposes `allowHalfOpen`.

- **`execSync('node <script>')` routes its child through the node-entry module
  loader** (ADR-0137/0143/0150), like `child_process.spawn('node', …)` already
  does — so a `#!` shebang is STRIPPED (not a `SyntaxError`), relative
  `import`/`require` RESOLVE against the store, and a sibling `fs.readFileSync`
  reads it. The recursive runner (its browser-vs-Node injection seam) owns the
  entry-kind decision: a realm that serves `fs.*` (the owner) spawns a node-entry
  child `kind:'url'` with `RIFTY_REMOTE_FS=1` reading the owner store over the
  P6a `fs.*` sync-RPC; a Node-hosted conformance run loader-runs the source
  in-process. The handler stops embedding the script BYTES — it passes the path.
  Non-UTF-8 stdout stays byte-exact (ADR-0084 #23) and a failed child's stderr is
  now surfaced on the thrown error (Node parity). (Previously execSync's child
  ran the raw bytes through `new AsyncFunction`, choking on a shebang, unable to
  resolve relatives, reading an empty realm mirror.)

- **`node:stream` exposes the modern statics** `isReadable`/`isWritable`/
  `isErrored`/`isDisturbed`, `getDefaultHighWaterMark`/`setDefaultHighWaterMark`,
  and `addAbortSignal` (re-exported from `@riftydev/io`, which owns them) — so
  `require('node:stream').isReadable(x)` etc. resolve.

- **`node:stream/web` module registered** in the builtin registry beside
  `stream`/`stream/promises`/`stream/consumers`. Re-exports the host (Chromium)
  WHATWG globals — Node's own implementation IS the WHATWG API — so each named
  export (`ReadableStream`/`WritableStream`/`TransformStream`/readers/controllers/
  `TextEncoderStream`/`TextDecoderStream`) is `=== globalThis.<Name>`. A
  genuinely-absent host member is a loud `NotImplementedError('stream/web.<Name>')`
  at access, never an `undefined`-export lie. Parity-proven (module keys +
  identities) vs real Node.
- **`NODE_PROCESS_IDENTITY` is now a public export** (package root + `@riftydev/runtime-js/builtins/process-identity` for a side-effect-free page import). The frozen Node-identity record (`version`, `platform`, `arch`, …) that seeds every rifty `process` is exposed so the host can report the SAME `process.version` the spawned child does (e.g. the playground's `node -v` and the terminal welcome banner), instead of a drifting hardcode.
- **`node:zlib` gzip Transform subset (ADR-0178).** `createGzip()` and
  `new Gzip()` now return a real `Transform` backed by
  `CompressionStream('gzip')`, producing gzip bytes readable by Node's native
  zlib. This unblocks Vite preview compression middleware without pretending the
  whole stream surface is done: `createGunzip`, deflate/inflate stream factories,
  unzip, brotli/zstd, sync APIs, flush-opcode options (`flush` /
  `finishFlush`), and unsupported instance APIs such as `bytesWritten` remain
  loud ceilings.

- **Auto-discovered tsconfig path aliases** (ADR-0170). `ModuleLoaderOptions`
  gains `autoDiscoverTsconfigPaths`; when enabled and no explicit `paths` map is
  supplied, the resolver uses TypeScript's real config parser over the VFS to
  locate nearest `tsconfig.json`, follow `extends`, honor JSONC/baseUrl/paths,
  feed the existing alias resolver, and use `baseUrl` as the bare-specifier
  fallback when no `paths` pattern matches. Alias/baseUrl probes use TypeScript's
  extension/index priority (`.ts` before `.js` when both siblings exist), and a
  malformed `compilerOptions.paths` shape throws `TSCONFIG_PARSE_ERROR` instead
  of leaking JS `TypeError`s. Default remains Node-faithful; explicit `paths`
  still wins.

- **Package-tooling loader blockers closed for Prettier/ESLint-class CLIs.** The module
  resolver now accepts absolute `file://` specifiers (including percent-decoding
  and query/hash stripping for VFS reads), CJS sources route real `import()`
  expressions through the VFS loader with keepalive, and runtime-built lexical
  `Function` constructors route constructed `import()` bodies through the same
  loader with the constructing module id baked in while preserving native
  `name`/`length`/prototype observables (ADR-0171). Helper bindings are
  source-unique across CJS/ESM/constructed-function transforms; constructed
  functions that combine routed `import()` with nested `Function` or `with`/`eval` dynamic scope now
  throw `module-loader.function-constructor-dynamic-scope` instead of letting
  dynamic scope shadow the loader helper or falling through to host import, and `.constructor`-derived host
  Function constructors that compile import-bearing source throw
  `module-loader.function-constructor-derived-host` instead of host-routing.
  Derived async / generator constructors remain an explicit ceiling, not a fake route. `runNodeEntry`
  now has a Prettier-shaped guard:
  `.bin/prettier` → CJS bin → `new Function('specifier','return import(specifier)')`
  → ESM core → `node:fs` write. Also expands `node:module` with
  `constants.compileCacheStatus`, non-throwing `enableCompileCache()` (honest
  `FAILED`, never fake `ENABLED`), `flushCompileCache`, `getCompileCacheDir`,
  and `isBuiltin`.
- **Package-tooling Node API support for Prettier/ESLint/typed ESLint.**
  `node:util` now includes `styleText`, `stripVTControlCharacters`, and
  `isDeepStrictEqual` (strict Map/Set/typed-array aware comparison) so ESLint's
  real `stylish` formatter and `typescript-eslint` project service run instead
  of tripping on missing helpers. `node:fs` callback/promise `stat`/`lstat`
  support options with a loud `bigint` ceiling, `node:readline` now has a
  line-oriented `createInterface({ input, output })` / `question()` subset, and
  cursor helpers (`cursorTo`, `moveCursor`, `clearLine`, `clearScreenDown`) emit
  ANSI sequences with callback completion. TTY keypress/raw-mode and
  `readline/promises` remain loud ceilings.
- **Public `node:os` / `node:path` / `node:perf_hooks` / `node:fs` builtin subpaths** (`./builtins/{os,path,perf_hooks,fs}`, ADR-0166 task 1.9). The same faithful shims that already back the `require('os')` module registry, now also importable directly. The playground aliases the BARE `os`/`path`/`perf_hooks`/`fs` specifiers to these so a Vite bundle containing a heavy node-targeting dependency (the `typescript` engine in the ts-language-service worker) resolves them to REAL rifty shims instead of Vite's empty browser stub (`os.platform is not a function` at the dep's module-eval). No first-party source imports these bare specifiers; it uses `node:*` + the module registry.

### Changed

- **Node 24 is the supported + parity-target version (ADR-0164).** `engines.node` `>=22`→`>=24`; every CI / Netlify pin `22`→`24`; `process.versions.node` impersonation `22.0.0`→`24.0.0` (v8 `12.0.0`→`13.6.0`), tracking the target. The parity gate runs against the CI Node, so it now measures rifty against **Node 24** — the version feature work already targeted — closing the dev(24)/CI(22) split. Fixes the `fs.Dirent.path` parity case that was red on Node 22 (the deprecated alias exists in 22, removed in 24; rifty omits it, correct for 24).

### Fixed

- **`execSync` recursive-runner seams are loud and exercised.** A host that calls
  the browser recursive runner without configuring the node-entry Worker URL now
  throws a directed setup error instead of falling into a silent empty-mirror
  child, and conformance now wires the public `installRuntimeJsExecSyncHandler`
  through `makeInProcessNodeEntryRunner()` so the Node-hosted loader-run seam is
  covered end-to-end.
- **`zlib.Gzip.destroy()` no longer leaks the `CompressionStream`.** Destroying
  a gzip Transform mid-stream (e.g. an HTTP client aborting a compressed
  response) now aborts the underlying `CompressionStream` writer, so the
  internal drain reader rejects and releases its lock instead of awaiting
  forever — the writer/reader + `CompressionStream` previously leaked for the
  realm lifetime. Conformance-tested.
- **Node `global` realm alias uses Node's descriptor (enumerable own property).**
  The `globalThis.global` alias installed by the kernel pre-entry process shim
  and `installProcessGlobals()` is now an enumerable, writable, configurable own
  data property (single-sourced through `installGlobalAlias`) instead of a hidden
  non-enumerable alias — so `Object.keys(globalThis)` / `for…in` see `global`,
  matching real Node. Removes the divergent duplicate installer.
- **`node:zlib` flush-option honesty restored.** `flush` / `finishFlush` now
  throw `NotImplementedError` on one-shot calls as well as the gzip Transform:
  real Node can use `finishFlush` to change truncated decompression outcomes,
  so Web Compression cannot honestly ignore it. `Gzip` instances also expose
  directed loud ceilings for unsupported `flush`, `params`, `reset`, `close`,
  and `bytesWritten` instead of leaking plain `TypeError`s or fake counters.

- **PR #76 review gaps recorded explicitly.** Added backlog contracts and
  `TODO(backlog:)` seams for tsconfig `baseUrl` bare-specifier behavior under
  modern `moduleResolution` modes and for lazy-loading TypeScript behind
  `autoDiscoverTsconfigPaths`.

- **Vite 8 review follow-ups (PR #55).** (a) `node:wasi` `WASI` gains parity tests locking Node 24's `finalizeBindings` latch order (verified vs `lib/wasi.js`): `started` latches after memory validation but BEFORE the `_start` shape check, so a missing-memory `start()` is retryable while a missing-`_start` failure latches (its retry throws `ERR_WASI_ALREADY_STARTED`). (b) `new WASI({ version: 'unstable' })` is a loud `NotImplementedError` (rifty serves the preview1 namespace only; the snapshot0 ABI differs) instead of silently flattening to preview1 — tracked `backlog/runtime-wasi/wasi-unstable-version-support` + compat-noted. (c) `util.styleText` rejects an unknown format with Node's `validateOneOf` message shape — `The argument 'format' must be one of: '…', … . Received <inspect(value)>` (was `must be a known style`; code already `ERR_INVALID_ARG_VALUE`; the allowed-list content is rifty's own style set). (d) `worker_threads.Worker` — a post-exit `terminate()` resolves with `undefined` (Node: the worker handle is gone), not the caller's argument.
- **TS/JSX module-loader honesty tightened.** `.jsx` inside a `type:"module"`
  package now classifies as ESM and runs through the async JSX transform hook,
  matching the `.ts`/`.tsx` path. Synchronous `require()` of `.jsx` now throws the
  same directed `NotImplementedError` as `.ts`/`.tsx` instead of leaking an opaque
  CJS compile `SyntaxError`. Auto-discovered tsconfig path parsing is now scoped
  to bare specifiers, so a malformed `tsconfig.json` cannot break ordinary
  relative `./dep.js` resolution.

- **TS transform and ESM AST caches validate source freshness.** A changed `.ts`
  file at the same module id now re-runs both the injected transform hook and the AST
  ESM transform even if a caller only invalidated the executed module record.
  This closes the stale-transform/stale-AST cache backlog items without dropping
  the fast path for byte-identical reloads.

- **Module-loader hard-ceil/parity tightening for package tooling.** Routed
  dynamic `import()` now rejects `Symbol` specifiers like real Node instead of
  resolving the string `"Symbol(...)"`. CJS/ESM `eval("import(...)")` text now
  hits the directed dynamic-scope ceiling instead of falling through to host
  import, and object-destructuring defaults such as
  `const { F = Function.prototype.constructor } = {}` feed the existing
  derived-host guard instead of escaping it. Dynamically composed derived
  constructor/eval bodies remain in the explicit exhaustive-metaprogramming backlog
  instead of causing import-time false positives for Vite-shaped evaluators.
- **Timer/immediate callback failures surface loudly.** `setImmediate` no longer
  catches and logs callback exceptions inside the MessageChannel dispatch path;
  failures propagate like Node instead of being swallowed as console noise.
- **Node-24 argument validation on the new `assert` / `fs` surfaces** (PR #62 review hardening; parity RED-then-GREEN). `assert.throws`/`doesNotThrow` reject a non-function `fn`, and `assert.rejects`/`doesNotReject` a first arg that is neither a function nor a thenable, with `ERR_INVALID_ARG_TYPE` (was: silently call / `await` a non-callable → mis-reported "Missing expected rejection"). `fs.utimesSync`/`lutimesSync`/`futimesSync` validate the time args via Node's `toUnixTimestamp` rules — a numeric string coerces, but `NaN`/`Infinity`/a non-numeric string throw `ERR_INVALID_ARG_TYPE` (was: a silent `NaN` handed to the VFS clock). `fs.cpSync` `errorOnExist` drops the non-Node `[ERR_FS_CP_EEXIST]:` message prefix (the code already matched). The pre-existing `cp` file→dir / dir→file type-mismatch codes are tracked in `backlog/runtime-js/fs-cp-type-mismatch-error-codes`.
- **Silent Node divergences — failing-parity-first fixes** (closes backlog/runtime-js/silent-node-divergences). Four `node:` builtins returned WRONG values with no throw (worse than a loud gap); each pinned by a RED-then-GREEN parity case vs Node v24. (1) `util.inspect(value, options)` — the 2nd positional is now an OPTIONS object, not the internal depth counter, so `util.inspect(obj, { depth: null })` renders unlimited (was misread as `depth = NaN`) and `{ depth: 0 }` collapses containers to Node's `[Object]`/`[Array]`/`[Map]`/`[Set]` placeholders; strings inside structures use SINGLE quotes with Node's dynamic `"`/`` ` `` fallback (was `JSON.stringify` double-quotes). Default nesting depth + colors/getters/sorted remain `util-surface-completions`. (2) `querystring.parse` decodes a literal `+` → space (express/formidable) — structural, parse-only (`+`→`%20` BEFORE the decoder so a custom `decodeURIComponent` sees `%20` like Node; `%2B` survives; `querystring.unescape` still leaves `+`). (3) `util.format('%c', arg)` consumes its arg and emits nothing (was keeping the literal `%c` AND leaking the arg). (4) `import.meta.resolve` does real loader resolution (see `docs/public/compat/modules.md`): any `node:` specifier returned verbatim (Node doesn't validate the builtin at resolve time), files → `file://<abs>`, a bare/relative miss throws the resolver's `MODULE_NOT_FOUND` — replaced the inline `new URL(s, baseUrl).href` stub that returned a wrong `file://` URL for bare/`node:` specifiers. `repl/inspect.ts` also gained Node's `<Buffer …>` hex rendering driven by the live `buffer.INSPECT_MAX_BYTES`.
- **`worker_threads` Vite 8 follow-ups (review).** (a) Kernel-path `workerData: -0`
  is now LOUD-rejected (`NotImplementedError`) instead of silently shipping `0`
  over the JSON wire — `JSON.stringify(-0)==='0'` would drop the sign Node's
  structuredClone keeps; the over-rejected structuredClone surface (Date/Map/Set/
  TypedArray/BigInt/NaN/Infinity/-0, all loud, none silent) is now tracked at
  `backlog/runtime-js/worker-threads-kernel-workerdata-structured-clone`. (b) The
  kernel path's `serve:true` (keeps a message-driven Worker alive — Node parity +
  Rolldown's pool) means a run-to-completion Worker does not auto-emit `'exit'`
  like Node; marked explicit at the spawn site and tracked at
  `backlog/runtime-js/worker-threads-kernel-run-to-completion-exit` (the same-realm
  path already auto-exits). (c) `worker-realm-compat.ts` header corrected — the
  realm shims install via `installNodeRuntime` (the host's registered pre-entry
  hook; the kernel ships no default) gated to Node workers, not a mythical
  "default preEntryInstaller" for "every" realm.

- **Real-Node `MODULE_NOT_FOUND` shape for a missing CJS entry / `require()`** (closes backlog/runtime-js/node-entry-miss-node-shape). The resolver throws Node's faithful `Cannot find module '<spec>'` message (with a `Require stack:` block when non-empty) + `err.requireStack` for a missing ENTRY (incl. `.mjs`, which Node runs through the CJS loader) and a nested `require()` — parity-proven head-to-head vs real Node v24. `runNodeEntry` surfaces these to the child stderr as Node's CJS printed form (`Error: Cannot find module … { code, requireStack }`, no rifty `ModuleLoadError` name / frames), so `node ./nope.js` matches Node. Honest deltas: ALL stack frames are dropped (Node-internal frames have no in-browser equivalent; the user call-site frame isn't synthesized either), the `Node.js vX` trailer is omitted, `requireStack` uses the inline inspect form (long paths don't wrap), and deeper ancestors collapse to the immediate requirer. A nested ESM `import()` miss is Node's DIFFERENT `ERR_MODULE_NOT_FOUND` — it is left as an honest, non-masquerading rifty `ModuleLoadError` (NOT fake-shaped as CJS): `backlog/runtime-js/esm-import-miss-err-module-not-found`. See `docs/public/compat/process.md`.

- **Vite 8 / Rolldown WASI pthread boot — runtime-side fixes** (all needed for
  `@rolldown/binding-wasm32-wasi`'s emnapi worker to load + run in a kernel
  worker realm):
  - **Node `global` realm alias.** The kernel pre-entry hook installs
    `global === globalThis` (Node parity) via `installWorkerRealmCompat`, folded
    into `installNodeRuntime`'s Node-worker branch. CJS packages built for Node
    reference bare `global` — `@emnapi/*` died with `global is not defined`.
  - **`createRequire` wiring for node entries.** `runNodeEntry` now publishes a
    `createRequire` impl backed by its module loader, so a Node entry run in a
    worker_threads pthread realm (Rolldown's `wasi-worker.mjs`) can call
    `createRequire(import.meta.url)` instead of throwing "no loader registered".
  - **IPC backlog flush is a macrotask, not a microtask.** Worker IPC messages
    buffered before a `'message'` listener now flush on the next event-loop turn
    (Node parity) — a microtask delivered the `{__emnapi__:load}` frame mid-eval,
    before `wasi-worker.mjs` set `globalThis.onmessage` (TypeError).
  - **Writable `self` + shared-memory-tolerant `TextDecoder`** in the worker
    realm: emnapi assigns `globalThis.self` (a getter-only `WorkerGlobalScope`
    accessor) and `TextDecoder.decode`s strings straight out of shared wasm
    memory, which older Chromium rejects ("must not be shared") — the shim copies
    a shared-backed view first. These realm-compat shims (plus the `global` alias)
    live in `ipc/worker-realm-compat.ts` (`installWorkerRealmCompat`) and are
    folded into `installNodeRuntime`'s Node-worker branch (ADR-0157), so every
    Node worker realm (incl. Rolldown's emnapi pthread children) is shaped; a WASI
    guest (raw WASI, not Node CJS) skips them.
    The `TextDecoder` patch stays UNCONDITIONAL: the copy is a cheap no-op where
    the realm accepts shared views, whereas a feature-detect probe (a tiny shared
    decode) is not representative of emnapi's real decode and false-negatives,
    skipping the patch the guest needs (m7 regression).

- **`worker_threads` + `node:wasi` Node-parity fixes.**
  - `worker_threads`: `threadId` numbers the main thread `0` and Workers `1, 2, …`
    (was main `1` / first worker `2`); a `'online'` event fires before `'exit'`
    on both the kernel and same-realm paths; `worker.terminate()` with no argument
    resolves with exit code `1` (Node's forced-termination code), while internal
    callers keep their explicit code (`0` for a natural same-realm completion).
    The kernel-path `'error'` event for a worker-runtime uncaught throw is the one
    remaining gap — explicit `backlog: runtime-js/worker-threads-kernel-error-event`
    (needs real cross-realm Error propagation; faking it from the exit code would
    lie). Same-realm path already emits `'error'`.
  - `node:wasi.WASI`: `start()`/`initialize()` are single-entry (a second call
    throws `ERR_WASI_ALREADY_STARTED`) and require an exported
    `WebAssembly.Memory` (`ERR_INVALID_ARG_TYPE`), matching Node. The lower-level
    `@riftydev/runtime-wasi` `Wasi` runner stays lenient (it backs `runWasi` and
    the gate's memory-less `proc_exit` probe).

### Added

- **`node:crypto` async/one-shot randoms over the shipped sync cores** (closes backlog/runtime-js/crypto-random-and-oneshot). Adds the callback overload `randomBytes(size, cb)` + async `randomFill(buf[, offset, size], cb)` (deferred `cb(null, buf)`), `randomInt([min, ]max[, cb])` with **unbiased rejection sampling** (48-bit draw, biased-tail rejection — no modulo bias near power-of-two-adjacent ranges; async form is `cb(undefined, n)`), and one-shot `crypto.hash(algorithm, data[, outputEncoding])` (default `hex` string, `'buffer'` output mode, string + any ArrayBufferView input — a raw `ArrayBuffer`/number/null is rejected with `ERR_INVALID_ARG_TYPE`, matching Node). Faithful size/bounds contract vs real Node v24: `randomBytes` floors non-integer sizes and throws `ERR_OUT_OF_RANGE` outside `[0, 2^31-1]` (incl. `NaN`, since it is a number — not a type error); `randomInt` throws `ERR_OUT_OF_RANGE`/`ERR_INVALID_ARG_TYPE` and validates SYNCHRONOUSLY even in the callback form. `randomFill`/`randomFillSync` likewise floor a non-integer offset/size and throw `ERR_OUT_OF_RANGE` for a negative/`NaN`/out-of-window offset or size (incl. `offset + size > length`) or `ERR_INVALID_ARG_TYPE` for a buffer that is neither an `ArrayBufferView` nor a raw `ArrayBuffer` (Node accepts both for `randomFill`, and fills them in place) — synchronously, even in the async form. `hash` honours the `latin1`/`binary` output-encoding alias. The shared fill core now CHUNKS under the 65536-byte Web Crypto `getRandomValues` cap, so big `randomBytes`/`randomFill` sizes Node allows no longer throw `QuotaExceededError`. Unsupported hash algos stay a loud `NotImplementedError` (honest gap). 5 parity cases + a deterministic rejection-sampling unit proof.
- **`node:fs` / `node:path` pure-JS completions** (closes backlog/runtime-js/fs-path-pure-js-completions). `fs.readdirSync`/`promises.readdir` `{ recursive: true }` — Node-identical breadth-first full-tree walk — coupled with `fs.Dirent.parentPath` (echoes the dir arg joined with the subdir; no removed-in-v24 `path` alias). `fs.cp`/`cpSync` edge options `{ filter, force, errorOnExist, preserveTimestamps }` (reimplemented over VFS sync primitives when an edge opt is present; plain copies keep the fast VFS path); `dereference` loud-throws `NotImplementedError` (N/A under no-symlink, ADR-0050). `fs.openAsBlob(path[, { type }])` (default type `""`; a missing file rejects with Node's generic `ERR_INVALID_ARG_VALUE`, not raw `ENOENT`). `fs.lutimesSync`/`promises.lutimes` (≡ utimes, no-symlink). `fs.futimesSync`/`fs.futimes` (fd→path, `EBADF` syscall `futime` on a bad fd). `path.toNamespacedPath`/`posix`/`win32` POSIX identity no-op. All parity-pinned vs Node v24. The glob family (`fs.glob`/`globSync`/`promises.glob` + `path.matchesGlob`) is split to backlog/runtime-js/fs-glob-matchesglob-minimatch (full minimatch — a subset would loud-throw on the common `{js,ts}` brace).
- **`node:assert` / `node:console` / `node:os` completions** (closes backlog/runtime-js/assert-console-os-completions). assert: `match`/`doesNotMatch` (RegExp, `ERR_INVALID_ARG_TYPE` on a non-RegExp pattern), `ifError` (throws non-null wrapped, preserving the original error's stack frames), `rejects`/`doesNotReject` (async, reuse `matchesExpected`), the `throws`/`rejects` Error-INSTANCE + validation-OBJECT expected forms (`matchesExpected` now deep-key-subset compares an object / matches an Error's name+message+own props; a RegExp value tests the field), and `partialDeepStrictEqual` (recursive subset — objects by present keys, arrays as an in-order subsequence, Map/Set by membership, leaves strict). All on both `assert` and `assert/strict`, parity-pinned vs Node v24 (by code, not message prose). `console.dirxml` aliases `log` (non-DOM). os constants (host-divergent → unit-pinned): `os.machine()` = `'wasm'` (mirrors `arch()`, ADR-0026), `os.devNull` = `'/dev/null'`, `os.version()` consistent with `release()`/`type()`.
- **Web `global` alias + `node:buffer` module-level surface** (closes backlog/runtime-js/web-globals-and-buffer-exports). `globalThis.global = globalThis` (v12) installed beside Buffer/process/timers in the worker boot — the highest-reach single unblock for CJS `global.X` / `typeof global !== 'undefined'` in process-polyfills/webpack-shimmed/jest-style libs (was a `ReferenceError`). `node:buffer` now exports beyond `{ Buffer }`: browser-native `Blob`/`File`/`atob`/`btoa`, `SlowBuffer` (= `allocUnsafeSlow`), `isUtf8`/`isAscii` (reject a DataView with `ERR_INVALID_ARG_TYPE` like Node), and a LIVE `INSPECT_MAX_BYTES` getter/setter driving the new `util.inspect(buf)` `<Buffer …>` truncation (own enumerable props appended, Node parity). `resolveObjectURL` loud-throws `NotImplementedError` (no introspectable cross-realm blob registry — Fidelity, not a silent `undefined`). Buffer prototype/static additions (variable-width int accessors, `toJSON`, `copyBytesFrom`) ship from `@riftydev/io` — see its changelog. The v22-experimental global `scheduler` is deliberately NOT installed: Node v24 exposes none (only `require('node:timers/promises').scheduler`), so adding it would diverge.
- **`node:zlib` web-compression-backed async subset (ADR-0159).** Real async one-shot `gzip`/`gunzip`/`deflate`/`inflate`/`deflateRaw`/`inflateRaw` over the host `CompressionStream`/`DecompressionStream` (`'gzip'`/`'deflate'`/`'deflate-raw'` → RFC-1952/1950/1951), wire-compatible with real Node both directions (rifty output reads in Node's native zlib and vice versa — conformance-pinned, not a self round-trip). `(buf[, opts], cb)` shape with `(err, Buffer)` so `util.promisify` works; string/Buffer/TypedArray/ArrayBuffer input. Full real `constants`/`codes` table + legacy top-level constant aliases (non-enumerable, Node shape). Replaces the all-throwing `node:zlib` stub in `null-net-stubs.ts`. Loud ceilings (compat ❌): `*Sync` (async-only API), brotli + zstd (no Web API), `crc32`, Transform streams beyond the ADR-0178 `createGzip`/`Gzip` subset, `unzip` auto-detect; `windowBits` + `dictionary` + truthy-`info` throw — `CompressionStream` emits a fixed max window, so silently honoring a smaller `windowBits` would emit window-15 bytes a strict zlib consumer rejects (`Z_DATA_ERROR`); a preset dictionary changes the wire bytes; truthy `info` changes the return shape — while size-only knobs (`level`/`strategy`/…) are inert no-ops (`info:false`, the default, too), and `maxOutputLength` is honored (early-abort `ERR_BUFFER_TOO_LARGE` decompression-bomb guard). `zlib.codes` is frozen to match Node. New `docs/public/compat/zlib.md`; 44 conformance + 6 parity cases.
- **`awaitDrain` re-exported from the package root** — the serve-capable `node <file>` child bootstrap (ADR-0155) awaits event-loop drain via the public API.

- **ESM module parity guards:** `import.meta.url` and `package.json#imports` (`#name` exact,
  wildcard, and conditional maps) now have node-parity cases. Both features were already wired in
  the loader; the stale backlog/compat records are closed.

- **Event-loop keepalive (libuv-style refcount over timers/immediates/pending dynamic imports) + `unhandledrejection` loud-fail:** run-to-completion children now drain async work scheduled after top-level (Node-parity) and fail loudly on a rejection or a never-draining loop (generous cap, documented divergence) instead of silently exiting 0. The pending-import ref is held on BOTH paths — the public `loader.import` AND the routed user-code `import()` (`esm.ts dynamicImport`, reached via the `__import` rewrite) — so a detached `import('./x').then(run)` whose load spans a macrotask reaches `run` before the realm reaps (the prettier-class scenario). The keepalive counts a deliberately NARROW handle set, not all libuv handles — see ADR-0152 + `docs/public/compat/process.md` for the shape. (The detached-`fetch`/network and `fs.watch` gaps noted here at first light are now closed — `fs.watch` is counted with working `FSWatcher.ref()/.unref()`, and the global `fetch` is counted per the fetch-keepalive entry below + ADR-0158.)

- **Detached `fetch()` keepalive (ADR-0158):** the child realm's global `fetch` is now keepalive-counted — `keepaliveRef()` on dispatch, held until the response BODY is consumed (any Body-mixin consumer or the `body` stream closing/cancelling), released on reject or when there is no body. A detached `fetch(u).then(r=>r.text()).then(write)` after top-level now completes before a run-to-completion realm drains, instead of being dropped silently. Held until the body (not headers) because Node keeps the socket refed until the body is read. The counted boundary is the global `fetch` — the realm's sole real network egress: `http.request`-to-external routes through it (covered), loopback `http.request` is in-process (no socket), `https`/`net.connect` are loud-throws. `installFetchKeepalive` ships in the child-realm bootstrap next to the timer/keepalive installs. compat `process.md` Detached `fetch()` ❌→✅.
- **Vite 8 support surface (ADR-0162):** added `node:wasi` backed by the new
  `@riftydev/runtime-wasi` dependency, `util.styleText`, and a real
  `worker_threads.Worker` kernel path for ESM worker
  scripts used by Rolldown's WASI pthread pool. The kernel-backed path now wires
  worker-side `parentPort`/`workerData`, inherits the parent `process.cwd()`,
  rejects non-JSON-safe `workerData` with `NotImplementedError` instead of
  silently reshaping it, and buffers parent messages posted before the script
  installs handlers, matching Node's early `postMessage` behavior instead of
  dropping `emnapi` load frames. The `node:wasi.WASI` wrapper validates
  `options.version` like Node; the lower-level runtime-wasi `Wasi` runner keeps
  its existing convenience constructor.

### Fixed

- **`clearTimeout`/`clearInterval` honor the numeric primitive id (Node parity).** A timer handle
  exposes a `[Symbol.toPrimitive]` id; Node's `clear*` accept that coerced number. The handles are
  now tracked in a `primitiveId → handle` registry so `clearInterval(Number(handle))` resolves the
  live handle — previously it missed the `instanceof` branch, forwarding the id to the host clear as
  an unrelated integer (no-op clear + leaked keepalive ref + possible cross-clear of a host timer).
  One-shot timeouts deregister on fire, intervals on clear. Parity case `timers/clear-by-primitive-id`.

- **`node:timers/promises` `setInterval` honors `{ ref: false }`.** The between-iterations timer was
  armed without forwarding `ref`, so an explicitly-unrefed async-iterator interval still held a
  run-to-completion child alive; the option now threads through to the keepalive handle (Node parity).

- **`fs.watch`/`fs.watchFile` `FSWatcher.ref()`/`.unref()` are no longer no-op stubs.** They delegate
  to the poll `setInterval`'s keepalive handle, so an unrefed active watcher no longer pins the realm
  to the drain cap (Node parity).

- **`fs.createReadStream` byte range `end` is INCLUSIVE (Node parity).** `{ start, end }` now reads
  `end - start + 1` bytes — the Node-inclusive `end` is converted to the half-open `[start, end)`
  `Vfs.openReadable` / sync-slice window at the `createReadStream` boundary (`+1`). Previously the last
  byte was dropped. Parity case `fs/createreadstream-byte-range`; conformance corrected to the Node value.

- **Timer handles honor `.unref()` / `.ref()` / `.hasRef()` in the keepalive model.**
  `setTimeout`/`setInterval` now return Node-shape handles whose ref state drives the child-realm
  active-handle count; `node:timers` exports the same wrappers as the installed globals, closing the
  namespace asymmetry. An unrefed timer no longer holds a run-to-completion child alive to the drain
  cap, and `.ref()` opts it back in.

- **`SyncRpcFsSync.readFileBytesSync` ENOENT shape matches `VfsError` (closes backlog runtime-js/child-remote-fs-fidelity).** Hand-rolled `Error{code:'ENOENT'}` replaced with `new VfsError('ENOENT', path)` — same `name`/`code`/`instanceof` as every other VFS backend. `statSync` over the sync-RPC loopback is now round-trip-tested (the `fs.stat` owner handler was gratuitously `async`, leaving `statSync` as the one unexercised remote method).

- **`SyncRpcFsSync.readFileBytesSync` no longer silently truncates (review #2, ADR-0150).**
  A 0-length chunk before the stat'd size (owner store shrank mid-read) now THROWS instead of
  returning the partial buffer as a successful read — honouring ADR-0150's "never
  silent-truncate". Regression test added (`sync-rpc-fs.test.ts`).

### Removed

- **Generic worker-backed `child_process.spawn('node', …)` / `fork()` throws
  `NotImplementedError` instead of spawning an empty-mirror child (review #1, ADR-0150).** The
  generic path never wired `RIFTY_REMOTE_FS`, so a worker it spawned read its OWN empty mirror,
  not the parent/owner store (only the owner `.bin` executor wires it). Reachable solely from a
  realm with the kernel + node-entry worker URLs (owner/page); the supervised-child realm keeps
  the working same-realm fallback. The dead `child_process-worker.ts`
  (`spawnWorkerChild`/`spawnViaWorker`) is removed. Proper remote-FS wiring →
  `backlog: runtime-js/generic-spawn-worker-remote-fs`.

### Changed

- **Unified spec-seeded mutable `NodeProcess` + gated rich pre-entry install (ADR-0157).** The
  kernel pre-entry shim (`WorkerNodeProcessShim`) and the REPL `RiftyProcess` are now ONE
  `NodeProcess extends EventEmitter` (`builtins/process.ts`): spec-seeded (pid/ppid/argv/env/cwd +
  stdio MessagePorts + ADR-0045 fork-IPC) AND mutable (chdir/nextTick/hrtime/uptime/exitCode). The
  pre-entry installer (`ipc/install-process.ts`) builds it once and, gated to Node workers
  (`isNode = spec.env.__RIFTY_WASI_WASM_URL === undefined`), also runs `patchPromiseForNextTick()`
  + installs `globalThis.Buffer` — so kernel-spawned Node CLIs gain `nextTick`/`hrtime`/`Buffer` they
  previously lacked, while a WASI realm leaves `Promise.prototype.then` native and gets no `Buffer`.
  `installProcessGlobals()` is now idempotent (skips when `globalThis.process` is already a
  `NodeProcess`), which — together with removing the in-entry swap so the pre-entry spec process is
  canonical — MITIGATES `backlog: runtime-js/worker-entry-process-globals-side-effect` (chunk-graph
  isolation still tracked there). Public subpath exports
  (`./install-process`, `./builtins/process`) and their helpers (`riftyProcess`, `setProcessCwd`,
  `getProcessCwd`, `writeProcessStdin`) are preserved as delegates over the unified class.
- **`node:vm` dual-engine cutover (ADR-0142, supersedes ADR-0138).** `node:vm` sandbox APIs
  (`runInNewContext`/`runInContext`/`Script.*`) now run in a REAL QuickJS-WASM realm by
  DEFAULT; the host-realm `with(proxy)+eval(AST-rewrite)` engine is a LOUD opt-in (`vmEngine`
  host option / `__RIFTY_VM_ENGINE`, one-time stderr warning + `vm.engine.rewrite-active`
  telemetry). `runInThisContext` stays host-realm `(0,eval)` (it IS the worker realm —
  Node-correct). The real realm closes the ADR-0138 direct-`eval` leak by construction and
  gives Node-correct cross-realm identity + real global-object semantics (a behavior change vs
  the old rewrite, which is the V8-correct floor). Cost: new deps
  (`@jitl/quickjs-wasmfile-release-sync` + `quickjs-emscripten-core`, ~503 KB env-config
  `.wasm`) + ~6× eval + per-property membrane crossing. Four ES2023≠V8 residuals documented in
  `docs/public/compat/modules.md`. The per-task entries below (T5–T19) are the implementation
  log; ADR-0142 is the decision record. This consolidates and ratifies that work.

- **`node:vm` CUTOVER — QuickJS real realm is now the DEFAULT engine (T17, ADR-0142).**
  `resolveVmEngineName()` defaults to `'quickjs'`; the hardened-rewrite engine is now a
  LOUD opt-in (`__RIFTY_VM_ENGINE='rewrite'` / `vmEngine` host option → one-time stderr
  warning + `vm.engine.rewrite-active` telemetry). BEHAVIOR CHANGE: sandbox semantics are
  now Node-correct where the rewrite engine was Node-WRONG — (1) **cross-realm identity**:
  a guest throw/value crosses the membrane as a cross-realm mirror, so `instanceof`/
  `constructor ===` against a HOST constructor is now FALSE (matching real Node; `.name`/
  `.constructor.name` stay faithful); (2) **realm isolation**: a fresh context no longer
  inherits host globals (rewrite's `with(proxy)` leaked them); (3) **direct eval** stays in
  the guest realm (no host leak); (4) real global-object attribute/lexical/strict semantics.
  Shared dispatcher guard: `runInContext`/`Script.runInContext` now reject a
  non-contextified object with a Node-faithful `TypeError` (both engines). Membrane sweep
  now reflects a guest `delete` of a seeded sandbox key back to the sandbox object (Node's
  live contextified object). Known residual (T19): contextified-sandbox key ENUMERATION
  order differs from V8 (QuickJS creation order vs V8's setter order — `Object.keys` order
  of a sandbox is V8-internal, not spec). The rewrite engine stays a shippable opt-in,
  guarded by the `rewrite-optin-*` parity cases.

- **`node:vm` review follow-ups (doc + test hardening, no behavior change).** Fixed two stale
  `membrane.ts` doc-comments (host-fn marshalling + the function-wrapper arg path are IMPLEMENTED,
  not "loud boundary"/"primitives only"); documented the inbound (host→guest) seed retention + the
  two membrane reconciliation caveats on the public compat surface; clarified that engine selection
  is process-global (not per-context); strengthened the GC-gated disposal-stress assertions to
  require FULL reclaim (`toBe(0)` + unconditional dispose). Tracked two defined-but-unwired vm seams
  (wasm-URL env-config, explicit `disposeContext`) and the remaining vm test-pinning gaps in
  `docs/backlog/runtime-js/vm-unwired-seams` + `vm-test-pinning`.

### Fixed

- **`node:constants` / `fs.constants` — faithful static data, syscall-boundary gap (ADR-0153).**
  `node:constants` is no longer an empty placeholder: it is a frozen flattened union of `fs` +
  `os.{signals,errno,priority,dlopen,UV_UDP_REUSEADDR}` + `crypto.constants` that returns the REAL
  Node Linux-ABI number for a known key and `undefined` for an absent one — exactly Node's shape
  (single-source spread, so the surfaces never drift). `fs.constants` gained the full Node Linux
  set: the `O_*` flags (`O_SYNC`, `O_DSYNC`, `O_DIRECT`, `O_NOATIME`, `O_NOFOLLOW`, `O_NONBLOCK`,
  `O_NOCTTY`), POSIX mode bits (`S_IF*`, `S_IR*`/`S_IW*`/`S_IX*`), `COPYFILE_FICLONE*`, `UV_FS_*`,
  `UV_DIRENT_*`. Reading a constant never throws (mode-bit math, bitmasks, logging,
  `JSON.stringify`, feature-detection behave like Node); the honest unimplemented-BEHAVIOR gap
  moved to the syscall — see the `fs.open`/`copyFile` entry below.
- **`fs.openSync`/`copyFileSync` surface unsupported flags loudly at the syscall (ADR-0153).**
  `openSync` throws `NotImplementedError('fs.openSync.O_SYNC')` when `O_SYNC`/`O_DSYNC` durability
  is requested (OPFS flush is async/batched); inert-on-a-regular-VFS-file flags (`O_NONBLOCK`,
  `O_NOFOLLOW`, `O_NOCTTY`, `O_DIRECT`, `O_NOATIME`) open successfully as no-ops, matching Node;
  a bit mapping to no real flag is still `EINVAL`. `copyFileSync` accepts `COPYFILE_FICLONE`
  (best-effort → plain copy, like Node on a non-reflink fs) and throws
  `NotImplementedError('fs.copyFileSync.COPYFILE_FICLONE_FORCE')` for the forced variant.
- **`node:vm` (quickjs) inbound prototype-method fidelity (T19).** A host array/object seeded
  into a context now carries its PROTOTYPE METHODS in the guest (`items.map`/`join`,
  `obj.hasOwnProperty`) while staying `instanceof Array`/`Object` FALSE and `Array.isArray` TRUE —
  matching real Node. The membrane previously severed the seed's proto to `null`, which kept the
  `instanceof`-FALSE half but STRIPPED every inherited method (calling one threw
  `not a function`); replaced with a cross-realm FLAT proto carrying the kind's full method chain
  (`GENERIC_REBRAND_BOOTSTRAP`, the inbound mirror of the exotic rebrand). Surfaced by a realistic
  template-engine parity case; pinned by `vm/quickjs-inbound-methods` + conformance.
- **`node:vm` non-object context-arg error message fidelity (T19).** `describeNonObject` now
  byte-matches Node's `ERR_INVALID_ARG_TYPE` per type: `undefined`/`null` render BARE (was
  `type undefined (undefined)`), a bigint keeps its `n` suffix (`0n`, was `0`), `-0` stays `-0`,
  strings are quote-selected + truncated >28 to 25 + `...`. Pinned by `vm/quickjs-context-arg-errors`
  + conformance.

### Added

- **`node:vm` realistic parity corpus + ES2023-vs-V8 divergence list (T19).** Four real-world-usage
  parity cases on the default quickjs engine (config/plugin loader, template-engine closure,
  structured-result compute, two-runs-share-state), byte-matched vs real Node, plus the
  inbound-methods + context-arg-errors regression cases. The HONEST ES2023≠V8 divergence list
  (`function undefined(){}` error type; explicit `var x = undefined` not propagated; sandbox key
  enumeration order; `delete` of a context var) is documented in `docs/public/compat/modules.md`
  with the `rewrite` opt-in as the V8-correct workaround — feeds the T20 ADR.
- **`node:vm` disposal/lifetime STRESS tests (T18).** New
  `src/builtins/vm/quickjs-disposal-stress.test.ts` validates the `ContextLifetime`
  FinalizationRegistry + refcount net under churn — the guarantee that a leaked guest
  handle never aborts the WASM runtime (`Assertion failed: list_empty(&rt->gc_obj_list)`)
  and that growth is bounded. Five scenarios, split DETERMINISTIC (default `test:run`, via
  the `releaseWrapper`/`markPending` seam) vs GC-GATED (`--expose-gc` only, else skipped):
  (1) long-lived context, 5000 runs — primitive completions leave 0 live wrappers; fresh-
  object completions released each run stay ≤1; (2) 500 contexts churned — deterministic
  GC-ordering simulation disposes each exactly once (no abort/double-dispose), GC-gated
  500/500 abandoned contexts collected; (3) adversarial release/markPending ordering (the
  core no-ordering-guarantee invariant) — disposes only on the last release in either
  order, plus churn-while-pending; (4) hot host-fn loop (carried T9) — confirmed
  GC-bounded (peak 1000 → post-gc 0), documented why eager arg-wrapper release is unsafe
  (cannot distinguish a discarded arg from a stored callback → use-after-free); (5)
  delete-reflection churn (carried T17) — 2000 reseed/sweep cycles leave `#preRunSandboxKeys`
  and sandbox keys bounded, deep write-back holds inbound identity. No leak/abort found —
  the net holds; no hardening required.

- **Public telemetry data types (T16).** `TelemetryEntry`, `TelemetryKind`, `TelemetrySnapshot`
  are now type-only exports of `src/index.ts` (also re-exported from `@riftydev/rifty` next to
  the runtime event surface), so an SDK consumer can type the `diagnostic` RuntimeEvent/
  WorkerMessage payload without a forbidden deep import. Sink mutation fns (recordX/snapshot/
  reset) stay internal. The dev-only playground divergence PANEL is deferred —
  `docs/backlog/playground/divergence-telemetry-panel.md` (guest runs the kernel/shell path,
  not `RuntimeController`, so a panel needs telemetry bridged through the kernel first).

- **`node:vm` divergence telemetry wiring + `vmEngine` host option + loud opt-in (T15,
  ADR-0142).** Five wirings: (1) the QuickJS preload (`ensureVmEngineReady`) joins the
  worker `boot` promise so a synchronous `vm.*` sandbox call in an early eval always
  finds the engine ready (preload failure → `[rifty]` stderr line + continue on the
  rewrite engine). (2) The worker error boundary calls `captureNotImplemented(err)` —
  matched by `error.name === 'NotImplementedError'` (NOT instanceof; io + vfs each
  define the class), recording `error.feature` in the telemetry sink. (3) A sandbox RUN
  resolving to the opt-in rewrite engine records `vm.engine.rewrite-active` and emits ONE
  loud `[rifty]` warning per process/worker via `process.stderr.write` (real fd 2 in
  Node, the worker stderr bridge in the worker) — the parity runner diffs STDOUT and only
  intercepts `console.*`, so the warning never pollutes parity stdout. (4) New
  `RuntimeOptions.vmEngine?: 'quickjs' | 'rewrite'` (host) → `vm-config` HostMessage sent
  on worker `ready` → worker applies `setVmEngineOverride` (programmatic path; the
  `__RIFTY_VM_ENGINE` env fallback is unchanged). Default behavior unchanged when absent.
  (5) New `diagnostic` WorkerMessage carrying a `TelemetrySnapshot`, posted after each
  eval only when the snapshot CHANGED; the host surfaces it as a `diagnostic`
  RuntimeEvent for the playground panel (T16). `captureNotImplemented` is exported from
  the telemetry sink (pure, name-matched, no-op for non-NotImplemented values).

- **Divergence / NotImplemented telemetry sink (T14).** Leaf module
  `src/telemetry/divergence-sink.ts` — dependency-free, session-scoped, dev-only
  in-process hit counter. `recordNotImplemented(feature)` / `recordDivergence(feature)`
  increment per-feature counts; `snapshotTelemetry()` returns `TelemetryEntry[]` sorted
  by count desc (ties stable by insertion order); `resetTelemetry()` clears. Both
  recorders accept `{ warnOnce: true }`, returning `true` only the first time per
  feature (warned-set, also cleared by reset) so a caller can emit a one-time loud
  warning. No network, no persistence (T16 playground may persist; sink stays pure).
  T15 wires boundary capture (`error.name === 'NotImplementedError'`) + a `diagnostic`
  WorkerMessage + the rewrite-engine opt-in warning.

- **`node:vm` QuickJS engine — real global-object fidelity (T13, ADR-0142).** The
  QuickJS real realm reproduces a real vm global object's attribute/lexical/strict
  semantics that the rewrite engine (a `with(proxy)+eval` over a plain property bag)
  could not — mostly BY CONSTRUCTION (real intrinsics, strict mode, lexical scope,
  real global). Verified byte-for-byte vs real Node (parity `vm/quickjs-global-object`)
  + locked in conformance: redeclared intrinsics (`var undefined/NaN/Infinity`, bare
  `NaN = 1`) are silent no-ops; `var`/`function` bindings are non-configurable so
  `delete d`/`delete f` are no-ops returning `false`; `let undefined` is a
  redeclaration `SyntaxError`; a written `globalThis` and a context var named `eval`
  read back; a `"use strict"` undeclared write throws `ReferenceError`; top-level
  `let`/`const`/`class` persist across `runInContext` calls (re-declaration next run
  is a `SyntaxError`) via the reused per-context `QuickJSContext`. The membrane sweep
  was fixed so a declaration-only `var z;` no longer leaks to the contextified
  sandbox object (it is an enumerable own prop of the vm GLOBAL only — matching V8
  contextify, which copies a global to the sandbox only when an assignment fired): a
  swept key whose value is `undefined` AND whose global binding is non-configurable is
  recognised as a declaration-only `var`/`function` and skipped, while assigned
  values, `this.x =`/bare writes (configurable), and a later assignment to a declared
  var still propagate. Residuals (documented, not faked): an explicit `var x =
  undefined` initializer is post-run indistinguishable from `var x;` so it is also
  skipped; and `function undefined(){}` raises QuickJS's spec-literal runtime
  `TypeError` ("cannot define variable") vs V8's early `SyntaxError` — the one genuine
  ES2023-vs-V8 divergence (T19 triage; the conformance test pins both).

- **`node:vm` QuickJS engine — descriptor fidelity + frozen + prototype/has
  coherence (T12, ADR-0142).** The OUT object wrapper now reports the GUEST
  object's REAL descriptors and a coherent prototype/`has` view, and writes
  host→guest mutations through where Node allows (parity `vm/quickjs-descriptors`,
  diffed byte-for-byte against real Node). `getOwnPropertyDescriptor` reconstructs
  the real writable/enumerable/configurable flags (or marshalled get/set for an
  accessor) via an UNREACHABLE guest reflect closure (no `ctx.getOwnPropertyDescriptor`
  in the API — the no-forgery discipline, like the id registry). A frozen guest
  object → `Object.isFrozen(wrapper)` TRUE, sealed → `isSealed` TRUE, writes rejected
  (loose no-op / strict TypeError); Proxy invariants are satisfied by mirroring a
  non-configurable prop as a matching non-config own prop on the target and sealing
  the target non-extensible (with an aligned proto) when the guest is non-extensible,
  while the empty target otherwise stays extensible. `getPrototypeOf` now returns the
  WRAPPED GUEST prototype (cross-realm chain of guest-wrappers terminating at the
  guest Object.prototype whose proto is null) and `has` does a guest-side `key in
  guest` over that chain — so `'toString' in obj` is TRUE and `obj.toString()` works
  while `obj instanceof Object` / `obj.constructor === Object` /
  `Object.getPrototypeOf(obj) === host Object.prototype` stay FALSE (T6 carry-over:
  the prior null-proto + own-keys-only `has` was self-contradictory). `set`/
  `deleteProperty`/`defineProperty`/`preventExtensions` WRITE THROUGH to the guest
  (host mutating a returned guest object writes to the guest; the guest sees it
  live), replacing the prior loud T9 boundaries. The OUT function wrapper now
  marshals the `this` receiver, so a returned guest METHOD called as `obj.method()`
  / `fn.call(obj)` runs with the right guest `this` (needed for proto-chain methods
  like `obj.hasOwnProperty('x')`). New retained handle: the reflect closure
  (infra-tracked, disposed at teardown — GC test green under `--expose-gc`).
- **`node:vm` QuickJS engine — cross-realm Error marshalling + direct-eval
  isolation (T11, ADR-0142).** A guest throw now crosses the membrane as a host
  THROWABLE matching Node's cross-realm shape (parity `vm/quickjs-errors`):
  `instanceof Error`/`TypeError` FALSE but `.constructor.name`/`.name`/`.message`/
  `.stack`/`toString()` faithful, and the value is genuinely catchable/rethrowable.
  OUT builds a REAL host Error backing (the `.stack` slot) with the guest's own
  `name`/`message`/`stack` under a per-ctor-name flat null-based proto carrying the
  host `Error.prototype` methods + a synthetic `constructor` (right `.name`) — same
  technique as the exotic mirrors, identity-cached + GC-tracked. The engine inspects
  the `{error}` handle directly (NOT `unwrapResult`, which threw the wrong shape and
  disposed the handle), marshals, disposes once, then throws. A non-Error throw
  (`throw 42`) marshals as the raw primitive. IN: a host fn that throws raises the
  error INTO the guest as a real guest exception of the matching ctor (so guest
  `try/catch` sees the right `e.constructor.name`/`e.message`). **Direct `eval`**
  inside the guest stays in the guest realm (parity `vm/quickjs-direct-eval`,
  `typeof globalThis.leaked === 'undefined'`) — falsifies the ADR-0138 premise that
  direct eval leaks to the host (T20 supersedes ADR-0138 with ADR-0142).
- **`node:vm` QuickJS engine — exotic mirroring (Date/RegExp/TypedArray) + fn
  name/length + symbols (T10, ADR-0142).** Exotics now cross the membrane both ways
  matching Node's cross-realm behavior (parity `vm/quickjs-exotic`): `instanceof
  <ctor>` FALSE but correct brand (`Object.prototype.toString`), working methods
  (`getTime`/`toISOString`/`test`/`source`/`flags`), and faithful data
  (indexing/`.length`/`Array.from`/`ArrayBuffer.isView`/JSON). OUT mirrors back the
  guest exotic with a REAL host Date/RegExp/TypedArray (the internal slot carries
  the brand + methods) under a per-kind null-based FLAT proto carrying the
  prototype-CHAIN methods (TypedArrays need the chain — brand + `Symbol.iterator`
  live on `%TypedArray%.prototype`); IN builds a REAL guest exotic (via cached
  factory fns — the API has no `callConstructor`) then rebrands it with a guest-side
  flat proto (the mirror of the OUT technique). Both directions are identity-cached
  and round-trip to the same reference. **Symbols** marshal both ways (parity
  `vm/quickjs-symbols`): well-known (`Symbol.iterator`) + registry (`Symbol.for`)
  symbols are SHARED across realms (`===`); unique symbols are cross-realm (fresh,
  same `.description`, identity-cached). Symbol-keyed own props are surfaced by the
  object wrapper (`Object.getOwnPropertySymbols` + `obj[sym]` + well-known iteration
  via `[...obj]`). **Function fidelity**: a returned guest fn now reports the GUEST
  fn's `name`/`length` (parity `vm/quickjs-fn-name-length`). Residual: an OUT exotic
  mirror's `.constructor` is `undefined` (Node returns the guest ctor; faithfully
  mirroring it would pin a wrapper-backed handle for the context's life, defeating
  GC-driven teardown). The since-implemented symbol loud boundary is removed; the
  leak-safe-construction regression now triggers via a throwing element getter.
- **`node:vm` QuickJS engine — bidirectional callable membrane + handle lifetime
  (T9, ADR-0142).** Host functions seeded into a context are now callable from
  guest code: `marshalHostToGuest` of a host fn builds a `ctx.newFunction` whose
  impl marshals the guest arg handles OUT (`wrapGuestToHost` — a guest array arg
  is seen in the host with the guest prototype, so `x instanceof hostArray` is
  FALSE, #16), calls the host fn, and marshals the host result back IN. Variadic
  host fns work (`log(...a)`). Identity is symmetric: the same host fn → the same
  guest fn (and round-trips back to the host fn via the registry id); the same
  guest fn → the same host wrapper. A GUEST callback passed to a host fn is HELD
  by the host and callable AFTER the synchronous run (`keep(cb); stored()`): the
  outbound function wrapper DUPS+RETAINS the guest handle, and the QuickJSContext
  is never torn down by a normal run (Node has no vm-context teardown), so a later
  `callFunction` lands on a live handle.
- **`node:vm` QuickJS engine — handle lifetime via FinalizationRegistry +
  refcount (T9).** A new `ContextLifetime` controller bounds handle growth and
  makes teardown abort-safe (QUICKJS_API.md: `ctx.dispose()` ABORTS if any guest
  handle is alive). Every cross-realm WRAPPER (object/array/function Proxy) backs
  a retained guest handle registered in a FinalizationRegistry — GC'ing the
  wrapper disposes its handle and evicts the identity-cache entry, so growth is
  BOUNDED. The wrapper identity cache now holds WeakRefs (a strong Map would pin
  every wrapper and defeat finalization). Infrastructure handles (the id-registry
  closure, inbound seeds, inbound host-fn handles) live for the context's life and
  are disposed only at teardown. The QuickJSContext is disposed ONLY when it is
  pending-dispose AND no wrapper-backed handle is live (a refcount, NOT
  finalizer ordering — FinalizationRegistry gives no ordering guarantee), so
  `ctx.dispose()` never sees a live handle. Normal runs never dispose the context;
  the `ContextObject` is registered in a FinalizationRegistry that marks the
  controller pending on GC, and `disposeContext` likewise marks pending (deferring
  the real `ctx.dispose()` until wrappers are GC'd) instead of an eager
  dispose-while-alive abort.

- **`node:vm` QuickJS engine — guest→host write-back / reconciliation (T8,
  ADR-0142, Option A).** Guest writes are now reconciled to the host
  contextObject. vm runs are SYNCHRONOUS (the host can't observe the sandbox
  mid-run), so a post-run sweep + per-run reseed is observationally equivalent to
  a live contextObject for sync code — chosen over a live inbound Proxy (Option B:
  a retained host trap fn per seeded object, disposal grief deferred to T9). The
  engine brackets every run with `membrane.reseedContext` (host→guest BEFORE —
  picks up between-run host mutations; host objects reuse the cached seed but its
  props are REFRESHED from current host state) and `membrane.sweepContext`
  (guest→host AFTER). The sweep walks the guest global's OWN ENUMERABLE keys
  (`Object.keys(global)` — the 61 intrinsics are non-enumerable, so this is
  exactly seeded keys + guest `var`/bare-assignment globals) and, per key, either
  RECURSES into a still-host-origin seed (deep write-back into the SAME host
  object: `shared.count = 42`, `module.exports = {…}`) or writes the
  marshalled-out value (new global `newGlobal = 99`; reassigned global). The OUT
  identity cache makes a swept-back slot the SAME wrapper as a value the run also
  returned, so `this.shared = {tag:1}; this.shared` gives `ret === sb.shared`
  (#21); a written guest object read from the host is membrane-wrapped, so
  `sb.module.exports instanceof Object` is FALSE (cross-realm), matching Node.
  An OUT wrapper round-tripping back IN (a value a prior run returned, stored by
  the host, seen by a later run) now recovers its ORIGINAL guest handle via a new
  `#outWrapperGuest` reverse map (object/array/function) instead of being copied
  in and then rejected on the next sweep's write-through. Sweep-after +
  reseed-before keeps host & guest consistent (the host already reflects prior
  guest writes by the next reseed, so reseed-from-host never clobbers them).
  Parity: `cases/vm/quickjs-writeback.case.ts` (nested write #18, identity #21,
  new global), `cases/vm/quickjs-shared-mutation.case.ts` (Node-captured: deep
  mutation of a pre-existing shared host object visible to host with same ref;
  between-run host mutation visible to the next run). Documented residual (not in
  the 27 probes): structurally REMOVING a key from a *host object* (not the
  top-level context) between runs is not reflected (overwrite/add only); a guest
  CALLBACK that mutates the sandbox AFTER the sync run is seen only at the NEXT
  reconciliation (or never) — both flagged for T9. Disposal unchanged: sweep/
  reseed use only transient handles (Scope / explicit dispose); no `ctx.dispose`
  on the run path; retained wrapper/seed handles still leak until T9.

### Fixed

- **`node:vm` QuickJS membrane — leak-safe wrapper construction (T9 review,
  ADR-0142).** `#wrapArray` DUP'd the guest handle, then EAGERLY marshalled every
  element into the host target, and only THEN tracked the wrapper. A guest array
  holding a value that throws mid-marshal (e.g. a `Symbol` → the loud T10
  boundary) left the dup'd handle UNTRACKED: the lifetime refcount stayed 0, so a
  later `markPending`/`ctx.dispose()` (ContextObject GC) ran with that handle
  still alive → WASM `Aborted(list_empty(&rt->gc_obj_list))`, killing the whole
  runtime. Confirmed for `[Symbol('x')]` and nested `[[Symbol('x')]]`. Now all
  three wrappers (array/object/function) route their dup+track through the shared
  `#retainForWrapper` (was dead code), and `#wrapArray` tracks the wrapper BEFORE
  the throwable element loop and releases it (disposing the handle) if marshalling
  throws — so a throw never leaves an untracked live handle and disposal is clean.
  Regression: `quickjs-lifetime.test.ts` (throwing OUT-marshal of `[Symbol]` /
  `[[Symbol]]` → no leaked handle, `markPending` disposes without abort).
- **`node:vm` QuickJS engine — sweep on throw (T8 review, ADR-0142).** A run that
  THREW skipped the write-back sweep (it sat after `unwrapResult`, which throws on
  a guest error), so pre-throw host writes were lost — and the next run's
  reseed-from-host then clobbered any deep pre-throw mutation entirely. But Node's
  contextObject is LIVE: writes made BEFORE a throw ARE observable to the host
  (verified probe — `this.a=1; throw` → `sb.a===1`; `o.n=99; throw` →
  `sb.o.n===99`). `sweepContext` now runs in a `finally` so it reconciles on BOTH
  the success and throw paths; the QuickJSContext stays alive after `unwrapResult`
  throws (only the error handle is freed — no double-dispose) and the sweep walks
  `ctx.global` needing no completion handle. The raw guest error still propagates
  (faithful error marshalling is T11). Removed the false comment claiming "Node
  likewise does not reconcile a sandbox after a thrown run" / "no observable host
  write on throw" (it documented a real divergence as conformance) and its
  unfinished fragment. Parity: `cases/vm/quickjs-throw-writeback.case.ts`
  (Node-captured: pre-throw new globals + deep mutation visible to host, next run
  reads the reconciled state).
- **`node:vm` QuickJS membrane — unforgeable host-origin tracking (T7 review,
  ADR-0142).** The host→guest round-trip identity (#14) previously tagged each
  inbound seed with a guest-visible, guest-WRITABLE marker symbol
  (`Symbol.for('rifty.vm.hostOrigin')`) carrying a predictable sequential id, and
  the OUT path read that property to recover the original host object. Guest code
  could FORGE the marker (`f[Symbol.for('rifty.vm.hostOrigin')] = 0`) and
  exfiltrate a real host reference it was never given — breaking cross-realm
  isolation (Node never lets guest code obtain such a reference). The marker was
  also an observable guest own-symbol (`Object.getOwnPropertySymbols(hostObj)`
  length 1 vs Node's 0), contradicting the prior "(verified)" no-leak claim.
  FIX: removed the guest tag entirely; host-origin is now keyed on the seed's id
  from an UNREACHABLE-closure registry — `#idOf` evals `(() => { const m = new
  WeakMap(); let n = 0; return o => {…}; })()` and RETAINS the returned function
  handle HOST-SIDE only (never `setProp`-ed onto the guest global), so guest code
  has no reference to the WeakMap and cannot pre-seed/read ids. `wrapGuestToHost`
  computes `idOf(handle)` and returns the original iff it is a known host-origin
  id — NO guest property read. The outbound wrapper identity cache shares the same
  hardened registry (previously the reachable `globalThis[Symbol.for(
  'rifty.vm.idOf')]` form — also forgery-capable — now the closure form). Parity:
  `cases/vm/quickjs-sandbox-isolation.case.ts` (forgery `false`, own-symbols `0`,
  legit round-trip `true`).

### Added

- **`fs.*` sync-RPC surface for supervised child processes (P6a of ADR-0150).**
  `installRuntimeJsFsHandlers(dispatcher, getVfs)` serves a child's `node:fs` +
  module-loader reads/writes against the parent's `syncMirror()` over the SAB ring
  (binary read replies, base64 write requests, both chunked under the 1 MiB ring);
  `SyncRpcFsSync` is the child-side `FsSync` over `KernelSyncApi.call`;
  `installRemoteSyncFs(call)` swaps the child realm's GLOBAL mirror so BOTH the
  loader and `node:fs` route to the owner store (owner = SSoT). `installConsole` /
  `ConsoleSink` are now public (a spawned CLI wires its `console.*` to its stdout).

- **Run a VFS Node entry through the module loader (ADR-0137).** New
  `runNodeEntry` primitive (`builtins/node-entry.ts`) + `node-entry-url.ts` host
  seam (`setNodeEntryWorkerUrl`/`getNodeEntryWorkerUrl`, mirrors the kernel's
  `setKernelWorkerUrl`). The playground node-entry bootstrap calls it to run a
  shell-resolved `.bin` launcher (resolve target → import via loader) or a plain
  `node <script>`. `child_process.spawn('node', [script])` (worker path) now
  spawns this bootstrap instead of a raw `kind:'source'` worker, so a spawned
  script with a shebang / relative import runs via the loader.
- **`node:vm` QuickJS engine — host→guest membrane: live contextObject read path
  (T7, ADR-0142).** `Membrane.seedContext` seeds each own enumerable key of the
  live contextObject INTO the guest realm before any run; the engine seeds at
  context creation. Primitives by value; host objects/arrays via the extended
  `marshalHostToGuest` as a host-origin guest SNAPSHOT — a real guest
  array/object (recursively marshalled) with its prototype severed
  (`Object.setPrototypeOf(v,null)`), the MIRROR of the outbound null-proto trick:
  `Array.isArray` TRUE (real guest brand) but `instanceof Array`/`Object` FALSE
  (cross-realm). Round-trip identity (#14): host origin is tracked by the seed's
  UNFORGEABLE registry id → host `Map<id, originalHostObject>` (see the Fixed
  entry above — NO guest-visible marker); `wrapGuestToHost` returns the ORIGINAL
  host reference for a known host-origin id. Inbound
  identity cached host-side (`WeakMap<hostObject, guestSeed>`). SNAPSHOT only —
  guest writes to a shared object aren't seen by the host yet; host-side re-sync +
  guest→host write-back is T8, guest-callable host functions T9, inbound symbols
  T10 (loud boundaries). Disposal: inbound seeds RETAINED (back live globals),
  per-call dups disposed; never `ctx.dispose()` on the run path. Parity:
  `cases/vm/quickjs-sandbox-read.case.ts`.
- **`node:vm` QuickJS engine — guest→host membrane for OBJECT/ARRAY/FUNCTION
  completion values + identity cache (T6, ADR-0142).** New `Membrane`
  (`vm/membrane.ts`), one per `QuickJSContext`. Cross-realm-faithful host
  wrappers (Node oracle): ARRAY → `Proxy(realHostArray,{getPrototypeOf:()=>null})`
  (`Array.isArray` TRUE, `instanceof Array` FALSE, recursively-marshalled
  elements); OBJECT → `Proxy({}, traps)` routing reads (incl. `constructor`) to
  the guest handle so `constructor !== host Object` and `instanceof Object` FALSE,
  `Object.keys`/JSON via ownKeys+getOwnPropertyDescriptor; FUNCTION → callable
  `Proxy(thunk,{getPrototypeOf:()=>null})` (`typeof 'function'`, callable,
  `instanceof Function` FALSE) marshalling primitive args in / result out.
  Identity cache: an UNREACHABLE-closure guest `WeakMap` id registry (retained
  host-side, never exposed on the guest global — see the Fixed entry) → host
  `Map<id, wrapper>`, so the same guest object yields the same host wrapper
  (handles aren't stable keys). Disposal bounded for T6: per-run completion
  handles disposed; wrapper-retained guest handles persist (wrapper lifetime is
  T9). Engine now routes object/function/array through the membrane instead of
  throwing. Parity: `cases/vm/quickjs-returns-objects.case.ts`,
  `cases/vm/quickjs-returns-identity.case.ts`.
- **`node:vm` QuickJS engine — primitive completion values (T5, ADR-0142).**
  New `quickjsEngine: VmEngine` (`vm/quickjs-engine.ts`): one persistent
  `QuickJSContext` per `vm.Context` (WeakMap, reused across runs for later
  cross-run persistence), `evalCode` + `unwrapResult`, marshalling guest
  completion values that are PRIMITIVES (number/string/boolean/bigint/null/
  undefined) back to the host; object/function throw a loud Task-6 boundary.
  Every per-run handle is disposed (a leak aborts the WASM runtime); constants
  never are. `selectEngine()` now returns it when `__RIFTY_VM_ENGINE === 'quickjs'`
  (default stays `rewrite`). Parity: `cases/vm/quickjs-returns.case.ts`. The
  parity runner + vm conformance now preload via `ensureVmEngineReady()`.

### Changed

- **`node:vm` split behind a `VmEngine` interface (no behavior change).** `vm.ts`
  became a `vm/` module: `types.ts` (shared types + `VmEngine`), `rewrite-engine.ts`
  (the AST-rewrite sandbox, now `rewriteEngine: VmEngine`, Script memoisation moved
  to a per-`CompiledScript` WeakMap), `engine-config.ts` (selector — default stays
  `rewrite`; `__RIFTY_VM_ENGINE` override), `index.ts` (public dispatcher).
  `runInThisContext` stays host-realm. Prep for the QuickJS engine (ADR-0142 / T17).

### Fixed

- **Spawned-child `process` exposes Node identity fields (P6a of ADR-0150).** The
  kernel pre-entry `WorkerNodeProcessShim` lacked `versions`/`version`/`platform`/
  `arch`/`argv0`/`execPath`/`title` (only the owner-grade `RiftyProcess` had them),
  so a real CLI in a spawned child threw on `process.versions.*` (yargs →
  `isElectronApp`). A shared frozen `NODE_PROCESS_IDENTITY` now feeds both — owner
  and child report identically.

- **`createReadStream` uses the async `Vfs.openReadable` surface first again
  (ADR-0020 phase 2).** The temporary P5 sync-content-cache preference is removed:
  Memory/shared VFS streams now flow through `openReadable`, and the owner
  `SyncMirrorVfs` adapter supplies a real chunked `ReadableStream` over the
  sync mirror bytes instead of throwing. OPFS stream safety is fixed in
  `@riftydev/vfs` by replacing the stalling `File.stream()` path with chunked
  `File.slice(...).arrayBuffer()` pulls.

- **Fork-IPC shim buffers messages until the first listener (ADR-0045 / ADR-0146
  P2).** `WorkerNodeProcessShim` emitted `'message'` on every inbound
  `ipc:message` frame even with zero `'message'` listeners → the frame dropped. A
  worker that registers `process.on('message')` only after a slow async module
  load (the shell owner's heavy bootstrap) lost every frame the parent posted in
  the gap — `pty:open` never reached the owner, so the thin terminal hung with no
  output (`vfs-write` masked it with a BroadcastChannel fallback; the pty channel
  had none). Now buffered and flushed in order on the first listener, mirroring
  the stdin reader in the same module. Regression: `install-process-ipc.test.ts`.

- **Module loader strips a leading `#!` shebang (CJS + ESM) — Node parity.**
  Node's `Module._compile` / ESM loader drop a leading shebang line before
  compiling; rifty's loader did not (CJS `new Function` threw; the ESM executor
  re-wrapped it). Now stripped at source read (`module-loader/resolver.ts`),
  keeping line numbers. Required to run `node_modules/.bin` launcher shims and
  any shebang'd entry. Parity: `cases/modules/{cjs,esm}-shebang.case.ts`.

- **REPL/console inspector rendered bigints without the trailing `n`.** `inspect`
  printed `3n` as `3` (and `{ a: 3n }` as `{ a: 3 }`) — `String(3n)` drops the
  suffix Node keeps at every depth. Surfaced by the QuickJS vm parity case
  (`vm.runInNewContext('1n + 2n')` → `3n`). Regression: `repl/inspect.test.ts`.
- **PR #30 review fixes (`node:vm` statement-position var + intrinsic shadow).**
  Two divergences inside the just-closed `vm-sandbox-residual-gaps` work:
  - A top-level `var` used as the UNBRACED body of `if`/`else`/`do-while` threw
    `SyntaxError` — the completion-neutralising `{ let T = (…); }` block closed at
    the last declarator's end, leaving the source `;` dangling (`if(false) var x=1;
    else 2;` → block + stray `;` orphaned the `else`). The wrapper now closes at the
    declaration's end, consuming the `;`.
  - A declaration-only `var <writable-intrinsic>;` (e.g. `var Map; new Map()`)
    shadowed the real intrinsic to `undefined` — the registered no-init name
    resolved ahead of `INTRINSIC_GLOBALS` in the context proxy `get`. Intrinsics now
    resolve before a bare (own-property-less) var binding; an assigned `var Map = …`
    still shadows via its own property. Parity:
    `cases/vm/statement-position-var.case.ts`.

- **`node:http2` exposes constructible request/response classes.** The loud
  browser-ceiling facade now includes `Http2ServerRequest` and
  `Http2ServerResponse`, matching Node's import surface so HTTP/1 adapters that
  probe `incoming instanceof Http2ServerRequest` do not throw before their
  normal path. Surfaced by `@hono/node-server`; guarded by
  `http2/surface.case.ts`.

- **Process globals now include Node's `global` alias.** Worker-installed
  `process` shims set `globalThis.global = globalThis`, matching Node code that
  reads `global.Request` / `global.Buffer` instead of `globalThis.*`. Surfaced
  by the Hono playground template; guarded by `process-globals.test.ts` and the
  IPC process install test.

- **PR #21 review fixes (fs/os/fs-RPC contract).**
  - `fs.readSync`/`writeSync`/`read`/`write` treat position `-1` as "current
    position" like Node (was: `RangeError`). Parity:
    `cases/fs/fd-read-write-position.case.ts`.
  - `fs.read(fd, cb)` / `fs.read(fd, options, cb)` short forms work (buffer
    defaults to a fresh 16 KiB allocation); previously the callback was never
    invoked.
  - `readFile`/`writeFile`/`appendFile` honor the `flag` option through the
    open-flags engine (`wx` → `EEXIST`, `a` appends, `a+` creates, …) — was
    silently ignored. Parity: `cases/fs/open-flags-copyfile-excl.case.ts`.
  - fs errors now carry Node-shaped `errno` (negative Linux ABI) and message
    prose (`ENOENT: no such file or directory, open '/x'`).
  - `os.constants.priority` filled with Node's static PRIORITY_* values (was a
    silent `{}` stub pinned green by a conformance test); full signal/errno
    tables now pinned by `tests/conformance/builtins/os.test.ts`, and the
    parity case prints the darwin/linux-invariant subset BY VALUE.
  - `RuntimeFs` calls against a torn-down runtime reject with typed
    `WorkerTerminated`/`RUNTIME_NOT_RUNNING` (was a bare `Error`); worker-side
    FS RPC rejects non-utf8 encodings and unknown ops loudly instead of
    decoding-as-utf8 / falling through to a write. TSDoc documents root-anchored
    path resolution. Real-Worker round-trip covered by
    `tests/e2e/sandbox-fs-rpc.spec.ts`.

### Added

- **QuickJS vm-engine loader (`builtins/vm/quickjs-loader.ts`).**
  `getQuickjsWasmUrl()` resolves the QuickJS `.wasm` URL via tiered env-config
  (bootstrap global → Vite build env → Node env → `/quickjs.wasm`) per D-004 /
  ADR-0005 — never hardcoded elsewhere. `ensureVmEngineReady()` is a one-time
  idempotent async preload of the release-sync WASM module returning a single
  shared `QuickJSWASMModule`; `getQuickJsModuleSync()` then serves it
  synchronously to the membrane (throws with guidance if not yet preloaded),
  and `isVmEngineReady()` reports readiness. Mirrors the WASI worker-boot
  preload pattern.
- **`./builtins/console` subpath export** — the Node-compatible `Console`
  class over writable streams, so embedders (playground node-server bootstrap)
  can route a guest program's console into kernel stdio.
- **Minimal `node:vm` subset.** `require('node:vm')` now exposes
  `Script`, `createContext`, `isContext`, `runInThisContext`,
  `runInContext`, `runInNewContext`, and `compileFunction` for config loaders
  and template engines. Contexts are mutable property bags, not security
  isolation; unsupported execution controls such as `timeout` and
  `contextExtensions` throw `NotImplementedError`.
- **Worker-backed public FS RPC (ADR-0131).** `RuntimeController.fs` now exposes
  awaited `readFile()` / `writeFile()` backed by runtime Worker messages. Writes
  create parent dirs, invalidate the module loader, and await active VFS
  `flush?.()` before resolving. Legacy `runtime.writeFile(path, content): void`
  remains source-compatible.
- **M11 fd-based `node:fs`/`node:os` surface.** Runtime-local fd table adds
  `open`/`close`/`read`/`write`/`fstat`/`ftruncate` plus `truncate`,
  `mkdtemp`, `opendir`/`Dir`, `COPYFILE_EXCL`, supported `O_*` constants, and
  scoped `os.constants.signals`/positive `errno` ABI integers. `ftruncate`
  preserves fd position, `Dir.read`/`Dir.close` support callback overloads and
  closed-dir errors, unsupported numeric open flag bits throw `EINVAL`, and
  `O_SYNC`/`O_DSYNC`/reflink constants stay absent.

### Fixed

- **Bundled resolver now explicitly registers runtime-js builtins before
  `node:` detection.** Production builds could tree-shake the
  `builtins/index.ts` registration side effects and then fail real Vite imports
  with `Built-in 'node:path' is not implemented`. `createResolver()` now calls
  the idempotent registration guard before builtin resolution. Guard:
  `src/module-loader/resolver-bundling.test.ts`.
- **`node:vm` context assignment rewrites now cover nested blocks and loops.**
  Missing global writes such as `if (...) y = 1` or `for (...) y = 2` inside
  `runInNewContext()` now land on the context object like Node instead of
  leaking to the host `globalThis`.
- **`node:vm` context rewrites preserve shadowed globals and top-level `var`
  hoisting.** Missing-global assignments now target a generated helper binding,
  so user parameters named `globalThis` cannot steal sandbox writes; top-level
  `var` names are visible as `undefined` during evaluation before their
  initializers run.
- **Transformed TypeScript stack frames remap to source lines (ADR-0136).** The
  ESM loader now extracts inline source maps from `transformSource` output and
  installs a scoped stack renderer while guest modules execute, so caught
  `err.stack` reads inside `.ts` guests report the original TypeScript line.
  The public `TransformSourceHook` remains `Promise<string>`.
- **`node:vm` write-leak class closed for sibling syntax forms.** Top-level
  `var` initializers are now AST-walked instead of spliced raw (a function body
  inside `var a = function () { x = 1 }` wrote to the host realm), and
  compound/logical assignment (`+=`, `??=`), `++`/`--`, destructuring
  assignment targets, bare/`var` for-in/of loop targets, and `delete` on
  unbound names all land on the context. `switch` cases get a lexical scope;
  `for (var k in o)` no longer rewrites into a SyntaxError. Reads of unbound
  names stay loud (`ReferenceError`) / fall through to host globals by design.
  The remaining `eval` divergence is recorded in ADR-0138 (superseded by ADR-0142).
- **`node:vm` residual sandbox gaps closed.** Top-level function declarations are
  hoisted (callable before their text, incl. mutual recursion; a later `f = …`
  reassignment is visible), declaration statements keep Node's EMPTY completion
  value (`9; var z;` ⇒ 9, `var q = 5;` ⇒ undefined, `5; function f(){}` ⇒ 5),
  statement-position destructuring `var` patterns (`var { a, b = 2, ...r } = o`,
  `for (var { a } of xs)`) land on the context instead of throwing
  `NotImplementedError('vm.context.var-pattern')`, and a declared `var` stays a
  known global of the context — readable as `undefined` after the run and in later
  runs — instead of leaking to the host realm afterwards. `vm.Script` memoises its
  AST rewrite (parse + rewrite once, reuse across runs). Direct `eval(...)` remains
  a permanent divergence (ADR-0138, superseded by ADR-0142). Closes the
  `runtime-js/vm-sandbox-residual-gaps` backlog item; parity
  `cases/vm/sandbox-residual-gaps.case.ts`.
- **Source-map decoding: 1-field VLQ segments advance the running generated
  column** (esbuild emits them for unmapped text; columns after them were
  shifted left), and a malformed inline source map now degrades to unmapped
  stacks instead of failing the module load.
- **`path.resolve` anchors relative paths at `process.cwd()`** (Node parity;
  fs already did) — `express.static('public')` under a non-root cwd resolved
  to `/public` and 404'd.
- **`require('fs')` exposes `createReadStream`/`createWriteStream` and the
  `ReadStream`/`WriteStream` classes.** They were named ESM exports missing
  from the default module object; serve-static/send broke, and `destroy()`'s
  `stream instanceof fs.ReadStream` probe threw.

- **`process.stdin.setEncoding('utf8')` now decodes multibyte characters across
  chunk boundaries.** The REPL host bridge and kernel `install-process` shim now
  keep a streaming `TextDecoder` per stdin stream instead of decoding each
  `Uint8Array` independently, so split UTF-8 sequences (for example `€` as
  `[e2 82]` + `[ac]`) match Node's `StringDecoder` behavior. This covers the
  ADR-0122 `RuntimeController.writeStdin()` / `HostMessage { type: 'stdin' }`
  surface and is pinned by unit tests plus a `process.stdin` parity case.

### Performance

- **execSync SAB handler installs on first `child_process` require, not at startup (#26 PART B).** `builtins/child_process.ts` ran `installRuntimeJsExecSyncHandler(getKernelDispatcher(), …)` at module-top, so the barrel import (`builtins/index.ts` imports the module statically) did `getKernelDispatcher()` + a `register` + a `makeRecursiveRunner()` alloc at cold start even for programs that never spawn. The install moves into an exported `ensureExecSyncHandlerInstalled()` invoked by the `registerBuiltin('child_process', …)` factory, so it runs on the FIRST `require('node:child_process')` (loadBuiltin caches the factory result → runs once; re-register reinstalls on the current dispatcher, `register` being idempotent — same "install when the module comes up" timing). Observable-identical: execSync (`child_process-sync.ts`, the only dispatch site) is reachable ONLY via this module's exports, so first-require install always precedes any reachable `execSync()`; the Wave-4 v2 binary-frame path is byte-unchanged. The hot core (path/util/events/buffer/process/stream/fs/os/crypto) stays eager-static. PART A (cold lazy-load / names-only split deferring module-body eval for cold builtins) is NOT pursued — infeasible under the synchronous `require()`/`loadBuiltin` contract (a sync require must return synchronously; an `import()`-based lazy builtin would make it async). Behavior-preserving / contract-stable (ADR-0081 rule 5; CHANGELOG-only, no ADR). Guard: `builtins/child_process-lazy-handler.test.ts` (hot-core require installs nothing; first child_process require installs + the live handler services dispatch) + the existing `ipc/handlers.test.ts` wire contract + `binary-stdout-exec` parity (require-then-execSync, byte-exact). Per `docs/perf/js-runtime-perf-audit-2026-06-05.md` (#26).
- **`setImmediate` queue is a `Map` with an O(1) clear + drain-one-per-macrotask (NOT a tail-snapshot batch) (#28, ADR-0085).** `builtins/timers.ts` backed the immediate queue with an array; `clearImmediate` was O(n) `findIndex`+`splice` and the drain `.shift()`'d one item per `MessageChannel` message. Now `const immediates = new Map<id,{fn,args}>()` (ids are monotonic positive integers, so Map iterates ascending = FIFO) — `clearImmediate` is O(1) `Map.delete`. The `port1.onmessage` drain runs EXACTLY ONE immediate (the lowest id) per message; one message per `setImmediate` call ⇒ one immediate per macrotask ⇒ the microtask queue drains BETWEEN consecutive immediates (Node check-phase parity — a callback's post-`await` continuation runs before the next immediate). A nested `setImmediate` posts its own (higher-id) message serviced in the NEXT check phase (no snapshot needed, no stranding). NB: an earlier greedy tail-snapshot batch (run all ids `< nextImmediateId` in one drain) was REVERTED — it skipped the inter-immediate microtask checkpoint (BLOCKER #2), and the snapshot was vestigial since one-message-per-call already separates phases. Scheduling is byte-equivalent to the old array+single-`shift`; MessageChannel (not `setTimeout(0)`) keeps `setImmediate` ahead of a `setTimeout(0)` task. `./builtins/timers` is a PUBLIC cross-package subpath export (ADR-0018), so the drain order is a contract → recorded in **ADR-0085** (rule 1, not CHANGELOG-only). Guard: parity `cases/timers/immediate-nested.case.ts` (`A,A-end,C,B-nested`) + `cases/timers/immediate-microtask-checkpoint.case.ts` (microtask checkpoint between consecutive immediates: `A-start | A-after-await | B-reads:set-by-A | C`) — both driven via `require('node:timers')` so the rifty side exercises the polyfill not a host global — plus conformance `event-loop.test.ts` (drain-one microtask checkpoint, nested-defers, clearImmediate mid-drain, large-burst FIFO with a mid-burst clear). Per `docs/perf/js-runtime-perf-audit-2026-06-05.md` (#28) + ADR-0085.
- **`process.nextTick` drain uses a head cursor instead of `shift()`-per-item (#27).** `drainNextTicks()` looped `nextTickQueue.shift()` until empty — O(n^2) for a burst of n ticks (each `shift` re-indexes the whole array). It now advances a module-level `drainHead` cursor across the array (`nextTickQueue[drainHead++]`) and, only after a full drain, resets `nextTickQueue.length = 0` + `drainHead = 0` — O(n). The loop still re-reads `.length` every iteration so a `nextTick` enqueued mid-drain (nextTick-from-within-nextTick) is processed (no snapshot), and the post-drain reset keeps `ensureDrainScheduled`'s `length === 1` re-arm intact. The `patchPromiseForNextTick` then-wrapper is untouched — `drainNextTicks()` is still called unconditionally before every then-callback (no empty-queue elision), so nextTick-before-then ordering is preserved. Behavior-preserving / contract-stable (ADR-0081 rule 5; CHANGELOG-only). Guard: `tests/conformance/builtins/event-loop.test.ts` (FIFO burst, mid-drain enqueue, then-wrapper drains-before-callback, re-arm after full drain). Per `docs/perf/js-runtime-perf-audit-2026-06-05.md` (#27).
- **Module resolver collapses 7 `existsSync`+`statSync` double-probes to one `statSyncOrNull` (ADR-0083, #11).** The resolver probed the VFS with the `existsSync(x) && statSync(x)` idiom at 7 sites (`fromFile` dir check, `resolveAsFileOrDir` base, the `${base}${ext}` loop, the `INDEX_FILES` loop, the directory case, `resolveInsidePackage`'s `package.json`, `findPackageScope`'s `package.json`) — two syscalls + two normalizes each. Each now makes a single `vfs.statSyncOrNull(x)?.isFile`/`?.isDirectory` call (ADR-0083, new non-throwing stat on the shared `FsSync`). Resolution outcomes are byte-identical (the null-on-miss replicates the `&&` short-circuit), so no Node-parity shift — a pure constant-factor refactor on the resolution hot path. The two bare `existsSync` sites with no paired `statSync` are left untouched. Guard: `tests/conformance/modules/resolver.test.ts` + module parity cases green. Per `docs/perf/js-runtime-perf-audit-2026-06-05.md` + ADR-0083.
- **`fs.resolvePath` drops the redundant outer `normalizePath` on the relative branch (#6).** The relative branch was `normalizePath(joinPath(getProcessCwd(), str))`, but `joinPath` already normalizes internally and `getProcessCwd()` is always an absolute normalized path, so its result is already absolute+normalized — the outer pass was a no-op per fs syscall. Now `joinPath(getProcessCwd(), str)`. `joinPath` itself is NOT touched (no guard added inside it — 45+ callers). Verified zero diffs across cwd × relative-input matrices; behavior-preserving / contract-stable (ADR-0081 rule 5; CHANGELOG-only). Guard: node-parity `cases/fs/relative-cwd-resolution.case.ts` (relative + dot-segment resolution) + a non-root-cwd unit in `fs.test.ts`. Per `docs/perf/js-runtime-perf-audit-2026-06-05.md` (#6).
- **fs text reads decode zero-copy via `@riftydev/io`'s `bytesToString` (ADR-0082).** `fs.decodeResult`'s encoded branch was `Buffer.from(bytes).toString(enc)` — a throwaway full-buffer copy per encoded `readFileSync`/`readFile` (sync + async both funnel here). Now `bytesToString(bytes, encoding)`, dropping the copy. The no-encoding branch is unchanged — still `Buffer.from(bytes)`, returning an owned, mutable Buffer (Node binary-read contract). Per `docs/perf/js-runtime-perf-audit-2026-06-05.md` + ADR-0082; parity `fs/read-encodings.case.ts` (empty / odd-len utf16le / latin1 high byte / hex) + `fs/readwrite.case.ts` green.
- **`readResolved` walks the package scope ONCE per module (#4).** `detectKind` re-ran `findPackageScope` (a second upward walk + read + `JSON.parse` of the scope `package.json`) for every `.js`/`.ts`/`.tsx`, on top of the walk `readResolved` already does for `packageRoot`. Now `readResolved` computes the scope once and passes `scope?.pkg.type` into `detectKind(filePath, scopeType)` (the `vfs` param dropped). `detectKind`'s `.json`/text/`.mjs`/`.cjs`/unknown early returns are byte-identical (they never read scope); the `.js`/`.ts`/`.tsx` ESM-vs-CJS classification uses the same scope value. Behavior-preserving / contract-stable (ADR-0081 rule 5). Guard: `tests/conformance/modules/resolver.test.ts` + module parity cases green. Per `docs/perf/js-runtime-perf-audit-2026-06-05.md` (#4).
- **First-load no longer resolves each module twice (#14).** `import`/`loadById`/the ESM static-import preload + dynamic import resolved a module (full `readResolved`) then forwarded only `.id`, and `loadAsync(id)` re-resolved it (a second read + decode + scope walk). A new `loadAsyncResolved(resolved)` carries the already-resolved `ResolvedModule`; `loadAsync(id)` stays for `node:` ids and direct id callers (cjs/interop) and delegates through it. The registry `loaded`/`loading` short-circuit is replicated at the top of `loadAsyncResolved`, so dedup + cycle guards still fire; for an absolute id the `esm:true`/`esm:false` re-resolve paths are equivalent. Behavior-preserving / contract-stable (ADR-0081 rule 5). Guard: module/cycle conformance (`cjs-cycle`, `tla`) + resolver tests green. Per `docs/perf/js-runtime-perf-audit-2026-06-05.md` (#14).
- **Loader resolution caches — `package.json` parses (#5, Q-2026-06-06-320), resolution memo (#15, Q-2026-06-06-321), ESM AST (#16, Q-2026-05-30-202).** Three id/input-keyed caches eliminate repeated CPU on the resolution + parse hot path: (a) a `Map<absPkgJsonPath, PackageJson>` in the resolver closure routes all 4 `package.json` parse sites (N sibling imports → 1 parse); (b) a memo keyed `esm\0fromDir\0specifier` around `resolveSpecifierToFile` skips the `node_modules` walk for a repeated specifier (`readResolved` still re-reads source fresh); (c) an id-keyed `Map<id, TransformResult>` memoizes the heaviest per-module step (acorn parse + AST walk), injected into `executeEsm` via an internal `EsmLoaderDeps.transformEsm?` hook. **Invalidation is the whole risk and is non-negotiable:** `loader.invalidate()` full-clears the resolver caches on BOTH the full and targeted-id arms (input-keyed, cannot prune by id); the resolution memo NEVER caches a not-found (guest `fs.writeFileSync`/npm-install create files without firing invalidate) nor the `PACKAGE_PATH_NOT_EXPORTED` throw; the AST cache drops in lockstep with `transformCache`/registry. Provisional cache keys/invalidation recorded in OPEN_QUESTIONS (Q-2026-06-06-320 / -321; #16 reuses Q-2026-05-30-202). Guard: `resolver-cache.test.ts` (edit→invalidate→fresh gate; full + targeted clear; not-found/not-exported never cached) + `loader-esm-ast-cache.test.ts` + parity `modules/pkg-type-module-js-classification.case.ts` + the `test:integration` real-install suite (the critical guard that npm-installed module loading still works). Per `docs/perf/js-runtime-perf-audit-2026-06-05.md` (#5/#15/#16).
### Added

- **ADR-0090:** `node:fs.renameSync`/`copyFileSync` now route to the native VFS
  primitives (`syncMirror().renameSync`/`copyFileSync`) and a new `cpSync` (+
  `promises.cp`) is exposed. `renameSync` is now **mtime-preserving** and
  atomic-where-possible — the prior read+write+rm path restamped mtime and copied
  subtrees. `promises.rename`/`copyFile` inherit the fix (they delegate to the
  sync fns). Parity cases `cases/fs/rename-mtime` + `cases/fs/cp-recursive` pin
  the Node-vs-rifty agreement.

### Fixed

- **`execSync` returns child stdout byte-exact (ADR-0084 #23).** The `'execSync'`
  handler (`ipc/handlers.ts`) returned `new TextDecoder().decode(result.stdout)` —
  a non-fatal decode that mangled any non-UTF-8 child byte to U+FFFD before the RPC
  framing (e.g. `[0xff,0xfe,0x00]`→`[ef bf bd ef bf bd 00]`), a real Node-parity bug
  (Node's `execSync` returns a Buffer byte-exact). It now returns `result.stdout`
  (`Uint8Array`) verbatim; the kernel carries it on a v2 binary frame, and
  `child_process-sync.ts` returns `Buffer.from(bytes)` with no re-encode (the
  declared `Uint8Array` return signature is unchanged). Two-peer atomic change with
  `@riftydev/kernel` (SyncRpc v2). Guard: byte-exact conformance
  (`tests/conformance/builtins/child_process.test.ts`, `Uint8Array.from([0xff,0xfe,0x00])`
  length 3 not 7) + the `binary-stdout-exec` hex parity case. Per ADR-0084.
- **OPFS persistence wired in the runtime Worker (ADR-0072).** `worker-entry.ts`
  now `await initBackend()` before building the module loader, so the Worker
  uses the OPFS backend (cross-origin-isolated realms) instead of always
  installing an in-memory VFS — files written via `fs.writeFileSync` now survive
  a page reload. The loader is built behind a `boot` promise (`await
  initBackend()`, falling back to memory if OPFS init throws); `{ type: 'ready' }`
  is posted only after it resolves. The `message` listener is attached
  synchronously and each `eval`/`load-fixture` awaits `boot`, so an eval the host
  posts before readiness (the REPL types without waiting for `[worker ready]`) is
  received and handled once wired, never dropped. `load-fixture` routes through
  the active `syncMirror()`;
  `handleEval` awaits `syncMirror().flush?.()` before posting the result so OPFS
  write-through is durable before the host resolves the eval (and before reload).
  Closes the A-004 OPFS round-trip e2e acceptance (`tests/e2e/m0-boot.spec.ts`).
- **`fs.statSync` honours `{ throwIfNoEntry: false }`** (Node v24 parity). A
  missing path now returns `undefined` instead of always throwing `ENOENT` when
  the option is `false`; overloaded so 1-arg callers keep the `Stats` return type.
  Real packages probe for files with this idiom — opencode's `Filesystem.stat`
  (`statSync(p, { throwIfNoEntry: false }) ?? undefined`) walled the LLM prompt
  path (shell-tool resolution `Filesystem.stat(shell)?.isFile()`) on the thrown
  ENOENT. Parity: `fs/stat-throw-if-no-entry.case.ts`.

### Added

- **Public subpaths `./ipc/exec-sync-handler` + `./builtins/child_process` for the COI execSync e2e harness.** A host realm that OWNS the kernel dispatcher (calls `spawnWorker`) must register the `'execSync'` handler on ITS dispatcher so kernel-spawned guests run `execSync` end-to-end — but the playground page never `require`s `child_process`, so the lazy first-require install (`builtins/child_process.ts`) never fires on the page realm. `./ipc/exec-sync-handler` re-exports `installRuntimeJsExecSyncHandler` (+ `ExecSyncPayload`/`ScriptResolver`/`InstallRuntimeJsExecSyncOptions`) so a host can wire it explicitly; `./builtins/child_process` exposes the real `node:child_process` surface (`execSync`/`spawn`/`exec`/`fork`) so a `kind:'url'` guest entry (no module loader) can call the genuine `execSync` client without re-implementing the SAB gate. Both surfaced via `tools/publishing/sync-publish-config.mjs` `addExports`. First consumer: `apps/playground/src/execsync-harness.ts` + `tests/e2e/execsync-sab.spec.ts` (the honest real-SAB execSync proof). New public cross-package surface → flagged for an ADR.

### Changed

- **CJS compile failures now name the module.** A syntactically-invalid CJS module
  previously threw a bare `SyntaxError` from `new Function` with no file context
  (only `at new Function (<anonymous>)`). `executeCjs` now wraps the parse failure
  in a directed `ModuleLoadError` naming the module (and a best-effort source
  snippet), mirroring the ESM path — which is how the opencode graph-load gate
  pinned a prose `.txt` asset being mis-executed as CJS.

### Fixed

- **A module that shadows the global `Object` broke the ESM export codegen.** The
  transformer emits its export/re-export machinery as inline
  `Object.defineProperty(__slots, …)` / `Object.keys(…)` calls in the module body.
  A module declaring a module-scoped `export const Object = …` (opencode's
  `config/permission.ts`) shadowed the global, so those bare `Object.*` calls
  resolved to the user's value and threw `Object.defineProperty is not a function`.
  The executor now binds the real global to a mangled name
  (`RUNTIME_OBJECT_BINDING`) at function scope — outside the user-body arrow, where
  the module's `const Object` cannot reach — and the codegen references that
  binding instead of bare `Object`. Regression:
  `tests/conformance/modules/global-shadowing.test.ts`.

- **A self-referential `export * as Self from "."` came back as an empty namespace.**
  `rebuildExports` allocated a fresh `record.exports` object on every call. A
  `export * as ns from SPEC` re-export captures the target's `exports` object
  identity at static-import preload time; for a SELF spec (`"."` resolving to the
  module itself — a common opencode idiom in `effect-drizzle-sqlite/index.ts`,
  `core/database.ts`, `migration.ts`) that capture happened before the module's
  first rebuild, so the captured reference stayed frozen as the initial empty
  object and the self-namespace lost every export (including names merged via a
  sibling `export * from "./driver"`). `rebuildExports` now mutates the namespace
  **in place** (stable identity, getters redefined, `Symbol.toStringTag` guarded),
  so the captured self-reference reflects all later exports — matching Node 24
  (`Self.Self === Self`, `Self` carries the module's full export set). Unblocks
  opencode's `EffectDrizzleSqlite.makeWithDefaults()`. Regression:
  `tests/conformance/modules/cycles-esm.test.ts` `describe('ESM self-referential
  namespace re-export')`.

- **Resolver checked a same-named directory before a file-with-extension sibling.**
  `resolveAsFileOrDir` resolved `X` as a directory (and returned early) before
  trying `X.js`/`X.ts`/…, inverting Node's `LOAD_AS_FILE`-before-`LOAD_AS_DIRECTORY`
  order. So `./migration` (opencode's `core/src/database/database.ts`) hit the
  sibling `migration/` SQL-files directory — which has no index — and reported
  `MODULE_NOT_FOUND` instead of resolving the `migration.ts` barrel. Reordered to
  exact-file → `X`+extension → directory, matching Node 24 (`require('./foo')` with
  both `foo.js` and `foo/index.js` resolves `foo.js`). Regression-pinned by
  `describe('file-before-directory precedence (Node parity)')`.

- **`util.format('%s', obj)` printed `[object Object]` instead of inspecting.**
  Node's `%s` structurally inspects non-null objects/arrays and suffixes bigints
  with `n`; rifty was `String()`-ing everything. `%s` now matches Node for
  shallow values (deeply-nested objects still differ pending an inspector depth
  option). Parity: `cases/util/format-and-inspect.case.ts`.

- **`vfsGrep` dropped every match for a `RegExp` carrying the `g`/`y` flag.**
  `String.prototype.match` returns an index-less array under those flags, so the
  scan silently returned zero results for a valid `/pattern/g`. `toRegExp` now
  strips `g`/`y` (preserving `m/s/u/d/i`); regression tests cover both flags.

### Added

- **`with { type: "file" }` file-loader import attribute (ADR-0068).** An
  `import x from "spec" with { type: "file" }` (esbuild/Bun file loader) now binds
  `x` to the asset's resolved absolute path string instead of trying to load the
  asset as a module — the specifier is excluded from the static-import preload, so
  a binary asset (a `.wasm`) is never evaluated. The transformer detects the
  attribute (acorn `node.attributes`) and emits `const x = __assetPath("spec")`, a
  helper injected into the ESM factory that resolves the specifier to its file id.
  Unblocks opencode's `import photonWasm from ".../photon_rs_bg.wasm" with { type:
  "file" }` (`image/image.ts`); photon's wasm API stays a lazy/dynamic concern off
  the boot path. Attribute-less ESM-wasm/binary *module* loading remains deferred
  (`Q-2026-06-01-306`). Conformance:
  `tests/conformance/modules/file-import-attribute.test.ts`.

- **Text-asset imports — `.txt` / `.sql` / `.md` / `.prompt` (ADR-0067).** An
  `import s from "./f.txt"` now binds the default export to the file's raw contents
  (esbuild/Bun text-loader behaviour), and `require("./f.txt")` returns the string;
  a new `'text'` `ModuleKind` classifies these extensions and `executeCjs` returns
  the source as `module.exports`. Only fires on an explicit-extension import (not
  added to extension fallback), so it is a pure additive capability over Node, not a
  parity regression. Unblocks opencode's 37 `.txt` prompt imports + `.sql`/`.md`/
  `.prompt` assets (`agent/agent.ts`). Binary (`.wasm`) assets are out of scope
  (`Q-2026-06-01-306`). Conformance:
  `tests/conformance/modules/text-asset-import.test.ts`.

- **`node:http2` — module-resolution surface (loud browser-ceiling facade).**
  `fastify/lib/server.js` does a top-level `require('node:http2')` unconditionally
  and only calls `createServer`/`createSecureServer` when configured `http2: true`,
  so the specifier must resolve for opencode's static server graph to evaluate
  (opencode boots HTTP/1). HTTP/2 multiplexes frames over a raw TCP/TLS socket,
  which the browser/WASI realm cannot provide (rifty's `node:http` runs over the
  page↔SW port registry), so this is a genuine capability ceiling:
  `createServer` / `createSecureServer` / `connect` / `getDefaultSettings` /
  `getPackedSettings` / `getUnpackedSettings` / `performServerHandshake` each throw
  `NotImplementedError` on use, like `tls` / `dgram`; `sensitiveHeaders` is the
  documented symbol. The exposed function set mirrors Node 24. Parity:
  `cases/http2/surface.case.ts` pins the requireable shape (the by-design
  invocation divergence is a ceiling contract, not a parity diff).

- **`node:timers/promises` builtin.** Promise-returning `setTimeout` /
  `setImmediate`, async-iterable `setInterval`, and `scheduler.wait`/`scheduler.yield`,
  with `AbortSignal` cancellation (an aborted wait rejects with the signal's reason
  or an `AbortError` and clears its timer). opencode imports `setTimeout as sleep`
  (`shell/shell.ts`, several plugins/commands); pino/avvio reach it transitively.
  Parity: `cases/timers/promises.case.ts` (happy-path values); conformance:
  `tests/conformance/builtins/timers-promises.test.ts` (incl. abort).

- **`node:stream/consumers` builtin.** `arrayBuffer` / `blob` / `buffer` / `text` /
  `json` drain a stream (Node `Readable`, any async iterable, or a web
  `ReadableStream` via `getReader`) into a value, accumulating chunks then coercing
  — faithful to Node's `for await` implementation. opencode reaches `buffer` (child
  stdout in `util/process.ts`) and `text` (`cli/cmd/providers.ts`, `lsp/server.ts`).
  Parity: `cases/stream/consumers.case.ts`; conformance:
  `tests/conformance/builtins/stream-consumers.test.ts`.

- **`async_hooks.AsyncLocalStorage` — synchronous-scope fidelity.** The
  `async_hooks` builtin gained `AsyncLocalStorage` (`run` / `getStore` /
  `enterWith` / `exit` / `disable`), implemented faithfully for synchronous
  execution and the synchronous prefix of an async function — exactly what
  opencode's `LocalContext.{provide,use}` (`util/local-context.ts`) relies on
  (`new AsyncLocalStorage()` previously threw "is not a constructor"). The store
  is **not** propagated across async scheduling boundaries (after an `await`/timer
  resumes, `getStore()` reflects the current stack's store, not the one captured
  at suspension) — faithful cross-`await` propagation needs native async-context
  tracking the browser/WASI realm does not expose. This is a documented partial
  fidelity, not a fake stub: synchronous use is byte-for-byte Node-correct.
  Parity: `cases/async_hooks/local-storage.case.ts` (synchronous); conformance:
  `async-hooks.test.ts` `describe('async_hooks.AsyncLocalStorage (synchronous
  scope)')`.

- **tsconfig-style path aliases via an opt-in `paths` resolver option (ADR-0066).**
  `ModuleLoaderOptions` gains `paths?: PathAliases` — a `pattern → target(s)` map of
  absolute VFS path patterns (e.g. `{ "@/*": "/workspace/src/*" }`). The resolver
  attempts aliases before the bare `node_modules` walk for non-relative/non-absolute
  specifiers, with tsc-faithful matching (exact > wildcard; longest static prefix
  then suffix; ordered candidate targets, first existing file wins) and
  paths-then-fallback (an alias miss falls through to `MODULE_NOT_FOUND` on the
  original specifier). Off by default = Node-faithful (a bare `@/foo` with no map is
  `MODULE_NOT_FOUND`). The resolver does NOT read tsconfig itself — the caller
  resolves `compilerOptions.paths` to absolute patterns. Unblocks the opencode
  GRAPH-LOAD wall `@/account/account` (opencode's `@/*`/`@tui/*`/`@test/*` aliases).
  Conformance: `tests/conformance/modules/resolver.test.ts` `describe('tsconfig path
  aliases (ADR-0066)')`.

- **`node:dgram` — module-resolution surface (loud browser-ceiling facade).**
  The opencode server graph pulls `multicast-dns` transitively
  (`server.ts → mdns.ts → bonjour-service → multicast-dns`), and
  `multicast-dns/index.js` does a top-level `var dgram = require('dgram')`, so the
  bare/`node:` `dgram` specifier must resolve for the static graph to evaluate.
  The browser/WASI realm has no UDP socket API (WebSocket/fetch/WebTransport are
  all stream/connection-oriented; none expose `recvfrom`/`sendto` on a UDP port),
  so this is a genuine capability ceiling: `createSocket`/`_createSocketHandle`
  and the `Socket` constructor each throw `NotImplementedError` on use, exactly
  like `tls`/`zlib`. The throw fires only if UDP is actually used (mDNS publish),
  never on import. Parity: `cases/dgram/surface.case.ts` pins the requireable
  module shape (the by-design invocation divergence is a ceiling contract, not a
  parity diff).

- **`node:worker_threads` — `markAsUntransferable` / `isMarkedAsUntransferable`
  / `markAsUncloneable` object markers.** undici's `lib/web/webidl/index.js`
  destructures `markAsUncloneable` from `node:worker_threads` and assigns it to
  `webidl.util.markAsUncloneable`, which every web-platform class (Headers,
  Request, Response, FormData, CacheStorage, WebSocket, EventTarget, …) calls in
  its constructor; the shim previously omitted it, so `new CacheStorage()` threw
  `webidl.util.markAsUncloneable is not a function`. Implemented faithfully:
  each marker is a no-op on non-objects and returns `undefined` (matching Node
  v24), the marks add no enumerable own properties, and `isMarkedAsUntransferable`
  round-trips. The tags live in module-scoped `WeakSet`s — Node stores them on
  V8 internal slots for the native structured-clone serializer, which rifty has
  no in-realm hook into; any rifty code path that re-implements clone/transfer
  in-realm consults the marks. Parity: `cases/worker_threads/markers.case.ts`.

- **`node:util/types` — full runtime type-reflection predicate set.** Promoted
  the partial 9-predicate `util.types` to a standalone faithful module
  (`builtins/util-types.ts`), registered as the standalone `node:util/types`
  builtin specifier and re-exported as `util.types`. ~40 predicates matching
  Node v24: the `ArrayBuffer` family (`isArrayBuffer`/`isSharedArrayBuffer`/
  `isAnyArrayBuffer`/`isArrayBufferView`/`isDataView`), every TypedArray
  (`isUint8Array`…`isBigUint64Array`, `isTypedArray`), keyed/weak collections and
  their iterators (`isMap`/`isSet`/`isWeakMap`/`isWeakSet`/`isMapIterator`/
  `isSetIterator`/`isWeakRef`), core objects (`isDate`/`isRegExp`/`isPromise`/
  `isNativeError`/`isArgumentsObject`/`isGeneratorObject`), functions
  (`isAsyncFunction`/`isGeneratorFunction`), and boxed primitives
  (`isNumberObject`/`isStringObject`/`isBooleanObject`/`isSymbolObject`/
  `isBigIntObject`/`isBoxedPrimitive`). Detection uses spoof-resistant brands:
  `ArrayBuffer.isView`/`instanceof` where a public brand exists, and the V8
  `Object.prototype.toString` `[[Class]]` tag for constructor-less internals
  (iterators, `arguments`, generators, boxed primitives) — matching Node's
  output for every genuine instance a dependency produces. `isProxy` throws
  rather than lie (no in-realm V8 oracle). Unblocks undici's
  `lib/web/fetch/util.js` (`require('node:util/types')` for `isUint8Array`) on
  the opencode graph. Parity: `cases/util/types.case.ts`.

- **`node:console` — faithful pure-JS builtin.** Full `Console` class over two
  writable streams (`lib/internal/console/constructor.js`): `log`/`info`/`debug`/
  `dir` → stdout, `warn`/`error`/`trace` → stderr (printf via `util.format`),
  `assert`, `group`/`groupCollapsed`/`groupEnd` indentation, `count`/`countReset`,
  `time`/`timeEnd`/`timeLog`, and `table(data[, columns])` rendering Node v24's
  box-drawing table byte-for-byte (`(index)` column, `Values` column for
  primitive rows, union of object keys, left-aligned cells, non-tabular → `log`).
  Constructor accepts positional `(stdout[, stderr])` or `{ stdout, stderr,
  inspectOptions, groupIndentation }`. Module export is the default instance
  augmented with `Console`. Unblocks undici's
  `lib/mock/pending-interceptors-formatter.js` (`new Console({ stdout })` +
  `table`) on the opencode graph. Parity:
  `cases/console/console-class.case.ts`.

- **`node:util` gains `debuglog`/`debug`.** `NODE_DEBUG`-gated lazy debug logger
  faithful to Node (`lib/internal/util/debuglog.js`): comma/space section globs
  (`*`), case-insensitive; returns a callable carrying a memoised `enabled`
  getter; the optional init callback fires on the FIRST call (not at creation);
  disabled = no-op, enabled writes `SECTION PID: <format(...)>\n` to stderr.
  `util.debug` aliases `util.debuglog`. Unblocks undici's
  `lib/core/diagnostics.js` (`debuglog('undici')`) on the opencode graph. Parity:
  `tools/node-parity-runner/cases/util/debuglog.case.ts`.

- **`node:diagnostics_channel` — faithful pure-JS builtin.** Full named
  publish/subscribe bus (`channel`, `Channel#publish/subscribe/unsubscribe`,
  `hasSubscribers`, `bindStore/unbindStore/runStores`, module-level
  `subscribe/unsubscribe/hasSubscribers`) plus `tracingChannel` /
  `TracingChannel` with the five lifecycle sub-channels (start/end/asyncStart/
  asyncEnd/error) and `traceSync`/`tracePromise`/`traceCallback`. There is no
  native binding behind this module in Node either — it is a JS-level registry —
  so the contract is mirrored exactly (parity cases under
  `tools/node-parity-runner/cases/diagnostics_channel/`). Unblocks undici's
  `lib/core/diagnostics.js` on the opencode `@effect/platform-node` graph.

- **`vfsGrep` pure-JS VFS search marker — private helper, not exported
  (feature-09 T2, Q-2026-05-30-061).** `src/utils/vfs-grep.ts` walks the VFS via
  the existing `node:fs` builtin (`readdirSync` with file types / `readFileSync`
  over `syncMirror()`) and matches lines with the JS RegExp engine — in-realm,
  ZERO process spawn. It marks the FEASIBLE side of the no-tool-execution
  (process-spawn) ceiling for the opencode facade: it reads bytes + matches like
  opencode's grep tool WITHOUT the spawn that ripgrep-the-binary needs.
  `line`/`column` are 1-based (ripgrep/Node grep convention). Private helper: no
  cross-package export via `src/index.ts`, no new builtin, no resolver intercept;
  imports only its own `builtins/fs.ts` + `@riftydev/vfs` (layer-legal). Pure-JS by
  design (not ripgrep-WASM) to stay dependency-free and trivially reversible;
  ripgrep-WASM / isomorphic-git deferred behind explicit ADR ratification. Unit:
  `utils/vfs-grep.test.ts`.

- **`vfsGrep` failure-mode contract tests (feature-09 T3, Q-2026-05-30-061).**
  Pins the off-happy-path contracts callers depend on, each catching a specific
  articulated failure mode: `maxResults` truncation (bounded walk, not an
  unbounded scan), `ignoreCase` (mixed-case matching), the suffix/extension
  `include` filter (`'*.ts'` skips `/work/x.md` — minimal suffix match, NOT full
  glob; no glob dependency), recursive descent into subdirectories, and ENOENT
  propagation when the root is missing (surfaces the underlying `node:fs`
  ENOENT — NOT swallowed into an empty result; no silent stub). The committed T2
  implementation already satisfies every contract, so these are added as
  regression pins (no production change); each was verified load-bearing (goes
  red when its branch is disabled). Unit: `utils/vfs-grep.test.ts`.

- **Spawn-ceiling conformance contract (feature-09 T4, Q-2026-05-30-063).** Pins
  the IMPOSSIBLE side of the opencode no-tool-execution ceiling as a behavioral
  contract, not prose: `child_process.spawn('git', ['status'])` and
  `spawn('bash', ['-c', …])` always fall through `spawnViaSameRealm` →
  `execScript`, surfacing `spawn <cmd> ENOENT\n` on stderr with exit code 127 —
  they MUST NOT fake-succeed. This is the substrate every impossible opencode
  tool transitively hits (`Git.run` → `ChildProcess.make('git')`, the bash tool,
  the ripgrep binary). A third case re-pins that `child.stdin.write` throws
  `NotImplementedError` on the in-realm fallback (no worker stdin port — no
  silent no-op). CONFORMANCE level, NOT Node-parity: real Node WOULD spawn
  `git`, so a parity diff is the wrong tool; asserts on `git`/`bash` only (both
  always fall through, independent of the SAB/worker-url gate). No production
  change — the ceiling already exists; this locks it. opencode is NOT vendored.
  Conformance: `builtins/child_process-ceiling.test.ts`.

- **Authoritative FEASIBLE-vs-IMPOSSIBLE tool boundary doc (feature-09 T5,
  Q-2026-05-30-062).** New `docs/compat/opencode-tool-ceiling.md` — the canonical
  table of the opencode facade's no-tool-execution ceiling in the compat
  source-of-truth, cross-linked from `docs/opencode-rifty-feasibility-2026-05-30.md`.
  ✅ feasible read substitutes (`fs.readFileSync`/`readdirSync` over the VFS, the
  pure-JS `vfsGrep`, stat) each map to an fs API exercised by T1/T2/T3; ❌
  impossible tools (bash/shell spawn, native git spawn `Git.run` →
  `ChildProcess.make('git')`, the ripgrep BINARY, PTY) each map to the
  spawn/native dependency pinned by T4's ENOENT-127 conformance contract.
  ripgrep-WASM / isomorphic-git are recorded as DEFERRED behind explicit ADR
  ratification (new dependency → IRREVERSIBLE). Documentation-only; no production
  change, no test added (prose is the "always reversible" category per CLAUDE.md).

- **`ModuleLoaderOptions` gains `workspace?` + `transformSource?`; new
  `TransformSourceHook` type (ADR-0052, feature-02 T2).** Additive optional
  public-API fields on the `@riftydev/runtime-js/loader` surface. `transformSource`
  is an injected per-file source transform
  (`{ source, id, loader: 'ts'|'tsx'|'jsx', workspace } => Promise<string>`,
  the load-bearing contract) invoked for every `.ts`/`.tsx`/`.jsx` module on the
  ESM execute path BEFORE the AST rewriter parses it; `workspace` (defaults to
  `cwd`) is the caller-defined transform root threaded into each call. The
  loader gains zero new package import edges — the caller injects the closure.
  Node parity now supplies exact host `esbuild@0.28.0`; product esbuild uses the
  separate registry-owned browser adapter (ADR-0316). When no hook is configured
  the source passes through unchanged (no behaviour change for plain-JS
  loaders). Unit: `loader-transform.test.ts`.

- **`.ts`/`.tsx`/`.jsx` reached with no `transformSource` now throws a directed
  error on the ESM execute path (ADR-0052, feature-02 T3).** `executeEsm`
  previously deferred the no-hook case, letting raw TS fall through to acorn and
  die with an opaque `SYNTAX_ERROR` (`Unexpected token`). It now throws a
  `ModuleLoadError('SYNTAX_ERROR', …)` whose message is
  `TS transform not configured for <id>: …` BEFORE the AST rewriter parses the
  source — honest, no silent stub. The happy path (hook present) and plain-JS
  modules are unchanged. Unit: `esm.test.ts`.

- **`require()` of a `.ts`/`.tsx` module (CJS scope) throws a directed
  `NotImplementedError`, never silently `new Function`s raw TS (ADR-0052 D1
  alt-C, feature-02 T4).** `executeCjs` previously fed any `.ts`/`.tsx` that
  classified as CJS (a non-`type:module` scope) straight to `new Function`,
  dying with an opaque `SyntaxError: Unexpected token`. It now throws
  `NotImplementedError('module-loader.ts-via-require')` BEFORE touching the
  registry (so repeated `require()` calls throw idempotently rather than the
  second returning a stale loading record): the public source-transform hook is
  async and a synchronous `require()` cannot await it, so `.ts` is only loadable
  as ESM via `import()` under a `type:module` scope. JSON and plain-JS CJS are
  unchanged. Registered in `docs/compat/modules.md` as not-supported. Unit:
  `loader-transform.test.ts`.

- **`createModuleLoader` now caches stripped TS output per resolved id, dropped
  on `invalidate(id)` (Q-2026-05-30-202, feature-02 T5).** A loader-internal
  `Map<id,string>` wraps the injected `transformSource` so the source transform
  runs at most once per `.ts`/`.tsx`/`.jsx` id across the import graph and
  across repeated loads within one loader instance. The cache is populated
  lazily on first hook call, read before re-invoking it, and kept coherent with
  the executed-module cache: `invalidate(id)` drops that id's stripped output,
  `invalidate()` clears all of it. `esm.ts` stays cache-unaware (the wrap is
  invisible to the execute path). Performance/REVERSIBLE only — no public-API or
  behaviour change for callers, plain-JS loaders unaffected. Unit:
  `loader-transform.test.ts`.

- **GOLD multi-file `.ts` parity case closes P0 (ADR-0052, feature-02 T7).** A
  cross-file `.ts` graph (`b.ts` exports a type-only `interface`, an `enum`, and
  a type-annotated `const`; `a.ts` imports the erased type + the value and prints
  `base + box.n + Color.G` → `43`) runs through the rifty loader with exact host
  `esbuild@0.28.0` injected as `transformSource` and is diffed against Node —
  proving type-stripping, `enum` lowering, and cross-file ESM load order match a
  full-TS-transform Node reference at the unit-of-language level, independent of
  opencode VFS contents.
  This is the P0 acceptance signal ADR-0052 requires.
  `tools/node-parity-runner/cases/modules/ts-graph-cross-file.case.ts`. The
  `ts-esm` parity Node reference is the vendored `tsx` (a FULL TS transform),
  not Node strip-only `--experimental-strip-types` (which throws
  `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` on `enum`) — matching the injected host
  esbuild full transform (TODO(ADR): Q-2026-05-31-201).

- **`.ts`/`.tsx` are first-class resolvable + ESM module extensions (ADR-0053).**
  The resolver now adds `.ts`,`.tsx` to `DEFAULT_EXTENSIONS`/`INDEX_FILES` —
  AFTER the `.js` family (so plain-Node packages shipping `foo.js`, or both
  `foo.js` and `foo.ts`, resolve byte-identically to Node) and before `.json`;
  `detectKind` classifies a `.ts`/`.tsx` as `esm` under a `type:module` scope,
  else `cjs` (mirroring the `.js` branch). This is a deliberate, scoped
  deviation from Node resolution (Node never resolves bare `.ts`), required for
  the opencode `.ts` graph (M12). Resolve-side only — a `.ts` that resolves with
  no transform hook still throws a directed error at execute time (transform
  side is feature-02 T2/T3). Conformance:
  `tests/conformance/modules/resolver.test.ts` `describe('TS extension
  resolution')`.

### Fixed

- **Resolver excludes `*.d.ts`/`.d.cts`/`.d.mts` from candidate matching
  (review.md correctness-MAJOR, feature-02 F02-DTS-EXCLUDE, ADR-0053).** When
  `.ts`/`.tsx` joined `DEFAULT_EXTENSIONS`/`INDEX_FILES` there was no declaration
  -file exclusion, so a target shipping only a `.d.ts` resolved it: a relative
  `./foo.d` matched `foo.d.ts` (`${base}.ts`), an explicit `./foo.d.ts` matched
  via the `st.isFile` early return, and a package whose `exports`/`main` named a
  `.d.ts` handed it back — the strip-types path then fed types-only source to
  acorn and threw `SYNTAX_ERROR`. Declaration files are now rejected at every
  file-acceptance point in `resolveAsFileOrDir`/`resolveAsDirectory`, resolving
  as if the file did not exist (`MODULE_NOT_FOUND`), matching how Node's own
  strip-types loaders skip `.d.ts`. Surgical: a runnable sibling `foo.js` next to
  `foo.d.ts` still wins. Conformance:
  `tests/conformance/modules/resolver.test.ts` `describe('declaration-file
  exclusion')`.

- **`node:fs` `realpath`/`lstat` implement no-symlink semantics; `readdir`
  callback honours options (ADR-0050).** Reverses the prior loud-throw: for the
  symlink-free VFS, `lstatSync ≡ statSync` and `realpathSync` = normalise to an
  absolute path + `ENOENT` if missing (with `.native` alias); added async
  callback `lstat`/`realpath`/`access`/`readlink`/`copyFile`/`rename`; the
  callback `readdir` now accepts `(p, {withFileTypes}, cb)`. These are the
  correct POSIX semantics when no symlinks exist (a missing path still throws
  `ENOENT` — not a silent stub). Unblocks **real upstream Vite 5** — its watcher
  (chokidar/readdirp) calls these on the happy path; `vite createServer` +
  `listen` + `transformRequest` now run in-process. Regression:
  `tests/conformance/builtins/fs-realpath-readdir.test.ts`, the rewritten
  `src/builtins/fs.test.ts` contract block, and the real-COI Vite contract in
  `tests/browser-unit/esbuild-vite-contract.spec.ts`. M12 symlink rewrite
  tracked by a `TODO(M12)` anchor in `fs.ts`.

- **`node:string_decoder` `StringDecoder` is now a callable constructor.**
  iconv-lite's `InternalDecoder` does `StringDecoder.call(this, enc)` then
  borrows `StringDecoder.prototype.write` — a class threw "cannot be invoked
  without 'new'", breaking body-parser's request decoding. Reimplemented as a
  function-style constructor (utf-8). Conformance:
  `tests/conformance/builtins/string-decoder.test.ts`.
- **`async_hooks.AsyncResource.runInAsyncScope` forwards `thisArg` + args +
  return value.** The stub called `fn()` and dropped everything; raw-body@2.5.x
  binds its completion callback through it, so `(err, buf)` were lost and
  body-parser left `req.body` as `{}`. Conformance:
  `tests/conformance/builtins/async-hooks.test.ts` (+ `http-incoming-body.test.ts`
  pins `IncomingMessage` POST-body streaming). Both found running real express@4.

### Added

- **`child_process.execSync` loud-throw replaces in-realm fallback (2026-05-27 audit item #2).** `packages/runtime-js/src/builtins/child_process-sync.ts` now throws `NotImplementedError('child_process.execSync', …)` when the SAB-Worker path is unavailable (no `crossOriginIsolated`, no kernel-worker URL, or main-realm call). The previous `new Function('__stdout_write', …)` fallback was a silent stub: no exit code, no stdio isolation, no PID, while pretending to be a child process — direct violation of CLAUDE.md "Hard rules → No silent stubs". Removed the dead `syncMirror` import. The existing `describe('child_process.execSync')` block in `tests/conformance/builtins/child_process.test.ts` is rewritten to assert the new contract (`NotImplementedError`); `tests/conformance/builtins/exec-sync-worker.test.ts` gains a parity `describe.skipIf(sabReady)` block for the non-SAB path so both branches are pinned end-to-end.

- **ADR-0045 — fork-IPC for Worker-backed children (M6).** `installNodeProcessShim`
  now installs `process.send(msg)` / `process.disconnect()` and emits
  `'message'` / `'disconnect'` on the Node shim (extends `EventEmitter`).
  The shim wires the kernel-supplied `KernelProcessSpec.stdio.ipc`
  `MessagePort`, dispatching `ipc:message` frames as `'message'` events and
  closing on `ipc:disconnect`. `ChildProcess.send` routes through
  `WorkerProcessHandle.send` for the SAB path (in-realm path keeps its
  existing `inboundIpc` bus). `ChildProcess.disconnect()` added; mirrors
  the handle's disconnect for the worker path and flips the local
  `ipcEnabled` gate for the in-realm fallback. Conformance:
  `tests/conformance/builtins/fork-ipc-worker.test.ts` (round-trip,
  auto-disconnect on exit, explicit disconnect), skipped outside
  SAB-capable environments.

### Changed

- **ADR-0041 — `fs.readdirSync({ withFileTypes: true })` no longer re-stats children.** `FsSync.readdirSync` returns `VfsDirent[]` directly, so the `withFileTypes` branch now reads `isFile`/`isDirectory` from the dirent shape instead of doing an N+1 `statSync` per child. `fs-watch.ts` and other internal callers are updated to read `.name` instead of bare strings.
- **`child_process.spawn` worker path uses `handle.stdout()` / `stderr()`.** The `wireWorkerStdio` helper is removed — the kernel `WorkerProcessHandle` now owns the `MessagePort` → `Readable` wiring (port start, push-on-message, EOF on exit). `spawnWorkerChild` no longer takes `stdout`/`stderr` args; the caller reads streams from the handle. `worker_threads.Worker` (kernel path) likewise drops its hand-rolled `ports.stdout.onmessage` setup. Follow-ups doc item #3.
- **`ChildProcess.stdin` wired through `WorkerProcessHandle.stdin()` for the SAB-Worker path.** `ChildProcess.stdin` is now a real `Writable` instead of a loud-throw struct (`{ write: never, end: never }`). For Worker-backed children, `spawnViaWorker` passes the kernel `bindPortAsWritable`-backed accessor — `child.stdin.write(chunk)` posts to the worker's stdin `MessagePort` and `child.stdin.end()` closes it. The in-realm `spawnViaSameRealm` fallback still has no worker, so its `stdin` is an `InRealmStdinUnsupported` subclass whose `write` / `end` throw `NotImplementedError` synchronously (kept loud per CLAUDE.md "no silent stubs"). Closes the M6 "Open acceptance" `ChildProcess.stdin IPC` row. Conformance: `tests/conformance/builtins/child_process-stdin.test.ts` (skipped outside SAB-capable environments — Vitest's plain Node runner — runs in the browser e2e harness). Worker-side `process.stdin` Readable wiring (so user scripts can do `process.stdin.on('data', …)`) remains a separate follow-up.

### Added

- **ADR-0039 — Node-API knowledge moved here from `@riftydev/kernel`.** Three
  new modules under `src/ipc/`:
  - `install-process.ts` — `installNodeProcessShim(spec)` builds the
    Node-shape `process` global from the kernel's `KernelProcessSpec`
    (pid/ppid/argv/env/cwd/stdout/stderr/exit). Module-load side-effect
    registers itself as the kernel's pre-entry hook (via
    `setKernelPreEntryHook`), so host chunks that import this module
    before `@riftydev/kernel/worker-entry` get the wiring for free. Exposed
    via the new `@riftydev/runtime-js/install-process` subpath export.
  - `handlers.ts` — `installRuntimeJsExecSyncHandler(dispatcher, resolveScript)`
    registers the `'execSync'` handler on the kernel dispatcher: parses
    `node <script>` command lines, resolves bytes from the runtime-js VFS
    sync mirror, dispatches to the recursive runner, decodes stdout.
    Exports `ExecSyncPayload`, `ScriptResolver`, and
    `InstallRuntimeJsExecSyncOptions`. 7 new unit tests in
    `handlers.test.ts` cover EUNSUPPORTED / ENOENT / happy path / child
    failure / cwd+env propagation / payload coercion.
  - `recursive-runner.ts` — `makeRecursiveRunner()` returns a runner that
    spawns a fresh kernel Worker per `execSync` invocation, captures its
    stdout, and resolves once the child exits. Statically imports
    `spawnKernelWorker` from `@riftydev/kernel` (top-down, no late binding —
    closes the previous module-load handshake the kernel needed for
    `setKernelRecursiveSpawn`).
- **`builtins/child_process.ts` boot wiring.** Module-load side-effect
  now reads `getKernelDispatcher()` and calls
  `installRuntimeJsExecSyncHandler(...)` with a VFS-backed resolver. The
  previous `setExecSyncScriptResolver(...)` call is gone (and the helper
  itself was deleted from the kernel — see ADR-0039).

### Changed

- Builtin registration sites in `src/builtins/index.ts` drop the
  `as unknown as Record<string, unknown>` cast on every `registerBuiltin(...)`
  call (34 sites). `BuiltinFactory` is now generic over its return type
  (see `@riftydev/io` changelog), so TypeScript infers each factory's concrete
  module shape and a typo against an exported namespace becomes a
  typecheck error rather than a runtime surprise. No behaviour change. The
  remaining structural-assertion casts on `EventEmitter` (used as a
  namespace) and `globalThis` (capability probes in `env/capabilities.ts`)
  are intentional and unrelated to the registry boundary.

- **ADR-0035: builtin registry sourced from `@riftydev/io`.** The
  `name → factory` cache that backs `node:<name>` lookups
  (`registerBuiltin`, `loadBuiltin`, `isBuiltinSpecifier`, `listBuiltins`,
  `BuiltinFactory`) now lives in `@riftydev/io`. The top-level public
  re-exports from `@riftydev/runtime-js`'s `src/index.ts` are unchanged;
  `src/builtins/index.ts` re-exports the surface from `@riftydev/io` so
  internal callers (`module-loader/loader.ts`, `module-loader/resolver.ts`,
  `builtins/module.ts`) keep their existing import paths. The internal
  module `src/builtins/registry.ts` is deleted (was not on the
  subpath-exports list, so no public path is broken). See ADR-0035 for
  the rationale.

- **ADR-0034 (D-B):** the re-exported `node:stream` surface from `@riftydev/io`
  (via `src/builtins/stream.ts` shim) now matches Node's documented
  contract — `_readableState`/`_writableState` containers, `Readable.read(n)`
  honours `n`, `Writable.destroy` cancels in-flight queue, `Duplex`/`Transform`
  methods on the prototype (no per-instance rebinding), `pipeline()` destroys
  upstream on error. No source change in this package — the shim re-exports
  unchanged. Listed here so consumers of `@riftydev/runtime-js/builtins/stream`
  can find the breaking-contract-restoration note from their own changelog.
  See `packages/io/CHANGELOG.md` and ADR-0034 for details.

### Added

- **Worker-globals owner table.** New internal module `src/internal/worker-globals.ts` consolidates the ad-hoc `globalThis` / `self` writes (`__riftyEsmStash`, `__riftyLastEsmBody`, `__riftyLastEsmFile`, plus the `__setCreateRequireImpl` closure, plus `require`/`__riftyImport` on `self`) under one typed publish/read/unpublish API rooted at `globalThis.__rifty.*`. Mirrors kernel's `shared-globals.ts` pattern; sub-namespace keeps the M11 A-026 multi-realm story collision-free against the kernel-owned flat `__riftyKernel*` keys. Closes the "Ungoverned globals" Tier 2 #10 finding from the 2026-05-26 architecture review. 17 unit tests cover publish/read roundtrip per documented key, unpublish cleanup, and isolation from kernel-owned flat keys.
- **D-E granular module invalidation.** `ModuleRegistry.invalidate(id?)` and `ModuleLoader.invalidate(id?)` — full reset with no `id`, single-entry drop with an absolute id (future HMR hook). `worker-entry`'s `load-fixture` handler now calls `loader.invalidate()` instead of rebuilding the loader, so the resolver and REPL bindings survive editor saves (was Tier 1 #4 in the 2026-05-26 architecture review).

### Removed

- **ADR-0037: parallel `SyncVfs` / `MemorySyncVfs` deleted.** The module loader (`createModuleLoader`, `createResolver`) now consumes `@riftydev/vfs:FsSync` directly; the loader-local `SyncVfs` interface (`module-loader/vfs-sync.ts`) and the hand-rolled `MemorySyncVfs` backend (`module-loader/memory-sync-vfs.ts`) are removed, along with the corresponding `MemorySyncVfs` / `SyncVfs` re-exports on `@riftydev/runtime-js/loader`. Inside the runtime Worker, `worker-entry.ts` now mints one `MemoryFsSync` (via `createMemoryFs()`), publishes it via `setSyncMirror(...)`, and feeds it to the loader — so `load-fixture`, `fs.readFileSync`, WASI preopens, and module resolution all reach the same `MemoryBackend` (ADR-0014's promise, finally redeemed for the Worker realm). Callers (tests, parity runner, playground adapter) construct `new MemoryFsSync()` from `@riftydev/vfs/internal` and feed it to the loader; the playground's `realVite.ts` adapter drops its hand-rolled `makeSyncVfs()` wrapper and passes `syncMirror()` directly. Public API change for `@riftydev/runtime-js/loader` — see ADR-0037.

### Fixed

- `readline.cursorTo` / `clearLine` / `clearScreenDown` / `emitKeypressEvents` now throw `NotImplementedError` instead of silently no-op'ing (no-silent-stubs).
- `perf_hooks.PerformanceObserver.observe` now throws `NotImplementedError('perf_hooks.PerformanceObserver.observe')` instead of silently no-op'ing. The constructor stays callable so defensive top-level `new PerformanceObserver(...)` (Vite, etc.) doesn't blow up at module load — mirrors ADR-0010's import-time-OK / use-time-loud pattern.

### Added

- **ADR-0019 host-eval cwd wiring.** `RuntimeController.eval(code, { cwd })` now propagates the cwd to the Worker via `EvalRequest.cwd`; the Worker bootstrap calls `setProcessCwd(req.cwd)` before running user code, so `process.cwd()` reflects the host-supplied value. New exported type `EvalOptions`. Conformance: a new case in `tests/conformance/builtins/process-cwd.test.ts` covers the inherited-cwd path.
- **Sync globals via typed reader.** `builtins/child_process-sync.ts` calls `readKernelSyncApi()` instead of indexing `globalThis[KERNEL_SYNC_CALL_KEY]`; the legacy untyped accessor has been removed.

- Host-side `spawnRuntime` controller + Worker entry that evaluates code and streams `stdout`/`stderr`/`error` events. `reset()` terminates and respawns the Worker.
- Console capture: replaces `console.log/info/debug/warn/error/dir/trace` with sinks that serialise non-primitives via a Node-style inspector.
- `detectCapabilities()` checks for `crossOriginIsolated`, `SharedArrayBuffer`, `Atomics.waitAsync`, and OPFS sync handle.
- Module loader (`createModuleLoader`):
  - Shared Node resolver: walk-up `node_modules`, `package.json` `main`/`exports`/`imports`, conditional exports (`node`/`default`/`import`/`require`), extension fallbacks, directory `index.js`/`index.mjs`.
  - CJS loader (`new Function('module','exports','require',...)`) with cycle support via the half-populated `module.exports` pattern.
  - ESM loader: `es-module-lexer` for fast scanning, transform to async-function form, top-level await, live bindings via getters on the module namespace, dynamic `import()`, cycle support.
  - CJS ↔ ESM interop: ESM importing CJS through a `default` + namespace wrapper, CJS loading ESM only via async `import()`.
- Conformance tests (resolution, cycles, live bindings, interop) and integration test fixtures (`lodash` CJS, `nanoid` ESM).
- **M10:** `fs.watch` / `fs.watchFile` / `fs.unwatchFile` (polling-based). Watcher emits Node-compatible `'rename'` / `'change'` events; directory watches report changed filename; abort via `AbortSignal`; idle interval doesn't fire. New `./builtins/fs-watch` subpath export. 8 conformance tests.
- **M10:** `RuntimeController.writeFile(path, content)` for editor↔VFS sync (used by the playground's Dev Mode).
- **ADR-0029:** `fs.utimesSync(path, atime, mtime)` and `fs.promises.utimes` route through `syncMirror().utimes`. Accepts numeric seconds or `Date` per Node semantics; mtime stored in ms.
- **ADR-0012:** `builtins/{events,buffer,stream}.ts` became thin re-export shims over `@riftydev/io` — the primitives now live in `@riftydev/io`. `builtins/child_process.ts` allocates PIDs via `@riftydev/kernel.globalProcessManager.spawn(...)` so `ChildProcess.pid`, `exitCode`, `signalCode`, and `cwd` (ADR-0019) come from the kernel record. Added `@riftydev/kernel` as a direct dependency.
- **ADR-0011 phase 2:** `builtins/child_process.ts` (and `fork`) now branches on `isSabIpcSupported() && getKernelWorkerUrl()` — when both hold it routes through `globalProcessManager.spawnWorker(...)` (real Web Worker realm) via the new `builtins/child_process-worker.ts` helper, which builds a `SpawnWorkerSpec` from the script bytes in `syncMirror()` and pumps the worker's stdout/stderr `MessagePort`s into the existing `Readable`s. Non-`node` commands and the SAB-less fallback path keep the existing in-realm `execScript` behaviour (marked `// fallback per ADR-0011`). `execSync` stays in-realm — true sync blocking is phase 3. `builtins/worker_threads.Worker` carries the same branching: `startViaKernel()` for the SAB path, `startSameRealm()` for the fallback. 2 new conformance tests (`tests/conformance/builtins/child_process-worker.test.ts`, skip in Node-without-isolation).
- **ADR-0011 phase 3:** `builtins/child_process-sync.ts` houses the new `execSync` body. When `isSabIpcSupported() && getKernelWorkerUrl() && globalThis[KERNEL_SYNC_CALL_KEY]` (i.e. we are inside a kernel-spawned Worker) it delegates to the global hook `__riftyKernelSyncCall('execSync', { cmd, opts })`, decoding the parent dispatcher's stdout reply as a UTF-8 `Buffer`. The hook itself is installed by `@riftydev/kernel`'s `worker-entry.ts` and backed by a `SyncRpcClient` that `Atomics.wait`s on the SAB reply slot — this is the first path that truly blocks the calling realm. Outside a kernel Worker (no hook, no isolation, or main realm) the function falls back to the existing in-realm `new Function(...)` evaluation, marked `// fallback per ADR-0011 phases 2/3`. The 5 existing `child_process` conformance tests cover that fallback. A new skip-by-default suite under `tests/conformance/builtins/exec-sync-worker.test.ts` documents the SAB contract for the browser e2e harness. `builtins/child_process.ts` re-exports `execSync` from the new module so the public Node-shape surface is unchanged. The same file also calls `setExecSyncScriptResolver` at import time so the kernel's default `execSync` handler can read scripts from this realm's `syncMirror()` without taking a runtime dependency on `@riftydev/vfs`.

### Changed

- **ESM loader** now uses an **AST-based transformer** (`acorn` + scope-tracking walker) instead of the regex / zone-scanner approach. Scope-aware rewriting fixes parameter-shadowing of imported bindings, which previously broke real Vite's pre-bundled deps (e.g. `dep-BK3b2jBa.js` with `function format(win32, …)`). See ADR 0009. Adds `acorn` and `acorn-walk` to dependencies; removes `module-loader/source-scanner.ts`.
