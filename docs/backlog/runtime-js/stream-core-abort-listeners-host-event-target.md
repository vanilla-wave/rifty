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

**Decided (2026-12-11, user via manager thread `5a0ba59d`) and Cs shipped:** on browser hosts, take
the patch family scoped to `AbortSignal.prototype` (**Cs**), **on the condition that its two open
retention paths are closed** (if not, return to the user with D/Df). Both paths (a) and (b) are
closed and verified under forced GC on Chromium 148, Chromium 108, and live Node v24.16.0
(`packages/io/src/abort-signal-patch.ts`, installed in `packages/runtime-js/src/worker-entry.ts` and
`packages/runtime-js/src/ipc/install-process.ts`, never in the isolate guest).

- **Shipped under Cs:** `events.addAbortListener`, `events.once(…, { signal })`, `util.aborted`,
  `stream.addAbortSignal`, and `readable.map({ signal })` now resist `stopImmediatePropagation()`
  on browser hosts. In-process, `installAbortSignalPatch()` observes Node 24's own
  `{signal}` cleanup on a disposable target and signal, verifies resistance and binds both keys
  without changing prototypes. The Node pre-entry hook and differential install it explicitly.
  The generated stream core's
  `internal/event_target` binding (`packages/io/src/streams/node/bindings.ts`) reads the bound
  `kResistStopPropagation`/`kWeakHandler` symbols; all four Chromium engine facts are asserted on
  the blocking 148 COI + no-COI lanes and 108 worker floor (`tests/browser-floor/es-floor-worker.spec.ts`).
  The manual SDK page checks them after boot (108 stops earlier at the synchronous Wasm import).
  All 8 structure/path mutants are caught in the blocking Node `unit` lane
  (`packages/io/src/abort-signal-patch.test.ts`) and on Chromium 108
  (`tools/checks/abort-signal-patch-probe.mjs`), 6 of 8 on Chromium 148 (Blink 148 holds `{signal}`
  strongly until removal, masking `entry.signal` and the direct `unlinkMany(target, cleanup)` path
  there). Fresh resisting `once` waves plateau around 270 KiB, consistent with the raw
  `WeakMap` control. This isolates one cost, not the full historical `rv4` program on a kept
  target with unique event names.
- **Remainder (why this item remains):**
  1. Host `EventTarget` gaps outside Cs (browser hosts keep the host's `EventTarget`):
     `getEventListeners(t)`/`listenerCount(t)` throwing `TypeError`, `getMaxListeners(t)` before
     `setMaxListeners` throwing `ERR_INVALID_ARG_TYPE`, no EventTarget MaxListeners warning,
     `events-add-abort-listener-throw` synchronous `uncaughtException` timing on Workbench/SDK, and
     plain-`EventTarget` / `AbortSignal` host differences (`event-target-listener-added-during-dispatch`,
     `event-target-dispatch-recursion`, `abort-signal-structured-clone`, Cs declared divergences).
     Reusing an unstopped Event for a second, stopped dispatch can skip a newly registered
     resisting listener under Cs. Real controller aborts dispatch a fresh event.
  2. `m9` `promises.pipeline` with `{signal}` and `finished` after a stopping listener wait for
     8c-b (wiring Node's stream core on browser hosts). Since #770, the production Workbench
     pre-entry hook and guest builtins share the symbols (`tests/e2e-prod/node-events-copies.spec.ts`).
  3. `AbortSignal.any` internal shim for Chromium 108 (own small follow-up PR for the core's
     binding).

Historical measurement study (2026-11-29) preserved below for provenance.

## Measured in Chromium (2026-11-29)

Probe `epics/node-streams-as-in-node/reference/abort-listeners/` (README: vehicle, rerun). PR #471's
generated core and bindings (`origin/t3/stream-core-node-sources-unwired` `7c774e383`) over rifty's
runtime at main `eedba8c99`, in a Chromium page realm and a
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
  (`tests/browser-unit/streams-scenario-*.spec.ts`, `tests/no-coi/streams-scenario.spec.ts`) equal the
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
| — the same after GC (one sample per cell; 0 in three batches, reviewers' reruns flipped a cell by one object) | 0 | 0 | 10000 | 10000 | = | = | = | = | = |
| — heap after GC, KiB (148 / 108) | +950 | +131–153 / +158–163 | +15 365–15 377 / +17 431–17 438 | +15 358–15 372 / +17 412–17 439 | +360–375 / +491 | +363–372 / +492–493 | +363–373 / +493 | +438–445 / +471–479 | +437–441 / +468–469 |
| `m10` listeners after 40000 `finished(r, {signal})` | 0 | hangs (uncaught `cb is not a function`) | = | = | = | = | = | = | = |
| `events.addAbortListener` after a stopping listener | runs | not run | not run | not run | = | = | = | = | = |
| `events.once(…, {signal})` after a stopping listener | rejects `ABORT_ERR` | resolves late | resolves late | resolves late | = | = | = | = | = |
| one function added plainly and through `events.addAbortListener`: calls on abort; after `removeEventListener` | 1; 0 | = | = | = | = | **2; 1** | **2; 1** | = | = |

Heap: used JS heap after three forced GCs minus the same before the loop, one sample per cell; the
baseline moves with what ran before (the review's single-cell reruns read A +15 411, D +568), so read
magnitudes. Node's column is `process.memoryUsage().heapUsed`, Chromium's CDP `usedSize`: not like for
like. The `finished` heap deltas are noise (148: +27–47 KiB every variant, Node +63; 108: −136 to
+48, the baseline moving; a review rerun read A +233): no retention after GC in any variant. The
review's S5 (+13.9 MiB for 40000 `finished` under B) was not reproduced after forced GC.

EventTarget semantics with the core's options (`et.cjs`; 148 = 108 but marked cells; Df = D on every
row). Cs patches the listener methods on `AbortSignal.prototype` only: rows on a plain `EventTarget`
read as today there; its rows on a signal (the first) run Cl's code path and are inferred from Cl,
not measured separately (`m9`/`m10`/events above are measured).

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
| 1000 listeners removed by their `{signal}`, alive after GC (one sample per cell: 148 0, 108 1 in the last two batches, every variant and `today` alike; on an earlier prototype C read 1000 on 108) | 0 | = / 1 | = / 1 | = / 1 | = / 1 | = / 1 |
| resisting `{signal}` listeners on one live signal: 1000 added + removed, 1000 `once` fired; listeners left on it | 2000 (weak; 1 after GC) | 0 | 0 | 0 | 0 | = |
| resisting plain R then resisting capture R, after a stopper | plain, capture | never | = | = | never | = |
| event A stopped from a nested dispatch of event B; resisting R on A | L1's rest, R | R never | = | R, L1's rest | R never | = |
| one Event dispatched twice: a stopper, then resisting R | R, R | never | R once | R once | never | = |
| resisting R added between two dispatches of one Event, stopped | R | never | never | never | never | = |
| resisting R added during the dispatch before a stop (nothing wrapped ran earlier) | stop, R | stop | stop | = (by accident: the dispatch is first seen at the stop) | stop | = |
| resisting R1; L0 adds resisting R2; L1 stops | R1, stop, R2 | R1, stop | R1, stop | R1, stop | R1, stop | = |
| a stopper that throws, then resisting R: order with the error report | L1's rest, R, after dispatch, error | L1's rest, error, after dispatch | L1's rest, R, error, after dispatch | R, L1's rest, error, after dispatch | as today | = |
| a function passed as options, then `removeEventListener(type, f)`; a `capture` getter on remove | removed; read once | = | = | = | = | = |
| a plain listener added during dispatch (record below) | called in the same dispatch when added before a listener not yet called | next dispatch only | next | next | next | = |
| dispatching the event being dispatched (record below) | `ERR_EVENT_RECURSION` | `InvalidStateError` 11 | 11 | 11 | 11 | = |
| `structuredClone(signal)` / `postMessage(signal)` (record below) | plain object | `DataCloneError` 25 | 25 | 25 | 25 | = |
| option getters read | `once`, `capture`, `passive`, `signal` | `capture` first | capture first | capture first | capture first | = |
| order, stopPropagation, removal during dispatch, capture-after-plain, abort event fields | Node's | = | = | = | = | = |

In Cl, under a throwing stopper the core's rescued listener — and its own throw, if it throws — runs
inside the guest's `stopImmediatePropagation()` call.

## Lifetime: what each variant keeps alive (outside round 2)

`programs/life.cjs`: each row makes 100 of one thing the patch can hold, drops the strong references,
forces three GCs and counts survivors (`WeakRef`). One sample per cell; Chromium 148 and 108, page (148)
and worker, COI and no-COI (all equal but where marked); Node beside. Every cell = Node but:

| row | Node | today, A, B, C, Cl, Cs | D, Df |
|---|---|---|---|
| signals dropped, each the `{signal}` of a listener on a kept target (plain or resisting), not aborted | 1 | **100** on 148, 1 on 108 (on 148 the host itself keeps the signal while the registration lives, which masks the patch; on 108, where the host keeps none, C/Cl/Cs keep none either) | 1 |
| weak owners dropped, target kept: listeners alive | 1 | **100** today, A, B, Cs (host strong; Cs does not patch a plain `EventTarget`); C and Cl = 1 | 1 |

Rows that equal Node in every variant that patches the target: targets dropped under a plain,
resisting, weak, `{signal}` or resisting-`{signal}` listener; the same listeners added then removed,
the listener dropped; a saved abort Event with 100 streams dropped (`addAbortSignal`, streams alive
1); a fired resisting `once` callback. **Not for Cs**: every row but the streams one runs on
`new EventTarget()`, which Cs does not patch, so those rows read the host there and show nothing about
Cs. The outside reviewers' rows on signal targets read as Node under Cs where listeners are added and
removed, owners dropped or signals dropped (`rv3` rows 5, 5b, 5c), and do not for a collected
`{signal}` (below).

Non-discriminating, not counted: «saved Events, resisting listeners and their targets dropped after a
stopped dispatch» reads 100 in every column, Node included — the saved Event holds its target, which
holds its listeners, in any engine, so no hold of the patch can show in it (the `states` mutant does
not move it).

Per structure of the patch, by mutation (`life-mutants.mjs`: each re-introduces one strong hold into
`c-patch.ts` and reruns the rows under **C** on a worker, Chromium 148 and 108;
`results/life-mutants.txt`). What this shows is scoped to C. Rerun by the outside review on 108
(`reviewers-round-3/lead/mut-Cl-108.txt`, `mut-Cs-108.txt`): under Cl 6 of 6 caught; under Cs 2 of 6 —
the entry's `signal`, `finalizer`, `manyOwners` and `owners` are NOT caught, the rows being on targets
Cs does not patch. Not run: Cl and Cs on 148, any page realm. The `states` mutant changes `ran` and
`stoppedBy` together, so `stoppedBy` alone is not shown as covered. A mutant shows that a row would
see that hold; it does not show that the rows cover every way to reach it — they did not:

| structure made to hold strongly | Chromium 148 | Chromium 108 | the main row(s) that grew (full list: `results/life-mutants.txt`) |
|---|---|---|---|
| `states` (per-dispatch state: entries in a `Set`, the stopping entry strongly) | caught | caught | saved abort Events with streams dropped; fired `once` callbacks (1 → 100) |
| an entry's `signal` | not seen: the host itself keeps the signal (100 already) | caught | signals dropped, `{signal}` of a listener on a kept target (1 → 100) |
| `finalizer` holding the entry, never unregistered | caught | caught | weak resisting targets/listeners, weak owners dropped (1 → 100) |
| `manyOwners` never pruned | caught | caught | `{signal}` listeners added then removed (1 → 100) |
| `owners` keeping every listener | caught | caught | weak resisting listeners added then removed (1 → 100) |
| `registry` held by a realm-wide set | caught | caught | every row that drops a target or a listener |

### Open: two holding paths the probe does not see (outside round 3)

Found separately by both outside reviewers, at the committed `c-patch.ts`, and **not fixed** (no more
patch rounds on throwaway code). Their programs and outputs as received:
`reference/abort-listeners/reviewers-round-3/`. Single launches, COI worker, one sample per cell.

(a) **A signal collected before its listener goes.** `drop()` unlinks the `{signal}` cleanup only if
the signal's `WeakRef` still resolves; once the signal is collected, `manyOwners` keeps cleanup → entry
→ listener for the target's life. Opened by outside round 2's fix (the weak `signal`). 100 listeners,
controllers dropped, GC, then removed or (`once`) fired, GC; callbacks alive on **108**:

| registration, kept target | Node | today | C | Cl | Cs | record |
|---|---|---|---|---|---|---|
| plain `{signal}`, removed, plain target | 1 | 1 | **100** | 1 | 1 | `rv3` 2 |
| plain `once` `{signal}`, fired, plain or signal target | 1 | 0 | **100** | 0 | 0 | `rv3` 2b, 2c |
| resisting `{signal}`, removed, plain target | 1 | 1 | **100** | **100** | 1 | `rv3` 2 |
| resisting `once` `{signal}`, fired, plain target | 1 | 0 | **100** | **100** | 0 | `rv3` 2b |
| resisting `{signal}` on a signal target, removed or `once` fired | 1 | 0 (`once`) | **100** | **100** | **100** | `rv3` 2c, `signal-target108` |

On 148 every cell is 0–1: the host keeps the signal, which masks the path. 109–147 not run. Reach: in
C any guest `{signal}` listener on a long-lived target. In Cl and Cs only resist + `{signal}` on one
registration; the reviewer read the core and every `resistingOnceOptions()` caller and found none that
passes `signal`, so shipped code does not reach it there (by reading; the callers: `events.ts:37,108,117`,
`io/src/streams/readable.ts:1391,1501`, the options object `io/src/node-event-target-symbols.ts`, which has
no `signal`); a guest that copies the symbols can.

(b) **Empty per-type buckets are never deleted.** `drop()` splices the type's array and leaves it and
its key on the target's map; Node deletes the type on `removeEventListener` (its source). 100 types
added and removed on a kept signal target: 100 of 100 buckets alive with 0 listeners under C, Cl and
Cs, 148 and 108 (`signal-target148`, `signal-target108`; the counter sees the patch's own Maps, so the
0 it prints for Node, today and Df means «none to count», not a measurement of theirs). Heap, KiB, 20 000 unique types on one kept target, 148:

| program | Node | today | C | Cl | Cs | record |
|---|---|---|---|---|---|---|
| plain add + remove | +40 | +70 | **+1255** | +86 | +70 | `rv3` 1 |
| plain `once` add + dispatch | +2503 | +3 | **+1035** | +3 | +3 | `rv3` 1b |
| rifty's `events.once(target, name)`, fired | +2490 | +82 | **+1512** | **+1501** | +82 | `rv4` |
| the same with `{signal}`, aborted | +182 | +18 | **+1044** | **+1046** | **+574** | `rv4` |

53–77 B per event name for the target's life, from the rows that isolate this path (the first three;
108, plain add + remove: C +1401, today +134).
**Cl reaches this through shipped code**: `runtime-js/src/builtins/events.ts:108` passes the symbols for
any event name on an `EventTarget`. In fairness, Node itself keeps more in the two fired rows (+2490,
+2503). The last row does not isolate the path: Cs, which does not patch that target, reads +574 there
from a cause not isolated, and Cl and C patch the signals too, so part of their +1046 and +1044 may be
that same cause.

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
  unregistered when the entry goes. Works on 108 (`WeakRef`/`FinalizationRegistry` present);
- retention: the contract «nothing the patch holds outlives what the host holds for the same
  registration» was the **aim and is not met**. It was falsified in every round that looked, the last
  one included (the two open paths above). What each structure is meant to hold: `registry` (WeakMap by
  target → its entries by type; an entry holds its listener strongly, as the host does, its `signal`
  weakly — the type keys are never deleted, path (b)); `states` (WeakMap by Event → entries weakly);
  `owners` (WeakMap by weak owner → its one listener, as Node); `manyOwners` (WeakMap by target → its
  `{signal}` cleanups, pruned when one goes — but not once the signal is collected, path (a));
  `finalizer` (held values weak, unregistered on drop). The comment at the head of `c-patch.ts` that
  states the contract as met is superseded by this item (the file is left as measured).

Defects of the prototype, the tally (the tables show the prototype as committed): **16, of them 10
retention, in five rounds of review** — two in-house, three outside — and every one of the five found
retention, each time after the previous fix. 14 fixed, 2 open.
- not retention (6, fixed, each has a row): a re-added listener that could not be removed, a stop from
  a nested dispatch lost, capture-first rescue order, the `capture` getter read twice on remove, a
  function as options read as `capture: true`, a bare or destructured global `addEventListener(...)`
  throwing under C;
- retention (10):
  - in-house round 1 (1, fixed): `{signal}`-removed listeners kept alive by the registry;
  - in-house round 2 (1, fixed): a cleanup listener per `{signal}` listener left on a live signal —
    added by the round-1 fix;
  - outside round 1 (4, fixed): every weak listener kept by its owner, a removed weak listener keeping
    its target through the FinalizationRegistry, C's `{signal}` cleanups keeping their targets, and, in
    the author's rerun, fired cleanups kept by their owner's list;
  - outside round 2 (2, fixed): per-dispatch state holding the entries a saved Event reached (100 saved
    abort events kept 100 destroyed streams), each entry holding its signal strongly;
  - outside round 3 (2, **open**): (a) and (b) above; (a) was opened by round 2's fix.
- known and not fixed, outside that tally: under C `addEventListener(t, f, {signal: 5})` or `null`
  throws `TypeError: WeakRef: invalid target` in place of the host's text (148, 108; Cl and Cs give the
  host's; `rv3` 9) — also from round 2's fix.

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
- Cs, further: `AbortSignal.prototype` has its own `addEventListener` (`own=true`; every other variant
  and Node: inherited, `same=true`); a tracker that patches `EventTarget.prototype.addEventListener`
  sees 1 of 2 adds (the one on a signal is not seen; Node, A, C, Cl, D: 2 of 2);
  `EventTarget.prototype.addEventListener.call(signal, 'abort', R, {resist})` after a stopper loses
  the resist (`done`; Node, C, Cl, D: `R,done`); and `Event.prototype.stopImmediatePropagation` is
  still patched realm-wide (non-native `toString`, every stop call through JS);
- the engine facts the patch rests on, carried as asserting CI rows on the 148 and 108 lanes for as
  long as the patch exists (today `et.cjs`/`obs.cjs` print and assert nothing, under a directory
  deleted when done): at-target order = registration order on a non-DOM target, capture included;
  the stop flag staying set after dispatch on a non-DOM target; `stopImmediatePropagation` the only
  immediate stop; `reportError` routing a rescued listener's throw. D has no such dependency.

What a guest observes (`obs.cjs`, 148 = 108 but B's rows):
- the patched methods' `toString()` is JS source, not `[native code]` (Node's are JS too); `name`,
  `length`, not-constructible, property descriptor equal the native ones; Cs leaves
  `EventTarget.prototype`'s listener methods native but `Event.prototype.stopImmediatePropagation`
  is patched realm-wide in every C shape (non-native `toString`, every stop call through JS);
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
- `fetch(url)`, signal or not (D): `TypeError: Failed to execute 'fetch' …: Failed to read the
  'signal' property from 'RequestInit'`. Cause, one seam in rifty's code: undici's `Request` makes
  `new AbortController()` from the global at call time (`fetch/generated/classes.js`) and
  `network.ts:186` hands that signal to the native `fetch` (installing the classes later would not
  avoid it). Df bridges that seam (`d/fetch-bridge.ts`, 357 B raw / 262 B gzip: a Node signal becomes
  a host one that aborts with it). What Df gives, measured (`bound.cjs`; 148 and 108 = the same line
  unless said): resolves `fetch(url)` and `fetch(url, {signal})`; an already aborted signal rejects
  with `This operation was aborted` (Node's) on both; a pre-response abort with the default reason
  rejects with Node's text on 148 but with the host's `The user aborted a request.` on 108; a custom
  reason given in flight rejects with that very reason on 148 (`same=true`), but on 108 with a host
  `AbortError` (`same=false`), the reason lost; after the headers, a body read rejects with the
  custom reason on both; after completion an abort changes nothing (both). So «`fetch` = Node, its
  abort reason included» holds on 148 and for pre-aborted and after-headers aborts on 108; **the
  in-flight abort reason on 108 is a divergence of Df** (and of every other variant that keeps
  the host's signal: today, A, B, C, Cl, Cs — the same two lines). Not measured: an abort mid-way
  through a large body, `Request` input objects, keepalive.
- host target `addEventListener(type, f, {signal})`, measured per target (`bound.cjs`): `MessagePort`,
  `BroadcastChannel` and the global throw `TypeError` (`signal` not an `AbortSignal`) under D and Df;
  Node `ok` for both ports (the global has no such method in Node), and today, A, B, C, Cl and Cs
  `ok` for all three. Were a guest to run in a page realm, the embedding app's own such calls too.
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
- unchanged by D (rifty gaps, not this unit's): `util.inspect(signal)` `AbortSignal {}` (rifty's
  inspect reads no `inspect.custom`, ADR-0579), `timers/promises` rejecting with the reason
  (`runtime-js/signal-apis-as-node`). Not this list: `Readable.fromWeb`'s `signal` is a
  `NotImplementedError` today and Node's (`ABORT_ERR`) under every variant, it is the core's.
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
| C/Cl/Cs over A (`c-patch.ts`, one file) | +4 222 | +1 887 |
| D over A (PR #472's two files + bindings + node-blob for `internal/webidl` + node-errors) | +45 401 | +15 685 |
| — of which node-blob (webidl + Blob + File) | 17 504 | 6 775 |
| — of which `node-errors.ts` (the isolate's error texts; 8c's core carries its own `internal/errors` slice, so a product D could share one) | 4 123 | 2 023 |
| Df over D (`d/fetch-bridge.ts`) | +357 | +262 |

Install, the call alone (`setup.installCallMs`, module already loaded; per realm, every cell): C, Cl,
Cs 0.1–0.4 ms; D, Df 1.1–1.7 ms. The recorded `installMs` includes the dev server's module fetches,
not a product cost.

The ranges below are an **earlier prototype's** (before outside round 2's fixes), three repetitions. The
final one was not re-timed under the lock (no quiet window). Its records do hold one unlocked run
(`results/runs.jsonl`, 148 COI, 1-min load 3.5–8.3; A, the denominator, ran at the higher load, 8.25
page and 7.51 worker, which pulls every ratio down): over A, plain add + remove, page / worker, C ×3.5 /
×2.3, Cl ×1.7 / ×1.0, Cs ×1.5 / ×1.1; page DOM C ×4.1, Cl ×1.8, Cs ×1.1. They are not used for the
ranges because they are a single run each; C's are below the ranges stated, for which A's load is a possible reason. Time per
operation on the earlier one (`bench.cjs`, median of 5 × 20000, ns; `results/bench-{1,2,3}.jsonl`: three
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
- the open holding paths: a long-lived emitter-like `EventTarget` that sees a new event name per
  request (`events.once(target, 'reply-' + id)`) keeps 53–77 B per name under C and Cl; under C a
  long-lived target whose `{signal}` listeners outlive their signals keeps those listeners (108).
- `m10` `finished`: no retention after GC in any variant.
- rifty's `events.addAbortListener`/`once`: same program kind as `m9`: the cleanup registered
  through them does not run, or `once` resolves with a late event instead of rejecting.
- Cl/Cs's double registration: code that adds its own abort handler both directly and through
  `events.addAbortListener` (rare) runs it twice.
- D's boundaries: without Df's bridge, any program that calls `fetch` (every HTTP client, npm-style
  tooling) fails on every request; with it, `fetch` works. Either way, code that passes a signal or
  an `Event` to a browser API gets a `TypeError` where Node and today work: a `MessagePort` or
  `BroadcastChannel` listener with `{signal}`, `dispatchEvent(new Event)` on a `MessagePort`,
  `pipeTo({signal})` (Node and today: `AbortError`). On the global both throw only against today (Node
  has neither method there); a `WebSocket` listener with `{signal}` has no row: not measured. And,
  silently, code that asks `x instanceof EventTarget` of a port, channel or `Worker`, or `e instanceof
  Event` of an event they or a `WebSocket` deliver, gets `false`.

## Candidates as trade-offs

- (A): no mechanism. Programs: the m9 hangs and the `reduce` leak, worse than today's loud
  `TypeError` on `promises.pipeline`. Upkeep: none. Cannot ship as is (fault-classes: never a hang).
- (B): ~10 lines in the generated `abort_listener`. Programs: m9 = Node on 148; m10 order wrong
  (B3); `reduce` leak as A; on 108 = A (hangs). Upkeep: an edit of Node's source (a declared
  adaptation). Does not fix `reduce` (its listener is not `abort_listener`'s).
- (C) full: a 4.2 KB realm patch of three prototype methods, a registry, a wrapper per listener.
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
  targets' listener methods stay native (`stopImmediatePropagation` does not). Divergence: Cl's, plus own listener methods on `AbortSignal.prototype`
  that a guest wrapping or replacing `EventTarget.prototype.addEventListener` no longer reaches.
  Upkeep: as C.
- (D): +45 KB raw / +15.7 KB gzip (2 KB of it shareable with 8c), PR #472's module reused, the same
  classes as the isolate. Programs: every core row = Node, `map` on 108 included, and Node's
  EventTarget semantics for guest-made targets; but every `fetch` fails, and every browser API taking
  a signal or an event breaks (boundaries above), including Node-working code on `MessagePort`/
  `BroadcastChannel`; and silently, host targets stop being `instanceof EventTarget` and host events
  `instanceof Event` (ports, channels, `Worker`, `WebSocket`). Upkeep: a bridge per boundary.
- (Df): D + 357 B at rifty's `fetch`: `fetch` = Node on 148, its abort reason included; on 108 the
  in-flight abort reason is the host's, not the given one (as in every variant that keeps the host's
  signals). D's other boundaries stay: the `TypeError`s on `MessagePort`/`BroadcastChannel`
  `addEventListener({signal})`, on a port's `dispatchEvent(new Event)` and on `pipeTo({signal})` (Node
  and today work, `pipeTo` by rejecting `AbortError`), and the silent `instanceof` differences — until
  each gets a host-prototype bridge, C's kind of patch, on more prototypes.

What the user chooses between, now:
1. **A patch family (C, Cl, Cs)**: every measured core row (`m9`, `m10`) is Node's (`map` on 108 aside)
   and every events row but the double call under Cl and Cs; no `bound.cjs` row moves from today's
   except `Readable.fromWeb`'s `signal`, which becomes Node's (the core's). Its retention never came to hold: ten defects in five rounds, two open. It is
   also four engine facts as CI rows for good, and code written by hand against Chromium's dispatch.
2. **Node's own classes with declared boundaries (D, Df)**: every core row is Node's, `map` on 108
   included, no prototype patch and none of those defects; +45 KB raw / +15.7 KB gzip, and calls that
   work today throw or, silently, answer differently.
   Silent (`bound.cjs`, D and Df, 148 and 108; Node and today `true` unless said) — these weigh more than
   the throws: nothing reports them, a program takes the wrong branch:
   - `port instanceof EventTarget` and `bc instanceof EventTarget` → `false`;
   - `worker instanceof EventTarget` → `false` (today `true`; Node has no global `Worker`); the global
     (today `true`; Node `false` too); a page's `document.body` and `XMLHttpRequest` (148 page) → `false`
     (today `true`; Node has neither);
   - `event instanceof Event` → `false` for a port's `MessageEvent`, a `WebSocket` `error` event and a
     `Worker`'s message (the last: Node has no global `Worker`).
   Throwing, per call, from the records (`bound.cjs`, D and Df alike unless said):
   - `MessagePort` and `BroadcastChannel` `addEventListener(…, {signal})`: Node and today `ok`; `TypeError`;
   - `dispatchEvent(new Event)` on a `MessagePort`: Node and today dispatch; `TypeError`. On the global:
     today dispatches, Node throws (its global has no `dispatchEvent`);
   - global `addEventListener(…, {signal})`: today `ok`; Node has no global `addEventListener`;
   - `pipeTo(ws, {signal})`, aborted: Node and today reject `AbortError`; D and Df reject `TypeError`;
   - a host `MessageEvent` dispatched on a guest `EventTarget`: Node and today deliver it;
     `ERR_INVALID_ARG_TYPE`;
   - `fetch`: fails on every call under D; works under Df (on 108 an in-flight reason is lost, as today).
     Retention of Df's bridge: one `abort` listener per `fetch`, on the request's own signal, not on the
     guest's (`network.ts:152-155` takes `requestObject.signal`; undici's `Request` makes its own
     controller, held from the guest's signal by `WeakRef` and cleared by a `FinalizationRegistry`,
     `fetch/generated/classes.js`), so it can go with the request. The outside reviewer's check, theirs
     (round 4): Node v24.16.0, real `Request`, the bridge's listener verbatim, 1000 requests on one kept
     guest signal, 5 forced GCs, 3 runs — listeners on the guest's signal 1000 before GC, 0 after;
     bridge controllers alive 0. Not measured in a browser. (An earlier version of this item said the
     opposite, read from the bridge alone and wrong.)
   Except on the global, the throwing calls are ones Node performs and rifty delivers today; replacing
   them with a throw is what `AGENTS.md` §Fidelity («No throw for working behavior») rules out, so
   declaring them — and the silent ones — needs the user. Bridging them instead means a host-prototype patch again.
3. **No patch and no new classes (A, B, or no Node core on browser hosts)**: no mechanism to keep, and
   A, after a stopping listener, hangs `pipeline` and `finished` (a hang is not a declarable outcome) and
   leaves the stream not destroyed in `addAbortSignal`, and keeps 10000 `reduce` listeners; B fixes these
   three on 148 only, reorders `m10`, leaks as
   A, and is A on 108. Leaving today's hand-written streams keeps today's rows: `promises.pipeline` with
   a signal throws on every call, and after a stopping listener `finished` and `map({signal})` hang and
   `addAbortSignal` leaves the stream not destroyed.

Recommendation (agent's, not a decision), **moved from (Cl) to (Cs) within the patch family**, with low
confidence in the family itself. Cs and Cl give the same measured core and events rows. Cs patches the
two listener methods on `AbortSignal.prototype` and `stopImmediatePropagation`; Cl patches all three on
`EventTarget.prototype` and `Event.prototype`, so every listener call of the realm passes through it.
The earlier text said Cl «touches the least of the realm»: wrong, Cs does. What Cs gains: listener calls
on every other target stay native, open path (b) is not reached by `events.once` on a plain target
(+82 KiB = today; Cl +1501; with `{signal}`, aborted, Cs still +574 against today's +18), and path (a)
is reached only on signal targets. What Cs gives up: code that patches
or wraps `EventTarget.prototype.addEventListener` (instrumentation, zone.js style) no longer sees
signal registrations (1 of 2 adds), a replacement there no longer reaches them,
`EventTarget.prototype.addEventListener.call(signal, …)` loses the resist, `AbortSignal.prototype` grows
own methods, and Node's symbols do nothing on a plain `EventTarget` (`et.cjs`); so `events.once` on one
would resist under Cl and not under Cs: by reading (`events.ts:108` passes the symbols to the target;
`c-patch.ts:322-324` patches `AbortSignal.prototype` only), not measured. Both call a function twice that was registered
plainly and through `events.addAbortListener` (today and Node: once; `events.cjs`). Cs's lifetime evidence is also the
thinner one (mutants 2 of 6). It would move: to Cl if guest instrumentation of `EventTarget.prototype`
matters; to C if the double call or the stopping listener's rest does; to Df if the user accepts the
declared `TypeError`s **and the `instanceof` differences** above and 45 KB: of the choices that make
the core rows Node's, D and Df alone carry no hand-written listener bookkeeping. Weak where:
- two rows differ from Node by construction: the stopping listener's rest after the rescue (B3's
  class, narrower), and the double registration of one function added plainly and with the symbols;
  C closes both at the price of wrapping every listener in the realm;
- the rescued listener's event state (`eventPhase`, `currentTarget`, `passive`), resisting listeners
  added during the dispatch, and a re-dispatched stopped Event differ from Node in C, Cl and Cs alike;
- the symbols are not private: a guest wrapping `addEventListener` sees the core's options object
  and can read them with `Object.getOwnPropertySymbols`, as in Node;
- it rests on four Chromium engine facts that the project carries as asserting CI rows on the 148
  and 108 lanes for as long as the patch exists — D has no such dependency;
- it is a probe: 16 defects, 10 of them retention, found in every one of five rounds, 2 open (the tally
  above); whoever productises it starts from that record; the lifetime rows and mutants show what
  they drop and no more (C; Cl by the reviewer's rerun on 108); cross-realm
  targets, DOM trees under the patch, zone.js-style patchers after it, fault rows beyond the throw
  order, and the Workbench/SDK hosts themselves are 8c's to prove;
- 108 (whatever is chosen): `map` needs an `AbortSignal.any` for host signals and the core needs 8c's
  ES floor; rifty's runtime does not load in a 108 page realm at all (no shipped guest runs there);
- the guest-visible EventTarget differences recorded below stay (only D closes them, at D's cost).

Open fork — owner: user, for browser hosts only (map §Open questions): the candidates above and what
each row means for a program. The isolate globals question is answered (unit 7: Node's classes as
isolate globals); it does not decide (D) on browser hosts.

Answered in part — the user, 2026-12-01 (goal §Decisions holds the words): the core is wired in the
isolate first; Workbench and SDK keep today's hand-written streams meanwhile; the choice between the
patch family and Node's own classes is taken up after the isolate units. No variant is chosen.

## Rows on the browser hosts

Three rows of guest-visible differences that (D) would make Node's, measured on Workbench and SDK
(Chromium 148) as node-file programs: `event-target-listener-added-during-dispatch`,
`event-target-dispatch-recursion`, `abort-signal-structured-clone`. Pinned in the spec until 2026-11-30,
withdrawn: the COI page is at its Wasm memory limit (`docs/backlog/kernel/coi-page-wasm-out-of-memory-after-many-children.md`); programs, rifty's
and Node's lines in `epics/node-streams-as-in-node/reference/abort-listeners/results/withdrawn-pins.json`.
No test guards them now; the unit that implements the user's choice brings its own.

Still pinned after Cs: `m9` `promises.pipeline` / `finished` and `m10` whole (`streams-scenario`
specs, owner 8c-b), `events-add-abort-listener-throw` (`node-file-parity`). Moved to Node with Cs:
`events-add-abort-listener-stop-propagation`, `events-once-signal-stop-propagation`,
`util-aborted-stop-propagation`, `m9` `addAbortSignal` and `readable.map({signal})`.

## Not verified

- the variants inside the Workbench owner and the SDK sandbox (the probe's realms only; `today`
  checked against both hosts' pins);
- Chromium 109–147 other than via 108 and 148;
- heap before GC (but the listener counts); more than one sample per cell; bench at load 0, on 108,
  and on the final prototype (not re-timed: no quiet window);
- lifetime beyond the kinds `life.cjs` drops and the reviewers' rows; the mutants in a page realm, or
  under Cl/Cs on 148; open paths (a) and (b) on 109–147, in a page or on the no-COI host;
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

`util.aborted(signal, resource)` (2026-12-09, PR t3/util-stream-small-gaps): browser hosts and in-process
attach its listener with `resistingOnceOptions()` too, so a guest listener calling
`stopImmediatePropagation()` before it hides the abort (the promise stays pending; Node resolves it). The
isolate binds Node's own `aborted` (row `util-aborted-resists-stop-propagation`, `isolate-host/tests/corpus.ts`).

`check:es-floor` tripwire and Chromium 108 realm note (2026-12-11, PR #767): `pnpm check:es-floor`
(`tools/checks/es-floor.mjs`) now rejects `AbortSignal.any` in shipped browser bundles (including
guarded expressions such as `typeof AbortSignal.any === 'function' ? AbortSignal.any(...) : ...`;
only bare `typeof AbortSignal.any` probes pass). Wiring `packages/io/src/streams/node/generated/node-streams.js`
(`Readable.prototype.map`) into browser bundles will therefore fail `check:es-floor` until this
unit addresses `AbortSignal.any` on the Chromium 108 floor. Also note for precision on the 108 page
realm: the `RangeError: WebAssembly.Compile is disallowed on the main thread, if the buffer size is
larger than 4KB` block applies to the full SDK / `cjs-static-exports.ts` import graph; a standalone
bundle of `fs` + primordials + stream core loads and runs in both Chromium 108 worker and page realms.
