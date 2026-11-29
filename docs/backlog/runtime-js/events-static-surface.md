---
area: runtime-js
status: ready
title: "`node:events` is Node v24.16.0's `lib/events.js`, unedited, on every host; rifty owns only its bindings"
created: 2026-06-20
why: rifty's hand-written `EventEmitter` differs from Node's on its store, errors, warnings, `captureRejections`, statics and shape, and Node's stream core (8c) reads all of them; the user chose Node's file whole (2026-11-29)
user_story: As an agent running model-written Node code in rifty, I want `require('events')` to be Node's — `events.on` for-await, `getEventListeners`, `errorMonitor`, `captureRejections`, Node's unhandled-`'error'` and MaxListeners warnings, the `_events` store libraries read — but today rifty's emitter lacks the statics (bare `undefined`), keeps listeners in `_listenersMap`, and throws or warns in its own words
epic: node-streams-as-in-node
sources: [docs/backlog/epics/node-streams-as-in-node/goal.md, docs/backlog/epics/node-streams-as-in-node/map.md, docs/backlog/runtime-js/reference/events-node-source/README.md, docs/adr/runtime-js/0574-generate-legacy-node-url-and-node-querystring-from-pinned-node-sources.md, docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md]
code: [packages/io/src/event-emitter.ts, packages/runtime-js/src/builtins/events.ts, packages/runtime-js/src/builtins/index.ts, packages/runtime-js/src/builtins/fatal-report.ts, packages/workbench/src/workers/no-coi-invocation-scope.ts]
---

## Context

Unit **E** of goal `node-streams-as-in-node` (map §Items). The user's decision (goal §Decisions,
2026-11-29): `node:events` becomes Node v24.16.0's `lib/events.js` whole, through the conveyor of
`url`, Blob, TextDecoder (ADR-0574, ADR-0575, ADR-0579), before the stream core is wired (8c).
The old «Options or Next» (hand-written wrappers per feature) is superseded.

Today (main `7dca73539`, rifty in-process vs Node v24.16.0; `reference/events-node-source/`):
exports are 8 of Node's 20 names (no `on`, `getEventListeners`, `get/setMaxListeners`,
`listenerCount`, `errorMonitor`, `captureRejections`, `EventEmitterAsyncResource`, `init`,
`usingDomains`); `EventEmitter.length` 0 (Node 1); prototype keys `[]` (Node 18 enumerable keys,
`_events` …); instance keys `_listenersMap,_warned` (Node `_events,_eventsCount,_maxListeners`);
`listenerCount('x', f)` 2 (Node 1); the `errorMonitor` listener not called; `emit('error','str')`
`Error: Unhandled 'error' event: str` (Node `ERR_UNHANDLED_ERROR` `Unhandled error. ('str')`);
`setMaxListeners(-1)`, `on('x', 1)` accepted (Node `ERR_OUT_OF_RANGE`, `ERR_INVALID_ARG_TYPE`);
`removeAllListeners()` emits no `'removeListener'` (Node `["x","y"]`), `removeAllListeners(undefined)`
clears all (Node none); MaxListeners: `console.warn`, no `'warning'` event; an async listener's
rejection with `captureRejections: true` escapes as an unhandled rejection (Node: `'error'`);
`events.once(1)` rejects `emitter.once is not a function` (Node `ERR_INVALID_ARG_TYPE`); `once`
wrapper `wrapper` (Node `bound onceWrapper`).

What Node's stream core reads from `require('events')` (PR #471's table, rows `p2`, `e1`–`e4`,
`m10`, `p1`): `EE.call(this, opts)` and the prototype chain; constructors pre-shaping
`this._events ??= {…}` (`readable.js:326`, `writable.js:394`, `duplex.js:68`) and
`Stream.prototype.eventNames` walking it (`legacy.js:98`); `listenerCount(ev[, fn])`;
`prependListener`; the unhandled-`'error'` throw with `Emitted 'error' event on <Ctor> instance at:`;
`errorMonitor`; `captureRejections` + `captureRejectionSymbol`; `MaxListenersExceededWarning`
(`[PassThrough]`, `MaxListeners is 10`, `'warning'` event); statics `on`, `getEventListeners`;
`once` through the live `Function.prototype.bind`; `emit` over captured intrinsics.

`lib/events.js` 36 113 B, requires: `internal/util` (`kEmptyObject`, `spliceOne`),
`internal/util/inspect` (`inspect`, `identicalSequenceRange`), `internal/errors` (`AbortError`,
`ERR_INVALID_ARG_TYPE`, `ERR_UNHANDLED_ERROR`, `genericNodeError`, `kEnhanceStackBeforeInspector`),
`internal/validators` (7), `internal/events/abort_listener`; lazily `async_hooks`
(`AsyncResource`), `internal/event_target` (`isEventTarget`, `kEvents`, `kResistStopPropagation`),
`internal/fixed_queue`, `internal/events/symbols`; free `process` (`nextTick`, `emitWarning`).
Generator prototype (this branch): 4 whole files (`events`, `internal/events/abort_listener`,
`internal/fixed_queue`, `internal/events/symbols`) + statements read of `internal/{errors,validators,
util,util/inspect}` (17 762 + 3 661 + 285 + 766 B), 58 primordials, bound ids `async_hooks`,
`buffer`, `internal/assert`, `internal/event_target`, `internal/process/task_queues`,
`internal/v8/startup_snapshot`, `util`.

Hosts: in-process (Node tests, parity runner), isolate guest (`dist/guest.js`), Workbench (COI
browser), SDK (no-COI browser). The isolate's `EventTarget` is Node's (PR #472, ADR-0579); the
browser hosts' and the in-process one are the host's.

## Challenge

challenge: 2026-11-29 — pending (fresh reviewer before implementation; verdict recorded here).

## Acceptance

1. **Node's files, unedited, generated, pinned.** `tools/publishing/node-events/vendor/` holds
   Node v24.16.0 `lib/events.js`, `lib/internal/events/abort_listener.js`,
   `lib/internal/fixed_queue.js`, `lib/internal/events/symbols.js`,
   `lib/internal/{errors,validators,util,util/inspect,assert}.js` and `LICENSE`, each sha256-pinned
   and equal to live v24.16.0's `process.binding('natives')` text (test). `generate-node-events.mjs`
   (shared steps `node-sources.mjs`; module-set slicer of PR #471, shared as
   `node-module-set.mjs`) writes `packages/io/src/events/generated/`: whole files as Node's builtin
   wrapper bodies byte-equal to the vendored text (test), the four `internal/*` modules as the
   statements read, unedited; no minifier. `check:node-events-drift` runs in CI and `pr:check`; a
   third-party manifest entry ships Node's notice. → I1
2. **Bindings repeat Node's.** Every `require(id)`/`internalBinding(id)` outside the set is bound
   by exact id, an unknown one throws by name; the bound ids/members equal the generator's
   `BINDINGS` (test). `primordials`: each name the set reads, built as
   `per_context/primordials.js` builds it, `name`/`length` equal live Node's
   (`--expose-internals`, test). `process` is the active rifty process at call time
   (`nextTick`, `emitWarning` read live, as Node). `util.inspect`/`format` are captured when
   runtime-js registers its builtins, before guest code (a later `util.inspect = …` changes no
   message). A binding mutant (each binding swapped for a wrong one) turns a test red. → I1
3. **Intrinsics captured at load.** A guest replacing `Array.prototype.{push,pop,slice,splice,
   unshift,indexOf,join}`, `Reflect.{apply,ownKeys}`, `Object.defineProperty`, `Promise`,
   `Symbol.for`, `Error.captureStackTrace` after start changes nothing Node's own `events`
   changes: same outcome as live Node with the same replacements (parity, every row of the
   replacement table); `Function.prototype.bind` replaced → `once` behaves as Node's (it reads
   `bind` live; PR #471 `p1` bind). → I1
4. **Names and lengths.** Every function reachable from `require('events')` — the module, its
   statics, `EventEmitter.prototype` methods, `on`'s iterator methods,
   `EventEmitterAsyncResource` and its accessors, a `once` wrapper (`bound onceWrapper`) —
   has Node's `name`, `length` and `String(EventEmitter)` head on each host's shipped bundle:
   in-process, isolate `guest.js`, Workbench, SDK (one names row per host, against live Node).
   → I8
5. **Node's own tests, every host.** Node v24.16.0's `test/parallel/test-event-emitter-*.js`,
   `test-events-*.js` (but `test-events-customevent.js`, an `EventTarget` test),
   `test-event-capture-rejections.js`, `test-eventemitter-asyncresource.js` — 35 files, vendored
   with a `test/common` subset — run in live Node and on each host; per file the outcome (exit
   code, stdout, stderr with pid/path/argv0 masked) equals Node's, but the declared rows
   (§Out of scope) whose reason a guard row re-checks. Counts per host in the PR. Every vendored
   file is run or listed with its reason. → scenario
6. **Store, chain, statics (the core's points).** Parity in-process and the same program on the
   isolate and both browser hosts, each equal to live Node:
   - a constructor pre-shaping `this._events ??= {…}` before `EE.call(this)` (`kShapeMode`):
     `eventNames()`, `_eventsCount`, `listenerCount`, `removeListener` leaving `undefined` slots
     (`p2`); `new Stream().eventNames()`-shaped `Reflect.ownKeys` of a fresh store (`[]`); → I3
   - `listenerCount(ev, fn)` incl. a `once` original; `prependListener`; `errorMonitor` before
     the throw; `captureRejections: true` → `'error'`, an object's `[captureRejectionSymbol]`
     called, `EventEmitter.captureRejections` global default (`e4`); → I1
   - `events.on(ee, name, {signal, close, highWaterMark, lowWaterMark})` for-await with
     `pause`/`resume`, `events.once(ee, name, {signal})`, `getEventListeners`,
     `get/setMaxListeners`, `listenerCount` statics on an `EventEmitter`; `init`,
     `usingDomains`, `defaultMaxListeners` validation; → I1
   - `removeAllListeners` emitting `'removeListener'` (LIFO, `'removeListener'` last) and
     `removeAllListeners(undefined)` removing nothing; → I1
   - prototype/instance own keys and enumerability, `for…in` mixin (connect's `utils-merge`),
     `this.warned = false` in a subclass, `util.inspect(new EventEmitter())`. → I3
7. **Unhandled `'error'`, every host.** `emit('error', err)` without a listener throws `err`; the
   fatal report adds Node's `Emitted 'error' event[ on <Ctor> instance] at:` block (rifty's fatal
   report applies Node's `kEnhanceStackBeforeInspector`, the symbol of the generated
   `internal/errors`); a non-Error → `ERR_UNHANDLED_ERROR` `Unhandled error. (<inspect>)` with
   `context` (`e1`, `e2`): stderr and exit code equal live Node's on each host (masked as in 5).
   → I1
8. **MaxListeners warning, every host.** 11 listeners → `process.emitWarning` of a
   `MaxListenersExceededWarning` (`emitter`, `type`, `count`; `added to [<Ctor>]`), a
   `'warning'` event, Node's stderr line; `setMaxListeners(-1)` → `ERR_OUT_OF_RANGE` (`e3`).
   → I6
9. **`EventTarget` rows.** Isolate (Node's `EventTarget`, ADR-0579): `getEventListeners(signal,
   'abort')`, `listenerCount(et, t)`, `setMaxListeners(n, et)`/`getMaxListeners(et)`, the
   EventTarget MaxListeners warning, `events.on`/`once` over an `EventTarget`, `addAbortListener`
   resisting `stopImmediatePropagation()` equal Node (`m10` counts). Browser hosts and in-process:
   the host's `EventTarget` has no Node internals — §Out of scope row, owner AL. → I7
10. **Internal consumers unchanged, every host.** An inventory (in the ADR) of each rifty module
    that subclasses the emitter, reads its private fields (`_listenersMap`, `_maxListeners`),
    relies on the emit fast path, the silent `removeAllListeners`, or the listener-scope helper
    (`captureEventEmitterListenerScope`, no-COI invocation retirement), with what Node's file
    keeps and the guard row protecting it. The guard rows go green before the swap and stay green
    after it; each `event-emitter-*.test.ts` either keeps its assertion or is replaced by one on
    Node's behaviour with the reason in the PR. The process IPC `removeAllListeners` override
    (`runtime-js/events-remove-all-listeners-remove-listener-event` kill condition) goes. No
    hand-written emitter remains beside Node's file. → I8
11. **One `EventEmitter` per realm.** `require('events')`, `@riftydev/io`'s `EventEmitter`, the
    streams', process', net's and the isolate `EventTarget` binding's `events` are one object;
    `addAbortListener` is Node's `abort_listener.js` (replacing the hand copy of unit 3) and
    `events.once` Node's (replacing PR #472's hand-taken copy). → I9
12. **Cost, measured and reported (no budget):** bytes of `guest.js` and of the Workbench/SDK
    consumer bundles raw/gzip (`client-bundle-budget`), base vs change; warm isolate
    `runCode('1')` median with a bootstrap interval; an `emit` micro-benchmark old vs new
    (1 listener, 3 listeners, `once`); `check:es-floor` (Chromium 108) green. → I8

## Reference contract

- Oracle: Node v24.16.0 (`lib/events.js` sha256 `113b0cd4…744281`), live binary for parity and the
  Node test files; `natives` equality for the vendored text.
- Mechanism: ADR-0574/0575 pipeline — vendored, pinned, generated unedited into Node's builtin
  loader; rifty writes only bindings.

## Parity cases

1. `cases/events/surface.case.ts` — the baseline probe's rows (exports, lengths, keys, names,
   errors, `removeAllListeners`, `once(1)`), expected = Node v24.16.0's
   `surface-node-v24.16.0.txt`. RED on main. → I1
2. `cases/events/shape-mode-store.case.ts` — §Acceptance 6 first item. → I3
3. `cases/events/capture-rejections.case.ts` — `captureRejections` option, static, symbol
   handler, a throwing `then` getter. → I1
4. `cases/events/on-iterator.case.ts` — `events.on` with `close`, watermarks, `signal` abort
   (`AbortError` `cause`), `return()`, error event. → I1
5. `cases/events/unhandled-error.case.ts` — stderr of an unhandled Error and non-Error, a subclass
   name, `errorMonitor`. → I1
6. `cases/events/max-listeners-warning.case.ts` — the warning object and `'warning'` event,
   symbol and `null` event names. → I6
7. `cases/events/intrinsics-replaced.case.ts` — §Acceptance 3. → I1
8. `cases/events/remove-all-listeners.case.ts` — the absorbed draft's `ee-remove-all.cjs` rows. → I1

## Fault matrix

Boundary «builtin prototype → guest subclass/patch (same realm)» (`fault-classes.md`):

| axis × operation | honest outcome | artifact / fault target | trace |
|---|---|---|---|
| guest replaces intrinsics after start × emit/on/once/remove | Node's outcome for the same replacements | parity 7 | → I1 |
| guest overrides `on`/`addListener`/`removeListener` on a subclass × `once`, `events.once`, `removeAllListeners` | Node's dispatch (through `this.on`, `this.removeListener`) | parity 1, Node test `test-event-emitter-subclass.js` | → I1 |
| guest replaces `util.inspect` × warning/error text | no change (captured before guest code) | parity 6 | → I1 |
| guest replaces `process.emitWarning`/`nextTick` × warning, captured rejection | the replacement is called, as in Node (read live) | parity 3, 6 | → I1 |
| no rifty process registered in the realm × a path reading `process` | `Error` naming the binding, never a silent drop | binding test | → I1 |

## Out of scope

Declared rows, each with its owner and a guard row printing the gap while it holds:

- Host `EventTarget` (Workbench, SDK, in-process): `getEventListeners`/`listenerCount`/
  `getMaxListeners`/`setMaxListeners` on it → `NotImplementedError('events.EventTarget')` (Node:
  values); `kResistStopPropagation`/`kWeakHandler` ignored by the host (variant A) — owner **AL**
  `runtime-js/stream-core-abort-listeners-host-event-target`, open at the user. Compat ⚠️.
- `EventEmitterAsyncResource`: Node's class over rifty's `AsyncResource`, a sync-scope ceiling
  (`asyncId`/`triggerAsyncId`/`emitDestroy` as rifty's `AsyncResource` gives them) — owners
  `runtime-js/async-hooks-silent-stubs`, `runtime-js/async-local-storage-await-context`. Compat ⚠️.
- Node tests needing `--expose-internals` (`test-events-on-async-iterator.js`,
  `test-events-static-geteventlisteners.js`: `internal/event_target` internals), `domain`
  (`test-event-emitter-no-error-provided-to-error-event.js`, `domain` ❌) — run where their
  public parts allow, else listed with the reason.
- `util.inspect` differences of rifty's inspect (`runtime-js/inspect-default-format-gaps`) and
  the fatal report's source header for a builtin frame (`node:events:<line>` + the `throw` line;
  `runtime-js/fatal-report-node-shape`), each measured per host and declared if they differ.

## Decisions

- 2026-11-29 — the user: Node's `lib/events.js` whole through the conveyor (goal §Decisions).
- `internal/{errors,validators,util,util/inspect}` are Node's statements read (PR #471's slicer,
  shared), not hand-written: one more copy of Node's error classes beside url-legacy's, node-blob's,
  #472's and 8a's until `toolchain-build/node-source-generators-one-pipeline`.
- Browser-host `EventTarget` binding = variant A (fresh `kResistStopPropagation`, as 8a and
  PR #472); the choice of variant stays AL's (the user's).
- Absorbed drafts (deleted by this PR when their rows are green): `events-listener-count-listener-arg`,
  `events-prototype-shape`, `events-remove-all-listeners-remove-listener-event`; the `events.once(1)`
  row of `buffer-alloc-events-once-arg-errors` (its Buffer rows stay); the `node:events` names of
  `builtin-function-names` (the rest stays).
