---
area: runtime-js
status: ready
title: Node v24.16.0's stream core is vendored, generated and bound in rifty, unwired, with a CI differential against Node's bindings
created: 2026-11-25
why: First of the three core units of goal node-streams-as-in-node (8a): the generated core must exist and be proven before anything imports it, as the zlib engine (#452) does
epic: node-streams-as-in-node
sources: [docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, docs/backlog/epics/node-streams-as-in-node/reference/results/ownership.txt]
code: [tools/publishing/generate-node-streams.mjs, packages/io/src/streams/node/bindings.ts, tests/integration/node-streams-differential.test.ts]
---

## Context

Unit 8a (map item 8a, ADR-0575 §1–2, §7). Vendored sources, generator (ADR-0574 pipeline + drift
check), bindings, zlib constants without the zlib module (`adapters.js:94`), the third-party
manifest entry before anything is published. `internal/events/abort_listener` is Node's file whole
(variant A); which variant ships is AL's (`runtime-js/stream-core-abort-listeners-host-event-target`).
Not wired: nothing imports it (as the zlib engine, PR #452). User scenario: the goal's (8a changes no
program's outcome: the carrier, `packages/isolate-host/tests/streams-scenario.test.ts`, stays as is).

Baseline on main `be99bee9e` (after #455, #456, #457, #459, #462, #467, #469), re-run merged with
main `7dca73539` (after #468, unit 4), in-process, Node v24.16.0, the program on rifty's `process` (the one the core binds): the generated core on Node's own
bindings equals live Node on every row of every item run (136); on rifty's bindings it equals that
on all but the rows pinned below. The probe's `results/` numbers
predate #455–#469 and are not this unit's base.

Differential, by `results/ownership.txt` row (owners there are the last unit of a row; here the
owner is the binding unit, since the differential bypasses the wiring 8c/9r/9w):

| ownership rows | here |
|---|---|
| in-process `m1`, hook matrix, `m2`, `m3`, `m6`, `m7`, `m8`, `m10` (8c, 9r, 9w, guard) | equal |
| in-process `m4`, `m5`, `w1`, `c-*` (10 programs) | equal (the `m4`/`m5` timer rows since unit 4, PR #468) but: `m5` «member types» (`_writev`), owner 5; `w1` `win-4.out` masked (a race inside Node) |
| `b1` rows of 1, 2, 3 (landed) and its guards | equal (the fs.read-vs-timer and fs.write-then-close guards by their declared Node outcomes, `RACES`; `w.txt` masked) |
| `b1` «fs.writev / fs.fsync …» (5) | pinned, owner 5 |
| in-process `m9` (AL, 8c, guard) | «promises.pipeline … stopping listener», «finished(r, {signal}) …», «addAbortSignal …» pinned, owner AL; `map`, `reduce` equal |
| parity `cases/stream` (70) and `cases/fs` stream cases (7) | 74 run, equal; 3 not run (stdin/node-cli-eval kinds) |
| isolate rows (19) | not run: Node's bindings exist only in a Node process; the isolate gets the core at 8c (and 7) |
| Workbench `chromium-fd`/`chromium-d` rows (39; all of 4b's) | not run: browser-host fd cost, the core wired there at 8c/9r/9w |
| `zlib-diff` | not here: zlib unit 3's entry criterion, after 8c |

Added here (not in the table; programs in `tests/integration/node-streams-differential/programs/`,
review of PR #471 round 1):
- `p1-intrinsics-replaced` (55 rows, a process each) — a guest replaces an intrinsic after load.
  Throwing replacements where live Node completes; where Node's own code reads it live too (`push`,
  `shift`, `unshift`, `splice`, `filter`, `forEach`, `@@iterator`, `call`, `bind`), a marking one that
  delegates and names each caller in the core or in a rifty module (review round 2). The bindings
  capture; the rifty modules behind them do not: 20 rows differ, owner
  `runtime-js/post-guest-paths-use-replaceable-intrinsics` (each read site listed there; one a silently
  lost run: `queueMicrotask` no-op → exit 0, no output); the uncaught report of `shift`/`splice`
  (throwing rows kept for it; owner `runtime-js/browser-host-realm-uncaught-fatal-report`); `bind`
  throwing: equal since PR #472 fixed the process-end `ReferenceError` (rifty throws in fs's keepalive,
  Node in `_onceWrap`: the `bind` marking row shows the rifty caller).
  (`bind`'s `_onceWrap` row is equal since PR #482: `events` is Node's text.)
- `t1-tick-order` (5 rows, a process each) — `process.nextTick` against promise jobs: stream work
  beside 12 promise jobs (`Readable.map().toArray()`, `stream/promises.pipeline`), ticks queued in a
  `for await` body and from a microtask, the main module's tick/finish/promise order (live Node 300
  of 300 each). 4 differ, owner `runtime-js/next-tick-order-as-node`; the main-module row is equal.
- `p2-emitter-store`, `e1`–`e4` — the core's dependency on Node's `EventEmitter` (store, `eventNames`,
  unhandled `'error'`, `errorMonitor`, `captureRejections`, listener limit, statics): `events` is Node's
  text since PR #482, so `p2`, `e4` and `e3`'s rows are equal; `e1`/`e2` differ by the fatal report's
  form (owner `runtime-js/browser-host-realm-uncaught-fatal-report`), `e3` by the warning's hint
  (`runtime-js/process-versions-node-honesty`); `m10`'s listener counts by the absent
  `process.getBuiltinModule` (2 rows, `runtime-js/process-get-builtin-module`).
- `p3-function-names` — names, lengths, `util.inspect` of the core's functions: equal but 2
  (rifty's inspect omits a function's own properties, `runtime-js/inspect-default-format-gaps`).
- `p4-binding-paths` — ordinary paths through each binding (Blob, Buffer/Uint8Array fs paths, web
  adapters with ArrayBuffer/SharedArrayBuffer/offset chunks, DEP0135 and `noDeprecation`, the safe-integer
  bound, hidden validator frames, aggregated destroy errors): equal but the warning hint
  (`rifty --trace-deprecation`, `runtime-js/process-versions-node-honesty`).
- `m5b-write-16mib` — `m5`'s row of 16 MiB without the fixture's 3 s verdict per row (review round 6): equal.
- `s2-module-retry` — a core module whose evaluation throws is evaluated again by the next `require`
  (review round 5): equal.
- `f1-file-url` — `ERR_INVALID_FILE_URL_HOST` `on a POSIX platform` vs Node `on darwin`/`linux`
  (`runtime-js/file-url-host-error-platform`).

## Challenge

challenge: 2026-11-25 — none (child of a goal; premise in goal §Challenge). Taken into work
2026-11-26: S7 closed by Acceptance 4 below (rows of landed owners equal; the rest pinned with owner).

## Acceptance

1. Vendored: the 28 Node v24.16.0 files of ADR-0575 §1 and `LICENSE` under
   `tools/publishing/node-streams/vendor/`, each sha256-pinned in the generator, equal to
   `node-v24.16.0.tar.xz` (sha256 `2ff84a6d…f30f`). A changed vendored byte reds the generator
   (`tools/checks/node-streams-generator.test.ts`). → ADR-0575
2. Generated unedited: whole modules are the vendored text byte for byte; a selected module is
   upstream top-level statements unedited, in upstream order, between three generated parts (narrowed
   `primordials` header, `PRELUDE` of narrowed requires, `module.exports`); each in Node's builtin
   wrapper; committed as built, no minifier. `internal/errors`' module-local `kIsNodeError` is replaced by
   the realm's one (`@riftydev/io/errors`, ADR-0581 §3) through its prelude `rifty-io/errors`. The
   `primordials` are the generated file's own import of io's one object, no parameter of the factory
   (review round 5, S3); the loader is `loaderSource` of `node-module-set.mjs`, shared with `events`
   (a module whose evaluation throws is evaluated again, S2). What a dropped top-level statement runs
   when Node evaluates the file is the pinned list `DROPPED`, exactly; a form outside it (an IIFE, a call of a local
   function, a tagged template, a destructuring assignment, a statement kind) refuses by name (N3). By form,
   not by effect: a listed form with other operands and a getter a declaration reads pass (none at the pin). The committed output equals a fresh run
   (`pnpm check:node-streams-drift`, CI lint-and-typecheck and `pr:check`); a changed generated byte,
   a new upstream `require`/`internalBinding` id or a new global read is red. After generation every
   function reachable from each module's exports (statics, prototype members, accessors) has Node's
   `name` and `length` (`names-vs-node.cjs`, against Node's own modules; RED on the minified output:
   24 paths). → ADR-0575
3. Bindings repeat Node's. `primordials` are io's one object (`packages/io/src/primordials/`,
   ADR-0580: Node's `per_context/primordials.js`, unedited, run once when io evaluates, before guest
   code; no second copy here since the swap of 2026-12-01); the object is frozen with a null prototype, its keys and shapes are a fresh
   run's, Node's own key set has none it lacks (one extra, `ErrorPrepareStackTrace`: Node runs the file
   before its bootstrap sets it; a realm that has the slot when io evaluates gets the key, the isolate
   guest — its slot is set in `setUp()` — does not: its keys are Node's own 813, PR #516; compared with
   `--no-node-snapshot`: Node's snapshot-built object lacks 9 keys), and the core's modules receive that very object (identity asserted in
   `bindings-vs-node.mts`). On Chromium 108 `PromiseWithResolvers` and `SymbolAsyncDispose` are absent
   (creating the core throws by name; 8c's floor row) and `SymbolDispose` is io's seed (Node v20's
   `Symbol.for('nodejs.dispose')`, ADR-0580). `check:primordials-only` holds `bindings.ts` to these
   primordials (its captures: `captureHost`, `sharedArrayBufferByteLength`). The rest, by kind: 22 structural identities (7 rifty modules: the registry's; 8 captured
   host objects: the global as captured at the first core creation; `isArrayBufferView` = `primordials.ArrayBufferIsView`; 6 rifty
   members captured when the core is created: `util.inspect`/`format`/`debuglog`, `util/types`
   `isPromise`/`isNativeError`, `FastBuffer`); 7 data compared with Node's binding (the zlib table, key
   order included, no zlib module; the 4 `stream_wrap` indices, `streamBaseState`, `UV_EOF`); 16
   hand-written with probes (5 brand checks, 4 symbols, `startup_snapshot.namespace`, 6 named gaps).
   `process` is not a binding: the host creates a core over its process object,
   `createNodeStreamCore(b.internalBinding, b.bind, process)` with `b = coreBindings()` (ADR-0575 note
   2026-12-01; `PROCESS_MEMBERS`, generated, holds the members the core reads: a new one is drift). No
   registry of cores: which core a same-realm child gets is 8c-b's. Two capture moments: JS
   intrinsics and Node's primordials at module evaluation; host-provided globals (`HOST_GLOBALS`) and
   the rifty members re-bound as Node internals at the first `coreBindings()`, after the host's install
   and before guest code (a test deletes 14 host-installed globals before `bindings.ts` evaluates and
   restores them before the core is created). One absent then makes `coreBindings()` throw by name and
   captures nothing (each of the 9 host globals and 7 members, one at a time; N6); a later call captures
   nothing again. The factory refuses by name a `process` that is no object or lacks a member of
   `PROCESS_MEMBERS` (but `noDeprecation`, which Node's own lacks). The tables bind exactly the ids the generated core reads
   (`packages/io/tests/node-stream-bindings.test.ts`, a Node child with `--expose-internals`).
   Behaviour (`bindings-vs-node.mts`): a binding without a probe fails; every global Node's
   primordials capture and `HOST_GLOBALS` are replaced through getters by delegating markers
   (constructors included: `Function`, `WeakMap`, `Blob`, …); brand inputs derived from the type
   (every TypedArray kind, `DataView`, both buffers, `Blob`/`File`, the web streams; each real, a
   subclass, another realm's, `Object.create(prototype)`, a forged tag, a Proxy: 121 samples);
   The same probe runs over the bindings out of a bundle whose other module declares each of their
   top-level names (`--collide`): `name`/`length` of the hand-written ones stay Node's (RED for a top-level
   `function isUint8Array`: `isUint8Array2`, the author of 8c-i, 2026-12-01). Their text is not Node's
   (a bundler prints it): declared.
   Two real `NodeProcess` objects in one realm, a core over each: its calls reach its own process with
   the receiver its call site gives. Declared: `internalBinding('types')`'s brand tests; the `AbortError`
   of `events.once` and of `addAbortSignal` are two classes (Node: one `internal/errors`; owner
   `runtime-js/stream-core-and-events-two-internal-errors`); and io's builtin registry's live `startsWith` on every
   `process.*` call (`p1` row pinned, the registry's fix). Capture at load of the 6 rifty members:
   8c's row in `runtime-js/stream-core-node-sources`. Mutants: `mutate-bindings.mts` (on demand, parts
   ≤ 12 min under the bounded shared lock) derives every wrong form of each binding from that table,
   plus source regressions (host globals at load, an absent host global or rifty member kept as
   `undefined`, captured again) and unchanged-tree controls; its committed result `bindings-mutants.txt` (header: the
   head it ran at): 212 generated, 212 killed, 0 declared, controls 3/3 (round 2: 502; 296 primordial
   mutants went with the hand-built primordials; round 5: 5 of the primordials' origin and of the registry
   of cores went with both, 2 of absences came; round 6: 3). → ADR-0575, I1
4. Differential (`tests/integration/node-streams-differential.test.ts`, CI `test:run`): every
   fixture program of the goal (`packages/isolate-host/tests/fixtures/streams-scenario/`), the hook
   matrix, the programs above and the parity cases, three ways — live Node, the core on Node's
   bindings, the core on rifty's. One comparison (`node-streams-differential/compare.ts`, its own
   negative tests in `compare.test.ts`): each column's exit (live Node's must be the item's declared
   code, `EXIT`, else 0), stderr without frames, the loader's source excerpt and the pid, every
   stdout line at its position, and every file under the cwd at exit (the run's own included),
   compared whole and in order. Tolerated only as named substitutions on both sides: a race
   (`RACES`, Node's own variance: correlated outcomes of lines and file digests, each column holds
   exactly one) and a pin (`PINNED`: Node's value, rifty's, the owner). Races: `b1` «fs.read callback
   vs a timer due now» (live Node 298/300 `timer,read cb,immediate`; rifty's `timer,immediate,read cb`
   never varies: pinned in the race, owner `runtime-js/loop-phase-of-current-turn`), `b1` «fs.write then fs.close
   in the same tick» with `w.txt` (2026-11-29, 300 runs under load: close first 168, write first 131,
   EBADF + 0 B 1), hook matrix «Writable async _destroy callback» (6 of 1200), `w1` `win-4.out` 0 B or
   the first 1024 B (0 B: review 1/300 sequential, 6/300 at 20 parallel; 12/300 sequential at load
   >100). The rifty column runs the hosts' own process setup (`installProcessGlobals`: rifty's
   `process` global, `Promise.prototype.then` patched), one `process` for the program and the core,
   its lifecycle (uncaught dispatch, fatal report, `beforeExit`, exit code) run by rifty's lifecycle
   code over Node's event loop. What stays Node's (8c re-proves each per host): the event loop,
   timers, microtasks, and the host globals the bindings capture — `AbortController`/`AbortSignal`
   (their `EventTarget`), `ReadableStream`, `WritableStream`, the queuing strategies, `TextEncoder`,
   `Blob`, `SharedArrayBuffer`, `queueMicrotask`.
   Proven: the core on Node's bindings equals live Node on every row; on rifty's it equals that on
   every row but the pinned ones, each with its owner: 5 (`runtime-js/fs-writev-fsync`), AL,
   `runtime-js/next-tick-order-as-node` (the tick-vs-promise-job order: `t1`),
   `runtime-js/loop-phase-of-current-turn` (`b1` read vs timer),
   `runtime-js/post-guest-paths-use-replaceable-intrinsics`,
   `runtime-js/browser-host-realm-uncaught-fatal-report`, `runtime-js/process-get-builtin-module`,
   `runtime-js/process-versions-node-honesty`, `runtime-js/inspect-default-format-gaps`,
   `runtime-js/file-url-host-error-platform`, `runtime-js/process-stdio-writable-end-surface`
   (`g-process-stderr-pipeline`). One item at a time (three processes) below 16 cores:
   `it.concurrent`'s fifteen on a four-core runner slowed the files beside them past their test timeouts (round 5, B1). `m5`'s 16 MiB row
   runs as `m5b-write-16mib` without the fixture's 3 s verdict (round 6, S1; `MOVED_ROWS`). Of 8b's consumer programs three run
   (`g-gzip-alone`, `g-web-streams` equal); the other ten are in `NOT_RUN` by what their run gave. Rows of landed owners 1, 2, 3, 4 are equal, not pinned
   (4b's rows are all Workbench, not run). A pinned row that turns equal is red until its pin goes;
   every program and case is run or in `NOT_RUN` with its reason. → I1–I7, I9, I10
5. Not wired: `check:arch` `node-stream-core-has-no-production-importer` (a product importer is
   red; a path built at runtime — concatenation, template with substitutions, `join` — is not seen:
   no literal names the core, and flagging every non-literal `import()` reds legitimate ones). 0 B on every artifact, measured on HEAD against its merge-base with main (worktrees at
   equal-length paths): every file of `packages/*/dist`, `tools/shadow-registry/dist`,
   `services/eddy/dist` after `pnpm build:libs` (sha256; `guest.js` included) byte-equal, and of
   `apps/playground/dist` after `pnpm build:playground`: two builds of each tree (the build is not
   deterministic, `toolchain-build/playground-build-not-deterministic`), the sets of outputs compared
   (a HEAD output equal to some base output is the same; source maps' `sources`/`sourcesContent` equal); `pnpm test:client-bundles`
   min/gzip of `main`/`sw`/generic/toolchain equal; `check:es-floor` green. Recorded in the PR
   body; re-measured by the reviewer at merge time. → ADR-0575 §7
6. License: `tools/publishing/third-party-manifest.json` records `io/src/streams/node/generated` as
   Node `v24.16.0` (MIT, `node.LICENSE`), marked `unshipped: runtime-js/stream-core-node-sources`
   (PR #452's mechanism, carried here): unused it is green, a package shipping it is red until 8c
   drops the mark; `pnpm check:third-party-notices` green. → ADR-0575 §1

Merge order: 8a merges once 8c-i's PR (`runtime-js/stream-core-node-sources-isolate`) is open with its differential green. 8b is on main already
(PR #496, 2026-11-30; the manager's change, the goal's map §Items «Merge order» and ADR-0575 §7's correction); until then the PR stays open, titled `[hold: merges with stream-core 8c]`. A pin whose owner lands first turns
red here: the PR merging second drops it (unit 4, PR #468: its 3 pins dropped at the merge of main
`7dca73539`).

## Parity cases

The oracle is live Node v24.16.0 and Node's own bindings, per row (Acceptance 4). RED targets,
pinned with owner: `b1` writev types and `m5` member types (5); `m9` three
stopping-listener rows (AL); `t1` 4 (tick order); `p1` 22 items (post-guest intrinsics 20 items / 24
rows, fatal report 2); `p5` 1 (an empty fs path, `runtime-js/fs-empty-path-opens-cwd`); `e1`, `e2` 2 (fatal report), `e3` 1 (identity), `m10` 2; `p3` 2
(inspect); `p4` 1 (identity); `f1` 1; `g-process-stderr-pipeline` 1.

## Out of scope

- Wiring (`node:stream`, io's exports, `fs` stream classes), internal consumers, the ES floor
  (`AbortSignal.any`, `Symbol.dispose`, `Promise.withResolvers`: creating the core without the last
  throws `node-streams: no primordial PromiseWithResolvers`), the isolate and browser hosts: 8c,
  9r, 9w, 7.
- Named gaps the core reaches only through a native handle: `stream_wrap` `WriteWrap`/`ShutdownWrap`,
  `uv.errname`/`getErrorMap`, `process.emitWarningSync` → `NotImplementedError`; `FileHandle` as an
  `fd` option (nothing is one; Node accepts it) until rifty has `FileHandle`.
- `internal/event_target` symbols on a host `EventTarget` (AL); rifty modules reading live intrinsics
  (`runtime-js/post-guest-paths-use-replaceable-intrinsics`).

## Decisions

- 2026-11-26 — author: output in `packages/io/src/streams/node/` (the probe's wiring place; 8c consumes it), committed as built: no minifier (review round 1: esbuild `minifySyntax` dropped 9 of Node's function names, its renamer made `HideStackFramesError2`); 271 436 B raw / 61 691 gzip (round 5); bundles minify downstream (8c's, with ADR §1's identifier rule).
- 2026-11-26 — author: the shared generator steps move to `tools/publishing/node-sources.mjs` (third consumer of the ADR-0574 pipeline); url-legacy and node-blob output byte-identical. PR #459's generator would join it.
- 2026-11-26 — author: primordials built as Node's `per_context/primordials.js` builds each (`uncurryThis = bind.bind(call)`, `makeSafe`, `SafePromise*` assigned, not named), per ADR-0575 §2 (not Node's file whole: ~1 500 entries for 79).
- 2026-11-26 — author: rifty modules through io's builtin registry when the core reads them, each cached once; the registry reads `startsWith` live (a new registry export to avoid it changed the Workbench chunking and maps — measured, reverted — so it stays the registry's fix, pinned); one not registered throws by name (no fallback); `process` read per call through the factory (ADR-0458); host globals captured with the primordials at bindings load, `util.inspect`/`format` when the core is created (Node's errors read `internal/util/inspect`, not the public `util`). Load order per host is 8c's.
- 2026-11-26 — author: zlib constants are a data module in io (generated from live Node's binding, equal by test); runtime-js keeps its copy until 8c or zlib unit 3 dedups (no product bytes change here).
- 2026-11-26 — author: `internalBinding('types')` → rifty's `util/types` (C++ `IsPromise`/`IsNativeError` have no exact JS brand check; read only by `promisify`'s DEP0174 test).
- 2026-11-26 — author: acorn is runtime-js's own dependency (8.16.0, pinned by the generator), the AST walk the generator's own: a root `acorn` devDependency (ADR-0575 §1's wording) hoisted `node_modules/acorn` and changed the playground bundle's CJS interop (`function-bind`'s lazy init; measured, reverted).
- 2026-11-26 — author: differential columns live Node / Node bindings / rifty bindings in children (rifty in-process, memory VFS); `fs` = the column's `fs` with the core's stream classes, as `lib/fs.js`; the rifty column's program sees rifty's `process` and `console` (bytes to fd 1/2 by `setDefaultProcessOutputSink`), Node's uncaught errors/rejections/`beforeExit`/exit handed to rifty's lifecycle (`process-lifecycle-events.ts`), browser-host fatal report (not the isolate's Node report); `p1` rows that end Node's process outside the core (`pop`, `apply`) are not rows.
- 2026-11-26 — author: `internal/v8/startup_snapshot.namespace.isBuildingSnapshot()` returns `0`, as Node's flag-buffer read (was `false`; the behaviour test).
- 2026-11-26 — author: the `unshipped` manifest mark is PR #452's code, carried verbatim; whichever merges second drops the duplicate.
