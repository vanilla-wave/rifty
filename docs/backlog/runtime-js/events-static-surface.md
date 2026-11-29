---
area: runtime-js
status: draft
title: node:events static surface
created: 2026-06-20
why: rifty's events module lacks Node's statics (`on`, `getEventListeners`, `get/setMaxListeners`, `listenerCount`, `errorMonitor`, …) and node:events is NOT in the loud-stub catch-all, so they are a silent `undefined`.
user_story: As a CLI/node:test author, I want events.on() async-iter + the EventEmitter statics, but today the events factory silently lacks them so for-await/AbortSignal idioms throw "not a function" with no loud stub.
sources: [docs/research/node-parity-gaps-unbacklogged-2026-06-20.md §3, docs/backlog/runtime-js (misc-stubs AsyncResource stance)]
epic: isolate-guest-web-api
blocked_by: [distribution/isolate-stream-core-abort-controller]
code: [packages/runtime-js/src/builtins/index.ts, packages/io/src/event-emitter.ts, packages/runtime-js/src/builtins/misc-stubs.ts, packages/runtime-js/src/builtins/events.ts]
---

## Context

events factory (`builtins/index.ts`) exports only `EventEmitter`+`once`+`addAbortListener` (+ the two `kMaxEventTargetListeners*` symbols, PR #472). NOT in `node-builtins-loud-stub` catch-all (enumerates tls/dns/readline/…, never `events`) → missing members = bare `undefined`, not loud throw. Instance methods + symbols already exist.

| feature · since | possible path if rifty's own code (see Question) | anchor |
|---|---|---|
| `events.on(emitter,name[,opts])` AsyncIterableIterator · v13.6 | buffered queue + Promise resolvers on `on/off`; AbortSignal ends | new |
| `EventEmitter.errorMonitor` symbol · v13.6 | `static errorMonitor=Symbol`; fire first in `emit('error')`, then throw-if-unhandled | new |
| captureRejections opt + static default + `nodejs.rejection` · v13.4 | `emit()`: thenable listener → `.catch`→`[captureRejectionSymbol]`/`emit('error')` | event-emitter.ts:13,18 |
| `events.getEventListeners` · v15.2 | delegate instance `listeners`; an EventTarget's listeners (Node reads its `kEvents`: `1` for one `abort` listener, measured) | event-emitter.ts:171 |
| `events.getMaxListeners` static · v19.9 | wrap instance `getMaxListeners` | event-emitter.ts:196 |
| `events.setMaxListeners(n,...targets)` · v15.4 | no-target→`defaultMaxListeners`; else loop | event-emitter.ts:17 |
| `events.listenerCount` static (dep) · v0.9 | wrap instance `listenerCount` | event-emitter.ts:163 |
| `events.EventEmitterAsyncResource` · v17.4 | subclass wrapping `emit` in `runInAsyncScope` | misc-stubs.ts:43 |

## Stream core's dependency on `EventEmitter` (PR #471, 2026-11-26)

Facts for the user's question «take Node's `lib/events.js` whole» (asked; no choice here). Node
v24.16.0's stream core (8a, `packages/io/src/streams/node/generated/`) imports only
`const EE = require('events')` (`internal/streams/legacy.js:9`, `readable.js:44`, `writable.js:45`).
Measured by the stream-core differential (`tests/integration/node-streams-differential.test.ts`:
live Node / the core on Node's bindings / the core on rifty's, in-process, one rifty `process`);
each differing row is pinned there with this item as owner. Neighbours, same root, linked here:
`runtime-js/events-prototype-shape` (the `_events` store), `runtime-js/events-listener-count-listener-arg`,
`runtime-js/events-once-wrapper-bind`.

| core dependency point | differential row | rifty today |
|---|---|---|
| `EE.call(this, opts)`, `Stream.prototype` → `EE.prototype` (`legacy.js:12,14`) | `e4` chain | equal |
| `this._events ??= { … }` pre-shaped by the constructors (`readable.js:326`, `writable.js:394`, `duplex.js:68`) | `e4` store, `p2` ×3 | the store is never used: `_eventsCount` `undefined` |
| `Stream.prototype.eventNames` walks `this._events` (`legacy.js:98`) | `p2` ×3, `e4` legacy | `[]` on every core stream (Node `["data","foo"]`); `new Stream().eventNames()` throws `Reflect.ownKeys called on non-object` (Node `[]`) |
| `listenerCount(ev)` (`destroy.js:261`, `legacy.js:63`, `readable.js:1029,1143,1180,1208`) | matrices | equal |
| `listenerCount(ev, fn)` (Node v24: counts `fn` only) | `e4` | `2` (Node `1`) |
| `prependListener`, and its `_events` fallback (`legacy.js:111-123`) | `e4` pipe prepends | equal; the fallback is not reached (rifty has the method) |
| unhandled `'error'`: Node's `emit` throws with `Emitted 'error' event on Readable instance at:`; a non-Error → `ERR_UNHANDLED_ERROR` `Unhandled error. ('str')` | `e1`, `e2` stderr | `Error: boom` without the `Emitted` line; non-Error `Error: Unhandled 'error' event: str` |
| `EE.errorMonitor` | `e4` | the monitor is not called |
| `captureRejections: true` + `EE.captureRejectionSymbol` (the core defines `[captureRejectionSymbol]` on both prototypes) | `e4` | an async listener's rejection reaches `unhandledRejection`, not `'error'` |
| `MaxListenersExceededWarning` (11 pipes into one source) | `e3` | `console.warn` text without `[PassThrough]`/`MaxListeners is 10`, no `'warning'` event; `setMaxListeners(-1)` does not throw (Node `ERR_OUT_OF_RANGE`) |
| statics `EE.on`, `getEventListeners` | `e4`, `m10` ×2 | `undefined`; `m10`'s listener counts read `n/a` |
| `once` wraps through the live `Function.prototype.bind` | none since PR #468 (`p1` bind throws first in rifty's fs) | rifty's `once` builds no bound wrapper (`events-once-wrapper-bind`) |
| `emit`'s live `slice`, `Map.prototype.get/set/delete` | `p1` | `runtime-js/post-guest-paths-use-replaceable-intrinsics` |

Size of the alternative: `lib/events.js` 36 113 B raw / 9 111 B gzip; with its two internal files
not vendored by 8a (`internal/fixed_queue.js` 4 486 / 1 193, `internal/events/symbols.js` 147 /
133) 10 153 B gzip of source (minified bundle bytes not measured). Beyond 8a's slices it reads
`internal/errors` `ERR_UNHANDLED_ERROR`, `genericNodeError`, `kEnhanceStackBeforeInspector`;
`internal/util` `spliceOne`; `internal/util/inspect` `identicalSequenceRange`; `validateNumber`;
`internal/event_target` `isEventTarget`/`kEvents` (a binding); `async_hooks` (for
`EventEmitterAsyncResource`, lazily); `internal/events/abort_listener` is already vendored.

### Update 2026-11-26 (unit `distribution/isolate-stream-core-abort-controller`, PR #472)

Carrier of part of I3 of goal `isolate-guest-web-api` (`events.on` with `signal`, the statics) with
`runtime-js/signal-apis-as-node`; after unit 7 (manager's decision, 2026-11-26). PR #472 made
`events.once(emitter, name, options)` Node's `lib/events.js` `once` on every host (`options.signal`,
EventTarget emitters, parity `events/once-signal`) and added `EventEmitter.kMaxEventTargetListeners`/
`kMaxEventTargetListenersWarned`; `once(signal)` is done (its table row removed).

Measured 2026-11-26, isolate `runCode` on PR #472 vs Node v24.16.0, `Object.getOwnPropertyNames(require('events'))`:
- isolate: `EventEmitter, addAbortListener, captureRejectionSymbol, defaultMaxListeners, kMaxEventTargetListeners, kMaxEventTargetListenersWarned, length, name, once, prototype`;
- Node: `EventEmitter, EventEmitterAsyncResource, addAbortListener, captureRejectionSymbol, captureRejections, defaultMaxListeners, errorMonitor, getEventListeners, getMaxListeners, init, kMaxEventTargetListeners, kMaxEventTargetListenersWarned, length, listenerCount, name, on, once, prototype, setMaxListeners, usingDomains`.

| call (Node v24.16.0) | Node | isolate, PR #472 |
|---|---|---|
| `events.on(ee,'x',{signal})`, `abort()` while iterating | `AbortError [ABORT_ERR]`, `cause` = reason | `TypeError: events.on is not a function` |
| `events.getEventListeners(signal,'abort').length` (one listener added) | `1` | `TypeError: … is not a function` |
| `events.setMaxListeners(1, eventTarget); getMaxListeners(eventTarget)` | `1` | `TypeError: … is not a function` |

Pinned: `packages/isolate-host/tests/abort-event-target.test.ts` (`typeof events.on`, …). Streams goal row `m10` «listeners left … reduce({signal})» needs `getEventListeners` here and Node's weak operator listeners (8c): rifty in-process with Node's `getEventListeners` gives `0`, Node `10000` (`node-streams-as-in-node/reference/results/m10-abort-order-leak.txt`).

What Node's stream core (unit `runtime-js/stream-core-node-sources-unwired`, 8a, PR #471) takes from
`require('events')` — its author's answer (2026-11-26, Node v24.16.0 vendored sources):
- only `const EE = require('events')`, whole, in `internal/streams/legacy.js:9`, `readable.js:44`,
  `writable.js:45`; no destructuring; it reads none of `once`/`on`, `errorMonitor`,
  `getEventListeners`, `kCapture`, `kMaxEventTargetListeners(Warned)`, `get/setMaxListeners`
  (`addAbortListener` is its own `internal/events/abort_listener`);
- `EE.call(this, opts)` (`legacy.js:12`), `ObjectSetPrototypeOf(Stream.prototype, EE.prototype)`
  (`legacy.js:14`), `EE.captureRejectionSymbol` (`readable.js:372`, `writable.js:1129`), instance
  `listenerCount`, `prependListener`, `on/once/emit/removeListener`;
- it relies on Node's `EventEmitter` internals: constructors pre-create `this._events ??= {…}`
  (`readable.js:326`, `writable.js:394`, `duplex.js:68`); `Stream.prototype.eventNames` walks
  `this._events` (`legacy.js:98-106`: `[]` on rifty's `_listenersMap` emitter, Node
  `["data","foo"]`; pinned in 8a's `p2-emitter-store.cjs`, owner `runtime-js/events-prototype-shape`);
  the `prependListener` fallback writes `_events` (`legacy.js:118-123`), not reached (rifty has the
  method).

## Question

- (open, not decided) The surface as rifty's own code over its `EventEmitter`, or Node's
  `lib/events.js` whole through the same pinned-source pipeline (ADR-0574; the stream core's
  generator) — which also brings Node's `_events` store the stream core reads
  (`runtime-js/events-prototype-shape`).

## Options or Next

After the Question: parity-first per row (a failing parity test against live Node, then the implementation), whichever carrier is chosen. EventEmitterAsyncResource: the AsyncResource/ALS ceiling applies either way.

## Reversibility

REVERSIBLE — recorded in this backlog item. EventEmitterAsyncResource sync-scope subset = doc-as-built, not a hidden gap; full async-context propagation stays a separate ALS ceiling.

## Decisions

- 2026-11-29 — the user (manager thread cf2ae711; goal `node-streams-as-in-node` §Decisions carries the words): `node:events` becomes Node v24.16.0's `lib/events.js` whole, through the Node-sources conveyor, before the stream core is wired (unit E of that goal's map). «Options or Next» above (hand-written wrappers, feature by feature) is superseded; this item is the base of that unit's contract at pickup.
