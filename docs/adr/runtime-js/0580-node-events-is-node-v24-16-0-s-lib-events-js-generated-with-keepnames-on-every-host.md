# ADR 0580: node:events is Node v24.16.0's lib/events.js, generated with keepNames, on every host

Status: Accepted
Date: 2026-11

> TL;DR: `require('events')` and `@riftydev/io`'s `EventEmitter` are Node v24.16.0's `lib/events.js`
> (with `internal/events/abort_listener`, `fixed_queue`, `events/symbols`, `assert` whole and the
> statements read of `internal/{errors,validators,util,util/inspect}`), vendored, sha256-pinned and
> printed by the pinned esbuild with `keepNames` into `packages/io/src/events/generated/`; rifty
> writes only the bindings. The hand-written emitter is gone. The user's decision 2026-11-29 (goal
> `node-streams-as-in-node` §Decisions); its contract's lasting parts are §Declared rows, §Recorded decisions and §Proof.

## Context

rifty's emitter (`event-emitter.ts`, a TS class) lacked 12 of Node's 20 exports, kept listeners in
`_listenersMap`, threw/warned in its own words and ignored `captureRejections`; Node's stream core
(ADR-0575, 8c) reads every one of those points (`_events` pre-shaped by its constructors, the
unhandled-`'error'` throw, `captureRejectionSymbol`, MaxListeners warnings, `once` through live
`bind`). `lib/events.js` is pure JS over `primordials`, `internal/*` and `process`.

## Decision

1. **Vendored and generated** (`tools/publishing/generate-node-events.mjs`, `check:node-events-drift`
   in CI and `pr:check`). The module-set step is PR #471's slicer, shared as
   `tools/publishing/node-module-set.mjs` (whole modules; selected modules = upstream statements in
   upstream order under a narrowed `primordials` header, a prelude and `module.exports` of the
   names read; every other id a binding; bound ids, internalBinding ids and host globals checked).
   Steps of `node-sources.mjs` as PR #472. Third-party manifest entry `packages/io/src/events/generated`.
   The loader is Node's `BuiltinModule.compileForInternalLoader`: a module `loading`/`loaded`
   returns its exports; one whose evaluation threw is evaluated again on the next `require`.
   esbuild's injected `__name` gets a null-prototype descriptor over the `defineProperty` captured
   at io load (any other injected helper is drift); the slicer refuses a top-level statement that
   completes a taken binding in a form it does not keep (`ObjectFreeze(x)`).
2. **Printed with `keepNames`, not minified** (fork 1: the manager's decision, kept by the
   user 2026-11-29 — §The user's words). A consumer's minifier then renames identifiers but every
   function keeps Node's `name` (`__name`): measured on the packed SDK consumer
   (`node-events-names-browser-proof.mjs`) and the production Workbench (`tests/e2e-prod`).
   Bytes are the same either way after a consumer's minify (28.2 KB / 9.5 KB gzip); unminified,
   the generated file stays a print of Node's text (`node-events-generator.test.ts`: esbuild gets
   the vendored text byte for byte; the print's renames are a pinned set). The loader's own
   parameters are named apart from Node's wrapper (`setProcess`, …), and io binds its export under
   `NodeEventEmitter`, so a bundle does not rename `function EventEmitter`.
3. **Bindings** (`packages/io/src/events/bindings.ts`), nothing else hand-written:
   - `primordials`: Node's own `lib/internal/per_context/primordials.js`, vendored, pinned,
     generated unedited in its per-context wrapper (`generate-node-primordials.mjs`,
     `check:node-primordials-drift`; manifest entry `packages/io/src/primordials/generated`), run
     once per io copy when io evaluates, before guest code — io's shared module
     (`primordials/node-primordials.ts`) for every Node-source set of io; PR #471's stream core
     takes the same object (an import change; its wrapper is the same). The events set receives
     that object (identity test) and its keys/`name`/`length` equal Node's own
     (`--no-node-snapshot`; +`ErrorPrepareStackTrace`, which Node's bootstrap installs after its
     build). The one addition: on an engine without `Symbol.dispose` (Chromium 108)
     `SymbolDispose = Symbol.for('nodejs.dispose')` (Node v20's rule) is seeded before Node's file
     runs, only when absent. Replaced the hand-built 52-name subset (review round 1, B1: plausible
     but wrong primordials survived its mutants).
   - `util` (the `internal/util/inspect` prelude): rifty's `inspect`/`format`, captured by
     `bindNodeEventsUtil` when runtime-js registers builtins, before guest code.
   - `process`: the active rifty process at call time (`nextTick`, `emitWarning` read live). A
     realm where runtime-js registered no process runs no guest code: there a warning goes to the
     host console in Node's text, `nextTick` to the microtask queue, never a throw from
     `addListener`; unbound `util` names a value `[Ctor]`.
   - `async_hooks`, `buffer`: rifty's modules via the builtin registry; `internal/v8/startup_snapshot`
     `isBuildingSnapshot() → 0`; `internal/process/task_queues.queueMicrotask` captured.
   - `internal/event_target`: the isolate binds Node's own (`bindNodeEventTarget`, ADR-0579; a bind
     after the first read throws). Elsewhere the host's `EventTarget`: `isEventTarget` = its brand,
     fresh `kEvents`/`kResistStopPropagation` (variant A of
     `runtime-js/stream-core-abort-listeners-host-event-target`, the user's open question).
   The table (`BINDING_TABLE`) names each entry's kind — `captured` host value, `registry`
   module, hand-written `rifty` — and a committed mutation runner
   (`packages/runtime-js/tests/node-events-binding-mutants.test.ts`, over rifty's real modules)
   mutates every binding — a `registry` entry by its kind (derived from the table), the `process`
   forwards and every `captured`/hand-written entry by its own list (a new one without a list makes
   the runner throw) — over rows held to expected values, and fails on a survivor (42 killed,
   0 survive); io's `node-events-bindings.test.ts` holds identity, the loader and the host-side
   fallback's rows and mutants.
4. **Internal consumers.** `NodeProcess#removeAllListeners` and `Worker#removeAllListeners` overrides
   (and `worker-reference.ts` `removeAll`) are deleted: they re-applied by hand the `'removeListener'`
   effect Node's file has (ADR-0446 §1, the absorbed draft's kill
   condition), and forwarded one `undefined` argument (Node: removes nothing). rifty's own
   retirements stay silent through `retireEventEmitterListeners` / `captureEventEmitterListenerScope`
   over Node's store: no-COI invocation end, `FSWatcher` scope dispose, kernel process teardown,
   a same-realm Worker port close, child stdio after the parent ended. `_maxListeners`
   (`worker_threads-stdio.ts`) is Node's field. The fatal report applies Node's
   `kEnhanceStackBeforeInspector` (`process-lifecycle-events.ts`, `beforeInspector`).
   `process.constructor.name` is `process` and `http.Server`'s `Server` (the `<Ctor>` a
   MaxListeners warning prints; `emitter-constructor-names`).
5. **The public inspect is main's** (`packages/runtime-js/src/repl/inspect.ts` byte for byte;
   `inspect-rows.test.ts` holds 274 rows). The manager's decision, review round 4, 2026-11-30, reversing
   his «past depth: Node's names and key-less output» of the same day. What the unit needs stays in the
   `util` binding: `inspect(value, { depth: -1 })` (the MaxListeners warning's emitter; an
   `ERR_INVALID_ARG_TYPE` value without a constructor name) is `emitterName`: Node's
   `getConstructorName` rule without its `wellKnownPrototypes` shortcut — the first own data
   `constructor` up the chain that is a named function the value is an instance of; no keys read; at
   most 1000 prototypes; a throwing trap or `name` getter prints `[Object]`. A guest that altered a
   built-in prototype's `constructor` or `Symbol.hasInstance` sees another name than Node's and one call
   of its `hasInstance` (declared, `DECLARED_ROWS['max-listeners-well-known-prototypes']`). The default
   instance check reads `ctor.prototype`: a bound plain function is no match (Node follows the bound
   target), a bound class matches through the `prototype` it inherits, at times falsely (four forms
   pinned, `max-listeners-emitter-forms`). Every
   other call (`inspect(er)` of `ERR_UNHANDLED_ERROR`) is rifty's public inspect. Parity
   `events/max-listeners-emitter-types` has the forms equal to Node; the forms Node prints by type,
   `Symbol.toStringTag` or through a Proxy are declared (`DECLARED_ROWS['max-listeners-emitter-forms']`,
   owner `runtime-js/inspect-default-format-gaps`).
6. **What the primordials-only check covers** (the manager's decision, review round 3): the generated
   text and four files of rifty (`tools/checks/primordials-only.mjs`, a lint with known bypasses in its
   header). `AsyncResource`, `process.emitWarning`/`nextTick` and rifty's inspect behind them read live: declared rows, owner
   `runtime-js/post-guest-paths-use-replaceable-intrinsics`.

7. **One set per io copy, no realm-wide authority** (the manager's decision, review round 3, reversing
   his round-2 approval). A bundle that repeats `@riftydev/io` in one realm repeats node:events: the
   production Workbench's kernel-worker realm has two copies, so `process instanceof
   require('events')` is false and `defaultMaxListeners` does not reach `process` there, as on main
   (declared rows `tests/e2e-prod/node-events-copies.spec.ts`; owner
   `toolchain-build/worker-bundle-shared-runtime-dedup`, with the withdrawn candidate). Each copy
   builds its primordials and its set at its own load, before guest code.

## Consumer inventory

| consumer | relied on | Node's file | guard |
|---|---|---|---|
| `NodeProcess` (IPC `'message'` refs) | silent `removeAllListeners` + override | `'removeListener'` per listener; override gone | parity `events/remove-all-listeners`, process IPC tests |
| `Worker` (`kPublicPort`) | override re-applying `'removeListener'` | same; override + `removeAll` gone | `worker_threads.test.ts` |
| `FSWatcher` scope dispose, kernel teardown, port close, child stdio | silent clear | `retireEventEmitterListeners` | `no-coi-project-watches.test.ts`, `process-manager.test.ts` |
| no-COI invocation scope | `_listenersMap` | `_events`/`_eventsCount` | `event-emitter-listener-scope.test.ts` |
| `worker_threads-stdio` | `_maxListeners` | same field | `worker_threads` stdio tests |
| io streams (`EventEmitter.call`, `legacy-stream.ts`) | callable constructor, prototype chain | Node's `init` | `event-emitter-construction.test.ts`, stream tests |
| emit fast path (perf guard #2) | `slice` per emit | copy-on-write (`kEmitting`) | `event-emitter-emit-fastpath.test.ts` (behaviour), emit micro-benchmark |

## Portability inventory

| Binding | Class / authority | Drift guard | Kill condition |
|---|---|---|---|
| host `EventTarget` (`isEventTarget` brand, fresh symbols) | platform-gap; AL, the user's | browser specs' declared rows | AL decided |
| `util` = rifty's inspect, `emitterName` at `depth: -1` | substitution-environment | parity `events/max-listeners-emitter-types`, mutation runner, carrier | Node's `internal/util/inspect` generated |
| host-side realm `process`/`util` stand-ins | substitution-environment (no guest) | bindings test | none |
| `SymbolDispose` = `Symbol.for('nodejs.dispose')` seeded on Node's primordials without `Symbol.dispose` | backport (Node v20 `internal/util.js:919`) | `check:es-floor` | floor ≥ Chromium 125 |
| `process` forwards, active-process lookup (`readBuiltinUncached`, bootstrap `WeakMap` read captured) | substitution-environment (rifty's process is the realm's) | mutation runner, parity `process-util-replaced` | none |

## The user's words

2026-11-29, manager thread 846de647. Written here by the manager; the reading under each quote is
the manager's, not the user's.

- Fork 1. The user: «с рекомендациями согласен», on a message of two blocks; this unit's block, whole
  (the other block, on fs turns, is recorded in `backlog/runtime-js/fs-async-op-io-rounds`):

  > Как код Node попадает в браузерную сборку. Сейчас условие такое: кто собирает пакеты
  > `@riftydev/*` для браузера, ставит цель не ниже ES2022. Альтернативы — грузить исходник строкой
  > (странице Workbench понадобится `unsafe-eval`) или понижать синтаксис самим при генерации.
  > Рекомендую оставить как есть.

  Reading: (B) stays — the `keepNames` print at generation, and consumers bundle `@riftydev/*` at
  ES2022 or above (Consequences, the esbuild bullet). «Грузить исходник строкой» is (A). The block
  did not name `keepNames`, function names under a minifier or `String(fn)`; those were in the
  manager's earlier report of the fork, not in the block the answer was given on.
- The esbuild defect (`reference/events-node-source/esbuild-constructor-getter/`). The user: «не
  надо», on the manager's «Нужно ваше слово, не срочно: сообщить об ошибке разработчикам esbuild?».
  Reading: nothing is filed with esbuild; the repro stays in the repo.

## Alternatives rejected

- Hand-written wrappers per feature (the item's old «Options or Next»): the user chose the file.
- Verbatim in-bundle text, no `keepNames` (8a's choice): a consumer minifier renames Node's
  functions (`EventEmitter.name` `t`, `emit.name` `''`) — a regression on production builds.
- (A) evaluating the source text at run time (`//# sourceURL=node:events`): exact `String(fn)` and
  Node's frames on any bundle; a new loading mechanism for every Node-sources unit, and `unsafe-eval` on
  the Workbench document — not taken: the user kept (B), 2026-11-29 (§The user's words); its
  numbers in PR #482.
- Lowering the syntax at generation so a consumer may bundle below ES2022: not taken, same answer.

## Consequences

- Node's own `test-event-emitter-*`/`test-events-*` (36 files, `packages/isolate-host/tests/fixtures/node-events/`):
  isolate 28 of 34 run equal live Node, Workbench and SDK 26 of 34; the rest declared with owners
  (compat modules.md `node:events`); 2 not run (`--expose-internals`).
- Declared, not Node's: on a bundled host `String(fn)` of Node's functions shows the bundler's
  print and renames (`once22(type2, …)` in `guest.js`), and V8 names `EventEmitterAsyncResource2`
  in its class-constructor message (`runtime-js/builtin-function-names`); host-`EventTarget` reads
  (AL); `inspect.custom` (`runtime-js/util-surface-completions`).
- The generated `internal/errors` takes the realm's `kIsNodeError` (`@riftydev/io/errors`, ADR-0581
  §3) through its prelude (`const { kIsNodeError } = require('rifty/io-errors')`, a bound id): the
  slicer then takes no upstream declaration of it, Node's statements stay unedited. Node's own
  order — `super()`, then `message` defined — gives Node's `Name [CODE]: message` header under
  ADR-0581's lazy realm hook on the guest realms (isolate, Workbench, SDK). With no function in the
  slot (a guest deleted or replaced `Error.prepareStackTrace`), an `ERR_*` whose message Node
  defines after `super()` (`ERR_INVALID_ARG_TYPE`, `ERR_OUT_OF_RANGE`, `ERR_UNHANDLED_ERROR`, …)
  loses its message in the stack (the bare class name, `TypeError`), where ADR-0581's adapted copies (url-legacy,
  node-encoding, node-blob) print `Name: message`: they pass the message to `super()`, Node's
  unedited text does not. Pinned: `stack-node-errors-slot-states` and its siblings
  (`node-file-pins.json`). Affected: the codes whose message is a function (Node
  calls `super()` bare): `ERR_INTERNAL_ASSERTION`, `ERR_INVALID_ARG_TYPE`, `ERR_INVALID_ARG_VALUE`,
  `ERR_OUT_OF_RANGE`, `ERR_SOCKET_BAD_PORT`, `ERR_UNHANDLED_ERROR`; a string message
  (`ERR_INVALID_THIS`, `ERR_UNKNOWN_SIGNAL`) goes to `super()` (by code reading: kept). Measured 2026-11-30, `delete Error.prepareStackTrace`,
  `on('x', 1)` / `setMaxListeners(-1)` / `emit('error', 'str')`; isolate, Workbench and SDK alike:

  | | Node v24.16.0 | this ADR | `main` `0e6fe48a7` |
  |---|---|---|---|
  | `err.message`, `err.code`, `String(err)` | full, `Name [CODE]: message` | equal Node | the first two do not throw; `emit`: `Error: Unhandled 'error' event: str`, no `code` |
  | `err.stack` head | `Name [CODE]: message` | `TypeError` / `RangeError` / `Error` | `Error: Unhandled 'error' event: str` |
  | `util.inspect(err)`, `console.log(err)` | stack, `{ code, … }` | bare name + frames: no message, no `code` | `emit`: message + frames |
  | fatal print of an uncaught one | stack, `{ code, … }` | bare name + frames: no message (`{ code, … }` printed on the isolate only) | first two exit 0; `emit`: message + frames |

  So `console.log(err)` and the fatal print lose the message text there. Accepted as declared for
  PR #482: the manager's decision (2026-11-30, reversible); no wrapper re-captures the stack.
  Owner: `runtime-js/node-source-error-text-lost-without-stack-hook`, decided before 8c wires the core.
  Workbench/SDK print no `{ code }` with a function in the slot either (pin `error-with-props`). In-process (Node's realm, Node's own `kIsNodeError`)
  bare, as ADR-0581 declares for every rifty copy.
- An unhandled `'error'` whose value is a non-Error object holding a Buffer or Uint8Array of 8 MiB or more ends an
  isolate run by memory, even inside `try/catch`: `ERR_UNHANDLED_ERROR`'s message is `util.inspect` of the
  value, and rifty's inspect enumerates a typed array's index keys (1 MiB ≈ 0.1 s, 4 MiB ≈ 0.7 s; `main`'s
  emitter printed `[object Object]` at once; Node prints 50 bytes and a count). A product defect of
  `main`'s inspect (`console.log` of such an object ends the run there too), owner and kill condition
  `runtime-js/inspect-enumerates-typed-array-index-keys`; the manager's decision (2026-11-30): declared,
  no guard in the binding. Pinned: `node-events-rows.test.ts`.
- A bundler pass where esbuild (0.21.5, 0.28.0 measured) lowers class fields below ES2022 moves
  `super()` into Node's `NodeError` `get ["constructor"]()`: the bundle builds, but loading it
  throws `SyntaxError: 'super' keyword unexpected here` — at Vite 5.4's default dev pre-bundle
  target `['es2020','edge88','firefox78','chrome87','safari14']` through Vite's own esbuild 0.21.5
  and at bare `es2020`/`es2021` (main's io parses at all of these); `chrome87`/`90`/`108`,
  `safari16`, `es2022` parse. Through esbuild 0.28.0, Vite's list or `safari14` already fails at
  build on destructuring (56 errors; main 15). rifty's Vite configs pre-bundle at es2022 and
  consumers must too (`docs/public/sandbox-support.md`;
  `reference/events-node-source/esbuild-constructor-getter/targets-2026-11-29.txt`). Kill
  condition: an esbuild that keeps a computed `"constructor"` key a method, or (A).
- One more copy of Node's error classes beside url-legacy's, node-blob's, PR #472's (8a adds
  another): a value check across them compares `code`, not class identity.
- Re-pin of Node: rerun the generator, the carrier, the parity cases.
- 8a would change: `generate-node-streams.mjs` takes `node-module-set.mjs` (its slicer, moved), and
  its `events` binding becomes this module (already Node's).

## Declared rows

Each with its owner; a guard row prints the gap while it holds (`packages/isolate-host/tests/node-events-suite.ts`
`DECLARED`, `DECLARED_ROWS`, replayed per host; the red fixer moves a row to the programs compared equal).

| row | hosts | owner |
|---|---|---|
| Host `EventTarget`: `getEventListeners(t)`/`listenerCount(t)` throw `TypeError` (`reading 'get'`), `getMaxListeners(t)` before a set `ERR_INVALID_ARG_TYPE` (Node `10`), no EventTarget MaxListeners warning, the brand is the prototype chain, an earlier `stopImmediatePropagation()` hides the abort (`events.once(…, {signal})` then never settles) | Workbench, SDK, in-process | AL `runtime-js/stream-core-abort-listeners-host-event-target`, the user's question |
| the MaxListeners warning of Node's own `EventTarget` reads `added to [Object].` (Node `added to EventTarget.`, its `inspect.custom`; that unit's `inspect` is rifty's public one, not `emitterName`); pinned in `abort-event-target.test.ts` | isolate | `runtime-js/util-surface-completions` |
| `EventEmitterAsyncResource#asyncId`/`triggerAsyncId` → `NotImplementedError`; sync-scope `AsyncResource` | all | `runtime-js/async-hooks-silent-stubs`, `runtime-js/async-local-storage-await-context` |
| `SymbolDispose` without `Symbol.dispose` (Chromium 108) = `Symbol.for('nodejs.dispose')` | Chromium < 125 | §Portability inventory |
| `String(fn)` is the bundle's print; V8 names `EventEmitterAsyncResource2` | bundled hosts | `runtime-js/builtin-function-names` |
| emitter names in a MaxListeners warning: types, tags, Proxies, chains that do not end, altered built-in prototypes | all | `runtime-js/inspect-default-format-gaps` |
| constructor names of `process.stdout`/`stderr`/`stdin` | all | `runtime-js/process-stdio-writable-end-surface` |
| constructor names of `fs.ReadStream`/`WriteStream` | all | `runtime-js/stream-core-node-sources` (8c) |
| `util.inspect` of an emitter: no symbol keys, one line; symbol keys in `ERR_UNHANDLED_ERROR`; `inspect.custom` | all | `runtime-js/util-surface-completions` |
| live reads: `AsyncResource`, `process.emitWarning`/`nextTick`, rifty's inspect | all | `runtime-js/post-guest-paths-use-replaceable-intrinsics` |
| an unhandled non-Error holding a Buffer or Uint8Array of 8 MiB or more ends the run by memory | isolate (measured) | `runtime-js/inspect-enumerates-typed-array-index-keys` |
| the message lost with no function in `Error.prepareStackTrace` | isolate, Workbench, SDK | `runtime-js/node-source-error-text-lost-without-stack-hook` |
| a captured rejection's `'error'` before later promise jobs | guest hosts | `runtime-js/next-tick-order-as-node` |
| `process` is no instance of the program's `EventEmitter` | production Workbench | `toolchain-build/worker-bundle-shared-runtime-dedup` |
| the fatal report's source header of a builtin frame | guest hosts | `runtime-js/fatal-report-node-shape` |
| Node's own tests: `node:domain`, legacy `Stream.prototype.pipe` (8c), a copied `unhandledRejection` reason, no ESM (ADR-0568), `node:test`, a rejection lost after listener churn, `--no-warnings` stderr | per host in `DECLARED` | `runtime-js/node-domain-module`, `runtime-js/stream-core-node-sources`, `runtime-js/isolate-unhandled-rejection-listener-args`, `runtime-js/node-test-runner-built-in`, `runtime-js/browser-unhandled-rejection-lost-after-handler`, `runtime-js/spawn-node-eval-arg` |
| `test-events-on-async-iterator.js`, `test-events-static-geteventlisteners.js` (`--expose-internals`) not run | all | none: no guest counterpart |

## Recorded decisions

The manager's unless said; the user's are the goal's §Decisions and §The user's words. Each is reversible.

- 2026-11-29, fork 2: the stack header of Node's `ERR_*` in guest realms declared until PR #487 (ADR-0581), which landed it.
- 2026-11-29, review round 1: `primordials` = Node's file as io's shared module; PR #471 switches to it; the other
  Node-source units keep theirs (`toolchain-build/node-source-generators-one-pipeline`).
- 2026-11-29: browser-host `EventTarget` = variant A; the choice of variant is AL's (the user's).
- The author's: `internal/{errors,validators,util,util/inspect}` are Node's statements read by the slicer, not hand-written.
- 2026-11-30, review round 3: the PR shrinks to the unit (`process.env`'s chain, inspect's null-prototype prefix and the
  realm-wide authority withdrawn; no more point captures).
- 2026-11-30: with no function in the stack slot the loss is declared; no wrapper re-captures the stack.
- 2026-11-30, review round 4: the public inspect is main's; his «past `depth`: Node's names and key-less output» withdrawn.
- 2026-11-30, review round 5: the buffer in an unhandled `'error'` is declared, no guard in the binding;
  `wellKnownPrototypes` declared, no code.

The contract's challenge (2026-11-29, 12 problems, one blocker): each resolved in the unit; its blocker, names under a
minifier, is fork 1. Nothing of it stays open but AL's variant.

## Proof

Node's 36 own tests and the unit's programs on every host (`node-events-suite.ts`, `node-events-{suite,rows}.test.ts`,
`tests/{no-coi,browser-unit}/node-events.spec.ts`); parity `events/*` (`poison-all` in-process and on the isolate; it does not run on the browser hosts); names on the minified builds
(`tests/e2e-prod/node-events-names.spec.ts`, `node-events-names-browser-proof.mjs`); copies
(`tests/e2e-prod/node-events-copies.spec.ts`); generator, bindings, loader and mutation runner tests; inspect's rows
(`packages/runtime-js/src/repl/inspect-rows.test.ts`).

## Cost

2026-11-29, Node v24.16.0, esbuild 0.28.0, Linux, each step under the shared heavy-run lock (load
26–30 from other sessions); base = `main` `cd1bda7bc`, change = this ADR's code at `f0d97ba8b`; raw
files in `backlog/runtime-js/reference/events-node-source/`. No budget (goal Decisions).

| | base | change | Δ |
|---|---|---|---|
| `guest.js` raw / `gzip -9` | 7 459 651 / 1 586 731 | 7 551 391 / 1 602 990 | +91 740 / +16 259 |
| `main` min / gzip | 92 462 / 28 955 | 92 490 / 28 964 | +28 / +9 |
| `sw` min / gzip | 16 765 / 5 879 | 16 916 / 5 988 | +151 / +109 |
| generic min / gzip | 975 140 / 294 735 | 1 009 161 / 305 670 | +34 021 / +10 935 (cap 332 000) |
| toolchain min / gzip | 1 105 045 / 338 966 | 1 138 723 / 349 969 | +33 678 / +11 003 (cap 386 000) |
| warm `runCode('1')` median (p10–p90), n = 300 | 29.46 (28.26–31.19) ms | 34.55 (32.88–36.44) ms | +5.09 ms (95 % 4.83–5.37) |
| isolate run floor (2026-11-30, `main` `27e026bac`, `guest.js` 7 470 078 / 7 562 214 B, 60 runs a limit) | `runCode` 9 MiB (8: 0/60, 9: 60/60), `exec` 11 (10: 0/60, 11: 60/60) | the same | none |
| `emit`, 1 / 3 listeners, ns/op (median of 3 rounds) | 12.2 / 37.3 | 13.1 / 20.1 | Node native 12.5 / 19.3 |
| `once` + `emit`, ns/op | 515 | 408 | Node native 103 |

The warm Δ is real, not load: the review measured +5.16 ms (95 % 4.56–5.68; main 30.43 →
35.59 ms, n = 300/side, ABA/BAB, under the lock at load ≈ 5.4; independently +4.81 ms), matching
this run's +5.09 ms at load 26–30. Node's `primordials.js` alone is 2.0–2.1 ms per fresh isolate
(compiled from the code cache and run on a fresh object, 813 keys; 3 × 50 isolated-vm 7.0.2
contexts, load ≈ 2; the review measured ≈ 2.67 ms); the rest, ≈ 2.5–3 ms by difference, is the
events set's evaluation and bindings. Both are paid per call (a fresh isolate per call, ADR-0563).
The lever: `distribution/isolate-guest-load-cost-per-call` (build once per isolate host, reuse the
built objects). Before review round 1, the 52 hand-built primordials cost +2.79 ms.
The sandbox's memory edge moved: 24 files of 1 MiB, `exec` of a program that lists them, 40 runs per
limit (2026-11-30, local, linux-x64; `guest.js` 7 562 117 B, this ADR at `e6281adee`
(the same counts at 7 558 631 B, round 4), and 7 466 475 B,
`main` `4f5ef7884`):

| `memoryLimitMb` | `main` | change |
|---|---|---|
| 55 | restore refused 40 | restore refused 40 |
| 56 | end state captured 33, refused 7 | captured 0, refused 40 (run complete: all files seen, exit 0, `ERR_ISOLATE_HOST_SANDBOX_CAPTURE`) |
| 57 | captured 40 | captured 40 |

Below the README's 2 × 24 + 16 = 64 MiB. The heap delta itself is not measured, bounded below 1 MiB by
this sweep: V8's used heap right after the guest's boot (`runCode('1')`, 3 × 40 runs a side) depends on
whether a collection ran in the boot (median 4.29 MB here, 5.99–6.29 MB `main`); external memory is
+73 475 B in the typical run.

`check:es-floor` (Chromium 108): 355 shipped bundles, green.

## Corrections

- 2026-12-01 — PR #515 closes the Consequences bullet and the Declared row on an unhandled non-Error holding a
  Buffer or Uint8Array of 8 MiB or more: rifty's inspect lists no string keys of a typed array past 2^16
  elements, so the message is built and the run goes on (pinned: `node-events-rows.test.ts`, parity
  `events/unhandled-typed-array`). Declared past that length: own extra string keys are not in the message;
  owner `runtime-js/inspect-long-typed-array-extra-keys`. The item both name is deleted.
- 2026-12-12 — Public inspect now follows Node for the 18 Date rows (15 changed,
  parity `util/inspect-date`). The other 256 rows and `emitterName` are unchanged.
