# ADR 0579: Isolate guest EventTarget, Event, CustomEvent, AbortController and AbortSignal are Node v24.16.0's event_target.js and abort_controller.js

Status: Accepted
Date: 2026-11

> TL;DR: in the isolate guest, `EventTarget`/`Event`/`CustomEvent`/`AbortController`/`AbortSignal`
> are Node v24.16.0's `lib/internal/event_target.js` + `abort_controller.js`, vendored, generated
> unedited and drift-checked (ADR-0574 pipeline), over node-blob's evaluated `internal/webidl` (one
> copy, ADR-0578); own parts are the bindings only. They are ordinary data globals installed with the
> runtime, before guest code. Transferring a signal (`MessageChannel`) is a named gap. Amends
> ADR-0557 §5: the five leave the closed ceiling list.

## Context

Unit `distribution/isolate-stream-core-abort-controller` (goal `node-streams-as-in-node` unit 7,
carrying I3 of goal `isolate-guest-web-api`; deleted on done, its decisions are here, in compat and
CHANGELOG). In the guest the five were ceiling throwers: every `signal` option of a Node API stopped
at `NotImplementedError('isolate-host.AbortController')`, and Node's own `pipeline` (stream core,
ADR-0575) creates an `AbortController` per call. Probe `reference/sources-js` of the Web API goal:
npm polyfills differ from Node on 22/31 cases (`new AbortSignal()` constructs, `abort()` twice fires
twice, `timeout`'s reason text, no `kResistStopPropagation`); Node's files 0/31. User's answer
(goal Decisions): ordinary globals, as in Node, not private to the stream core.

The two files need `primordials`, `internal/errors` (6 codes), five validators, `internal/webidl`,
`events` (`defaultMaxListeners` read per target, `kMaxEventTargetListeners(Warned)`), `util.inspect`,
`timers` (`setTimeout(…).unref()`), `process` (`nextTick`, `emitWarning`), `internal/perf/utils`
`now`, `internalBinding('messaging').DOMException`, `internal/worker/js_transferable` symbols and,
only to transfer a signal, `internal/worker/io`'s `MessageChannel`. Node's globals are data
properties from the start (`w1e0c1` before and after the first read, measured): no lazy install.

## Decision

1. Vendor `lib/internal/event_target.js` and `abort_controller.js` under
   `tools/publishing/node-event-target/vendor/` (sha256-pinned; `LICENSE` read from node-blob's
   pinned copy). `generate-node-event-target.mjs` (shared steps `node-sources.mjs`, the same helper
   the stream core's generator uses) checks each file's exact `require`/`internalBinding` ids and
   its one `primordials` header against the bindings, wraps each body in Node's builtin wrapper
   `(exports, require, module, process, internalBinding, primordials)`, cache-before-run as
   `BuiltinModule`, identifiers kept; `check:node-event-target-drift` checks the committed output.
   The factory returns both modules' exports (the stream core binds `kResistStopPropagation`,
   `kWeakHandler`, `AbortController`, `AbortSignal` from them). node-blob's factory also returns its
   evaluated `internal/webidl`, so `converters.AbortSignal` lands in the one `converters` table.
2. Bindings (`guest/node-event-target/bindings.ts`): `primordials` captured at bundle load with
   Node's `makeSafe` (copied members, safe iterators, null-prototype frozen prototypes) for
   `SafeMap`/`SafeSet`/`SafeWeakMap`/`SafeWeakSet`/`SafeWeakRef`/`SafeFinalizationRegistry`;
   `PromiseWithResolvers` as its ES2022 equivalent (ADR-0469 floor); validators as Node's text
   (`hideStackFrames` + `HideStackFramesError`); `internal/assert` Node's `ERR_INTERNAL_ASSERTION`;
   rifty's `EventEmitter` as `events` (Node's two symbols added to it on every host), rifty's
   `inspect`, timers and `process`; the guest's `DOMException` (today's class, the one Blob uses) and
   clock (`performance.now`'s). `internal/errors` (`guest/node-errors.ts`) and `internal/util`'s
   constants plus `js_transferable`'s symbols (`guest/node-internal.ts`) are now shared with
   node-blob: one table, one `kEmptyObject`, one symbol each. `internal/worker/io` →
   `NotImplementedError('isolate-host.MessageChannel')`.
3. Install (`entry.ts` `setUp`): after the runtime loaded, the ceilings and `Blob`/`File`, before
   guest code — the five as data globals (`w1e0c1`). The shim (`web-shim.ts`, esbuild's inject)
   exports them as live bindings under other local names, so the bundle's bare references (the
   kernel's call-time `new AbortController()`) are the real classes and no bundle symbol is named
   like Node's classes (ADR-0577's fix for renamed classes). Browser hosts are untouched (native).
4. The runtime's own abort listeners resist `stopImmediatePropagation()` as Node's: `@riftydev/io`
   holds Node's `kResistStopPropagation` once the isolate binds it (`bindNodeEventTargetSymbols`);
   `events.addAbortListener`, `events.once`, `addAbortSignal` and the stream helpers pass it. Unbound
   on browser hosts (their `EventTarget` is the host's; backlog
   `runtime-js/stream-core-abort-listeners-host-event-target`).
5. `events.once(emitter, name, options)` is Node's `lib/events.js` `once` on every host (it was a
   2-argument helper ignoring `options`): `options.signal`, EventTarget emitters, Node's errors.

## Portability inventory

| Binding | Class / authority | Drift guard | Kill condition |
|---|---|---|---|
| errors, validators, assert | substitution-environment | generator anchors + `abort-cases.cjs` + WPT `dom` | the guest gets Node's `internal/errors`/`validators` generated (stream core, ADR-0575) |
| `primordials` subset (`makeSafe`) | substitution-environment | `abort-intrinsics.cjs` (replaced intrinsics) | Node's `per_context/primordials.js` generated for the guest |
| `DOMException` = web-shim's | substitution-environment | `abort-cases.cjs` (`reason` rows) | Node's `per_context/domexception.js` in the guest (`distribution/isolate-guest-domexception-node-shape`) |
| `MessageChannel` gap | platform-gap: ports are ceilings | `abort-cases.cjs` `kTransferList` row | the guest gets `MessageChannel` |

## Alternatives rejected

- npm polyfills (`event-target-shim`, `abortcontroller-polyfill`): 22/31 cases differ.
- A second `webidl.js` copy: two `converters` tables, duplicated bytes.
- Lazy accessor globals: Node's are data properties; observable.
- Classes private to the stream core: the user's answer (goal Decisions).

## Consequences

- WPT `dom/abort` + `dom/events`, the 13 `.any.js` files Node runs: 76 of 76 subtests equal live
  Node (74 pass, `Event-isTrusted` and `EventTarget-removeEventListener` fail in both); not run:
  `timeout-shadowrealm.any.js` (ShadowRealm) and every `.html`/`.window.js`/`.worker.js`.
- The unit's table (`abort-event-target.test.ts`): globals, shapes, names, errors, statics, signal
  APIs equal Node in `exec` and `runCode` but the declared rows (compat `isolate-host.md`).
- Not Node (declared): `util.inspect` of the classes (rifty's inspect reads no `inspect.custom`; the
  MaxListeners warning names the target `[Object]`); `DOMException`'s own `message`; `String(class)`
  is the generated text; weak listeners and `AbortSignal.any`'s GC cleanup run on the isolate's GC,
  not proven by a test (no `gc()` in the guest).
- Re-pin of Node: rerun the generator, `abort-cases.cjs` and the WPT files.

## Cost

2026-11-26, M3 Pro, macOS, Node v24.16.0, isolated-vm 7.0.2, esbuild 0.28.0. Base = origin/main
`be99bee9e`, change = this ADR's code. Warm `runCode('1')`: alternating triples (ABA/BAB) after 20
warm-ups each, n = 300 per side, median Δ with a 2 000-sample bootstrap 95 % interval; no bound
(goal Decisions).

| | base | change | Δ |
|---|---|---|---|
| `dist/guest.js` | 7 383 235 B | 7 441 458 B | +58 223 B (generated part 31 798 B) |
| `gzip -9` | 1 570 874 B | 1 581 877 B | +11 003 B |
| warm `runCode('1')`, median (p10–p90), load 4.0 | 15.89 (15.46–16.44) ms | 16.49 (16.17–17.07) ms | +0.60 ms (95 % 0.56–0.64) |
| same, an earlier run at load 5.2, n = 240 | 17.84 (15.50–24.46) ms | 18.67 (16.23–24.89) ms | +0.83 ms (95 % 0.11–1.45) |

The warm Δ is the two files' and the bindings' evaluation in each fresh isolate (eager, as Node's
globals are data properties).

## From the unit's contract

Moved verbatim from `distribution/isolate-stream-core-abort-controller` when that item was deleted
(2026-12-01, delivered: PRs #472, #494): what other documents cite from it. «8c» in it is now 8c-i for
the isolate's rows (`runtime-js/stream-core-node-sources-isolate`).

### The isolate's `m7`/`m9`/`m10`, as measured by the unit

- S1 (isolate row ownership by names): unit 7's share closed by data; the route-B isolate column and
  `w1` stay with 8c (`runtime-js/stream-core-node-sources`, S1 there). This unit measures the
  isolate's `m7`/`m9`/`m10` on rifty's current stream — `sandbox.exec` of each program on a build of
  origin/main `be99bee9e` and on this unit's build, Node = `node <program>` v24.16.0 — and pins the
  after state (`abort-event-target.test.ts`):
  `m7` 0/11 = Node before and after (rifty's `pipeline`: no function/generator stages, `finished`'s
  callback arguments) → 8c; `m9` was 0/5 (`NotImplementedError` at `new AbortController`), now 3/5
  (`addAbortSignal`, `map`, `reduce` with a stopping listener), `pipeline(…, {signal})` and
  `finished(r, {signal}, cb)` (rifty's take no options) → 8c; `m10` was 0/3 (the same gap), now
  `TypeError` in row 1 (`pipeline` options) → 8c, `n/a` in row 2 (`events.getEventListeners`
  absent; with it rifty's stream gives `0`, Node `10000` — its weak `kWeakHandler` listeners, route B)
  → unit E (PR #482) + 8c, and an uncaught `cb is not a function` (rifty's
  `finished` calls the options) → 8c. That Node's stream core runs over these classes in the
  isolate is 8a/8c's proof (route B), not a row here. Node: `m9` 5/5
  `ABORT_ERR`, `m10` `destroyed=true`, `10000`, `0`.

### Acceptance 5a — `fs` `signal`

5a. On top of #468, every host: `validateAbortSignal` + Node's `checkAborted` in `fs.readFile`/
   `writeFile`/`appendFile` and `fs.promises.readFile`/`writeFile`/`appendFile`, never reporting a
   result that contradicts what rifty did to the file or the fd: at the call; a write's before the
   write (its open done); a caller's-fd read's before the read; a path read's at completion. One body
   with or without a signal (a live, never-aborted signal is no signal: matrix
   `fs/file-signal-live-equals-none`); a path read makes main's one store call; a directory's
   `EISDIR` (non-writing flag) and a non-readable flag's `EBADF` wait for the check (after Node's
   open), any other store failure is reported as it is; a signal adds no store call (`fs-signal-vfs-calls.test.ts`). One function runs a submitted call's
   checks, then its operation — its turn's, or the process end's (`exit()`). A call without a signal
   is main's (also under altered globals: `fs/no-signal-altered-globals`; the encoded read decodes the
   store's own bytes, no copy: `fs-read-store-bytes.test.ts`), except, towards Node: a non-int32 number as a path and a caller's fd to a promise form
   are `ERR_INVALID_ARG_TYPE`; `promises.readFile(…, { encoding: 'buffer' })` of a directory, with
   `w`/`a` or of a missing file with a creating flag is `ERR_UNKNOWN_ENCODING`; `promises.readFile` with
   an encoding calls `Buffer.alloc` live (`StringDecoder`), as Node's (stacks re-derived:
   `fs-no-signal-stacks`). Equal to Node: a bad
   `signal` (`ERR_INVALID_ARG_TYPE`, `{}` included), aborted before the call (`AbortError`, nothing
   written), `abort()` in the same tick or a microtask (a write: only what its open made, `w` empty,
   `a` as it was), a path read aborted in an immediate, after completion (no effect), a directory, a
   missing directory, `encoding: 'buffer'` per form,
   `process.exit()` after aborting submitted writes, Node's read counts of `options.signal` and, for
   path reads, of `aborted` (counted on bytes already read) (Node 300/300 per row). Declared, one
   class (owner `runtime-js/fs-async-op-io-rounds`): an abort after the operation's first host turn —
   an immediate, a timer, a sibling fs completion — is too late in rifty: the write completes `ok`
   with its data, a caller's-fd read delivers its bytes; Node, whose open is its own round trip, stops
   when called from an fs completion and races from a timer or an immediate (counts: that item); a path read sharing such a signal is `ABORT_ERR` where Node's
   has finished `ok`; Node checks before each 512 KiB chunk and can stop mid-way, rifty performs the
   operation whole (a write and an fd read check a fixed number of times); a write reads its signal
   before its open; a read takes its bytes before Node's late reads; a store failure other than those
   two is reported even when aborted (fault rows: `EIO`, a file unlinked mid-read). Proof: parity `fs/file-signal`
   over the in-process host, the isolate rows and Workbench/SDK `node-file-parity` row
   `fs-file-signal`; the declared rows (`file-signal-too-late-program.ts`, `node-file-parity`
   `fs-signal-too-late-*`) on the same four. On the SDK only the exit-listener row proves the
   after-exit outcome (`fs-signal-exit` is pinned to its unsupported-child error). → I3

### Recorded decisions

- 2026-11-25 — user (goal Decisions): ordinary globals, as in Node; manager M1: `CustomEvent` with the four.
- 2026-11-26 — manager: `events` surface and `timers/promises` are other carriers of I3; `events.once`
  and fs `signal` (on #468) here, the write-after-call remainder declared; `addAbortListener` with
  `kResistStopPropagation` through a binding; until #468 is in main the PR stays draft.
- 2026-11-26 — agent: eager data globals (Node's are data from the start); errors/validators/
  primordials as rifty bindings with Node's text, shared with node-blob (ADR-0579).
- 2026-11-26 — agent: the `kResistStopPropagation` seam lives in `@riftydev/io` (lowest layer using
  abort listeners); unbound on browser hosts.
- 2026-11-29 — agent: a write checks `signal` when its operation runs (Node's check after its open):
  aborted, the open alone, so same tick and microtask equal Node; the remainder shrinks to an abort
  in an immediate (live Node 300/300 per row, PR #472).
- 2026-11-29 — manager (review round 1, reversible): rifty never reports a result that contradicts
  what it did to the file or the fd — no check after a write or an fd read has run; the difference
  from Node is one declared class owned by `runtime-js/fs-async-op-io-rounds` (rounds per operation
  go to the user as a question).
- 2026-11-29 — manager (review round 2): one function runs a submitted fs call (checks, then
  operation) for its turn and the process end; a path read's phases are by position (open, then all
  after it), not by an error's label.
- 2026-11-29 — manager (after three review rounds on it): Acceptance 5a is delivered by unit 7's
  second PR, #494 (`t3/fs-signal-as-node-2`; it replaces #492, which GitHub closed as merged without
  its content landing); #472 shipped the classes with `fs` `signal` declared not honoured (its guard
  rows went with #494).
