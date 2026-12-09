// `docs/public/compat/streams.md` inventory — split out of cli.js (file-size ratchet).
export const streamsMatrix = {
  file: 'streams.md',
  title: 'Compatibility matrix — `node:stream`',
  intro:
    'Public claim surface for the `node:stream` subset used by package servers, fs streams, HTTP bodies, and pipeline-style consumers.',
  rows: [
    [
      'Which core, by host',
      '⚠️',
      "The isolate guest runs Node v24.16.0's own stream core (ADR-0575 §7, 2026-12-01): its rows are in [isolate-host.md](./isolate-host.md) («`node:stream`, `stream/promises`»). Every row below is Workbench's, the SDK's and the in-process host's: rifty's own streams, until `runtime-js/stream-core-node-sources`",
    ],
    [
      '`Readable` push/data/end',
      '⚠️',
      'Late-bound `_read`, bounded refill, object identity, string/Buffer/plain-Uint8Array admission, byte no-ops, and coded EOF failure are parity-tested; other views and invalid byte values remain — backlog `runtime-js/stream-byte-chunk-kinds`; a non-function `read` option makes the stream emit a `TypeError` error event (Node: option ignored, error event `ERR_METHOD_NOT_IMPLEMENTED`) — backlog `runtime-js/readable-read-option-non-function`',
    ],
    [
      '`Readable.read(n)`',
      '⚠️',
      "Exact byte slicing works: inside the first chunk a view of it, across chunks a `Buffer.allocUnsafe` join (a pool slice), with an encoding set no pool, as Node (parity `stream/readable-pool-spend`); sized reads do not raise `readableHighWaterMark` to Node's next-power-of-two projection or pass that projected HWM to `_read` — backlog `runtime-js/readable-sized-read-hwm-growth`",
    ],
    ['Readable async iteration', '✅', '`for await` over readable chunks'],
    [
      'Readable async-iterator helpers',
      '✅',
      '`map`/`filter`/`forEach`/`reduce`/`toArray`/`take`/`drop`/`flatMap`/`some`/`every`/`find`/`iterator`; `{ concurrency }` runs N at once but emits in INPUT order; `{ signal }` aborts with `AbortError`; Node validation errors (`ERR_INVALID_ARG_TYPE`/`ERR_OUT_OF_RANGE`/`ERR_MISSING_ARGS`) — parity-tested',
    ],
    [
      '`Readable.from(iterable)`',
      '⚠️',
      'Node object-mode defaults, atomic string/Buffer boundaries, HWM, and cold start are parity-tested; iterator async-value/throw/return cleanup still diverges — backlog `runtime-js/readable-from-iterator-lifecycle`',
    ],
    [
      '`Readable.pipe`',
      '⚠️',
      "Routing, unpipe and Node's end rule are parity-tested: only a literal `{ end: false }` or the realm's own `process.stdout`/`process.stderr` skips `dest.end()`, and such a pipe unpipes at source end (vitest's pool-child stdio shape). No `'pipe'`/`'unpipe'` events on the destination; an already-ended source never ends/unpipes; `pipeline(src, process.stdout)` throws `TypeError` — process streams lack `end()`",
    ],
    [
      'Listener aliases / real readable-stream',
      '⚠️',
      "`on === addListener` and `off === removeListener` on every stream class (Node's shared function objects); internals detach through `removeListener`. Original readable-stream 2.3.8 / 3.6.2 / 4.7.0 (+ through2 2.0.5 / 4.0.2) flow, pipe and pipeline as Node — parity `stream/readable-stream-v{2,3,4}-real`, `events/internal-removal-name`. Caveat: internals attach with `on` where Node uses `once`/`prependListener` — backlog `runtime-js/stream-internal-listener-registration`",
    ],
    [
      '`Readable` listener methods and the exit',
      '⚠️',
      "`Readable.prototype` owns `on` / `addListener` / `removeListener` / `off` / `removeAllListeners`, enumerable as Node's, with the emitter's names and lengths; they follow Node's flow flags, read only once the process is exiting (before it a stream behaves as without them: `isolate-host/tests/streams-before-exit.ts`). Visible before it: a patch of `EventEmitter.prototype` reaches a `Readable` through them, in some cases as Node's (a patched `on` sees `addListener` too, a patched `removeListener` sees `off`; a patched `addListener` / `off` is not reached by `r.addListener` / `r.off`); a `listenerCount` that throws throws out of `on('data')` (Node too); a patched `rawListeners` / `listenerCount` and a `process._exiting` getter count more calls (the getter, one `on('data')` and one `push`: Node 2, here 5) — backlog `runtime-js/stream-core-node-sources`",
    ],
    [
      '`Readable` flow after `removeAllListeners()`',
      '❌',
      "Flow starts from an ordinary `'newListener'` listener (Node: the `on` override), so `removeAllListeners()` then `on('data')` never flows; `readableFlowing` is not exposed — backlog `runtime-js/readable-flow-new-listener-hook`",
    ],
    [
      '`Writable` write/end/finish',
      '⚠️',
      'decodeStrings, covered byte admission, and scalar/batch completion order, HWM returns, drain, errors, and finish are parity-tested; other chunk kinds and `writableNeedDrain` remain — backlogs `runtime-js/stream-byte-chunk-kinds`, `runtime-js/writable-sync-dispatch-state`',
    ],
    [
      '`Transform`',
      '⚠️',
      "Transform `_transform`/`_flush`/`_final` and Duplex `_read`/`_write`/`_writev`/`_final` run as in Node however defined (option, own property, ES class, ES5 `util.inherits`, subclass chain, late prototype), `this` = the stream; a missing `_transform`/`_write` throws `ERR_METHOD_NOT_IMPLEMENTED`; a sync throw from `_final`/`_flush` destroys the stream — parity `stream/stream-hook-*`. A hook calling back twice raises no `ERR_MULTIPLE_CALLBACK` (a second `_final`/`_flush` callback replays `'prefinish'`; `cb()` then a throw loses `'finish'`) — backlog `runtime-js/stream-hook-multiple-callback`; after a failing `_final`/`_flush` the stream is destroyed a tick later than Node (`destroyed` false right after `end()`, later `end()`/`write()` get the original error, not `ERR_STREAM_DESTROYED`/`ERR_STREAM_WRITE_AFTER_END`) — backlog `runtime-js/stream-destroy-construct-hooks`",
    ],
    [
      'Stream prototype method shape',
      '⚠️',
      "Node's stream prototype methods are mostly enumerable and anonymous (named: `Readable.prototype.destroy`, `_undestroy` (`undestroy`), `setDefaultEncoding`, `compose`, `Transform.prototype._final` (`final`), iterator helpers; `Writable.prototype.destroy` is anonymous); rifty's are non-enumerable class methods named by key, so `Object.keys(Writable.prototype)` is `['_writev']` (Node 11 keys) and `for…in` on a Transform misses `_write`; identity-shared `_writev` `null`, `Duplex.prototype._write`, `Transform.prototype._final` match in identity and enumerability (`Duplex.prototype._write.name` `_write`, Node `''`) — backlog `runtime-js/builtin-function-names`",
    ],
    [
      '`Transform` / `PassThrough` backpressure',
      '⚠️',
      'The `_transform` callback is released at once, so `write()` keeps returning `true` while the readable buffer is full — backlog `runtime-js/transform-readable-backpressure`',
    ],
    ['`PassThrough`', '✅', 'Forwards chunks unchanged'],
    [
      '`pipeline`',
      '⚠️',
      "Multi-stage, destroy-on-error parity. With a callback it returns the last stream and calls back `(undefined, undefined)` / `(err, undefined)`; `stream/promises.pipeline` takes no callback and returns a Promise (parity `stream/pipeline-callback-return`). Browser hosts and in-process until Node's core there (the isolate runs Node's): `stream.pipeline` without a callback returns a Promise (Node throws `ERR_INVALID_ARG_TYPE`); async iterables, generator functions and other non-stream stages (a trailing `async` sink of `stream/promises.pipeline` too) are refused with a `TypeError` (`stream/promises.pipeline` rejects with it, as every refusal of that form), a trailing options object (`{ signal, end }`) with `NotImplementedError('stream/promises.pipeline.options')`; the callback runs at the last stream's `'finish'`/`'end'`, before that event's later listeners and before any `'close'`, the streams not yet closed or destroyed (Node: after they close); a stage destroyed without an error never calls back nor settles (Node `ERR_STREAM_PREMATURE_CLOSE`); the order between concurrent pipelines is the hand-written core's — backlog `runtime-js/stream-core-node-sources`",
    ],
    [
      '`finished`',
      '⚠️',
      "Resolves on readable end and cleanup cases; a successful callback gets no arguments, as Node's; with a callback it returns Node's cleanup function (parity `stream/finished-callback-return`); an options object (`finished(s, options, cb)`, `stream/promises.finished(s, options)`) throws `NotImplementedError('stream.finished.options')` (the promise form rejects with it; `null` is no options, as Node's); a stream already closed before the call (ended or finished and closed, or destroyed) never calls back nor settles (Node at once: no error, `Premature close` or its error); with a callback or without (`stream/promises`), what has no `on` / `getReader` / `getWriter` is refused with Node's `ERR_INVALID_ARG_TYPE`; a plain `EventEmitter` is accepted (Node refuses) and its error goes to the callback alone (exit 0; Node 1 at the call), so is a non-function callback (`finished(s, 5)`); `destroy()` without an error calls back with no error (Node `Premature close`) — backlog `runtime-js/stream-core-node-sources`",
    ],
    [
      '`finished` / `pipeline` over a WHATWG web stream',
      '❌',
      "Browser hosts and in-process: `finished(webStream)` throws `NotImplementedError('stream.finished.webStream')` (its promise form rejects with it), `pipeline` with a web stream stage (a `TransformStream` too) throws `NotImplementedError('stream.pipeline.webStream')`; Node finishes every readable/writable/transform state (`stream/finished-web-stream.test.ts`). A host web stream shows its end only to its reader. Isolate: the web streams themselves are its ceiling (isolate-host.md) — backlog `runtime-js/stream-web-streams-in-finished-pipeline`",
    ],
    [
      '`compose` / `Readable.wrap`',
      '✅',
      '`compose(...stages)` → a `Duplex` wired via `pipeline`; `Readable.wrap(legacy)` adapts streams1 data/end with backpressure — parity-tested',
    ],
    [
      '`Duplex.from`',
      '⚠️',
      'Accepted shapes are parity-tested. Iterable branches are eager through a second Readable; the returned Duplex incorrectly remains writable and silently discards writes — backlog `runtime-js/duplex-from-source-ownership`',
    ],
    [
      '`destroy` / cleanup',
      '⚠️',
      'Writable destroy and async-iterator cleanup parity; no `_destroy` hook runs (row below) and `errored` is not exposed — backlog `runtime-js/stream-destroy-construct-hooks`',
    ],
    [
      '`_destroy` / `_construct` hooks',
      '❌',
      'Never called on any stream class, however defined (option, prototype, subclass): no cleanup, no replaced error, work starts before construction (matrix vs Node 2026-11-24) — backlog `runtime-js/stream-destroy-construct-hooks`',
    ],
    [
      '`Duplex` Writable surface',
      '⚠️',
      'No `cork`/`uncork`/`setDefaultEncoding`/`writableCorked` on Duplex/Transform (`TypeError`); `readableObjectMode`/`writableObjectMode` options ignored — backlog `runtime-js/duplex-writable-surface-gaps`',
    ],
    [
      '`Duplex` / `Transform` event order',
      '⚠️',
      "`'finish'` fires before pending `'data'` (Transform: before `'end'`); no `'close'` after both sides end — backlog `runtime-js/duplex-end-finish-close-order`",
    ],
    ['`stream/consumers`', '✅', 'Text/buffer/json-style consumers covered'],
    [
      'Legacy streams',
      '⚠️',
      'Pipe/unpipe and callable core constructors parity-tested; `Readable`/`Writable` skip the legacy `Stream` in their chain (`instanceof Stream` false, no `Stream.prototype.pipe`) — backlog `runtime-js/stream-classes-skip-legacy-stream`, goal `node-streams-as-in-node`',
    ],
    [
      '`Readable.fromWeb`',
      '⚠️',
      'Cold demand, chunks, option/error/acquisition order, and invalid-signal lock behavior are parity-tested; terminal reason/events/lock release still diverge — backlog `runtime-js/web-stream-adapter-terminal-lifecycle`',
    ],
    [
      '`node:stream/web` module',
      '✅',
      'Re-exports the host WHATWG globals (`ReadableStream`/`WritableStream`/`TransformStream`/readers/controllers/`TextEncoderStream`/`TextDecoderStream`); each `=== globalThis.<Name>`, parity-tested',
    ],
    [
      '`Readable.toWeb`',
      '✅',
      'Pull-driven `ReadableStream` honoring backpressure; `cancel()` → `destroy()`, error/end propagated (parity-tested)',
    ],
    [
      '`Writable.toWeb` / `Writable.fromWeb` / `Duplex.toWeb` / `Duplex.fromWeb`',
      '⚠️',
      'Normal data/backpressure and allowHalfOpen work; reason identity, duplicate events, pending settlement, locks, and one-sided teardown diverge — backlog `runtime-js/web-stream-adapter-terminal-lifecycle`',
    ],
    [
      '`Readable/Writable/Duplex.fromWeb({ signal })`',
      '❌',
      'Falsy signal is absent and invalid values preserve Node errors; a valid signal throws `NotImplementedError` before lock acquisition — backlog `runtime-js/web-stream-adapter-terminal-lifecycle`',
    ],
    [
      '`isReadable` / `isWritable` / `isErrored` / `isDisturbed`',
      '✅',
      'Predicates over the existing state machine; `isDisturbed` backed by an explicit bit; non-stream input never throws (parity-tested truth tables)',
    ],
    [
      '`getDefaultHighWaterMark` / `setDefaultHighWaterMark`',
      '✅',
      'Module-level default HWM read by the Readable/Writable ctors (explicit `{ highWaterMark }` still wins); parity-tested',
    ],
    [
      '`addAbortSignal`',
      '⚠️',
      'Abort destroys with `AbortError`/`ABORT_ERR`; `error.cause === signal.reason` is missing — backlog `runtime-js/add-abort-signal-reason-identity`',
    ],
    [
      '`Writable` `cork` / `uncork` / `_writev`',
      '✅',
      'Cork defers writes (nested counter); uncork flushes the batch in ONE `_writev` (Node `{chunk,encoding}` shape) — real `writev` option, sequential `_write` fallback, backpressure + `drain` preserved (parity-tested)',
    ],
  ],
  tests: [
    '`tests/conformance/builtins/stream.test.ts`',
    '`tests/conformance/builtins/stream-legacy.test.ts`',
    '`tests/conformance/builtins/stream-consumers.test.ts`',
    '`packages/io/src/streams/readable.from.test.ts`',
    '`packages/io/src/streams/readable.read-hook.fault.test.ts`',
    '`packages/io/src/streams/readable.refill-terminal.fault.test.ts`',
    '`packages/io/src/streams/from-web-options.fault.test.ts`',
    '`packages/io/src/streams/writable.admission.fault.test.ts`',
    '`packages/io/src/streams/writable.decode-strings.fault.test.ts`',
    '`packages/io/src/streams/writable.completion-order.fault.test.ts`',
    '`packages/io/src/streams/readable.to-web.test.ts`',
    '`packages/io/src/streams/writable.to-web.test.ts`',
    '`packages/io/src/streams/duplex.web-bridge.test.ts`',
    '`packages/io/src/streams/readable.async-iter-helpers.test.ts`',
    '`packages/io/src/streams/compose-wrap-from.test.ts`',
    '`packages/io/src/streams/predicates-and-defaults.test.ts`',
    '`packages/io/src/streams/writable.cork-writev.test.ts`',
    '`packages/net/src/http/response.test.ts`',
    '`tools/node-parity-runner/cases/stream/*.case.ts`',
    '`tools/node-parity-runner/cases/child_process/fork-stdout-pipe-process-stdio.case.ts`',
    '`tools/node-parity-runner/cases/child_process/same-realm-child-pipe-parent-process.case.ts`',
  ],
  limitations: [
    'Backpressure is covered at the JS API surface, not as an OS/socket throughput guarantee.',
  ],
};
