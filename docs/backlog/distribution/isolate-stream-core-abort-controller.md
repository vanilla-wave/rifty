---
area: distribution
status: ready
title: The isolate guest's EventTarget, Event, CustomEvent, AbortController and AbortSignal are Node v24.16.0's own classes as ordinary globals, so Node's APIs taking a signal work there and Node's stream core can bind them
created: 2026-11-25
why: Node's pipeline creates an AbortController per call and every `signal` option needs one; in the isolate guest the five were ceiling throwers
epic: node-streams-as-in-node
sources: [docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, docs/backlog/epics/node-streams-as-in-node/map.md, docs/backlog/epics/isolate-guest-web-api/goal.md, docs/backlog/epics/isolate-guest-web-api/reference/sources-js/README.md, docs/adr/distribution/0579-isolate-guest-eventtarget-event-customevent-abortcontroller-and-abortsignal-are-node-v24-16-0-s-event-target-js-and-abort-controller-js.md]
code: [packages/runtime-js/src/builtins/fs.ts, packages/isolate-guest/src/guest/node-event-target/bindings.ts, packages/isolate-guest/src/guest/web-shim.ts, packages/isolate-guest/src/guest/entry.ts, packages/runtime-js/src/builtins/events.ts, packages/io/src/node-event-target-symbols.ts, packages/isolate-host/tests/abort-event-target.test.ts, packages/isolate-host/tests/wpt-dom.test.ts]
---

## State

Delivered on main `65c9a359e` by PRs #472 (the classes, 1–5, 6–10) and #494 (5a). Kept, not deleted:
goal `isolate-guest-web-api` I3 (`goal.md` lines 85–87) still names this file as one of its three
carriers, `goal.md` is user-owned, and I3 is open until the other two land (`runtime-js/events-static-surface`,
`runtime-js/signal-apis-as-node`). An exception to the store's «delete completed work»
(`docs/backlog/README.md`), the manager's, 2026-11-30. Status stays `ready`: no status for a delivered item.

Acceptance, read against main's code, tests and docs (tests not rerun but the drift check; CI green on #494's merged head `5946e68ba`). The owner column is what those tests and compat rows declare:

| item | proven by | remainder → owner |
|---|---|---|
| 1 | `check:node-event-target-drift` (rerun: green); `third-party-manifest.json`; node-blob's `internal/webidl` | — |
| 2 | `abort-event-target.test.ts` over `abort-cases.cjs` | `CASES_DECLARED`: the MaxListeners warning text and the three inspect rows → `runtime-js/util-surface-completions`; `signal[kTransferList]()` → the `MessageChannel` ceiling (compat `isolate-host.md`) |
| 3 | `wpt-dom.test.ts` | — |
| 4 | `abort-event-target.test.ts` over `abort-cases.cjs` | `CASES_DECLARED` «default reason own keys» → `distribution/isolate-guest-domexception-node-shape` |
| 5 | the same; parity `events/once-signal` | `events.on`, statics → `runtime-js/events-static-surface`; `timers/promises` → `runtime-js/signal-apis-as-node`; `events.once` on browser hosts after an earlier `stopImmediatePropagation()` → `runtime-js/stream-core-abort-listeners-host-event-target` |
| 5a | parity `fs/file-signal`, `fs/file-signal-live-equals-none`, `fs/no-signal-altered-globals`, isolate and `node-file-parity` rows | the declared class → `runtime-js/fs-async-op-io-rounds`; `runtime-js/host-abort-signal-proxy-brand-check`; `runtime-js/host-abort-signal-default-reason-message`; `runtime-js/fs-write-data-argument-types`; `runtime-js/fs-read-argument-errors-not-node`; `runtime-js/fs-write-file-family-fd-target`; `runtime-js/fs-trailing-slash-and-empty-paths-not-node` |
| 6 | `abort-intrinsics.cjs` | `INTRINSICS_DECLARED`: the runtime's `Promise.prototype.then` over a live `Function.prototype.call`, its `nextTick` pushing to a live array → `runtime-js/post-guest-paths-use-replaceable-intrinsics` |
| 7 | `abort-event-target.test.ts` «lifecycle» | — |
| 8 | `bundle-public-names.test.ts`; `abort-cases.cjs` rows `… name/length` | — |
| 9 | `abort-event-target.test.ts` `m7`/`m9`/`m10` | `runtime-js/stream-core-node-sources` (8c), `runtime-js/events-static-surface` |
| 10 | ADR-0579 §Cost | — |

## Context

Unit 7 of goal `node-streams-as-in-node` (map), ADR-0575 §6; carries I3 of goal
`isolate-guest-web-api` (on main; map «Delivered elsewhere») together with
`runtime-js/events-static-surface` (`events.on`, the statics) and `runtime-js/signal-apis-as-node`
(`timers/promises`) — manager's decision 2026-11-26: this unit is Node's classes, the globals, the
bindings and what they close without changing rifty code on other hosts, plus `events.once`
(io, every host) and the fs `signal` checks on top of #468.

Why: `lib/internal/streams/pipeline.js:195` creates `new AbortController()` per call,
`operators.js:65,252` pass `{ signal }` to user functions; on main `be99bee9e` the isolate's
`new AbortController()`/`new EventTarget()`/`new Event('x')` throw `isolate-host.*`,
`AbortSignal.timeout` → `TypeError`, every `signal` row of I3 stops at `isolate-host.AbortController`
(`isolate-guest-web-api/reference/today`). User's answer (goal Decisions): ordinary globals, as in
Node. Node's globals are data properties before and after the first read (measured, `w1e0c1`).

## Open findings (review round 4) — closed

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
  → `runtime-js/events-static-surface` + 8c, and an uncaught `cb is not a function` (rifty's
  `finished` calls the options) → 8c. That Node's stream core runs over these classes in the
  isolate is 8a/8c's proof (route B), not a row here. Node: `m9` 5/5
  `ABORT_ERR`, `m10` `destroyed=true`, `10000`, `0`.
- S4 (no rows, no Acceptance): below.

## Acceptance

1. Node v24.16.0 `lib/internal/event_target.js` + `abort_controller.js` vendored, sha256-pinned,
   generated unedited by `generate-node-event-target.mjs` (exact `require`/`internalBinding` ids and
   `primordials` names checked), drift-checked in CI and `pr:check`
   (`check:node-event-target-drift`), listed in the third-party manifest; `internal/webidl` is
   node-blob's evaluated copy (no second copy). → ADR-0579
2. The five are guest globals with Node's descriptors (`data function w1e0c1`), names, lengths,
   parents, prototype members and descriptors, `Symbol.toStringTag`, statics, and
   `Class constructor X cannot be invoked without 'new'`, in `exec` and `runCode`
   (`abort-event-target.test.ts`). → I3
3. WPT `dom/abort` + `dom/events` (Node's vendored copy) through the shared harness: every subtest of
   the 13 `.any.js` files Node runs equals live Node (76/76; `Event-isTrusted`,
   `EventTarget-removeEventListener` fail in both, compared); not run, each with a `gap` probe:
   `timeout-shadowrealm.any.js` (ShadowRealm) and every `.html`/`.window.js`/`.worker.js`
   (`wpt-dom.test.ts`). → I3
4. `AbortSignal.abort`/`timeout`/`any`, `throwIfAborted`, their argument errors (`ERR_OUT_OF_RANGE`,
   `ERR_INVALID_ARG_TYPE`, `ERR_ILLEGAL_CONSTRUCTOR`, `ERR_INVALID_THIS`), `any`'s reason order;
   `signal.reason instanceof DOMException` (the guest's global, the class `Blob` uses), `name`,
   `code` 20 / 23, message, as Node. → I3
5. Node's APIs taking a `signal` in the guest equal Node: `events.addAbortListener` (an earlier
   `stopImmediatePropagation()` does not hide the abort), `events.once(emitter, name, {signal})`
   (Node's `lib/events.js` `once` on every host: aborted before / same tick / microtask / after the
   event / never, bad signal, no listener left — parity `events/once-signal`). `events.on`/statics
   and `timers/promises` are pinned as today with their owners (`runtime-js/events-static-surface`,
   `runtime-js/signal-apis-as-node`). `child_process` signals: the module is a gap in the isolate
   (no row). → I3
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
6. Replaced intrinsics after load (`Array.prototype.*`, its iterator, `Function.prototype.call/apply/
   bind`, `Promise.prototype.*`, `Map`/`Set`/`WeakMap`/`WeakSet`/`WeakRef`/`FinalizationRegistry`
   prototypes, `Object.*`, `Reflect.apply`) change the classes' results as they change Node's
   (`abort-intrinsics.cjs`), but the declared rifty-runtime row. → ADR-0579
7. Lifecycle: a pending `AbortSignal.timeout` does not keep the process alive and fires while
   something else does; a sandbox stopped with thousands of pending timeout signals and listeners
   ends at its deadline with no busy worker after. → I3
8. The runtime's bare `AbortController` references are the real class (shim live bindings, no
   renamed class in the bundle: `bundle-public-names`, `AbortController.name` row). → ADR-0579
9. The streams goal's isolate rows `m7`/`m9`/`m10` pinned as measured (S1 above); of `m9`'s five
   rows three equal Node, two are declared (`pipeline(…, {signal})`, `finished(r, {signal}, cb)`: owner
   `runtime-js/stream-core-node-sources`, 8c). → I7
10. Cost measured and recorded: `guest.js` and gzip bytes, warm `runCode('1')` Δ by alternating
    triples, n ≥ 200 (ADR-0579 §Cost). → ADR-0579

## Reference contract

- Oracle: live Node v24.16.0 (`node <file>`), same files; WPT: Node v24.16.0 `test/fixtures/wpt/dom`
  (abort `dc928169`, events `0a811c51`), compared per subtest with live Node, never its status files.
- Mechanism: Node's own `event_target.js`/`abort_controller.js` text under rifty bindings (ADR-0574
  pipeline; ADR-0578's `webidl.js`).

## Parity cases

1. `abort-cases.cjs` (148 observation lines): globals, shapes, errors, statics, dispatch semantics, `signal`
   options, MaxListeners warning, transfer path; Node = guest but `CASES_DECLARED`. → I3
2. `abort-intrinsics.cjs`: the replaced-intrinsics table. → ADR-0579
3. `tools/node-parity-runner/cases/events/once-signal.case.ts` (in-process; Workbench and SDK as
   `node-file-parity` rows `events-once-signal`, `events-once-signal-stop-propagation`); with 5a,
   `tools/node-parity-runner/cases/fs/file-signal.case.ts` (every host). → I3
4. WPT `dom/abort`, `dom/events` (13 files). → I3
5. `m7`, `m9`, `m10` (`fixtures/streams-scenario/`) in the isolate. → I7

## Out of scope

- `MessageChannel` transfer of a signal: `NotImplementedError('isolate-host.MessageChannel')`
  (compat `isolate-host.md`); `structuredClone`/`postMessage` stay ceilings.
- `util.inspect` of the classes (`inspect.custom`, compat ❌ `util.inspect.custom`,
  `runtime-js/util-surface-completions`).
- `DOMException`'s shape (`distribution/isolate-guest-domexception-node-shape`).
- `events.on`, `getEventListeners`, `get/setMaxListeners` (`runtime-js/events-static-surface`);
  `timers/promises` `signal` (`runtime-js/signal-apis-as-node`); an fs abort after the operation's
  first host turn (`runtime-js/fs-async-op-io-rounds`).
- Browser hosts' `EventTarget` and `kResistStopPropagation` there
  (`runtime-js/stream-core-abort-listeners-host-event-target`).
- GC-proven cleanup of weak listeners and `AbortSignal.any` (no `gc()` in the guest).

## Decisions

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

## Challenge

challenge: 2026-11-25 — none (child of a goal; premise in goal §Challenge)
challenge: 2026-11-26 — reused for ready: promises unchanged but the carrier split (manager's decision above)
