---
area: runtime-js
status: ready
title: The isolate guest's node:stream runs Node v24.16.0's generated stream core, and every other host keeps today's streams
created: 2026-12-01
why: the office libraries run in the isolate and wait for Node's stream core there (exceljs reading xlsx through fs streams, pdfkit through zlib); browser hosts cannot take the core before their abort-listener mechanism is chosen, and the isolate has no such question
epic: node-streams-as-in-node
sources: [docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, docs/backlog/epics/node-streams-as-in-node/map.md, docs/backlog/runtime-js/stream-core-node-sources.md, docs/backlog/runtime-js/reference/stream-core-differential/README.md, docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md]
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
(exit, stdout, stderr without frames, files); a row that differs is pinned beside Node's value with its owner, and a
pin that turns equal is red.

1. **Selection.** `isolate-guest/scripts/node-stream-core.mjs`, loaded by the guest build alone, replaces four modules
   by exact path: `io/src/streams/index.ts` (as `io/src/index.ts` imports it) → `isolate-guest/src/guest/node-streams.ts`;
   the one load-time statement of `runtime-js/src/builtins/stream.ts`; `runtime-js/src/builtins/zlib.ts` → no class;
   the generated core → its own text, verbatim. `isolate-guest/tests/stream-core-selection.test.ts`: an anchor found zero or
   two times and a path the build does not reach each fail the build; that the bundle's inputs hold no `io/src/streams/*` but
   `node/` (one core) is this test's, not the build's; the inserted text is the generated file byte for byte but its five `export` spellings (reversed in the test: the
   drift check covers what ships), strict, with the free names `Infinity`, `NaN`, `TypeError` and no bundle name bound to one;
   a guest global of every name the text declares reaches none of it (row `collisions`);
   an import by name from the emptied `zlib.ts` fails the build; the replacement exports every value io takes; no stream class is
   read from load through `setUp()` up to the creation (throwing getters; two controls). → ADR-0575, I1
2. **Other hosts.** Byte-identical to the merge base (sha256, two worktrees at equal-length paths): every `packages/*/dist`,
   `tools/shadow-registry/dist`, `services/eddy/dist`, except the guest bundle itself (`isolate-guest/dist/guest.js`, its copy in
   `isolate-host/dist`, their notices); the playground by 8a's two-build comparison; `test:client-bundles`. No file another host
   imports is changed (`git diff` over `packages/{io,runtime-js,net,kernel,vfs}/src`: one new file, `io/src/streams/node/index.ts`);
   io's published exports unchanged (`sync-publish-config --check`; `publishConfig`, `tsup.config.ts` untouched). → ADR-0575
3. **Creation.** At the end of `setUp()`: after the isolate's `Blob`/`EventTarget`/`Abort*`, before guest code. Row `captured`:
   `Readable.from([1]).map(…).toArray()` (review round 4's failure), `pipeline`, `Duplex.from(blob)`, `addAbortSignal` with
   `util.inspect`/`format`/`debuglog`, `util/types` brands, `Buffer[Symbol.species]`, `Blob`, `Abort*`, `Event*`, `TextEncoder`, the
   web-stream classes and `events` statics replaced before the first `require('stream')`; `m9` 5/5 and `m10` 3/3 over the realm's own
   `internal/event_target`; `stream.promises` one object with `require('stream/promises')` (`members`). The generated text's check of
   its process passes over this realm's as it is then; without any one member it throws by name
   (none holds `undefined`, which the check's `in` would pass; `noDeprecation` is absent, as in Node). A guest's own web
   streams work under `toWeb` as before the core (`own-web-streams`). → I1, I7
4. **Primordials in the realm**: 813 keys, those of a fresh run there and of Node's own `--no-node-snapshot` object;
   `ErrorPrepareStackTrace` is absent (the slot is set in `setUp()`, after io): ADR-0575's note corrected. → ADR-0580
5. **Core rows** (`isolate-host/tests/stream-core.test.ts`): `m1`, hook matrix, `m2`, `m3`, `m6`, `m8`, `p1` (46 rows, without its
   fs stream, from a timer; the `marked` rows name callers by file and are not run), `p2`, `p3`, `p4`'s four core rows, `e1`–`e4`,
   `t1`, and 69 of the 70 parity `cases/stream` (not run: `pipe-process-stdio-exit`, a CLI `-e` case); `m7`, `m9`, `m10` in
   `abort-event-target.test.ts`. Equal but the pinned rows: fs streams (9r, 9w), `t1` ×4 (`runtime-js/next-tick-order-as-node`),
   15 cases that meet a web-stream ceiling (each whole outcome in `stream-core-ceilings.json`, ADR-0557), inspect, the warning's
   `rifty` hint, io's `Buffer` (3 + 1). 229 functions reachable from `stream`: name, `length`, text (`functions`; `_isUint8Array`'s
   text pinned to 8a). 8c-b's and #486's shapes (`members`). S1: the isolate's `ownership.txt` rows are these and item 9's. → I1, I2, I3, I6, I7
6. **Error headers.** A core `ERR_*` error uncaught and caught with a function in `Error.prepareStackTrace`, a guest's own, and
   none: Node's header, or the declared loss pinned beside Node's lines (`runtime-js/node-source-error-text-lost-without-stack-hook`).
   → ADR-0581
7. **8b's isolate rows.** No guard changes. The 9 isolate pins owned by `runtime-js/stream-core-node-sources`: 8 are Node's
   values, `Readable.pipe(process.stdout): stdout` is re-owned (`writableEnded`, a member rifty's stdout lacks). Pins of other owners whose
   rifty side the core changes without reaching Node, each a review item: `compose(process.std*)` ×3 (threw → an ended Duplex),
   `addAbortSignal(process.std*)` ×3 with their uncaught lines (`stream2.destroy` → `stream.destroy`), `pipeline(…, createHash)`
   (`TypeError` → `ERR_INVALID_ARG_TYPE`), `Readable.toWeb` (the ceiling's other name). `Stream.prototype.pipe` in
   `node-events-suite.ts` is equal here, its declared row the browser hosts'; its two fs rows are 9r/9w's; `ceiling-modules`: chains hold `Stream`.
   → I3, I7
8. **Exit.** `node-flowing.ts` and `once-exiting.ts` are not in the bundle. Exit differential, 7058 cells: no unpinned cell becomes
   pinned; the 420 stream pins → 2, each with its own cause. Before exit, 2629 programs against live Node: 118 pinned one by one,
   each equal to live Node with rifty's ticks (`fixtures/rifty-ticks.cjs`), 1 inspect row. The hand-written core's emulation, read on
   every other host, keeps a sample of both guards in-process (`cases/stream/hand-written-core.test.ts`; 3 of 3 mutants killed). → I1, I7
9. **The 8c window**, measured and pinned, against the map's in-process values: `c-pipeline-asyncgen` and `w1` `promises.pipeline`
   → the source's ceiling (`NotImplementedError isolate-host.ReadableStream`; map `ERR_STREAM_PREMATURE_CLOSE`), loud; `c-unzip-stored`
   unchanged (the ceiling; map: `FileWriteStream` TypeError); `m4` `Readable.from(fs.ReadStream)` → Node's `ERR_INVALID_ARG_TYPE` (as the map) beside the ceiling; `c-transform-big`: `ws error` → uncaught, exit 1
   (Node's `pipe` forwards no error), not in the map's list. No hang, no silent exit 0. → I8
10. **The guest's own modules over the core.** Loud classes: throw unchanged, chain Node's (`g-class-chain`, `ceiling-modules`).
    Reachable: `stream/consumers`, `readline`, `events.once`/`on`, `console.Console`, pipe into `process.stdout` (`consumers`: a normal
    and an error or destroy row). Unreachable: `zlib.Gzip` (not in the bundle), `child_process*`/`worker_threads*` (their
    builtins are the guest's loud ones), `process-file-stdout.ts` (a file stdout is plumbed on the kernel-Worker route alone). → I3
11. **Static.** `check:arch`: the core's one importer outside its directory is the guest's selection module; mutants elsewhere
    are red (`arch-boundaries.test.ts`). `third-party-manifest`: the `unshipped` mark is gone. ADR-0575 and ADR-0579 notes; compat; changelog. → ADR-0575
12. **Cost**, under the lock, 100 runs a cell: `limits.test.ts` (`runCode` 9 → 10 MiB, `exec` unchanged), warm `runCode('1')`,
    `guest.js` bytes, the cause (`reference/stream-core-isolate/`). → ADR-0575
13. **Absorbed drafts** (21): each repro a row of `absorbed-drafts.cjs` (20) or stated not run (web adapters); outcome noted in each. → I1
14. **Owed to the user**: whether the carrier and the office libraries observe the nextTick-order difference: `tick-libraries.mts`,
    `runtime-js/next-tick-order-as-node`. → I8

15. **The class «a stream in Node, none of the core's here»** (no 8b row held it: main's working `Duplex.from({ readable, writable:
    process.stdout | fs.WriteStream })` lost its writes under the core). Inventory from live Node (59 entries; an object only a call gives is
    in a list of 17 calls kept by hand, how to add one: the test's header), each classified in the guest; rifty's own 7 objects get one operation table (182 cells) against live Node: no silent hang Node does not have. The objects that
    carry members of Node's names get a lifecycle table (912 cells: each state × each operation; `stream-lifecycle.test.ts`): a forbidden
    outcome — false success, hang — or a cell main had right is pinned by name and counted (the file write stream's half went with unit 9-i,
    which put Node's class there): the guest's own `writable = false` 10, stdin 3 (main
    too) and 20 lost (the stdio transport). The members and their list: 8b README §Decisions. `g-duplex-from-writable` on four hosts. → I7
16. **The tick order's hangs**: four programs over plain core streams that never settle under rifty's tick order and do in Node, each equal to
    live Node with rifty's ticks, live beside it (`tick-order-hangs`; owner `runtime-js/next-tick-order-as-node`). → I1

8a's differential stays green and 8a merges adjacent (ADR-0575 §7). A line that cannot hold is reported to the manager.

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
- 2026-12-01 — the manager: an object of that class gets members of Node's names in the guest (8b README §Decisions, exception; item 15).
- 2026-12-01 — the manager: the three members of `fs.WriteStream` (the only measured form with no cell of main's lost); this PR merges with 9-i, not alone. Superseded: unit 9-i deleted them with the hand-written class; the two land as one PR (the manager, 2026-12-05).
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

challenge: 2026-12-01 — none (child of a goal; premise in goal §Challenge). The compiled contract: one fresh critic, 2 blocker,
11 major, 2 minor; all folded in above. Confirmed and fixed in code: a guest's own web streams under `toWeb` threw where main
works. Two of its test findings were confirmed by the author: the «nothing reads a class at load» build was empty (`sideEffects:
false` dropped the entry), then not CommonJS; both fixed, with controls.
