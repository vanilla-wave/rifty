---
area: runtime-js
status: ready
title: The isolate guest's node:stream runs Node v24.16.0's generated stream core, and every other host keeps today's streams
created: 2026-12-01
why: the office libraries run in the isolate and wait for Node's stream core there (exceljs reading xlsx through fs streams, pdfkit through zlib); browser hosts cannot take the core before their abort-listener mechanism is chosen, and the isolate has no such question
epic: node-streams-as-in-node
sources: [docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, docs/backlog/epics/node-streams-as-in-node/map.md, docs/backlog/runtime-js/stream-core-node-sources.md, docs/backlog/runtime-js/stream-core-node-sources-unwired.md, docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md]
code: [packages/isolate-guest/scripts/node-stream-core.mjs, packages/isolate-guest/src/guest/node-streams.ts, packages/isolate-host/tests/stream-core.test.ts]
---

## Context

Unit 8c-i of goal node-streams-as-in-node (map item 8c-i). The user's order, 2026-12-01 (goal
§Decisions): the core is wired in the isolate first; Workbench and SDK keep today's hand-written
streams until AL's mechanism is chosen. Split off `runtime-js/stream-core-node-sources` (now 8c-b).
Stands on 8a (PR #471), 8b, 1, 2, E, 7. From this unit until 8c-b `main` carries two cores, one per
realm (ADR-0575 §7's correction of 2026-12-01).

The manager's boundary, 2026-12-01: only the isolate guest's realm changes; one realm, one core; the
Workbench and SDK bundles byte-identical and the shared sources the parity runner imports unchanged;
`packages/io/src/streams`, its tests and ADR-0353's constructors stay until 8c-b; one selection
point at build, no switch a guest can reach. It holds as written (design accepted 2026-12-01, §Decisions).

## Acceptance

Oracle: live Node v24.16.0, the same program as `node <file>` (`node -e` for `runCode`), whole outcome
(exit, stdout, stderr without frames, files); a row that differs is pinned beside Node's value with its owner.

1. **Selection.** `isolate-guest/scripts/node-stream-core.mjs`, loaded by the guest build alone,
   replaces four modules by exact path: `io/src/streams/index.ts` (as `io/src/index.ts` imports it) →
   `isolate-guest/src/guest/node-streams.ts`; the one load-time statement of
   `runtime-js/src/builtins/stream.ts`; `runtime-js/src/builtins/zlib.ts` → no class; the generated core →
   its own text, verbatim. Tests (`isolate-guest/tests/stream-core-selection.test.ts`):
   an anchor found zero or two times and a path the build does not reach each fail the build; the
   bundle's inputs hold no `io/src/streams/*` but `node/`; the inserted text is the generated file byte for
   byte (so the drift check covers what ships); it has no free name but its loader's `TypeError` and
   `undefined`, and no bundle name is bound to either; it is strict, as Node's files are; an import by
   name from the emptied `zlib.ts` fails the build; nothing reads a stream class while the bundle loads
   (the build over throwing getters evaluates; a control that reads one throws). → ADR-0575 §7, I1–I3
2. **Other hosts.** Workbench, SDK, every other `packages/*/dist`, `tools/shadow-registry/dist`,
   `services/eddy/dist` byte-identical to the merge base (sha256, two worktrees at equal-length paths; the
   playground by 8a's two-build comparison); no file under `packages/{io,runtime-js,net,kernel}/src` that another
   host imports is changed; io's published exports unchanged (`sync-publish-config --check`, `publishConfig`
   and `tsup.config.ts` unchanged). → boundary
3. **Creation.** Once, at the end of `setUp()`: after the isolate's `Blob`/`EventTarget`/`Abort*` and before
   guest code. Rows: `Readable.from([1]).map(x => x).toArray()` (review round 4's failure); a guest's
   `util.inspect`, `util.format`, `globalThis.{Blob,AbortController,AbortSignal,TextEncoder,queueMicrotask}`
   and `events`/`buffer` members replaced before its first `require('stream')` reach nothing Node's do not.
   `internal/event_target` is the realm's own (`m9` 5/5, the weak listener count). `stream/promises` and
   `stream.promises` are Node's one object. → I1, I7
4. **Primordials in the realm.** io's object in the isolate has the keys of a fresh run of Node's file there, measured
   (the key `ErrorPrepareStackTrace` in either direction is stated, not assumed). → ADR-0580
5. **Core rows equal Node in the isolate** (`isolate-host/tests/stream-core.test.ts`): `m1`, hook
   matrix, `m2`, `m3`, `m6`, `m7`, `m8`, `m9`, `m10`, `p2`, `p3`, `e1`–`e4`, `t1` and every parity
   `cases/stream` case (S7: yes, they run here). Pinned: fs-stream rows (9r/9w), `t1`
   (`runtime-js/next-tick-order-as-node`), the web-stream cases (ADR-0557 ceilings), inspect and identity rows
   (8a's owners). `require('stream').toString()` and every function reachable from `stream` (depth 4) read as
   Node's text; `_isUint8Array` pinned to 8a. `new Readable({ encoding: 'UTF-8' }).readableEncoding` = Node's. → I1, I2, I3, I6, I7
6. **Error headers.** An uncaught core `ERR_*` error: `Name [CODE]: message` with a function in
   `Error.prepareStackTrace`; none → the declared `Name: message`; with the hook emptied the lost texts are
   pinned beside Node's lines (`runtime-js/node-source-error-text-lost-without-stack-hook`). → ADR-0581
7. **8b's isolate rows.** No guard changes. The 9 isolate pins owned by `runtime-js/stream-core-node-sources`:
   8 go; `Readable.pipe(process.stdout): stdout` (`writableEnded`, a member of rifty's stdout object)
   is re-owned to `runtime-js/process-stdio-writable-end-surface`. Pins whose rifty side is the core's other text
   move, each shown. `node-events-suite.ts`: `Stream.prototype.pipe` row equal here. `ceiling-modules`:
   chains hold `Stream`. → I3, I7
8. **Exit.** The exit path reads Node's state: `node-flowing.ts` and `once-exiting.ts` are not in the bundle.
   `exit-differential-pins.json`: the stream rows whose isolate value is now Node's lose their pin; what stays has its
   owner, renamed after the split. `streams-before-exit`: the column becomes live Node's, program by program, and what
   differs is pinned by class with its owner; no class accepted without live Node beside it. → I1, I7
9. **The 8c window** (map §Regression risk): `c-unzip-stored`, `c-pipeline-asyncgen`, `c-transform-big`, `m4`
   `Readable.from(fs.ReadStream)`, `w1` measured in the isolate and pinned on the measured outcome. → B5
10. **The guest's own modules over the core.** Loud classes: throw unchanged, chain Node's. Reachable consumers get
    a normal and an error row; `process-file-stdout`, `child_process*`, `worker_threads*`, `zlib.Gzip`
    shown unreachable. → I3
11. **Static.** `check:arch`: the core's only importer outside its directory is the guest's selection
    module; a mutant importer elsewhere is red. `third-party-manifest`: the `unshipped` mark goes.
    `check:deferrals` sites restated. ADR-0575 dated lines; ADR-0579's pointer; compat; changelog.
12. **Cost, measured under the lock**: `guest.js` bytes, warm `runCode('1')`, the lowest `memoryLimitMb` of `runCode` and
    of `exec` (×100), the 56 MiB sandbox edge, base and head; the cause of 9 → 10 MiB.
13. **Absorbed drafts** (map §Absorption, 21): each repro run in the isolate, its outcome noted in the draft (they stay for 8c-b).
14. **Owed to the user**: whether the carrier programs and the office libraries observe the nextTick-order difference.

## Out of scope

`ServerResponse.write`, `PortRegistrySocket`, the Workbench bundle's identifier renaming, `check:es-floor`'s Chromium
lists, the bundle caps of browser artifacts, AL, `toolchain-build/worker-bundle-shared-runtime-dedup`, removal of the
hand-written core — 8c-b. `fs.ReadStream`/`WriteStream` from Node's source — 9r, 9w. `lib/zlib.js` — zlib unit 3.
Changes to 8a's bindings and generated text.

## Decisions

- 2026-12-01 — the manager: the selection design (§Acceptance 1) accepted for the window until 8c-b; io's
  workspace-only subpath `./streams/node` (`dropExports`) and its `index.ts`; the core's text inserted verbatim
  (ADR-0575, the note of that date: 228 of 229 functions read as Node's against 1 on `node:events`' route).
- 2026-12-01 — the manager: the memory floor 9 → 10 MiB is this unit's declared cost; the pin moves with the locked measurement.
- 2026-12-01 — the manager: errors whose text is lost with the stack hook emptied ship declared.
- 2026-12-01 — author: `internal/event_target` is answered by the guest's module over `coreBindings().bind`, so 8a's
  bindings are not edited; one core per isolate, one process per isolate (`nodeStreamModule`'s map is not used).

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

challenge: 2026-12-01 — none (child of a goal; premise in goal §Challenge). The compiled contract: one fresh critic, below.
