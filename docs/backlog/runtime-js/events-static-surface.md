---
area: runtime-js
status: ready
title: "`node:events` is Node v24.16.0's `lib/events.js`, unedited, on every host; rifty owns only its bindings"
created: 2026-06-20
why: rifty's hand-written `EventEmitter` differs from Node's on its store, errors, warnings, `captureRejections`, statics and shape, and Node's stream core (8c) reads all of them; the user chose Node's file whole (2026-11-29)
user_story: As an agent running model-written Node code in rifty, I want `require('events')` to be Node's — `events.on` for-await, `getEventListeners`, `errorMonitor`, `captureRejections`, Node's unhandled-`'error'` and MaxListeners warnings, the `_events` store libraries read — but today rifty's emitter lacks the statics (bare `undefined`), keeps listeners in `_listenersMap`, and throws or warns in its own words
epic: node-streams-as-in-node
blocked_by: [distribution/isolate-stream-core-abort-controller]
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
`usingDomains`, `kMaxEventTargetListeners(Warned)`); `EventEmitter.length` 0 (Node 1); prototype keys `[]` (Node 18 enumerable keys,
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
Generator (this branch): 5 whole files (`events`, `internal/events/abort_listener`,
`internal/fixed_queue`, `internal/events/symbols`, `internal/assert`) + statements read of
`internal/{errors,validators,util,util/inspect}` (17 762 + 3 661 + 285 + 766 B), 52 primordials,
bound ids `async_hooks`, `buffer`, `internal/event_target`, `internal/process/task_queues`,
`internal/v8/startup_snapshot`, `util`. The selected modules carry rifty-written frame text (a
narrowed `primordials` header, a prelude, `module.exports` of the names read); the prelude
`const { inspect, format } = require('util')` is a binding like the bound ids.

Hosts: in-process (Node tests, parity runner), isolate guest (`dist/guest.js`), Workbench (COI
browser), SDK (no-COI browser). The isolate's `EventTarget` is Node's (unit 7, PR #472, ADR-0579,
not yet on main: this unit merges it before the swap); the browser hosts' is the host's; in-process
it is Node's own class, whose internals (`kEvents`, private symbols) rifty cannot reach.

Internal consumers (inventory, ADR-0580): subclasses (`NodeProcess`, `Worker`, `FSWatcher`, net,
child_process, streams via `EventEmitter.call`); private-field readers (`_listenersMap`:
`captureEventEmitterListenerScope` → no-COI invocation retirement; `_maxListeners`:
`worker_threads-stdio.ts`, Node's field name too); silent `removeAllListeners` reliance (`fs-watch.ts`
retirement, `process-manager.ts` teardown, `NodeProcess`/`Worker` overrides re-applying Node's
`'removeListener'` effect by hand, `worker-reference.ts`, port close, child stdio); subclass
overrides forwarding `removeAllListeners(event)` (Node: one `undefined` argument removes nothing);
realms that load io without runtime-js (no rifty `process`, no `util.inspect` bound).

## Challenge

challenge: 2026-11-29 — 12 problems (1 blocker, 7 major, 3 minor, 1 nit). One fresh read-only
critic over the contract, the brief, the drafts and the code; verdict «not ready». Each verified and
resolved here:

1. blocker — a minifying consumer bundle (Vite production, esbuild minify) renames Node's
   functions (`EventEmitter.name` `t`, `emit.name` `''`); today's emitter keeps its names. A fork
   for the user's manager (§Decisions); rows 4, 7, 8 hold on the bundles the host lanes run.
2. major — hidden edge on unit 7 → `blocked_by`; the isolate rows come with PR #472's merge.
3. major — consumers unnamed: `Worker#removeAllListeners(event)` forwards one `undefined`
   (Node removes nothing), `worker-reference.ts`, `fs-watch.ts:117`, port close → Context inventory,
   row 10.
4. major — `process`/`inspect` in a realm without runtime-js must not throw from `addListener` →
   fault matrix row: the host console, never a throw; same-realm children → the active process.
5. major — `EventEmitterAsyncResource#asyncId` would be an accidental `TypeError` → rifty's
   `AsyncResource` throws `NotImplementedError` for `asyncId`/`triggerAsyncId` (§Out of scope).
6. major — host `EventTarget` over-declared: `setMaxListeners(n, signal)` is delivered (Node's
   file writes one symbol); only `getEventListeners`/`listenerCount`/`getMaxListeners` before a set
   stay declared; variant A's hang after `stopImmediatePropagation()` is today's outcome, pinned.
7. major — carrier narrowed: `test-events-add-abort-listener.mjs` added (36 files); `// Flags:`
   per host (row 5).
8. major — «until node-source-generators-one-pipeline» named no item → dropped.
9. minor — traces: the stream core's points keep I1/I3; the rest → ADR-0580.
10. minor — prelude lines are bindings (Context, row 2).
11. minor — row 3 on every host; the scope helper keeps `_eventsCount` consistent (row 10).
12. nit — `internal/assert` whole; 12 missing exports.

## Acceptance

1. **Node's files, unedited, generated, pinned.** `tools/publishing/node-events/vendor/` holds
   Node v24.16.0 `lib/events.js`, `lib/internal/events/abort_listener.js`,
   `lib/internal/fixed_queue.js`, `lib/internal/events/symbols.js`,
   `lib/internal/{assert,errors,validators,util,util/inspect}.js` and `LICENSE`, each sha256-pinned
   and equal to live v24.16.0's `process.binding('natives')` text (test). `generate-node-events.mjs`
   (shared steps `node-sources.mjs`; module-set slicer of PR #471, shared as
   `node-module-set.mjs`) hands esbuild the whole files byte-equal to the vendored text and the
   four selected `internal/*` modules as the statements read, each byte-equal to an upstream
   statement (test); the committed file is that text printed by the pinned esbuild with
   `keepNames`, not minified (the manager's decision on fork 1), its renames a pinned set (test). `check:node-events-drift` runs in CI and `pr:check`; a
   third-party manifest entry ships Node's notice. → I1
2. **Bindings repeat Node's.** Every `require(id)`/`internalBinding(id)` outside the set is bound
   by exact id, an unknown one throws by name; the bound ids/members and the prelude names equal
   the generator's `BINDINGS`/prelude (test). `primordials` is io's one object (per io copy) built by
   Node's own `lib/internal/per_context/primordials.js` — vendored, pinned, generated unedited
   (`generate-node-primordials.mjs`, `check:node-primordials-drift`), run when io evaluates, before
   guest code; io's shared module (`packages/io/src/primordials/`), for every Node-source set of io
   (PR #471's stream core next): the object the events set receives *is* that object, and its keys
   with each `name`/`length` equal Node's own (`--no-node-snapshot --expose-internals`, test). The
   one rifty addition: `SymbolDispose` seeded where Node's file finds no `Symbol.dispose` (§Out of
   scope). What stays rifty's, by kind (`BINDING_TABLE`): `captured` host values (identity, test);
   `registry` modules (identity with the realm's, test); hand-written — `process` (the active
   rifty process at call time, `nextTick`/`emitWarning` read and called per call with it as
   receiver), `util.inspect`/`format` captured when runtime-js registers its builtins, before guest
   code, the host `EventTarget` brand, the realm's `kIsNodeError` (`rifty/io-errors`, ADR-0581).
   rifty's own code on those paths — `events/bindings.ts`, the registry lookup, the active-process
   lookup, the host-console fallback — reads intrinsics only through the shared
   primordials object, enforced by `pnpm check:primordials-only` (TypeScript checker; CI,
   `pr:check`): no global builtin read, no method reached through a prototype, no prototype
   accessor, no `instanceof`, spread, `for…of`, array destructuring or non-primitive coercion
   outside a file's listed load-time captures. A committed mutation runner
   (`packages/runtime-js/tests/node-events-binding-mutants.test.ts`, over rifty's real `process`,
   `util`, `async_hooks`, `buffer`, two real `NodeProcess`es) holds the real bindings to `EXPECTED`
   rows and fails on a mutant whose rows all equal them. Its mutants: the `process` forwards one
   list per member (live read, dropped receiver/arguments, a microtask of delay, a swallowed throw,
   a target or member cached at first call, the cached registry entry, a live `Reflect.apply`); a
   `registry` entry its kind's (a copy of the module), derived from the table; a `captured` or
   hand-written entry its own per-id list — a new entry with none makes the runner throw
   (fail-closed). The host-side fallback's mutants (live `console.warn`, a swallowed throw, a
   synchronous / `Promise.then` / live-`queueMicrotask` tick) are io's bindings test. → ADR-0580
3. **Intrinsics captured at load: the generated text and the four gated files.** A guest replacing an
   intrinsic after start changes nothing in Node's generated text that Node's own `events` does not
   change, and nothing in rifty's four files of `pnpm check:primordials-only` (a lint; its known
   bypasses are in its header): same outcome as live Node with the same replacement, on every host
   (parity in-process, the same program on the isolate and both browser hosts; `poison-all` in-process
   and on the isolate). What those files call reads live and is declared
   with pinned rows (`DECLARED_ROWS`, owner `runtime-js/post-guest-paths-use-replaceable-intrinsics`):
   `EventEmitterAsyncResource#emit` with `Function.prototype.apply` replaced (Node `false`, rifty
   throws), the MaxListeners warning with `Array.prototype.push` replaced (Node warns, `on()` throws
   from `process.emitWarning`/`nextTick`), a captured rejection with `push` replaced through the tick
   (Node delivers, rifty loses it), the warning with `Array.prototype.includes` replaced (Node's
   inspect reads it live and throws, rifty warns), an unhandled non-Error with
   `String.prototype.includes` replaced (Node `('str')`, rifty `(str)`: its inspect reads live). Proven
   for: `Array.prototype.{slice,push,includes,indexOf,join,splice,pop,unshift,shift,fill}`,
   `Function.prototype.{bind,call,apply}`, `Map.prototype.{get,set,has,delete,[Symbol.iterator]}`,
   `Promise.{resolve,reject}`, `Promise.prototype.then`, `Reflect.apply`,
   `Object.{defineProperty,setPrototypeOf}`, `String.prototype.slice`, `JSON.stringify`, each
   replaced alone after the emitters are prepared (`intrinsics-reached`: the captured copies are
   reached; what Node reads live — `push`/`pop`/`shift`/`unshift` on a listener array, `bind`/
   `call`/`apply` of a listener — throws as Node's); `Reflect.ownKeys`, `Symbol.for`,
   `Error.captureStackTrace`, `globalThis.Promise` (`intrinsics-replaced`); every own method and
   accessor of every ECMAScript constructor, prototype and namespace (enumerated by reflection)
   and every writable such global at once, then all but what Node's events reads live
   (`poison-all`, every first lazy access driven, the captured rejection's synchronous part only; the MaxListeners warning's text is Node's
   internal inspect's, which reads intrinsics live, so it is `inspect-intrinsics-replaced`'s; an unhandled
   non-Error is declared, above); `process.emitWarning`/
   `nextTick` replaced (called per call with `this` the process, a throw propagating as Node's),
   `util.inspect`, `queueMicrotask`, `EventTarget`/its `Symbol.hasInstance`, an
   `Error.stackTraceLimit` accessor (`process-util-replaced`); the inspect Node's events reaches
   (`inspect(value, { depth: -1 })`: MaxListeners warning, `ERR_INVALID_ARG_TYPE`) with
   `globalThis.Promise`/`String`, `Object.{keys,getOwnPropertySymbols,is}`, `Array.isArray`,
   `Array.prototype.{slice,map,join}`, `WeakSet`/`WeakMap` methods, `isPrototypeOf`, a `Map`
   `Symbol.hasInstance`, `Buffer.isBuffer` replaced (`inspect-intrinsics-replaced`); a polluted
   `Object.prototype` (`get`/`set`/`value`/`writable`/`enumerable`/`configurable`) over
   `on`/`once`/`addAbortListener`/`emit` and the `name` of functions made at call time
   (`object-prototype-polluted`, isolate and browser rows; in-process: io's
   `node-events-generated-guards.test.ts`, as the in-process parity host's tsx transform gives
   every rifty module esbuild's `__name`). → I1
4. **Names and lengths.** Every function reachable from `require('events')` — the module, its
   statics, `EventEmitter.prototype` methods, `on`'s iterator methods,
   `EventEmitterAsyncResource` and its accessors, a `once` wrapper (`bound onceWrapper`) —
   has Node's `name` and `length` on each host's bundle and on the minified production builds:
   in-process, isolate `guest.js`, the Workbench and SDK lanes, the production Workbench
   (`tests/e2e-prod/node-events-names.spec.ts`) and the packed SDK consumer
   (`tests/integration/node-events-names-browser-proof.mjs`), each against live Node. `String(fn)`
   and V8 messages naming a renamed local: declared (§Out of scope). → ADR-0580
5. **Node's own tests, every host.** Node v24.16.0's `test/parallel/test-event-emitter-*.js`,
   `test-events-*.{js,mjs}` (but `test-events-customevent.js`, an `EventTarget` test),
   `test-event-capture-rejections.js`, `test-eventemitter-asyncresource.js` — 36 files, vendored
   with a `test/common` subset — run in live Node with each file's `// Flags:` on the command line
   (`inNodeSuite`; the vendored `common` does not re-spawn) and on each host without them (the only
   flag in the run files is `--no-warnings`: those 4 files' stderr is declared, `STDERR_DECLARED`,
   `runtime-js/spawn-node-eval-arg`; the 2 `--expose-internals` files are not run, `NOT_RUN`); per file
   the outcome (exit code, stdout, stderr with pid/path/argv0 masked) equals Node's, but the
   declared rows (§Out of scope) whose reason a guard row re-checks. Counts per host in the PR.
   Every vendored file is run or listed with its reason. → ADR-0580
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
     `usingDomains`, `defaultMaxListeners` validation; → ADR-0580
   - `removeAllListeners` emitting `'removeListener'` (LIFO, `'removeListener'` last) and
     `removeAllListeners(undefined)` removing nothing; → ADR-0580
   - prototype/instance own keys and enumerability, `for…in` mixin (connect's `utils-merge`),
     `this.warned = false` in a subclass. `util.inspect(new EventEmitter())` is declared
     (§Out of scope: no symbol keys). → I3
7. **Unhandled `'error'`, every host.** `emit('error', err)` without a listener throws `err`; the
   fatal report adds Node's `Emitted 'error' event[ on <Ctor> instance] at:` block (rifty's fatal
   report applies Node's `kEnhanceStackBeforeInspector`, the symbol of the generated
   `internal/errors`); a non-Error → `ERR_UNHANDLED_ERROR` `Unhandled error. (<inspect>)` with
   `context` (`e1`, `e2`): `message`, `code`, `context` equal Node's on every host (hard row),
   within rifty's inspect: symbol keys are not printed (`{ [Symbol('a')]: 1 }` → `({})`, Node
   `({ Symbol(a): 1 })`) and `util.inspect.custom` is undefined — both declared, owner
   `runtime-js/util-surface-completions` (`DECLARED_ROWS['unhandled-error-symbol-key']`, Node's
   `test-event-emitter-errors.js` row); the
   `Emitted` block's guest frames equal Node's in the isolate; the `stack` header of every `ERR_*`
   is Node's `Name [CODE]: message` on the guest realms (ADR-0581's realm hook over the realm's
   `kIsNodeError`, which the generated `internal/errors` takes through its prelude), so an unhandled
   `emit('error', 'str')` prints Node's `Error [ERR_UNHANDLED_ERROR]: Unhandled error. ('str')`
   (isolate: `node-events-rows.test.ts`; Workbench/SDK: the specs' `stack-header` row); in-process
   (Node's realm, Node's own `kIsNodeError`) the header stays bare, ADR-0581's declared row. With no
   function in the stack slot the message is lost: the stack is the bare class name (Node's own order defines `message` after
   `super()`; ADR-0581's adapted copies pass it to `super()`): declared, pinned in
   `node-file-pins.json` (`stack-node-errors-slot-states` and siblings); the six codes
   with a function message (ADR-0580); `message`/`code`/`String(err)` stay Node's, `console.log(err)`/`inspect` and the
   fatal print lose the message text (measured on the three guest hosts, table in ADR-0580). → I1
8. **MaxListeners warning, every host.** 11 listeners → `process.emitWarning` of a
   `MaxListenersExceededWarning` (`emitter`, `type`, `count`; `added to [<Ctor>]`), a
   `'warning'` event, Node's stderr line; `setMaxListeners(-1)` → `ERR_OUT_OF_RANGE` (`e3`). The
   `<Ctor>` is Node's `getConstructorName` rule without `wellKnownPrototypes` (`max-listeners-emitter-types`
   lists the forms equal to Node, the rest declared) and rifty's emitters have Node's (`process`, `Server`, …; `emitter-constructor-names`;
   declared: `process.stdout`/`stderr`/`stdin`, `fs.ReadStream`/`WriteStream`, §Out of scope).
   → I1
9. **`EventTarget` rows.** Isolate (Node's `EventTarget`, ADR-0579): `getEventListeners(signal,
   'abort')`, `listenerCount(et, t)`, `setMaxListeners(n, et)`/`getMaxListeners(et)`, `events.on`/`once` over an `EventTarget`, `addAbortListener`
   resisting `stopImmediatePropagation()` equal Node (`m10` counts); the EventTarget MaxListeners
   warning names the target through Node's `inspect.custom` (`added to EventTarget.`), which
   rifty's inspect lacks (`added to [Object].`, pinned in `abort-event-target.test.ts`; owner
   `runtime-js/util-surface-completions`). Every host:
   `setMaxListeners(n, signal)` as Node's (its symbol written; `getMaxListeners` after it). Browser
   hosts and in-process: the reads of Node's `EventTarget` internals — §Out of scope row, owner AL.
   → I7
10. **Internal consumers unchanged, every host.** An inventory (in the ADR) of each rifty module
    that subclasses the emitter, reads its private fields (`_listenersMap`, `_maxListeners`),
    relies on the emit fast path, the silent `removeAllListeners`, or the listener-scope helper
    (`captureEventEmitterListenerScope`, no-COI invocation retirement), with what Node's file
    keeps and the guard row protecting it. The guard rows go green before the swap and stay green
    after it; each `event-emitter-*.test.ts` either keeps its assertion or is replaced by one on
    Node's behaviour with the reason in the PR. The `NodeProcess` and `Worker` `removeAllListeners`
    overrides (`runtime-js/events-remove-all-listeners-remove-listener-event` kill condition,
    ADR-0446 §1) go: Node's file does what they re-applied by hand, and a no-argument call clears
    all. rifty's own retirements (no-COI invocation end, `FSWatcher` scope dispose, kernel
    teardown) stay silent through io helpers over Node's store, `_eventsCount` and `kShapeMode`
    consistent (unit test against Node's `removeAllListeners()` end state). No hand-written
    emitter remains beside Node's file. → ADR-0580
11. **One `EventEmitter` per io copy.** `require('events')`, `@riftydev/io`'s `EventEmitter`, the
    streams', process', net's and the isolate `EventTarget` binding's `events` of one copy are one
    object; `addAbortListener` is Node's `abort_listener.js` (replacing the hand copy of unit 3) and
    `events.once` Node's (replacing PR #472's hand-taken copy). The isolate is one bundle. Declared: the
    production Workbench's kernel-worker realm evaluates two bundles' io copies (the host's and the
    program entry's), so `process` is no instance of the program's `EventEmitter` and
    `defaultMaxListeners` does not reach it, as on main — owner
    `toolchain-build/worker-bundle-shared-runtime-dedup`, rows pinned in
    `tests/e2e-prod/node-events-copies.spec.ts` (the program's own bindings — `process`,
    `async_hooks`, `buffer`, inspect — are Node's there). The SDK (no-COI): one copy per realm by code
    reading (not dynamically verified). → I9
12. **Cost, measured and reported (no budget):** bytes of `guest.js` and of the Workbench/SDK
    consumer bundles raw/gzip (`client-bundle-budget`), base vs change; warm isolate
    `runCode('1')` median with a bootstrap interval; an `emit` micro-benchmark old vs new
    (1 listener, 3 listeners, `once`); `check:es-floor` (Chromium 108) green. → ADR-0580

## Reference contract

- Oracle: Node v24.16.0 (`lib/events.js` sha256 `113b0cd4…744281`), live binary for parity and the
  Node test files; `natives` equality for the vendored text.
- Mechanism: ADR-0574/0575 pipeline — vendored, pinned, generated unedited into Node's builtin
  loader; rifty writes only bindings.

## Parity cases

1. `cases/events/surface.case.ts` — the baseline probe's rows (exports, lengths, keys, names,
   errors, `removeAllListeners`, `once(1)`), expected = Node v24.16.0's
   `surface-node-v24.16.0.txt`, but the host-`EventTarget` rows (§Out of scope). RED on main.
   → ADR-0580
2. `cases/events/shape-mode-store.case.ts` — §Acceptance 6 first item. → I3
3. `cases/events/capture-rejections.case.ts` — `captureRejections` option, static, symbol
   handler, a throwing `then` getter. → I1
4. `cases/events/on-iterator.case.ts` — `events.on` with `close`, watermarks, `signal` abort
   (`AbortError` `cause`), `return()`, error event. → ADR-0580
5. `cases/events/unhandled-error.case.ts` — stderr of an unhandled Error and non-Error, a subclass
   name, `errorMonitor`. → I1
6. `cases/events/max-listeners-warning.case.ts` — the warning object and `'warning'` event,
   symbol and `null` event names. → I1
7. `cases/events/intrinsics-replaced.case.ts` — §Acceptance 3. → I1
8. `cases/events/remove-all-listeners.case.ts` — the absorbed draft's `ee-remove-all.cjs` rows. → ADR-0580
9. `cases/events/intrinsics-reached.case.ts`, `process-util-replaced.case.ts`,
   `inspect-intrinsics-replaced.case.ts` — §Acceptance 3 (review round 1, B1/S3); the last two
   `node-cli-eval` (the guest's `process` is rifty's). → I1
10. `cases/events/emitter-constructor-names.case.ts`, `max-listeners-emitter-types.case.ts` —
    §Acceptance 8 `<Ctor>` (review rounds 1 S1, 3 S6). → I1

## Fault matrix

Boundary «builtin prototype → guest subclass/patch (same realm)» (`fault-classes.md`):

| axis × operation | honest outcome | artifact / fault target | trace |
|---|---|---|---|
| guest replaces intrinsics after start × emit/on/once/remove | Node's outcome for the same replacements | parity 7, 9 (`intrinsics-reached`) | → I1 |
| guest pollutes `Object.prototype` × on/once/addAbortListener/emit | Node's outcome; no module left half-built | isolate/browser row `object-prototype-polluted`; io `node-events-generated-guards.test.ts`, `node-events-bindings.test.ts` (loader) | → I1 |
| guest overrides `on`/`addListener`/`removeListener` on a subclass × `once`, `events.once`, `removeAllListeners` | Node's dispatch (through `this.on`, `this.removeListener`) | parity 1, Node test `test-event-emitter-subclass.js` | → I1 |
| guest replaces `util.inspect` or an intrinsic rifty's inspect reads × warning/error text | captured before guest code; the namer (`depth: -1`) and the slot: no change — Node's too, but where Node's internal inspect reads one live (`Array.prototype.includes`: Node throws, rifty warns) or rifty's reads live (an unhandled non-Error); declared | parity 9 (`process-util-replaced`, `inspect-intrinsics-replaced`), `DECLARED_ROWS['max-listeners-includes-replaced']` | → I1 |
| guest replaces `process.emitWarning`/`nextTick` × warning, captured rejection | the replacement is called per call with `this` the process, its throw propagating, as in Node | parity 9 (`process-util-replaced`, `node-cli-eval`: in the default `cjs` kind the guest's `process` is the host Node's, so these rows are not expressible there); mutation runner | → I1 |
| a realm with no rifty `process`/`util` bound (host-side, no guest runs there) × MaxListeners warning, captured rejection | the console captured at set creation gets Node's warning text synchronously (a throwing one propagates from `addListener`: no guest realm; Node's own `emitWarning` defers its output to a tick); `nextTick` → one microtask of the captured `queueMicrotask` | io `node-events-bindings.test.ts` «host-side fallback» rows and mutants | → ADR-0580 |
| same-realm child process × a warning / captured rejection on an emitter it adds to, the registry cache filled by a guest `require('process')` | the active process's `emitWarning`/`nextTick`, read per call, never the cached entry | mutation runner rows (two real `NodeProcess`es) | → ADR-0580 |
| guest replaces any intrinsic the four gated files could read | Node's outcome; beyond them live reads, declared | `pnpm check:primordials-only`; parity `poison-all` (`node-cli-eval`; isolate; not on the browser hosts); `DECLARED_ROWS` `*-replaced` | → ADR-0580 |

## Out of scope

Declared rows, each with its owner and a guard row printing the gap while it holds:

- Host `EventTarget` (Workbench, SDK, in-process): Node's file reads Node's internals of it; the
  brand is the prototype chain where Node reads `constructor[kIsEventTarget]`
  (`DECLARED_ROWS['host-event-target-brand']`) —
  `getEventListeners(t)`/`listenerCount(t)` read `t[kEvents]` (a host target has none: `TypeError`
  `Cannot read properties of undefined (reading 'get')`, pinned), `getMaxListeners(t)` before a
  `setMaxListeners(n, t)` → `ERR_INVALID_ARG_TYPE` (Node: `10`), no EventTarget MaxListeners
  warning; `kResistStopPropagation`/`kWeakHandler` ignored by the host (variant A: an earlier
  `stopImmediatePropagation()` hides the abort, `events.once(…, {signal})` then never settles —
  today's outcome, pinned) — owner **AL** `runtime-js/stream-core-abort-listeners-host-event-target`,
  open at the user. Compat ⚠️.
- `EventEmitterAsyncResource`: Node's class over rifty's `AsyncResource`, a sync-scope ceiling;
  `asyncId`/`triggerAsyncId` → `NotImplementedError('async_hooks.AsyncResource.asyncId')` /
  `('…triggerAsyncId')` (made loud here; today absent) — owners `runtime-js/async-hooks-silent-stubs`,
  `runtime-js/async-local-storage-await-context`. Compat ⚠️.
- An engine without `Symbol.dispose` (Chromium 108, ADR-0469 floor): `SymbolDispose` is
  `Symbol.for('nodejs.dispose')`, Node v20's own rule (`lib/internal/util.js:919` at v20.19.0),
  seeded on the primordials object before Node's file runs and only when `Symbol.dispose` is
  absent (nothing Node's file builds is replaced; `events.js` reads no `SymbolAsyncDispose`);
  `addAbortListener`'s disposable and `on`'s iterator key on it. Compat note.
- `String(fn)` of Node's functions is the bundle's print (`function once22(type2, …)` in `guest.js`)
  and V8 names `EventEmitterAsyncResource2` in its class-constructor message
  (`bundle-public-names.test.ts` pins it) — owner `runtime-js/builtin-function-names`.
- Node tests failing for a reason outside `node:events`, pinned per host
  (`node-events-suite.ts` `DECLARED`): `util.inspect.custom` (`runtime-js/util-surface-completions`),
  `node:domain` (`runtime-js/node-domain-module`), legacy `Stream.prototype.pipe` (8c),
  `AsyncResource#asyncId`; isolate: a copied `unhandledRejection` reason
  (`runtime-js/isolate-unhandled-rejection-listener-args`), no ESM (ADR-0568); browser hosts:
  `node:test` (`runtime-js/node-test-runner-built-in`), a rejection lost after `unhandledRejection`
  listener churn (`runtime-js/browser-unhandled-rejection-lost-after-handler`), host `EventTarget`
  reads (AL); the `--no-warnings` files' stderr (`runtime-js/spawn-node-eval-arg`).
- Node tests needing `--expose-internals` (`test-events-on-async-iterator.js`,
  `test-events-static-geteventlisteners.js`: `internal/event_target` internals), `domain`
  (`test-event-emitter-no-error-provided-to-error-event.js`, `domain` ❌) — run where their
  public parts allow, else listed with the reason.
- rifty's inspect on Node's events paths: `util.inspect` of an emitter prints no symbol keys
  (`Symbol(shapeMode)`/`Symbol(kCapture)`; `runtime-js/util-surface-completions`); a null-prototype
  value reads `[Object: null prototype]` in a message (Node adds ` {}` to a key-less one); the emitter
  forms Node prints by type, tag or through a Proxy — `DECLARED_ROWS['max-listeners-emitter-forms']`,
  `runtime-js/inspect-default-format-gaps`.
- An unhandled non-Error holding a typed array of 8 MiB or more ends an isolate run by memory
  (`runtime-js/inspect-enumerates-typed-array-index-keys`).
- Constructor names a MaxListeners warning prints: `process.stdout`/`stderr` (`EventEmitter`) and
  `process.stdin` (`NodeStdinEmitter`), Node's by fd type
  (`runtime-js/process-stdio-writable-end-surface`); `fs.ReadStream`/`WriteStream`
  (`FileReadStream`/`FileWriteStream`; Node's `internal/fs/streams` whole in 8c's set replaces them).
- The fatal report's source header for a builtin frame (`node:events:<line>` + the `throw` line;
  `runtime-js/fatal-report-node-shape`).

## Decisions

- 2026-11-29 — the user: Node's `lib/events.js` whole through the conveyor (goal §Decisions).
- `internal/{errors,validators,util,util/inspect}` are Node's statements read (PR #471's slicer,
  shared as `node-module-set.mjs`), not hand-written: one more copy of Node's error classes beside
  url-legacy's, node-blob's and #472's (8a would bring another).
- 2026-11-29 — manager (fork 1, names under a minifying consumer bundle): (B), `keepNames` at
  generation (ADR-0574's step), not minified. Kept by the user the same day («с рекомендациями
  согласен»; the block answered and the manager's reading: ADR-0580 §The user's words): no (A),
  no lowering at generation.
- 2026-11-29 — the user: the esbuild defect is not reported upstream («не надо»; ADR-0580 §The
  user's words).
- 2026-11-29 — manager (fork 2, stack header of Node's `ERR_*` in guest realms): declared, one owner
  `runtime-js/realm-default-prepare-stack-trace`; PR #487 (ADR-0581) landed it: this unit binds its
  generated `internal/errors` to the realm's `kIsNodeError` and its guard rows equal Node.
- 2026-11-29 — manager (review round 1, B1): `primordials` = Node's own `per_context/primordials.js`
  as io's shared module (one object per io copy, before guest code), converted in this PR; #471
  switches to it; the other Node-source units keep theirs (`toolchain-build/node-source-generators-one-pipeline`).
- 2026-11-30 — manager (review round 4; recorded as the manager's, reversible): the public inspect is
  main's; his «past `depth`: Node's names and key-less output» of the same day is withdrawn. The unit's
  namer is private to the `util` binding (`emitterName`).
- 2026-11-30 — manager (no function in the stack slot; recorded as the manager's, reversible): the
  bare class name is accepted as declared, its facts in ADR-0580; no wrapper re-captures the stack.
- 2026-11-30 — manager (review round 3; recorded as the manager's, reversible): the PR shrinks to the
  unit. Withdrawn, main's behaviour back: `process.env`'s prototype chain
  (`runtime-js/process-env-node-prototype`), inspect's null-prototype prefix
  (`runtime-js/inspect-null-prototype-prefix`), the realm-wide authority (his round-2 approval
  reversed; `toolchain-build/worker-bundle-shared-runtime-dedup`). Acceptance 3 narrowed to the
  generated text and the gated files (four since round 4); no more point captures.
- Browser-host `EventTarget` binding = variant A (fresh `kResistStopPropagation`, as 8a and
  PR #472); the choice of variant stays AL's (the user's).
- Absorbed drafts (deleted by this PR when their rows are green): `events-listener-count-listener-arg`,
  `events-prototype-shape`, `events-remove-all-listeners-remove-listener-event`; the `events.once(1)`
  row of `buffer-alloc-events-once-arg-errors` (its Buffer rows stay); the `node:events` names of
  `builtin-function-names` (the rest stays).
