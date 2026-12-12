---
area: runtime-js
status: draft
title: node:stream runs Node v24.16.0's generated stream core: wired, internal consumers moved, the hand-written core removed
created: 2026-11-25
why: rifty's hand-written stream core differs from Node on every lifecycle, member, Transform and pipeline row measured (m1 0/14, hook matrix 10/76, zlib-diff 26/45); Node's own files over the same modules equal Node there (route B)
epic: node-streams-as-in-node
sources: [docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, docs/backlog/epics/node-streams-as-in-node/reference/results/summary.txt, docs/backlog/epics/node-streams-as-in-node/reference/results/route-b-zlib-diff.txt]
---

## Context

Unit 8c-b «Core wiring, browser hosts and removal» of goal node-streams-as-in-node (map item 8c-b, ADR-0575 §7). Stands on 8c-i, 8a, 8b, the
bindings 1–2, AL (`runtime-js/stream-core-abort-listeners-host-event-target`) and `toolchain-build/worker-bundle-shared-runtime-dedup`.

Split 2026-12-01 (the user's order, goal §Decisions: the isolate first): the isolate guest's wiring is
8c-i, PR #516 (done). Whatever below names the isolate (its rows, its 9 pins,
S1/S7's isolate share, the nextTick data for the office libraries, and what PR #471 adds to this text
for the wiring: core creation after `setUp()`, the primordials key-set, `kIsNodeError`'s binding) is
8c-i's in the isolate; this unit keeps
in-process, Workbench, SDK, the consumer moves and the removal of the hand-written core. Not yet
re-cut line by line: done when this unit is taken.
After 8c-i (PR #516): the isolate's rows here are closed or pinned there. #486's two guards (2629 before-exit programs, the exit
differential) run over Node's core now. The emulation (`node-flowing.ts`, `once-exiting.ts`, `Readable.prototype`'s listener methods) is
read on every other host (the probe and `process._exiting` are runtime-js's), so a sample stays on the hand-written core in-process:
`tools/node-parity-runner/cases/stream/hand-written-core.test.ts` (360 programs against `main`'s column, 15 exit cells against live
Node). It goes with the core here. Workbench and SDK have no such rows, as before.

Before Node's core sees a host's own objects (8c-i's finding, no 8b row held it): every object that is a stream in Node and none of the
core's there needs Node's `writable`/`readable` — stdio on every host, `fs` streams until 9r/9w, and on these hosts also
`ServerResponse`, `ClientRequest`, `PortRegistrySocket`, the upgrade sockets, child stdio, `createHash` where real. What to pass first: the
inventory and operation table of `isolate-host/tests/stream-objects.test.ts` run on the host (`stream-object-ops.json` is the isolate's
column), and `g-duplex-from-writable`, a guard on all four hosts (the SDK's stdio callbacks excepted).

Scope:
- wire the generated core into `@riftydev/io` and `node:stream`;
- move the internal consumers: `ServerResponse.write` → `false` + `'drain'`; the stream shape that
  `finished(req.socket)` needs; io's `onDestroy`;
- remove the hand-written `packages/io/src/streams`, its unit tests and ADR-0353's callable
  constructors.

Acceptance:
- 8b's rows stay green;
- plain-stream rows of `m1`–`m3`, `m6`–`m8` and the hook matrix = Node in the isolate and Chromium;
- parity `cases/stream` 66/66 and each absorbed draft's repro (map §Absorption, 21 drafts);
- `check:es-floor` lists extended with `AbortSignal.any`, `Symbol.dispose`/`asyncDispose` and
  `Promise.withResolvers`, and the blocking Chromium 108 worker-realm floor lane (`tests/browser-floor/`)
  (done in PR #767: `node-primordials.ts` seeds `SymbolDispose`, `SymbolAsyncDispose`, and
  `PromiseWithResolvers` on Chromium 108 when absent, and `check:es-floor` rejects new bare reads);
- identifier renaming changes 1 of 105 parity cases run (5 more skipped on both builds:
  stdin/eval/esm kinds; `results/route-b-minify.txt`): `stream/from-web-options`, whose V8 `TypeError`
  text names Node's `signal` inside `abort_listener` (variant A). The Workbench consumer bundle renames,
  so 8c either keeps identifiers in the module there or declares the row; a guard row runs
  `from-web-options` on that bundle. AL's variant can change this.
- the core is created after the host installed its globals and before guest code runs (PR #471 reviews
  N10, round 4 S3), on the browser hosts: the bindings capture JS intrinsics and Node's primordials at
  module evaluation and, at core creation, the host-provided globals (`HOST_GLOBALS`: `Blob`,
  `AbortController`/`AbortSignal`, web streams, `TextEncoder`, `queueMicrotask`, …) and the rifty members
  re-bound as Node internals. Kernel Workers (Workbench, SDK) have the browser's classes before module
  code, and the pre-entry hook (`installNodeRuntime`) then replaces `fetch`, `global` and (COI)
  `TextDecoder` — none captured. So creation goes after the pre-entry hook and before the guest entry
  (the isolate guest's `setUp()`: 8c-i, PR #516);
- which core a same-realm `node` child gets, and what caches it (PR #471 review round 5, S1, at its
  `8846056be`; 8a's registry, `nodeStreamModule` keyed by the active process, is gone with it).
  `child_process-exec.ts`'s child process object (no `nextTick`, `emitWarning`, `platform`) is the active
  bootstrap while it runs (`child_process.ts`, `setActiveNodeProcessBootstrap`): a core created over it
  (at `8846056be`) threw where a call site reached a missing member (`Writable.end`) and was silent
  elsewhere (`destroy(new Error('boom'))` emitted nothing); when the child read `stream` first, a cached
  registry read (io's `loadBuiltin`) kept its core, and the parent's `Readable.from` failed
  afterwards. Now creation over it throws by name (`node-streams: the process has no emitWarning`). Hosts switch the active process by `setActiveNodeProcessBootstrap`, not by
  `registerBuiltin`, which also drops the cache: the test switches as they do. Node: one process, one core
  per child;
- a host's globals are captured once per realm, at the first `coreBindings()` (N10): a second core in the
  realm does not capture again. A host that replaces one between two cores is this unit's to rule on;
- the primordials' key set in the browser realms: compared with a fresh run of Node's file there (the
  built object has one key Node's own lacks, `ErrorPrepareStackTrace`, ADR-0580/ADR-0581); on
  Chromium 108 `SymbolDispose`, `SymbolAsyncDispose`, and `PromiseWithResolvers` are seeded in
  `node-primordials.ts` when absent (PR #767; guarded by `tests/browser-floor/es-floor-worker.spec.ts`);
- an uncaught core `ERR_*` error's header on the browser hosts (8a binds the core's `kIsNodeError` to
  `@riftydev/io/errors`, ADR-0581): `Name [CODE]: message` with a function in the
  `Error.prepareStackTrace` slot, the declared `Name: message` without;

- the bundle caps: if `pnpm test:client-bundles` crosses a cap, the PR recomputes it by
  `tools/checks/client-bundle-budget.mjs`'s rule (cleaned size × 1.5, rounded up to 1000 B), with the new
  measurement and its cause in that file, and publishes the breakdown of the growth; the cap is not a
  stop condition (map §Open questions, the caps).

Rows found by PR #486 rounds 7 to 10 (Node v24.16.0, isolate): `stream.finished(stream, 5)` and `stream.finished(new EventEmitter(), cb)` are accepted
(Node `ERR_INVALID_ARG_TYPE`; rifty's own sockets are emitters with no `write` / `pipe`; an error of that emitter: Node throws at the call, exit 1; `main` 1; here the callback alone, 0), and a `destroy()` without an error calls the callback with no error (Node `Premature close`). Node's `'resume'` on `on('data')`'s tick is missing (93 + 4 exit
differential pins). A returned async iterator nobody asked leaves the stream paused (48 pins). (In the isolate all of these equal Node since 8c-i, `stream-core.test.ts` `members`; the before-exit column is live Node's.) Emulation to drop with
this unit: `packages/io/src/streams/node-flowing.ts`, `once-exiting.ts`.

zlib unit 3 starts after 8c-i in the isolate and after this unit on the other hosts (the manager,
2026-12-01; both maps).

Row to close (PR #462 review N4): `new Readable({ encoding: 'UTF-8' }).readableEncoding` — Node keeps the option
value (`'UTF-8'`, `'Binary'`; also Duplex/Transform), rifty normalises (`utf8`): `callable-constructor.ts`
routes the option through `setEncoding`. Node's `ReadableState` sets `encoding = options.encoding`.

nextTick order (2026-11-29): the core schedules through `process.nextTick`, whose order against promise jobs differs from Node's on every host; this unit is not blocked — its stream rows that show it are pinned to `runtime-js/next-tick-order-as-node`. Owed at this unit's close (that item's Decisions, the user's answer of 2026-11-29): whether the goal's carrier programs (as far as they run at this unit's close; the rest with 9r/9w) and the office libraries observe the difference once the core is wired — reported to the user, who then takes that item's questions 1–2.

## What 8b leaves this unit (PR #496; rows: `reference/stream-core-consumer-guard-rows/README.md`)

- **Guards.** A row with no key in `CONSUMER_PINS.<host>` (`packages/isolate-host/tests/stream-consumer-pins.ts`)
  equals Node today: this unit changes no guard. A guard may not become a pin without an owner line in review.
- **Pins that flip here.** Every pin owned by `runtime-js/stream-core-node-sources` (21 in-process, 9 isolate,
  34 Workbench, 32 SDK keys): Node's value is beside them in `CONSUMER_NODE`. They are: the callback
  arguments of `pipeline`/`finished` (`args=1 null` → `args=2 …`, `args=0`); no `'close'` after
  `'end'`/`'finish'` (`autoDestroy`); `instanceof Stream` false; error codes of a write after end or destroy;
  `pipeline`/`finished` refusing web streams; `finished(s, cb)` whose Promise also rejects — the call shapes
  that hit it: `finished(webReadable, cb)` (`TypeError: stream.on is not a function`, unhandled) and
  `finished(stream, cb)` followed by `stream.destroy(err)`.
- **Pins that stay**, each with its owner beside it: the items named there, and the declared ones — how far a
  sender runs ahead of a paused reader (Node's kernel socket buffers; `count` is masked on Node's side),
  `process.stdin`'s pull APIs, no-COI `worker_threads.Worker` and `execSync`, the isolate's ceilings
  (ADR-0557), and in-process the missing `'exit'` event (`toolchain-build/parity-seeded-process-emits-no-exit`).
- **In-process skips** (`tools/node-parity-runner/cases/stream/consumer-guards.test.ts`): `g-child-stdio`,
  `g-http`, `g-net-server` (`toolchain-build/parity-in-realm-drain-cap-no-declared-bound`); `g-gzip-alone`
  runs since ADR-0594's zlib hold (50/50, 2026-12-09). C1's same-realm `node` child has no stdio row anywhere.
- **The rows' mutation table** (`reference/stream-core-consumer-guard-rows/`) swaps today's `packages/io/src/streams`:
  with that directory gone those swaps no longer apply.

Route B measured (`route-b-s5-consumers.txt`): `finished(req.socket)` throws `ERR_INVALID_ARG_TYPE`
where today and Node accept; a source piped into an unread `ServerResponse` reads 2001 chunks (Node
56–96, today 8); the `pipeline(src, res)` callback gets `args=1` today, Node's `args=2`, and route B
once ordered it after the response. Node's core accepts a plain `EventEmitter` with `write`/`on`
(`ClientRequest`, `ServerResponse`, `process.stdout`, the upgrade sockets) and throws only without
`write`/`pipe` (`PortRegistrySocket`); there a regression is a callback that never fires (`TIMEOUT`),
fires early, or a warning (review probe: more than 10 `'close'` listeners, `MaxListenersExceededWarning`).

Failed `pipeline` order (PR #726, 2026-12-09; rifty in the Node host after #730): `pipeline(<Readable>, <Writable
failing its first write>, cb)` logging both `'close'`s and the callback — Node v24.16.0 `w:close, src:close, cb W`,
rifty `cb W, w:close, src:close` (Node calls back once every stream closed). Cells `*/mid-body/pipeline/*` of
`tools/node-parity-runner/cases/http/client-teardown-matrix` are declared on it; they go stale here.
`'end'` after `destroy()` (same PR): a `Readable` with its body pushed and ended, `resume()`, then `destroy()` with an async
`_destroy` — Node `end, close`, rifty `close`. Cells `*/unread/req.destroy()+res.destroy()/*/keep-alive` are declared on it.
Failed `pipeline` outcome (same PR, review round 2, Node 3 runs stable): a source whose body is pushed and ended, piped
into a `Writable` whose `write` calls back with an error at once — Node `sync-end, r:end, r:close, w:close, cb W`
(the source ends; Node's `destroyer` skips a stream whose eos finished without error, and the writable's error
reaches `pipeline` a tick later), rifty `sync-end, cb W, w:close, r:close` (the source destroyed, no `'end'`). Over
http `pipeline(res, w)` on a complete `ok` body: Node `res:end, req:close, w:close, res:close, cb W`, rifty
`cb W, w:close, req:abort, res:end, req:close, res:close` (`req.aborted` true). Compat `http.md` row HTTP objects as
Node streams.
The matrix's `pipeline` axis (PR #726): a `w` failing 30 ms in — Node `res:close, w:close, cb W`, rifty
`res:close, cb W, w:close`; a `w` taking every chunk — Node `w:close, res:close, cb`, rifty `cb, w:close, res:close`; the
response's error with `w` healthy — rifty's callback inside the response's `'error'` emit, before a listener added after
the pipeline's (Node after both closes). Cells `*/{at-response,mid-body}/pipeline→late-fail/*`,
`*/at-response/pipeline→ok/*`, `*/mid-body/pipeline→ok/*#late` are declared on it.

Parity `http/client-member-names` (PR #726) declares under this item the client response's Readable
members the hand-written core lacks (`closed`, `compose`, `errored`, `isPaused`, `readableAborted`,
`readableBuffer`, `readableDidRead`, `readableFlowing`, `unshift`) and its internals under public names
(`flow`, `maybeRead`, `scheduleReadable`… 15); the core's removal closes both.

Which row goes red for each (by mutant): `finished(req.socket)` throwing → `g-http` `req.socket` `finished`;
2001 reads → `g-http` unread-response row (`1<=reads<=700`); the `pipeline(src, res)` callback after the
response or with other arguments → its `g-http` row; `ClientRequest`, `ServerResponse`, upgrade/`net` sockets
accepted but never finishing → their `finished` rows (`TIMEOUT`); `process.stdout`/`stderr` called back while
open, or not on 'finish' → their `finished` rows; a readline interface that keeps its input listeners → its
listener counts. A `warning:` key (more than 10 listeners of one event) has no mutant.

## Open findings (review round 4)

Carried verbatim from the manager's review of PR #450, round 4 (2026-11-25); owner = this unit. They close when the unit is taken into work, by its own contract and review.

- S1 (owner 7/8c): «isolate-строки: Node сам создаёт `AbortController` в `pipeline.js:195`, `duplexify.js:213`, `operators.js:252`, `:62`»; «правила isolate заданы по именам, а не из данных (S1: регулярка `/pipeline/` теряет m7 «async gen stage throws»; `w1` pipeline в isolate → `['9r']` вместо 7, 8c, 9r) — либо добавь колонку isolate маршрута B из продуктового прогона, либо запиши как известный предел». Round 4 recorded it as a known limit (`reference/ownership.mjs`).
  Unit 7's share (PR #472): its isolate rows `m7`/`m9`/`m10` measured on rifty's current stream and pinned (`packages/isolate-host/tests/abort-event-target.test.ts`); `m9` 3/5 equal Node by unit 7; left to this unit (8c): `m7` 11/11, `m9`'s `pipeline`/`finished` options rows, `m10` rows 1 and 3 (row 2: unit E's statics landed, ADR-0580); the route-B isolate column and `w1` stay open here.
- S7 (owner 8c): «isolate-строки 8c in-process дифференциалом не прогнать; 8c не упоминает свои m9-строки».
- B5 (owner 8c): «в окнах исход меняется на 6 строках (окно 8c: `c-unzip-stored`, `c-pipeline-asyncgen`, m4 `Readable.from(fs.ReadStream)`, `w1` `promises.pipeline`; …). Формула: «закреплены на исходе своего окна (колонка окна), изменения относительно сегодняшнего перечислены и объявлены»».

## Challenge

challenge: 2026-11-25 — none (child of a goal; premise in goal §Challenge)

2026-11-29, PR #482 (unit E, review round 2): the production Workbench's kernel-worker realm evaluates two
bundles' `@riftydev/io` copies (host and program entry; root cause and owner
`toolchain-build/worker-bundle-shared-runtime-dedup`), so node:events is two objects there. 8c on the
browser hosts needs that item first (a realm-wide authority was tried and withdrawn: its three
regressions are in that item).

2026-11-30 (manager): `runtime-js/node-source-error-text-lost-without-stack-hook` (with no function in
`Error.prepareStackTrace`, `console.log` and the fatal print lose these errors' text; measured on
`node:events`, PR #482) is decided before this unit wires the core. 2026-12-01: decided for 8c-i (declared;
that item); this unit re-reads it for browser hosts.

2026-11-30 (from the absorbed `runtime-js/events-prototype-shape`): `require('stream').toString()` starts
`function() {` (Node `function Stream(opts) {`; isolate, PR #482 head) — Node's file here gives it.

## PR-1 browser stream-object inventory: `core`-class instances (2026-12-11)

PR #769 (`tests/integration/browser-stream-objects.test.ts`, `tests/browser-unit/stream-objects.spec.ts`,
`tests/no-coi/stream-objects.spec.ts`) pins 26-operation `Node | today` rows for every `other` object
(plus host-specific browser `Writable`s), leaving `core`-class instances (`instanceof` `@riftydev/io`
`Stream | Readable | Writable`) unpinned until this unit replaces the core. Measured in-process
against live Node v24.16.0 (`main` `5b0b9550e`, same 26 operations as `tests/integration/browser-stream-objects/ops.cjs`):

- `http.IncomingMessage` (client `res`): **13/26 ≠ Node**, including false successes on `composeWrite`, `composeEnd`, `fromEnd`, `writableToWeb`, `finishedOnFinish` (plus `composeInto`, `composeIntoEnd`).
- `zlib.Gzip` (`zlib.createGzip()`): **6/26 ≠ Node** (false successes on `finishedOnFinish`, `composeIntoEnd`).
- `child_process.spawn('node', …).stdout`: **11/26 ≠ Node** (`pipelineInto`/`pipeInto` throw `uncaught TypeError` where Node settles; false successes on `finishedOnFinish`, `composeIntoEnd`).

Repro: run `ops.cjs batch <target>` on live Node v24.16.0 vs `tests/integration/browser-stream-objects/rifty-runner.mts` (`mode: 'today'`) with `IncomingMessage` (`(await openHttpPair()).clientRes`), `zlib.Gzip` (`zlib.createGzip()`), and `child.stdout` (`spawn('node', …).stdout`) added as temporary factories.

The replacement's table-before-code starts with Node|today rows for every `core` instance of this inventory.

