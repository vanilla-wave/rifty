---
area: runtime-js
status: draft
title: Node's stream core attaches its abort listeners to a host EventTarget, which ignores Node's kResistStopPropagation and kWeakHandler
created: 2026-11-25
why: a guest abort listener that stops propagation hides the abort from pipeline/finished/addAbortSignal (m9), and reduce's listeners are not weak on a host EventTarget (10000 reduce on one signal keep +15 MiB after GC in Chromium); the derived-signal fix reorders listeners against Node (m10) and has no path below Chromium 116
epic: node-streams-as-in-node
sources: [docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, docs/backlog/epics/node-streams-as-in-node/reference/abort-listeners/README.md, docs/backlog/epics/node-streams-as-in-node/reference/abort-listeners/results/table.txt, docs/backlog/epics/node-streams-as-in-node/reference/results/abort-variants/m9-abort-stop-propagation.txt, docs/backlog/epics/node-streams-as-in-node/reference/results/abort-variants/m10-abort-order-leak.txt]
---

## Context

Unit «abort-слушатели ядра Node на хостовом `EventTarget`» of goal node-streams-as-in-node (map).
Node's core attaches abort listeners with `kResistStopPropagation` (`internal/events/abort_listener`:
`pipeline`, `finished`, `addAbortSignal`, `compose`) and, in `operators.js:252` (`reduce`), with
`kWeakHandler` too. `map` (`operators.js:61`) does not attach a listener: it calls
`AbortSignal.any([options?.signal].filter(Boolean))` on every call, signal or not. Node's own
`EventTarget` honours both symbols; a host `EventTarget` (browser hosts) does not. In the isolate the
`EventTarget` is Node's own (unit 7, PR #472), so the problem is the browser hosts' only.

Variants:
- (A) the direct listener, as in the source (`abort_listener.js` whole); the host ignores the symbols;
- (B) a derived signal: Node's `abort_listener` listens on `AbortSignal.any([signal])` of a host signal;
- (C) one patch point in the guest realm: `EventTarget.prototype.addEventListener` understands Node's
  two internal symbols. Measured in two shapes (below: it cannot be one patch point):
  - (C) full: every listener of the realm is a wrapper;
  - (Cl) lite: only listeners carrying a symbol are;
- (D) Node's `AbortController`/`AbortSignal`/`EventTarget`/`Event`/`CustomEvent` as guest globals on
  the browser hosts too, as in the isolate.

**No decision is recorded here; the choice is the user's.** The probe (route B product bindings)
runs (A) as the measurement base. On browser hosts 8c stands on this unit (edge 8c ← AL in
`results/ownership.txt`).

## Measured in Chromium (2026-11-29)

Probe `epics/node-streams-as-in-node/reference/abort-listeners/` (README: vehicle, rerun). PR #471's
generated core and bindings (`origin/t3/stream-core-node-sources-unwired` `7c774e383`) over rifty's
runtime on main `d57f31f18`, in a Chromium page realm and a dedicated-worker realm, each set up as
`worker-entry.ts` sets up a guest realm; `today` = main's hand-written streams. Node v24.16.0 live.
Chromium 148.0.7778.96 (workspace Playwright) and 108.0.5359.29 (Playwright 1.28.1 `chromium-1033`),
each under the COI harness page (Workbench's headers) and the no-COI one (the SDK's).

Facts that collapse the matrix:
- COI = no-COI on every compared row, every variant, both versions. Page = worker on every m9/m10/
  et/events row (148). One sample per cell; two earlier full runs (on earlier C prototypes) gave the
  same lines outside C but one GC-timing cell (C, 108 no-COI, `reduce` before GC: 0 once).
- 108, page realm: no variant runs. rifty's runtime does not load in a 108 page —
  `RangeError: WebAssembly.Compile is disallowed on the main thread, if the buffer size is larger
  than 4KB` (`initSync` at `runtime-js/src/module-loader/cjs-static-exports.ts:17`; the same cause
  as `runtime-js/chromium108-sdk-sync-wasm-import`). The 108 columns below are the worker realm.
- 108, PR #471's core cannot be created: `node-streams: no primordial PromiseWithResolvers`
  (`results/runs.jsonl.noshim`). The 108 columns are with the probe's floor shim
  (`Symbol.dispose`, `Symbol.asyncDispose`, `Promise.withResolvers` defined first): a probe
  assumption, 8c's ES floor to decide.
- 108 has no `AbortSignal.any`: Node's `map` throws `TypeError: AbortSignal.any is not a function`
  on every call (no signal too) under A/B/C/Cl — a row no AL variant but D closes (8c's floor too);
  (B) falls back to the plain listener, i.e. = (A).
- The Workbench owner and the SDK sandbox were not booted for the variants. Their `today` pins
  (`tests/browser-unit/streams-scenario.spec.ts`, `tests/no-coi/streams-scenario.spec.ts`) equal the
  probe's `today` on m9's first five rows and, by error class (`TypeError`), on `m10` row 1. The
  pins' `reduce` line reads `listeners=n/a` (no Node `getEventListeners` off Node), and the uncaught
  `cb is not a function` ends their run (Workbench exit 1; SDK worker replaced), while the probe
  records it and goes on: the `map` without a signal, mirror, after-GC and `finished` rows have no
  host pin.
- Page realm: no shipped host runs guest code in one (guest realms are workers: runtime-js
  `worker-entry.ts`, the Workbench kernel and toolchain workers; ADR-0043's page-realm adapters are
  gone from the tree). The page rows say what a guest would meet if one did.

`=` equal to Node. Cells «148 / 108» where they differ.

| row | Node | today | A | B | C | Cl | D |
|---|---|---|---|---|---|---|---|
| `m9` `promises.pipeline(r, w, {signal})` after a stopping listener | `ABORT_ERR`, destroyed | `TypeError` | hangs, not destroyed | = / hangs | = | = | = |
| `m9` `finished(r, {signal})` after a stopping listener | `ABORT_ERR` | hangs | hangs | = / hangs | = | = | = |
| `m9` `addAbortSignal(signal, r)` after a stopping listener | error `ABORT_ERR`, destroyed | not destroyed | not destroyed | = / not destroyed | = | = | = |
| `m9` `readable.map(fn, {signal})` after a stopping listener | `ABORT_ERR` | hangs | = / `TypeError` | = / `TypeError` | = / `TypeError` | = / `TypeError` | = |
| `m9` `readable.map(fn)`, no signal | `ok` | = | = / throws (no `any`) | = / throws | = / throws | = / throws | = |
| `m9` `readable.reduce(fn, init, {signal})` after a stopping listener | `ABORT_ERR` | = | = | = | = | = | = |
| `m10` a guest listener added after `pipeline` sees the source destroyed | `true` | `TypeError` | = | `false` / = | = | = | = |
| `m10` a guest listener added before `pipeline` sees it not yet destroyed | `false` | `TypeError` | = | = | = | = | = |
| `m10` listeners after 10000 `reduce({signal})`, before the forced GC | 10000 | 0 | = | = | = (an earlier run read 0 once on 108 no-COI: finalized already) | = | = |
| — the same after GC | 0 | 0 | 10000 | 10000 | = | = | = |
| — heap after GC, KiB (148 / 108) | +952 | +130–147 / +164–165 | +15 364–15 378 / +17 433–17 444 | +15 357–15 374 / +17 432–17 438 | +227–245 / +350–351 | +230–241 / +361–363 | +438–440 / +464–467 |
| `m10` listeners after 40000 `finished(r, {signal})` | 0 | hangs (uncaught `cb is not a function`) | = | = | = | = | = |
| — heap after GC, KiB (148 / 108) | +62 | — | +27–30 / +47–51 | +31–34 / +52–56 | +29–33 / −132–−130 | +41–46 / −140–−116 | +37–43 / +50–52 |
| `events.addAbortListener` after a stopping listener | runs | not run | not run | not run | = | = | = |
| `events.once(…, {signal})` after a stopping listener | rejects `ABORT_ERR` | resolves late | resolves late | resolves late | = | = | = |

Heap: used JS heap after three forced GCs minus the same before the loop, one sample per cell (two
on 148); the baseline moves with what ran before (the reviewer's single-cell rerun read A +15 411,
D +568; not committed), so read magnitudes, not digits. Node's column is `process.memoryUsage().heapUsed`, Chromium's CDP
`usedSize`: not like for like across them. The review's S5 (+13.9 MiB for 40000 `finished` under B)
was not reproduced after forced GC (+31 KiB): nothing is retained; the heap before GC was not read.

EventTarget semantics with the core's options (`et.cjs`; 148 = 108 for every variant but the cells marked 108):

| row | Node | today, A, B | C | Cl | D |
|---|---|---|---|---|---|
| L1 stops; then resisting R; then L2 | L1, L1's rest, R | R never runs | = | L1, **R, L1's rest** | = |
| R before a stopping L1 | R, L1 | = | = | = | = |
| resisting `once` R, stopped, two dispatches | R once | never | = | = | = |
| resisting R with an aborted `{signal}`; removed by `removeEventListener` | not called | = | = | = | = |
| resisting capture R removed without `capture`, stopped dispatch | called | never | = | = | = |
| resisting `handleEvent` object: `this`, `currentTarget` | obj, `null` (Node's quirk) | never | obj, target | obj, target | = |
| weak R, owner dropped, after GC | removed | kept, called | = | = | = |
| weak R, owner kept, after GC | kept | = | = | = | = |
| a listener re-added after its `{signal}` removed it, then removed | not called | = | = | = | = |
| 1000 listeners removed by their `{signal}`, alive after GC | 0 | = (108: 1, every variant) | = | = | = |
| resisting plain R then resisting capture R, after a stopper | plain, capture | never | = | = | = |
| event A stopped from a nested dispatch of event B; resisting R on A | L1's rest, R | R never | = | R, L1's rest | = |
| one Event dispatched twice: a stopper, then resisting R | R, R | never | R once | R once | = |
| resisting R added during the dispatch, before a stop | stop, R | stop | stop (R never) | = | = |
| resisting `{signal}` listeners on one live signal: 1000 added + removed, 1000 `once` fired; listeners left on the signal | 2000 (weak; 1 after GC) | 0 | 0 | 0 | = |
| resisting R added between two dispatches of one Event, stopped | R | never | never | never | = |
| a plain listener added during dispatch (pinned, below) | called in the same dispatch when added before a listener not yet called | next dispatch only | next | next | = |
| dispatching the event being dispatched (pinned) | `ERR_EVENT_RECURSION` | `InvalidStateError` 11 | 11 | 11 | = |
| `structuredClone(signal)` / `postMessage(signal)` (pinned) | plain object | `DataCloneError` 25 | 25 | 25 | = |
| option getters read | `once`, `capture`, `passive`, `signal` | `capture` first | capture first | capture first | = |
| order, stopPropagation, removal during dispatch, capture-after-plain, abort event fields | Node's | = | = | = | = |

## (C): what the patch must do

`addEventListener` alone cannot see a `stopImmediatePropagation()` call nor the end of the listener
that made it, so resisting takes three patch points: `EventTarget.prototype.addEventListener`,
`removeEventListener`, `Event.prototype.stopImmediatePropagation` (`c-patch.ts`):
- registry per (target, type): the listener, capture, `once`, `signal`, resist, weak, a sequence
  number; dedupe by (listener, capture) as the host does; each option read once, in the host's order,
  the host given a fresh options object;
- the host gets a wrapper per listener (all of them in C, symbol carriers only in Cl); `once` and
  `signal` removal stay the host's; the registry follows them, a `signal`'s through its own resisting
  `abort` listener (else the registry keeps every `{signal}`-removed listener alive, and a re-added
  one cannot be removed — both found by the review in the first prototype);
- per Event, per dispatch: the entries called, which entry stopped it, the sequence number at the
  dispatch's start; a new dispatch of the same Event is recognised by an entry running twice;
- the stopping entry is the innermost wrapper running for that Event (a stop from a nested dispatch of
  another event);
- `stopImmediatePropagation`: the host's, then the resisting listeners of the current target not yet
  called and registered before the dispatch began, in registration order (Chromium's order on a
  standalone target and Node's, measured: `et.cjs` capture rows): in C after the stopping listener
  returns, in Cl at once (inside the stop call); a
  stopping listener the patch did not wrap (an `onabort` handler, one added before the patch) is
  rescued at once in both;
- a rescued listener's throw goes to `reportError`;
- weak: the wrapper holds the listener through `WeakRef`, the owner holds it (`WeakMap`, Node's
  `objectToWeakListenerMap`), a `FinalizationRegistry` removes the host listener — works on 108
  (`WeakRef`/`FinalizationRegistry` present; after-GC rows above).

What a guest observes (`obs.cjs`, 148 = 108 but B's rows):
- `addEventListener`, `removeEventListener`, `stopImmediatePropagation`: `toString()` is JS source,
  not `[native code]` (Node's are JS too); `name`, `length`, not-constructible, property descriptor
  equal the native ones;
- frames between a listener and `dispatchEvent`: C 2 (wrappers), Cl 0 (= native), D 3, Node 2;
- C: every listener in the realm is a wrapper (DevTools shows the wrapper) — were a guest to run in
  a page realm, the page's DOM listeners too; their behaviour (capture/bubble, `once`,
  `{signal}`, `handleEvent`, `stopPropagation`, `stopImmediatePropagation`) equals today in C and Cl;
- a guest wrapping `addEventListener` and forwarding every argument: the core still resists (C, Cl,
  D, Node; B on 148 only; A and 108's B hang); a guest replacement forwarding only `(type, listener, capture)`: the core's
  options are lost and `pipeline` hangs in Node, A, C, Cl and D alike; B resolves (`ABORT_ERR`) on
  148 — B differs from Node there;
- measured limit of the three-method patch: on a target that is not a DOM node, Chromium keeps an
  Event's stop flag after its dispatch (148 and 108: `cancelBubble` still `true`, setting it `false`
  changes nothing), and dispatching that Event again calls no listener — so the patch never runs.
  The DOM spec unsets the flags at the dispatch's end; on a DOM element Chromium does (the listener
  runs again). Node keeps the flag too (a plain listener is not called again) but calls its resisting
  listeners. Closing it takes a fourth patch point (`dispatchEvent`). Only code that re-dispatches
  its own stopped Event meets it; the core does not;
- known limits of the prototype (by reading, not measured): the rescue handles a target's own
  listeners only (DOM nodes in a tree, with capture and bubble phases, not covered); an Event
  dispatched again after a dispatch no one stopped, then stopped before any wrapped listener ran,
  keeps the earlier dispatch's calls and does not rescue them;
- not measured: cross-realm targets (an iframe's), `passive`, a throwing listener that also stops (its
  report order against the rescue).

## (D): where a host object meets Node's classes

Measured with Node's classes as the realm's globals (`bound.cjs`, `obs.cjs`; 148 = 108, page = worker
unless named). Every row here is `today` = host behaviour; D's line:
- `fetch(url)` with no signal: `TypeError: Failed to execute 'fetch' …: Failed to read the 'signal'
  property from 'RequestInit'` — rifty's guest `fetch` (`runtime-js/builtins/fetch/network.ts`)
  hands its `Request`'s signal, now Node's, to the native `fetch`. Every guest `fetch` fails.
- host target `addEventListener(type, f, {signal})` (`MessagePort`, the global, a page element):
  `TypeError` (`signal` not an `AbortSignal`). Were a guest to run in a page realm, the embedding
  app's own such calls too.
- host target `dispatchEvent(new Event(…))`/`new CustomEvent`: `TypeError: parameter 1 is not of
  type 'Event'`; page element too.
- `ReadableStream#pipeTo(ws, {signal})`: rejects `TypeError` (today and Node: `AbortError`).
- `instanceof EventTarget`: `MessagePort`, `BroadcastChannel`, `Worker`, the global, `document.body`,
  `XMLHttpRequest` → `false` (Node: `true` for its ports and channels); host signals (a `Request`'s)
  stay `true` only because the guest `Request` is rifty's.
- host events reaching a guest listener (`MessageEvent` of a port or `Worker`, `WebSocket` `error`):
  `instanceof Event` `false`.
- `new EventTarget().dispatchEvent(new MessageEvent(…))`: `ERR_INVALID_ARG_TYPE` (Node: dispatched).
- equal to Node under D and not under C/Cl: `structuredClone`/`postMessage` of a signal, the
  EventTarget rows only D closes (a listener added during dispatch, the recursion error, option getter
  order, `handleEvent`'s `currentTarget`, re-dispatch), `abort()`'s default reason message (Node's
  `This operation was aborted`; host: `signal is aborted without reason`, declared row
  `abort-signal-default-reason`), and on 108 `AbortSignal.any` (absent under every host-signal
  variant, so feature detection reads `any=undefined` there). Equal under every variant on 148:
  `AbortSignal.any`/`timeout`, the reason's `DOMException` class (host's, `instanceof` true) and
  code, `toString` tag, ctor name, `throwIfAborted`, `srcElement`, `returnValue`.
- `fetch(url, {signal})` aborted (every variant but D): rejects `AbortError` 20 with the host's text,
  `signal is aborted without reason` on 148, `The user aborted a request.` on 108 (Node: `This
  operation was aborted`).
- unchanged by D (rifty gaps, not this unit's): `util.inspect(signal)` `AbortSignal {}` (rifty's
  inspect reads no `inspect.custom`, ADR-0579), `timers/promises` rejecting with the reason
  (`runtime-js/signal-apis-as-node`), `Readable.fromWeb` `signal` a NotImplementedError.
- not measured: `navigator.locks`/`IndexedDB`/`WebTransport`/`EventSource` with `{signal}`; Node
  classes installed after rifty modules captured host ones (here they were installed first); a
  library's `instanceof AbortSignal` against a host signal it gets from a host API.

Making D usable takes two kinds of bridge. Where rifty's code stands between (its `fetch`: undici's
`Request` makes `new AbortController()` from the global at call time, `fetch/generated/classes.js`,
and `network.ts` hands that signal to the native `fetch` — installing the classes later would not
avoid it), rifty translates Node signals to host ones. Where the guest calls the browser directly —
a host target's `addEventListener({signal})`/`dispatchEvent(new Event)`, `instanceof EventTarget`,
`pipeTo({signal})` — no rifty code is in between: bridging means patching the host prototypes or
`Symbol.hasInstance` (C's kind of patch, with C's observability costs), one per API. The other
direction too: host events reaching Node's classes (`dispatchEvent(host MessageEvent)` →
`ERR_INVALID_ARG_TYPE`; `instanceof Event` `false`); a `Symbol.hasInstance` bridge would let Node's
dispatch run on a host event whose getters ignore Node's internal state — not measured.

## Costs

Bytes over PR #471's core (`results/size.txt`; esbuild-minified, the rest of rifty external; not a
product build — 8c measures the consumer-bundle delta):

| | raw | gzip |
|---|---|---|
| A (core + bindings, 8c's base) | 120 617 | 37 764 |
| B over A | +216 | +36 |
| C/Cl over A (`c-patch.ts`) | +3 592 | +1 662 |
| D over A (PR #472's two files + bindings + node-blob for `internal/webidl` + node-errors) | +45 401 | +15 685 |
| — of which node-blob (webidl + Blob + File) | 17 504 | 6 775 |

Time per operation, ns (`bench.cjs`, median of 5 × 20000; `results/bench.jsonl`, Chromium 148 COI,
the final prototype, under the heavy-run lock, load average 5.0–5.7 from other work: read as
ratios; `table.txt`'s bench lines ran unlocked):

| | Node | today | A | B | C | Cl | D |
|---|---|---|---|---|---|---|---|
| add + remove, plain listener (page / worker) | 184 | 349 / 195 | 204 / 202 | 204 / 194 | 829 / 829 | 285 / 211 | 144 / 184 |
| add + remove, the core's options | 184 | 674 / 367 | 366 / 376 | 366 / 373 | 613 / 568 | 777 / 822 | 176 / 181 |
| new controller, 2 listeners, `abort()` | 4 563 | 6 269 / 5 002 | 5 655 / 5 234 | 5 538 / 5 073 | 6 929 / 8 192 | 6 982 / 6 790 | 1 081 / 983 |
| page DOM element add + remove | — | 240 | 226 | 224 | 804 | 260 | 258 |

C's wrapper taxes every listener in the realm (×4 on a plain add/remove over A, the page's DOM
listeners too); Cl's pass-through costs ×1.0–1.4 on plain listeners and ×2.1 on the core's own;
D's JS `EventTarget` is faster than the host's for guest-made targets and leaves DOM listeners native.

## What each row means for a program

- `m9` pipeline/finished/addAbortSignal after a stopping listener: code whose own `'abort'` listener
  calls `stopImmediatePropagation()` — rare in Node code (an «I handled the cancel» listener on a
  shared signal; libraries that wrap abort handling). Its user sees the cancelled pipeline never
  settle (a hang: the request or CLI step never finishes) and the streams never destroyed (file
  handles, sockets held). A and 108's B: hang; today: `promises.pipeline` with a signal throws at
  once on every call, a loud failure.
- `m9` `map`: on 108 under A/B/C every `readable.map()` throws — any program using the iterator
  helpers on streams fails there, signal or not; on 148 a cancelled `for await` over `map` ends.
- `m10` order: cleanup code in an abort listener added after `pipeline` that reads `r.destroyed`
  («already closed? skip») reads `false` under B on 148 (Node `true`): it closes twice or logs a
  spurious error.
- `m10` `reduce` listeners: a long-lived signal shared by many operations — a server's or CLI's
  shutdown signal passed to every `reduce` — grows ~1.5 KiB per call that is never returned (A, B:
  +15 MiB per 10000, after GC); a long-running process runs out of memory. Node, C, D: flat.
- `m10` `finished`: no retention after GC in any variant.
- rifty's `events.addAbortListener`/`once`: same program kind as `m9`: the cleanup registered
  through them does not run, or `once` resolves with a late event instead of rejecting.
- D's boundaries: any program that calls `fetch` (every HTTP client, npm-style tooling) fails on
  every request; code that passes a signal to a browser API fails; were a guest to run in a page
  realm, the app around it would break too.

## Candidates as trade-offs

- (A): no mechanism. Programs: the m9 hangs and the `reduce` leak, worse than today's loud
  `TypeError` on `promises.pipeline`. Divergence: as the table. Upkeep: none. Cannot ship as is
  (fault-classes: never a hang).
- (B): ~10 lines in the generated `abort_listener`. Programs: m9 = Node on 148; m10 order wrong
  (B3); `reduce` leak as A; on 108 = A (hangs). Upkeep: an edit of Node's source (a declared
  adaptation). Does not fix `reduce` (its listener is not `abort_listener`'s).
- (C) full: a 3.6 KB realm patch of three prototype methods, a registry, a wrapper per listener.
  Programs: every m9/m10/events row = Node on 148 and on 108's worker realm (`map` on 108 aside);
  everything else today's host semantics. Divergence: three non-native `toString`s, 2 stack frames per
  listener, every listener of the realm wrapped, add/remove ×4 (costs). Upkeep: depends on
  Chromium's at-target dispatch order, on `stopImmediatePropagation` being the only immediate stop, on
  how Chromium keeps or clears the stop flag after a dispatch (non-DOM: kept, against the spec), on
  `reportError`; re-measure (`et.cjs`, `obs.cjs`) on Chromium upgrades.
- (Cl) lite: the same file, wrappers only for symbol carriers. Programs: = C, but a stopping
  listener's code after its `stopImmediatePropagation()` runs after the core's listener (Node: before).
  That is B3's class (a guest listener reading `r.destroyed` against Node) but needs a listener that
  both stops and then reads what the core changed. Divergence: three non-native `toString`s; every
  `addEventListener`/`removeEventListener`/`stopImmediatePropagation` call of the realm passes through
  JS (×1.0–1.4 on a plain add/remove, ×2.1 on the core's); no frames, no wrapper for listeners without the symbols. Upkeep: as C.
- (D): +45 KB raw / +15.7 KB gzip, PR #472's module reused. Programs: every core row = Node and
  Node's EventTarget semantics for guest-made targets; but every `fetch` fails and every browser API
  taking a signal or an event breaks (boundaries above) until each is bridged, the direct ones only by
  patching host prototypes. Upkeep: a bridge per boundary, growing with each browser API rifty exposes.

Recommendation (agent's, not a decision): (Cl). It makes every measured core and events row Node's on
148 and on 108's worker realm (with the floor shim; `map` on 108 aside, which no variant but D fixes),
wraps only listeners that carry Node's symbols,
adds 1.7 KB gzip, and leaves browser APIs as they are. Weak where:
- one ordering row differs from Node (the stopping listener's rest after the rescue; B3's class,
  narrower); C closes it at the price of wrapping every listener in the realm;
- the symbols are not private: a guest wrapping `addEventListener` sees the core's options object
  and can read them with `Object.getOwnPropertySymbols`, as in Node;
- every call of the three methods in the realm goes through the patch (×1.0–1.4), and their `toString` is
  not native;
- it is a probe: the review found five bugs in the first prototype (four fixed, rows in `et.cjs`; the
  re-dispatch row is a limit of the three-method patch, above), and one leak the fix itself added
  (fixed, row «one live `{signal}`»); the
  rows not measured in (C) above, fault rows (a throwing rescued listener) and the Workbench/SDK hosts
  themselves are 8c's to prove;
- it rests on Chromium dispatch details that a Chromium upgrade can change (a re-run of `et.cjs` per
  upgrade);
- 108 (whatever is chosen): `map` needs an `AbortSignal.any` for host signals and the core needs
  8c's ES floor (8c's floor both); rifty's runtime does not load in a 108 page realm at all (no
  shipped guest runs there);
- the guest-visible EventTarget differences pinned below stay (only D closes them, at D's cost).

Open fork — owner: user, for browser hosts only (map §Open questions): the candidates above and what
each row means for a program. The isolate globals question is answered (unit 7: Node's classes as
isolate globals); it does not decide (D) on browser hosts.

## Pinned today on browser hosts

Node-file rows, Workbench and SDK (`tests/browser-unit/fixtures/node-file-programs.ts`, owner this
item; D changes each to Node's): `event-target-listener-added-during-dispatch`,
`event-target-dispatch-recursion`, `abort-signal-structured-clone`. Already pinned: `m9`/`m10` whole
(`streams-scenario` specs, owners 8c and AL), `events-add-abort-listener-stop-propagation`,
`events-once-signal-stop-propagation`, `events-add-abort-listener-throw`.

## Not verified

- the variants inside the Workbench owner and the SDK sandbox (the probe's realms only; `today`
  checked against both hosts' pins);
- Chromium 109–147 other than via 108 and 148;
- heap before GC (but the listener counts); memory beyond one sample per cell; bench at load 0 and a bench under the lock on 108 (`table.txt`'s 108 bench lines ran unlocked);
- (B) and (C) with Node's `compose` and the web adapters; `events-add-abort-listener-throw` under C/D.

## In-process measurements (2026-11-25)

`reference/results/abort-variants/` (`run.mjs` `ONLY=m9`/`m10`, Node host): A = `rifty-inproc-Bp`,
B = `rifty-inproc-Bp-derived`, D approximated by `rifty-inproc-B`. Chromium agrees with them on every
m9/m10 row they share.

## Open findings (review round 4)

Carried verbatim from the manager's review of PR #450, round 4 (2026-11-25); owner = this unit.
Measured status after each (2026-11-29, Chromium).

- B3: «производный `AbortSignal.any([signal])` срабатывает **после** всех слушателей исходного —
  гостевой слушатель, зарегистрированный после `pipeline`, видит `r.destroyed === false` (у Node
  `true`)». Measured on 148 (`m10` row 1, B: `false`); on 108 B falls back to A (`true`).
- B2, S5: «`reduce`/`map` вешают слушатель прямо на исходный сигнал с `kWeakHandler`/
  `kResistStopPropagation`, которые хостовый `EventTarget` игнорирует, — зависание остаётся, а
  слушатели копятся (10⁴ завершённых `reduce` → 10 000 слушателей; `finished(r, {signal})` ×4·10⁴ →
  +13,9 MiB против +0,3 у Node)». Measured: `reduce` 10000 listeners kept after GC, +15 MiB (A, B);
  `map` uses `AbortSignal.any`, not a listener (it does not hang on 148 in A); `finished` ×40000
  retains nothing after GC in any variant.
- S6: «дыра 108–115» — Chromium 108–115 has no `AbortSignal.any`, so (B) has no path there.
  Measured on 108: B = A; and Node's `map` throws under every host-signal variant.
- The manager's framing: «Корень один: ядро Node рассчитано на собственный `EventTarget` Node. В
  isolate он и будет собственным (единица 7) — там всё точно; проблема только в браузерных хостах.»

## Guest `events.addAbortListener` (PR #455)

- rifty's `events.addAbortListener` cannot pass Node's `kResistStopPropagation`, so an earlier listener's `stopImmediatePropagation()` hides the abort on every host, in-process included; in the isolate it is gone since unit 7 (PR #472, ADR-0579 §4: the binding passes Node's symbol); browser hosts as before. Pinned: `packages/runtime-js/src/builtins/events-add-abort-listener.test.ts`, node-file row `events-add-abort-listener-stop-propagation`.
- Workbench and SDK: a throw from its listener on a later abort reaches `uncaughtException` inside `abort()` (`uncaughtException: …` before the code after it); Node's `EventTarget` rethrows on a later tick (in-process = Node). Pinned: node-file row `events-add-abort-listener-throw`.

## Challenge

challenge: 2026-11-25 — none (child of a goal; premise in goal §Challenge)
