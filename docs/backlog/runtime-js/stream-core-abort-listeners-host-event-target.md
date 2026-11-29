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
  two internal symbols. It cannot be one patch point (below); measured in three shapes:
  - (C) full: every listener of the realm is a wrapper;
  - (Cl) lite: only listeners carrying a symbol are;
  - (Cs) lite, scoped: the listener methods patched on `AbortSignal.prototype` only;
- (D) Node's `AbortController`/`AbortSignal`/`EventTarget`/`Event`/`CustomEvent` as guest globals on
  the browser hosts too, as in the isolate; (Df) the same plus one bridge at rifty's own `fetch`.

**No decision is recorded here; the choice is the user's.** The probe (route B product bindings)
runs (A) as the measurement base. On browser hosts 8c stands on this unit (edge 8c ← AL in
`results/ownership.txt`).

## Measured in Chromium (2026-11-29)

Probe `epics/node-streams-as-in-node/reference/abort-listeners/` (README: vehicle, rerun). PR #471's
generated core and bindings (`origin/t3/stream-core-node-sources-unwired` `7c774e383`) over rifty's
runtime at this branch's `60168834e` (main `784e4398c` merged), in a Chromium page realm and a
dedicated-worker realm, each set up as `worker-entry.ts` sets up a guest realm; `today` = rifty's
hand-written streams. Node v24.16.0 live. Chromium 148.0.7778.96 (workspace Playwright) and
108.0.5359.29 (Playwright 1.28.1 `chromium-1033`), each under the COI harness page (Workbench's
headers) and the no-COI one (the SDK's). One batch (`results/runs.jsonl`, 65 records: Node + 64
cells, one sample each), made by the README recipe end to end on the final prototype.

Facts that collapse the matrix:
- COI = no-COI on every compared row, every variant, both versions. Page = worker on every
  m9/m10/et/events row (148). 148 = 108 but the cells marked «148 / 108».
- 108, page realm: no variant runs. rifty's runtime does not load in a 108 page —
  `RangeError: WebAssembly.Compile is disallowed on the main thread, if the buffer size is larger
  than 4KB` (`initSync()` at `runtime-js/src/module-loader/cjs-static-exports.ts:40`; the same cause
  as `runtime-js/chromium108-sdk-sync-wasm-import`). The 108 columns are the worker realm.
- 108, PR #471's core cannot be created: `node-streams: no primordial PromiseWithResolvers`
  (`results/runs.jsonl.noshim`). The 108 columns are with the probe's floor shim
  (`Symbol.dispose`, `Symbol.asyncDispose`, `Promise.withResolvers` defined first): a probe
  assumption, 8c's ES floor to decide.
- 108 has no `AbortSignal.any`: Node's `map` throws `TypeError: AbortSignal.any is not a function`
  on every call (no signal too) under every host-signal variant; only D/Df (Node's `any`) avoid it
  (8c's floor otherwise). (B) falls back to the plain listener there, i.e. = (A).
- The Workbench owner and the SDK sandbox were not booted for the variants. Their `today` pins
  (`tests/browser-unit/streams-scenario.spec.ts`, `tests/no-coi/streams-scenario.spec.ts`) equal the
  probe's `today` on m9's first five rows and, by error class (`TypeError`), on `m10` row 1. The
  pins' `reduce` line reads `listeners=n/a` (no Node `getEventListeners` off Node), and the uncaught
  `cb is not a function` ends their run (Workbench exit 1; SDK worker replaced), while the probe
  records it and goes on: the `map` without a signal, mirror, after-GC and `finished` rows have no
  host pin.
- Where a variant would be installed: in the guest's worker realm, by a module the worker bundle
  evaluates before `worker-entry.ts`'s static imports (so every runtime module sees the patched
  prototypes or Node's classes). No shipped host runs guest code in a page realm (guest realms are
  workers: runtime-js `worker-entry.ts`, the Workbench kernel and toolchain workers, the SDK's
  toolchain worker; ADR-0043's page-realm adapters are gone from the tree). The page rows say what a
  guest would meet if one did.

`=` equal to Node. Cells «148 / 108» where they differ.

| row | Node | today | A | B | C | Cl | Cs | D | Df |
|---|---|---|---|---|---|---|---|---|---|
| `m9` `promises.pipeline(r, w, {signal})` after a stopping listener | `ABORT_ERR`, destroyed | `TypeError` | hangs, not destroyed | = / hangs | = | = | = | = | = |
| `m9` `finished(r, {signal})` after a stopping listener | `ABORT_ERR` | hangs | hangs | = / hangs | = | = | = | = | = |
| `m9` `addAbortSignal(signal, r)` after a stopping listener | error `ABORT_ERR`, destroyed | not destroyed | not destroyed | = / not destroyed | = | = | = | = | = |
| `m9` `readable.map(fn, {signal})` after a stopping listener | `ABORT_ERR` | hangs | = / `TypeError` | = / `TypeError` | = / `TypeError` | = / `TypeError` | = / `TypeError` | = | = |
| `m9` `readable.map(fn)`, no signal | `ok` | = | = / throws (no `any`) | = / throws | = / throws | = / throws | = / throws | = | = |
| `m9` `readable.reduce(fn, init, {signal})` after a stopping listener | `ABORT_ERR` | = | = | = | = | = | = | = | = |
| `m10` a guest listener added after `pipeline` sees the source destroyed | `true` | `TypeError` | = | `false` / = | = | = | = | = | = |
| `m10` a guest listener added before `pipeline` sees it not yet destroyed | `false` | `TypeError` | = | = | = | = | = | = | = |
| `m10` listeners after 10000 `reduce({signal})`, before the forced GC | 10000 | 0 | = | = | = | = | = | = | = |
| — the same after GC | 0 | 0 | 10000 | 10000 | = | = | = | = | = |
| — heap after GC, KiB (148 / 108) | +957 | +130–154 / +134–156 | +15 363–15 388 / +17 428–17 438 | +15 357–15 374 / +17 435–17 459 | +360–375 / +490 | +364–375 / +489–490 | +363–373 / +490–491 | +433–439 / +468 | +434–438 / +466–468 |
| `m10` listeners after 40000 `finished(r, {signal})` | 0 | hangs (uncaught `cb is not a function`) | = | = | = | = | = | = | = |
| `events.addAbortListener` after a stopping listener | runs | not run | not run | not run | = | = | = | = | = |
| `events.once(…, {signal})` after a stopping listener | rejects `ABORT_ERR` | resolves late | resolves late | resolves late | = | = | = | = | = |
| one function added plainly and through `events.addAbortListener`: calls on abort; after `removeEventListener` | 1; 0 | = | = | = | = | **2; 1** | **2; 1** | = | = |

Heap: used JS heap after three forced GCs minus the same before the loop, one sample per cell; the
baseline moves with what ran before (the review's single-cell reruns read A +15 411, D +568), so read
magnitudes. Node's column is `process.memoryUsage().heapUsed`, Chromium's CDP `usedSize`: not like for
like. The `finished` heap deltas are noise (148: +26–47 KiB every variant, Node +57; 108: −139 to
+55, the baseline moving; a review rerun read A +233): no retention after GC in any variant. The
review's S5 (+13.9 MiB for 40000 `finished` under B) was not reproduced after forced GC.

EventTarget semantics with the core's options (`et.cjs`; 148 = 108 but marked cells; Df = D on every
row). Cs patches only `AbortSignal.prototype`: rows on a plain `EventTarget` read as today there.

| row | Node | today, A, B | C | Cl | Cs | D |
|---|---|---|---|---|---|---|
| on a signal: L1 stops; then resisting R; then L2 | L1, L1's rest, R | R never runs | = | L1, **R, L1's rest** | as Cl | = |
| R before a stopping L1 | R, L1 | = | = | = | = | = |
| resisting `once` R, stopped, two dispatches | R once | never | = | = | never | = |
| resisting R with an aborted `{signal}`; removed by `removeEventListener` | not called | = | = | = | = | = |
| resisting capture R removed without `capture`, stopped dispatch | called | never | = | = | never | = |
| resisting `handleEvent` object, rescued: `this`, `currentTarget` | obj, `null` (Node's quirk) | never | obj, target | obj, target | never | = |
| a rescued plain resisting listener: `eventPhase`, `currentTarget` | 0, not the target | never | 2, target | 2, target | never | = |
| a rescued `passive` resisting listener calls `preventDefault()` | ignored | not run | **applied** | **applied** | not run | = |
| weak R, owner dropped, after GC | removed | kept, called | = | = | kept | = |
| weak R, owner kept, after GC | kept | = | = | = | = | = |
| 10000 weak resisting listeners, one owner kept: listeners after GC | 1 (one per owner) | 10000 | = | = | 10000 | = |
| 100 targets, each with a removed weak listener whose callback stays alive: targets alive after GC | 1 | = | = | = | = | = |
| 10000 dropped targets, each with a `{signal}` listener on one live signal: targets alive, listeners on it, after GC | 0, 0 | = | = | = | = | = |
| a listener re-added after its `{signal}` removed it, then removed | not called | = | = | = | = | = |
| 1000 listeners removed by their `{signal}`, alive after GC | 0 | = / 1 | = / 1 | = / 1 | = / 1 | = / 1 |
| resisting `{signal}` listeners on one live signal: 1000 added + removed, 1000 `once` fired; listeners left on it | 2000 (weak; 1 after GC) | 0 | 0 | 0 | 0 | = |
| resisting plain R then resisting capture R, after a stopper | plain, capture | never | = | = | never | = |
| event A stopped from a nested dispatch of event B; resisting R on A | L1's rest, R | R never | = | R, L1's rest | R never | = |
| one Event dispatched twice: a stopper, then resisting R | R, R | never | R once | R once | never | = |
| resisting R added between two dispatches of one Event, stopped | R | never | never | never | never | = |
| resisting R added during the dispatch before a stop (nothing wrapped ran earlier) | stop, R | stop | stop | = (by accident: the dispatch is first seen at the stop) | stop | = |
| resisting R1; L0 adds resisting R2; L1 stops | R1, stop, R2 | R1, stop | R1, stop | R1, stop | R1, stop | = |
| a stopper that throws, then resisting R: order with the error report | L1's rest, R, after dispatch, error | L1's rest, error, after dispatch | L1's rest, R, error, after dispatch | R, L1's rest, error, after dispatch | as today | = |
| a function passed as options, then `removeEventListener(type, f)`; a `capture` getter on remove | removed; read once | = | = | = | = | = |
| a plain listener added during dispatch (pinned, below) | called in the same dispatch when added before a listener not yet called | next dispatch only | next | next | next | = |
| dispatching the event being dispatched (pinned) | `ERR_EVENT_RECURSION` | `InvalidStateError` 11 | 11 | 11 | 11 | = |
| `structuredClone(signal)` / `postMessage(signal)` (pinned) | plain object | `DataCloneError` 25 | 25 | 25 | 25 | = |
| option getters read | `once`, `capture`, `passive`, `signal` | `capture` first | capture first | capture first | capture first | = |
| order, stopPropagation, removal during dispatch, capture-after-plain, abort event fields | Node's | = | = | = | = | = |

In Cl, under a throwing stopper the core's rescued listener — and its own throw, if it throws — runs
inside the guest's `stopImmediatePropagation()` call.

## (C): what the patch must do, what it costs

`addEventListener` alone cannot see a `stopImmediatePropagation()` call nor the end of the listener
that made it, so resisting takes three patch points: `addEventListener`, `removeEventListener`
(`EventTarget.prototype`; `AbortSignal.prototype` in Cs), `Event.prototype.stopImmediatePropagation`
(`c-patch.ts`):
- registry per (target, type): the listener, capture, `once`, `signal`, resist, weak, a sequence
  number; dedupe by (listener, capture) as the host does; each option read once, in the host's order,
  the host given a fresh options object; a function as options is a dictionary (WebIDL);
- the host gets a wrapper per listener (all of them in C, symbol carriers only in Cl/Cs); `once` and
  `signal` removal stay the host's; the registry follows a `signal` through its own resisting
  `abort` listener, weak on the target (as Node's own `{signal}` listener), removed with the entry;
- per Event, per dispatch: the entries called, which entry stopped it, the sequence number at the
  dispatch's start; a new dispatch of the same Event is recognised by an entry running twice; the
  stopping entry is the innermost wrapper running for that Event;
- `stopImmediatePropagation`: the host's, then the resisting listeners of the current target not yet
  called and registered before the dispatch began, in registration order (Chromium's order on a
  standalone target and Node's): in C after the stopping listener returns, in Cl/Cs at once (inside
  the stop call); a stopping listener the patch did not wrap is rescued at once in all three; a
  rescued listener's throw goes to `reportError`;
- weak: the wrapper holds the listener through `WeakRef`; the owner holds one listener (Node's
  `objectToWeakListenerMap.set`); the `FinalizationRegistry` holds the entry weakly and is
  unregistered when the entry goes — nothing in the registry keeps a target alive (target-lifetime
  rows above). Works on 108 (`WeakRef`/`FinalizationRegistry` present).

Found in two review rounds and the outside review, fixed in the prototype, rows in `et.cjs` (the
table shows the fixed prototype): a re-added listener that could not be removed, `{signal}`-removed
listeners kept alive, a stop from a nested dispatch lost, capture-first rescue order, a cleanup
listener per `{signal}` listener kept on a live signal, every weak listener kept by its owner (S1a),
a removed weak listener keeping its target (S1b), C's `{signal}` cleanups keeping their targets
(S1c), the `capture` getter read twice on remove, a function as options read as `capture: true`.

Costs and divergences that stay (inherent to the patch shape):
- Cl/Cs: a listener without Node's symbols is the host's, so the same function added plainly and with
  the symbols is two registrations (rifty's `events.addAbortListener` passes the guest's own
  function with them): called twice, one left after `removeEventListener`. Only C (wrapping every
  listener) avoids it;
- a rescued listener sees `eventPhase` 2 and `currentTarget` = the target (Node: 0, not the target;
  the host's event state is live) and its `preventDefault()` applies even when `passive` (no per-call
  passive flag without wrapping the Event);
- resisting listeners added during the dispatch are not rescued (the host's list is fixed at the
  dispatch's start; Node walks its live list); the row marked «by accident» passes only because Cl
  first sees the dispatch at the stop;
- on a target that is not a DOM node, Chromium keeps an Event's stop flag after its dispatch (148 and
  108: `cancelBubble` stays `true`; setting it `false` changes nothing), and dispatching that Event
  again calls no listener, so no patch of these three methods runs. The DOM spec unsets the flags at
  the dispatch's end; on a DOM element Chromium does. Node keeps the flag too but calls its resisting
  listeners again. Closing it takes a fourth patch point (`dispatchEvent`). Only code that
  re-dispatches its own stopped Event meets it; the core does not;
- C: every listener of the realm is a wrapper (DevTools shows the wrapper; 2 stack frames per
  listener); were a guest to run in a page realm, the page's DOM listeners too — their behaviour
  (capture/bubble, `once`, `{signal}`, `handleEvent`, `stopPropagation`, `stopImmediatePropagation`)
  equals today in C, Cl and Cs; C's `{signal}` listeners each put one weak cleanup listener on the
  signal while they live (by construction, not counted; Node's do the same; the host's put none);
- Cs: `AbortSignal.prototype` gets own `addEventListener`/`removeEventListener` (the host's are
  inherited), so a guest wrapping `EventTarget.prototype.addEventListener` no longer sees signal
  registrations (`obs.cjs`: «wrapper saw false»), and a guest replacement there no longer reaches
  them (the core resists where Node, A, C, Cl and D hang);
- the engine facts the patch rests on, carried as asserting CI rows on the 148 and 108 lanes for as
  long as the patch exists (today `et.cjs`/`obs.cjs` print and assert nothing, under a directory
  deleted when done): at-target order = registration order on a non-DOM target, capture included;
  the stop flag staying set after dispatch on a non-DOM target; `stopImmediatePropagation` the only
  immediate stop; `reportError` routing a rescued listener's throw. D has no such dependency.

What a guest observes (`obs.cjs`, 148 = 108 but B's rows):
- the patched methods' `toString()` is JS source, not `[native code]` (Node's are JS too); `name`,
  `length`, not-constructible, property descriptor equal the native ones; Cs leaves
  `EventTarget.prototype`'s methods native;
- frames between a listener and `dispatchEvent`: C 2, Cl/Cs 0 (= native), D 3, Node 2;
- a guest wrapping `addEventListener` and forwarding every argument: the core still resists (C, Cl,
  D, Node, B on 148; Cs resists without the wrapper seeing it; A and 108's B hang); a guest replacement
  forwarding only `(type, listener, capture)`: the core's options are lost and `pipeline` hangs in
  Node, A, C, Cl and D alike; B on 148 and Cs resolve — they differ from Node there;
- not measured: cross-realm targets (an iframe's), DOM trees (capture and bubble phases) under the
  patch, a zone.js-style patcher loaded after it.

## (D): where a host object meets Node's classes

Measured with Node's classes as the realm's globals (`bound.cjs`, `obs.cjs`; 148 = 108, page = worker
unless named). Every row here is `today` = host behaviour; D's line (Df's where it differs):
- `fetch(url)`, signal or not: `TypeError: Failed to execute 'fetch' …: Failed to read the 'signal'
  property from 'RequestInit'`. Cause, one seam in rifty's code: undici's `Request` makes
  `new AbortController()` from the global at call time (`fetch/generated/classes.js`) and
  `network.ts:186` hands that signal to the native `fetch` (installing the classes later would not
  avoid it). Df bridges that seam (`d/fetch-bridge.ts`, 357 B raw / 262 B gzip: a Node signal becomes
  a host one that aborts with it): `fetch` resolves, and an aborted `fetch` rejects with Node's
  `This operation was aborted` (every other variant: the host's text).
- host target `addEventListener(type, f, {signal})` (`MessagePort`, the global, a page element):
  `TypeError` (`signal` not an `AbortSignal`). In Node `MessagePort`/`BroadcastChannel` are Node
  `EventTarget`s and this works; today it works. Were a guest to run in a page realm, the embedding
  app's own such calls too.
- host target `dispatchEvent(new Event(…))`/`new CustomEvent`: `TypeError: parameter 1 is not of
  type 'Event'`; page element too.
- `ReadableStream#pipeTo(ws, {signal})`: rejects `TypeError` (today and Node: `AbortError`).
- `instanceof EventTarget`: `MessagePort`, `BroadcastChannel`, `Worker`, the global, `document.body`,
  `XMLHttpRequest` → `false` (Node: `true` for its ports and channels); a `Request`'s signal stays
  `true` only because the guest `Request` is rifty's.
- host events reaching a guest listener (`MessageEvent` of a port or `Worker`, `WebSocket` `error`):
  `instanceof Event` `false`; `new EventTarget().dispatchEvent(new MessageEvent(…))`:
  `ERR_INVALID_ARG_TYPE` (Node: dispatched).
- equal to Node under D and not under C/Cl/Cs: `structuredClone`/`postMessage` of a signal, the
  EventTarget rows only D closes (a listener added during dispatch, the recursion error, option
  getter order, a rescued listener's `currentTarget`/`eventPhase`, re-dispatch, passive), `abort()`'s
  default reason message (host: `signal is aborted without reason`, declared row
  `abort-signal-default-reason`), and on 108 `AbortSignal.any`. Equal under every variant on 148:
  `AbortSignal.any`/`timeout`, the reason's `DOMException` class (host's, `instanceof` true) and code,
  `toString` tag, ctor name, `throwIfAborted`, `srcElement`, `returnValue`.
- `fetch(url, {signal})` aborted (every variant but Df): rejects `AbortError` 20 with the host's
  text, `signal is aborted without reason` on 148, `The user aborted a request.` on 108.
- unchanged by D (rifty gaps, not this unit's): `util.inspect(signal)` `AbortSignal {}` (rifty's
  inspect reads no `inspect.custom`, ADR-0579), `timers/promises` rejecting with the reason
  (`runtime-js/signal-apis-as-node`), `Readable.fromWeb` `signal` a NotImplementedError.
- not measured: `navigator.locks`/`IndexedDB`/`WebTransport`/`EventSource` with `{signal}`; Node
  classes installed after rifty modules captured host ones; a library's `instanceof AbortSignal`
  against a host signal it gets from a host API; D's other boundaries were read, not re-run, by the
  outside review.

The rest of D's boundaries have no rifty code in between: the guest calls the browser directly. A
bridge there means patching host prototypes or `Symbol.hasInstance` (C's kind of patch, with C's
observability costs), one per API; and the other direction too (host events into Node's classes),
where a `Symbol.hasInstance` bridge would let Node's dispatch run on a host event whose getters
ignore Node's internal state — not measured.

## Costs

Bytes over PR #471's core (`results/size.txt`; esbuild-minified, the rest of rifty external; not a
product build — 8c measures the consumer-bundle delta):

| | raw | gzip |
|---|---|---|
| A (core + bindings, 8c's base) | 120 617 | 37 764 |
| B over A | +216 | +36 |
| C/Cl/Cs over A (`c-patch.ts`, one file) | +4 138 | +1 856 |
| D over A (PR #472's two files + bindings + node-blob for `internal/webidl` + node-errors) | +45 401 | +15 685 |
| — of which node-blob (webidl + Blob + File) | 17 504 | 6 775 |
| — of which `node-errors.ts` (the isolate's error texts; 8c's core carries its own `internal/errors` slice, so a product D could share one) | 4 123 | 2 023 |
| Df over D (`d/fetch-bridge.ts`) | +357 | +262 |

Install, the call alone (`setup.installCallMs`, module already loaded; per realm, every cell): C, Cl,
Cs 0.1–0.6 ms; D, Df 1.3–2.4 ms. The recorded `installMs` (3–8 ms; D 0.4–1.1 s) includes the dev
server's module fetches, not a product cost.

Time per operation (`bench.cjs`, median of 5 × 20000, ns; `results/bench-{1,2,3}.jsonl`: three
repetitions, Chromium 148 COI, under `flock -w 900` — whether each held the lock was not recorded —
at load average 13.9–25.3 from other work). As a ratio to A, the range over the three runs; A itself
194–242 ns plain, 360–514 ns with the core's options, 5.4–6.5 µs for a controller + 2 listeners +
`abort()`; Node 151–161, 175–187, 4.2–4.3 µs:

| ratio to A (page / worker) | today | B | C | Cl | Cs | D | Df |
|---|---|---|---|---|---|---|---|
| add + remove, plain listener | ×1.0–1.5 / ×1.0–1.1 | ×1.0–1.1 / ×1.2–1.4 | ×4.0–4.5 / ×4.3–4.8 | ×1.4–1.7 / ×1.4–2.1 | ×1.4–1.7 / ×1.4–3.0 | ×0.7–1.1 / ×0.7–1.5 | ×0.7–0.8 / ×0.7–0.8 |
| add + remove, the core's options | ×1.0–1.5 / ×0.8–1.1 | ×0.7–1.0 / ×1.1–1.2 | ×1.3–2.1 / ×1.3–1.5 | ×1.9–2.9 / ×1.7–2.2 | ×1.8–3.4 / ×1.6–2.7 | ×0.5–0.6 / ×0.4–0.7 | ×0.3–0.7 / ×0.4–0.5 |
| new controller, 2 listeners, `abort()` | ×0.9–1.0 / ×0.9–1.0 | ×1.0–1.2 / ×0.9–1.2 | ×1.3–1.4 / ×1.4–1.6 | ×1.2–1.6 / ×1.2–1.3 | ×1.2–1.3 / ×1.3–1.6 | ×0.2 / ×0.2 | ×0.2 / ×0.2 |
| page DOM element add + remove | ×0.6–1.1 | ×1.0–1.1 | ×2.6–4.8 | ×1.4–1.5 | ×1.0–1.1 | ×1.1–1.4 | ×1.1–1.2 |

C's wrapper taxes every listener of the realm (×4–5 on a plain add/remove, a page's DOM listeners
too); Cl's pass-through costs a small constant factor on every listener call (×1.4–2.1 plain, up to
×2.9 with the core's options at this load); Cs leaves non-signal targets native (DOM ×1.0–1.1); D's
JS `EventTarget` is faster than the host's for guest-made targets and leaves DOM listeners native.

## What each row means for a program

- `m9` pipeline/finished/addAbortSignal after a stopping listener: code whose own `'abort'` listener
  calls `stopImmediatePropagation()` — rare in Node code (an «I handled the cancel» listener on a
  shared signal; libraries that wrap abort handling). Its user sees the cancelled pipeline never
  settle (a hang: the request or CLI step never finishes) and the streams never destroyed (file
  handles, sockets held). A and 108's B: hang; today: `promises.pipeline` with a signal throws at
  once on every call, a loud failure.
- `m9` `map`: on 108 under every host-signal variant every `readable.map()` throws — any program
  using the iterator helpers on streams fails there, signal or not; on 148 a cancelled `for await`
  over `map` ends.
- `m10` order: cleanup code in an abort listener added after `pipeline` that reads `r.destroyed`
  («already closed? skip») reads `false` under B on 148 (Node `true`): it closes twice or logs a
  spurious error. Cl/Cs's ordering row is the same class, narrower: only code in the stopping listener
  after its stop call sees the core's work already done.
- `m10` `reduce` listeners: a long-lived signal shared by many operations — a server's or CLI's
  shutdown signal passed to every `reduce` — grows ~1.5 KiB per call that is never returned (A, B:
  +15 MiB per 10000, after GC); a long-running process runs out of memory. Node, C, Cl, Cs, D: flat.
- `m10` `finished`: no retention after GC in any variant.
- rifty's `events.addAbortListener`/`once`: same program kind as `m9`: the cleanup registered
  through them does not run, or `once` resolves with a late event instead of rejecting.
- Cl/Cs's double registration: code that adds its own abort handler both directly and through
  `events.addAbortListener` (rare) runs it twice.
- D's boundaries: without Df's bridge, any program that calls `fetch` (every HTTP client, npm-style
  tooling) fails on every request; with it, `fetch` works. Either way, code that passes a signal or
  an `Event` to a browser API (a `MessagePort`/`BroadcastChannel`/`WebSocket` listener with
  `{signal}`, `pipeTo({signal})`, `dispatchEvent` on a host target) gets a `TypeError` where Node
  and today work.

## Candidates as trade-offs

- (A): no mechanism. Programs: the m9 hangs and the `reduce` leak, worse than today's loud
  `TypeError` on `promises.pipeline`. Upkeep: none. Cannot ship as is (fault-classes: never a hang).
- (B): ~10 lines in the generated `abort_listener`. Programs: m9 = Node on 148; m10 order wrong
  (B3); `reduce` leak as A; on 108 = A (hangs). Upkeep: an edit of Node's source (a declared
  adaptation). Does not fix `reduce` (its listener is not `abort_listener`'s).
- (C) full: a 4.1 KB realm patch of three prototype methods, a registry, a wrapper per listener.
  Programs: every m9/m10/events row = Node on 148 and on 108's worker realm (`map` on 108 aside).
  Divergence: the inherent rows above (rescued listener's event state and `passive`, added-during-
  dispatch, re-dispatch), three non-native `toString`s, 2 stack frames per listener, every listener
  of the realm wrapped, add/remove several times slower (costs). Upkeep: the four engine facts as
  asserting CI rows on both lanes; a Chromium upgrade that changes one breaks the patch.
- (Cl) lite: the same file, wrappers only for symbol carriers. Programs: = C, but the stopping
  listener's rest runs after the core's listener (Node: before) and a function added plainly and with
  the symbols runs twice. Divergence: C's inherent rows minus the frames; three non-native
  `toString`s; every `addEventListener`/`removeEventListener`/`stopImmediatePropagation` call of the
  realm passes through JS (a small constant factor). Upkeep: as C.
- (Cs) lite, scoped to `AbortSignal.prototype`: Programs: = Cl on every core and events row; other
  targets stay fully native. Divergence: Cl's, plus own listener methods on `AbortSignal.prototype`
  that a guest wrapping or replacing `EventTarget.prototype.addEventListener` no longer reaches.
  Upkeep: as C.
- (D): +45 KB raw / +15.7 KB gzip (2 KB of it shareable with 8c), PR #472's module reused, the same
  classes as the isolate. Programs: every core row = Node, `map` on 108 included, and Node's
  EventTarget semantics for guest-made targets; but every `fetch` fails, and every browser API taking
  a signal or an event breaks (boundaries above), including Node-working code on `MessagePort`/
  `BroadcastChannel`. Upkeep: a bridge per boundary.
- (Df): D + 357 B at rifty's `fetch`: `fetch` = Node, its abort reason included. The direct
  browser-API boundaries stay broken (`TypeError` where Node and today work) until each gets a
  host-prototype bridge — C's kind of patch, on more prototypes.

Recommendation (agent's, not a decision): (Cl), unchanged after the corrections. It makes every
measured core and events row Node's on 148 and on 108's worker realm (with the floor shim; `map` on
108 aside, which only D fixes), keeps listeners without Node's symbols the host's, adds 1.9 KB gzip,
and replaces no working behaviour with a throw — D/Df do (host-target `{signal}`, `dispatchEvent`,
`pipeTo`: working in Node and today, `TypeError` under D), which the fidelity rules forbid without a
bridge per API, and those bridges are host-prototype patches. Cs is the narrower alternative (other
targets fully native), traded against signals no longer reaching a guest's `EventTarget.prototype`
wrapper. Weak where:
- two rows differ from Node by construction: the stopping listener's rest after the rescue (B3's
  class, narrower), and the double registration of one function added plainly and with the symbols;
  C closes both at the price of wrapping every listener in the realm;
- the rescued listener's event state (`eventPhase`, `currentTarget`, `passive`), resisting listeners
  added during the dispatch, and a re-dispatched stopped Event differ from Node in C, Cl and Cs alike;
- the symbols are not private: a guest wrapping `addEventListener` sees the core's options object
  and can read them with `Object.getOwnPropertySymbols`, as in Node;
- it rests on four Chromium engine facts that the project carries as asserting CI rows on the 148
  and 108 lanes for as long as the patch exists — D has no such dependency;
- it is a probe: three review rounds found and fixed ten defects in it (listed above); cross-realm
  targets, DOM trees under the patch, zone.js-style patchers after it, fault rows beyond the throw
  order, and the Workbench/SDK hosts themselves are 8c's to prove;
- 108 (whatever is chosen): `map` needs an `AbortSignal.any` for host signals and the core needs 8c's
  ES floor; rifty's runtime does not load in a 108 page realm at all (no shipped guest runs there);
- the guest-visible EventTarget differences pinned below stay (only D closes them, at D's cost).

Open fork — owner: user, for browser hosts only (map §Open questions): the candidates above and what
each row means for a program. The isolate globals question is answered (unit 7: Node's classes as
isolate globals); it does not decide (D) on browser hosts.

## Pinned today on browser hosts

Node-file rows, Workbench and SDK (`tests/browser-unit/fixtures/node-file-programs.ts`, owner this
item; D changes each to Node's; each records Node's line in `nodeStdout`, asserted against live
Node, and its rifty pin must still differ from it): `event-target-listener-added-during-dispatch`,
`event-target-dispatch-recursion`, `abort-signal-structured-clone`. Already pinned: `m9`/`m10` whole
(`streams-scenario` specs, owners 8c and AL), `events-add-abort-listener-stop-propagation`,
`events-once-signal-stop-propagation`, `events-add-abort-listener-throw`.

## Not verified

- the variants inside the Workbench owner and the SDK sandbox (the probe's realms only; `today`
  checked against both hosts' pins);
- Chromium 109–147 other than via 108 and 148;
- heap before GC (but the listener counts); more than one sample per cell; bench at load 0 and on 108;
- cross-realm targets, DOM trees under the patch, zone.js-style patchers loaded after it;
- D's boundaries other than `fetch` re-run by the outside review (read only); the D bridges other than
  Df's;
- consumer-bundle byte deltas (8c's product build);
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
