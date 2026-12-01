---
area: runtime-js
status: draft
title: The isolate guest's node:stream runs Node v24.16.0's generated stream core, and every other host keeps today's streams
created: 2026-12-01
why: the office libraries run in the isolate and wait for Node's stream core there (exceljs reading xlsx through fs streams, pdfkit through zlib); browser hosts cannot take the core before their abort-listener mechanism is chosen, and the isolate has no such question
epic: node-streams-as-in-node
sources: [docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, docs/backlog/epics/node-streams-as-in-node/map.md, docs/backlog/runtime-js/stream-core-node-sources.md, docs/backlog/runtime-js/reference/stream-core-differential/README.md, docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md]
---

## Context

Unit 8c-i of goal node-streams-as-in-node (map item 8c-i). The user's order, 2026-12-01 (goal
§Decisions): the core is wired in the isolate first; Workbench and SDK keep today's hand-written
streams until AL's mechanism is chosen. Split off `runtime-js/stream-core-node-sources` (now 8c-b),
whose text still holds the isolate rows named below. Stands on 8a (PR #471), 8b, 1, 2, E, 7.
ADR-0575 §7's correction of 2026-12-01: from this unit until 8c-b `main` carries two cores, one per realm.

Boundary — the manager, 2026-12-01. The unit's author compiles the contract from it and may show a
line wrong by measurement; a line that cannot hold is reported to the manager, not worked around:

- Only the isolate guest's realm changes. There `node:stream`, `stream/promises` and every stream
  class the bundle's own modules subclass or construct are the generated core of 8a over rifty's
  bindings.
- One realm, one core: no realm holds both (an `instanceof` across them is false). The isolate guest
  bundle carries no hand-written core after this unit, shown by its contents.
- Nothing else changes: the Workbench and SDK bundles are byte-identical, and the shared sources
  the parity runner imports (workspace TypeScript, not built libs) are unchanged. `packages/io/src/streams`, its tests and ADR-0353's callable constructors stay until 8c-b.
  This is the target, not an established fact. Read on main and PR #471 `57629b476`, nothing built
  (outside review of this item, 2026-12-01):
  - `packages/isolate-guest/scripts/build-guest.mjs` is a bare esbuild call — no alias, plugin or
    define; `packages/io/src/index.ts` imports `./streams/index.ts` for every host;
  - `packages/runtime-js/src/builtins/zlib.ts` evaluates `class Gzip extends Transform` at load
    (through `builtins/index.ts`), while #471's core is created by the host (`createNodeStreamCore(b.internalBinding, b.bind, process)`, `b = coreBindings()`), from host
    bindings captured after `setUp()` and before guest code: the class is not there when `Gzip` needs it;
  - `stream/promises` is registered from `streamModule` in `builtins/index.ts`: a second wired point;
  - `check:arch`'s rule for `io/src/streams/node/` names «unit 8c» as what removes it.
- So the first deliverable is the selection design, before the wiring: which modules the guest build
  replaces (each named), when the core is created relative to load, one selection point at build and
  no switch a guest can reach. If a shared source must change, the other hosts move: the author
  stops and reports the source and artifact diff and the reason before building on it; the manager decides.
- The parity runner keeps today's core, so it does not prove the isolate's. The isolate's proof is
  8a's CI differential (Node's bindings = rifty's) and isolate rows. Today the isolate has:
  `packages/isolate-host/tests/streams-scenario.test.ts` (the carrier and 8b's consumer programs),
  `abort-event-target.test.ts` (`m7`, `m9`, `m10`), the corpus and library tests; the other matrices run
  on Workbench and SDK only. Whether parity `cases/stream` also run on the isolate build is this
  unit's to settle (S7 of 8c-b's «Open findings»).

To compile into acceptance:

- 8b's isolate rows: no guard changes; each isolate pin owned by `runtime-js/stream-core-node-sources`
  in `stream-consumer-pins.ts` (9 keys) moves to Node's value, or is re-owned in review with its
  reason. `packages/isolate-host/tests/node-events-suite.ts` names 8c as owner on three rows:
  `Stream.prototype.pipe` (a row shared by the hosts, Node's only in the isolate after this unit) and
  two fs rows that are 9r/9w's;
- the plain-stream rows of `m1`–`m3`, `m6`–`m8` and the hook matrix equal Node in the isolate: rows
  this unit brings there, but their fs-stream rows (9r/9w's, as `streams-scenario.ts` owns them) and
  the rows pinned to `runtime-js/next-tick-order-as-node`;
- from 8a (PR #471, moved here 2026-12-01), the core's creation in the isolate guest: the bindings
  capture JS intrinsics and io's primordials at module evaluation; at core creation the host-provided
  globals (`HOST_GLOBALS`: `Blob`, `AbortController`/`AbortSignal`, web streams, `TextEncoder`,
  `queueMicrotask`, …) and the rifty members re-bound as Node internals (`util.inspect`/`format`/
  `debuglog`, the `util/types` brands, `Buffer[Symbol.species]`). The guest installs Node's `Blob`/`File`/
  `EventTarget`/`AbortController`/`AbortSignal` in `setUp()` (`isolate-guest/src/guest/entry.ts:441`, `installBlobGlobals` `:474`), after the bundle's module code: so the core is created after `setUp()` and before guest
  code (review round 4 of PR #471 measured the wrong order, host capture at load: `Readable.from([1]).map(x => x).toArray()` →
  `Cannot read properties of undefined (reading 'any')`, `globalThis.Blob` `undefined` in the capture);
  a guest's `util.inspect = …`/`globalThis.Blob = …` before its first `require('stream')` reaches nothing.
  `coreBindings()` throws by name for a host global or rifty member the realm lacks then
  (`node-streams: this realm has no AbortController when the core is created`) and captures nothing from
  that call; the primordials are the generated file's own import, no parameter;
- the primordials' key set in the isolate realm: compared with a fresh run of Node's file there (in
  Node the built object has one key Node's own lacks, `ErrorPrepareStackTrace`; in the isolate the slot is
  set in `setUp()`, after io built its object, so no extra key: Node's 813, PR #516); 8a's comparison with Node's own object is in-process only;
- an uncaught core `ERR_*` error's header in the isolate (8a binds the generated `internal/errors`'
  `kIsNodeError` to `@riftydev/io/errors`, ADR-0581 §3): a function in the `Error.prepareStackTrace`
  slot → Node's `Name [CODE]: message`; none → the declared `Name: message`. The in-process differential
  cannot show it (Node's realm hook keys on Node's own symbol);
- unit 7's leftovers (§Unit 7's measurement): `m7` 11/11, `m9`'s `pipeline`/`finished` options rows,
  `m10` rows 1, 2 and 3. Row 2 is not observable through the program as it is: it reads listeners
  through `process.getBuiltinModule('events')`, which the guest lacks
  (`runtime-js/process-get-builtin-module`), so it prints `listeners=n/a` whatever the core does. This
  unit reads it through `require('events').getEventListeners` in an isolate copy of the row and pins
  the measured value beside Node's (`10000` in three live runs; the listeners are weak, so the count
  depends on GC: declared if it does not hold steady) and corrects the comment at `abort-event-target.test.ts` «rifty's lacks it»;
- the 8c window (map §Regression risk, windows) is measured in-process only: this unit measures
  `c-unzip-stored`, `c-pipeline-asyncgen`, `m4` `Readable.from(fs.ReadStream)` and `w1` in the isolate
  (`w1` differs there already: `NotImplementedError`) and pins each on its measured outcome;
- the guest's own modules over the core, read in `packages/isolate-guest/src` and the bundle:
  - `ceiling-zlib.ts`, `egress-net.ts`, `egress-http.ts` are loud classes on the core's classes
    (`Transform`, `Duplex`, `Stream`/`Readable`) whose constructors throw: the throw is unchanged, the
    chain becomes Node's — the six `g-class-chain` pins of the 9 above (`Stream:false` → `Stream:true`);
  - `stream.ts`, `zlib.ts` (`Gzip`), `process-file-stdout.ts`, `child_process*`, `worker_threads*`
    reach the bundle: each one a guest can reach gets a normal and an error/destroy row, the rest are
    shown unreachable;
  - process stdio and today's fs stream classes are `EventEmitter` objects, not the core's: 8b's
    guards hold them, unchanged;
- `new Readable({ encoding: 'UTF-8' }).readableEncoding` and `require('stream').toString()` (8c-b's
  text) in the isolate;
- errors of the core whose text is lost with no function in `Error.prepareStackTrace`: declared
  (`runtime-js/node-source-error-text-lost-without-stack-hook`, decision of 2026-12-01), pinned;
- the absorbed drafts (map §Absorption) stay for 8c-b: this unit runs each repro in the isolate and
  notes the outcome in the draft;
- `check:arch`: the rule for `io/src/streams/node/` narrowed to what this unit wires;
  `abort-event-target.test.ts`'s comment «unit Acceptance 5a» points to
  `docs/backlog/runtime-js/reference/fs-async-op-io-rounds/unit-7-fs-signal.md`;
- ADR-0579 §Decisions' last line points here: this item's deletion updates it;
- compat: the isolate's page states its core; stream rows that now differ by host say so;
- cost, reported, no budget (the user: «пока нет, оптимизируем отдельно»): `guest.js` bytes, a warm
  `runCode('1')`, the memory limit at which a run starts, each against main;
- owed to the user at close (`runtime-js/next-tick-order-as-node` Decisions, 2026-11-29): whether the
  carrier programs and the office libraries observe the nextTick-order difference once the core is
  wired in the isolate.

Not this unit: `ServerResponse.write`, `PortRegistrySocket`, the Workbench bundle's identifier
renaming, `check:es-floor`'s Chromium lists, the bundle caps of browser artifacts, AL,
`toolchain-build/worker-bundle-shared-runtime-dedup` — 8c-b. `fs.ReadStream` from Node's source — 9r.

## Unit 7's measurement

Verbatim from `distribution/isolate-stream-core-abort-controller` (deleted 2026-12-01, delivered); its
«8c» is this unit for these rows:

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

## Challenge

challenge: 2026-12-01 — none (child of a goal; premise in goal §Challenge)
