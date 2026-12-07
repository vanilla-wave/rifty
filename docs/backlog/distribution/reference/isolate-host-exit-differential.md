# isolate host — the exit differential (2026-11-29)

PR #486 review rounds 2–5: a generated matrix — where an action runs (`natural`: an `'exit'` listener at a natural
exit; `explicit`: one at `process.exit(0)`; `fatal`: one at an uncaught throw from a timer; `beforeExit`; `flagged`:
top level after `process._exiting = true`; `deleted` / `readOnly` / `getter` / `setter`: `_exiting` deleted, made
read-only `false`, a getter returning `false`, or a logging setter, before a natural exit; `readOnlyExit`: read-only
then `process.exit(3)`; `deletedInListener` / `readOnlyInListener`: the same inside the listener) × what it does
(stream `write` / `end` / `push` / `pipe`, async `iterate`, `Readable.from` `'data'`, `nextTick`, `queueMicrotask`,
`setImmediate`, an fs callback outside the run's directory, `fsDirect` / `fsQueued` / `fsAwait` / `fsPromises` /
`fsAppend` on a file `f` the run created empty, a rejection, `exitCode`, `exit()`, clearing `_exiting`, and — round 4 — `exitCode`
cleared (`codeClearThenSet`) or set (`codeSetThenSet`) then set again by a microtask) — plus, round 4, `swapTop:<I>` /
`swapInListener:<I>`: an intrinsic replaced by a throwing function around the action and restored right after, at top
level or in a natural exit's listener, for `Reflect.get` / `Reflect.apply` / `Boolean` / `Object.defineProperty` /
`Map.prototype.get` / `set` / `WeakMap.prototype.get` / `set` / `Function.prototype.call` / `apply` / `bind` × `nextTick` /
`queueMicrotask` / `exit()` only — each observed
per sink: stdout (with one `exit#<n> <code>` line per `'exit'` emission), the first error line of stderr, the exit code
and, `[file]` lane, the files the run leaves (name → contents). Lanes: `[e]` `runCode` vs `node -e`, `[file]` a
sandbox's `exec` vs `node <file>`, each in a fresh directory. Not compared: `getter/exit` and `deletedInListener/exit`
(`exit()` re-enters until a `RangeError` in Node too; the count is the stack's depth). Generator
`packages/isolate-host/tests/exit-differential-cells.ts`; carrier `packages/isolate-host/tests/exit-differential.ts`, run as four `exit-differential-<part>.test.ts` files
(head vs live Node; a declared cell equals its exact pin in `exit-differential-pins.json` and the pin is not Node's).

Command (repo root; each build its own `…/dist` under `packages/isolate-host/`, one per process — the pool is a
process-wide singleton and `index.js` starts its worker from `../dist/child.js`):
`node --no-node-snapshot docs/backlog/distribution/reference/isolate-host-exit-differential-probe.mjs run <dist> > <out.jsonl>`,
then `… compare main.jsonl head.jsonl`. Node v24.16.0, linux-x64; `main` = `origin/main` `1368f9c92` (PR #482, #485, #494, #509
in), head = this branch after review round 6, merged with it (round 3's numbers: `main` `d57f31f18`, round-2 head `cc9b06a4d`).

**Round 5** added three families. `task:<api>:<set|rej>` in every place: an API whose callback Node runs from a task (async
`crypto` ×3, `callbackify` ×2, `Readable` `'data'` ×3 / `'end'`, `Duplex`, pipes ×2, an async generator, a read and a write
stream's error, `fs.watch` `'close'`, WebAssembly compile / instantiate / invalid — WebAssembly not at top level, PR #485's), the
callback setting `exitCode` or rejecting. `poison:<shape>/<intrinsic>` and `terminal/*`: a fatal or an end meeting a
replaced intrinsic (10 shapes × 19), a caught `exit()`, `nextTick`'s argument error, `destroy()` under a throwing `_exiting`;
stderr compared in full but for the location header, the frames and Node's version. A file stream *written* in an `'exit'`
listener is no cell: Node's own write races its end (`f` was `x` in one run and empty in the next); a test beside the
differential pins that rifty keeps the bytes.

`settled:<held|bare>:<compile|instantiate>/<continuation>`: a promise a host task settles before the exit, its continuation
throwing, rejecting, or caught by an `unhandledRejection` listener (10 continuations).

**Round 6** added three generated families, `[e]` only where a lane adds nothing. `site:<place>/<file>:<class>`: every gated
site of `tools/checks/deferral-sites.mjs` × its argument classes (valid; invalid in a `try` that sets `exitCode`; a synchronous
answer; options with getters) in an `'exit'` listener (both lanes), one that cleared `_exiting`, after an `await` in one, and at
`exit()`; a site without cells or a reason is red in `check:deferrals`. `stream:<exit|cleared>:<state>/<action>`: 20 states of a
`Readable` × 21 actions in the listener. `late:*`: a second uncaught error after a first (throw, tick, timer, microtask, stream
data; `exitCode` 0 / 7), and `Error.prepareStackTrace` hooks that set, exit or throw.

**Round 7** added `thrown:<where>/<value>:<listeners>` (11 places a value is thrown or rejected × 14 values a comparison, a brand check or a
report may mishandle — `NaN`, a forged exit signal, a revoked or a trapping Proxy, a throwing getter, … — with and without listeners),
`exitThrow:<order>/<listener>:<preset>` (a throw in a microtask of an `'exit'` listener beside a rejection), six `stream` states with a
`'readable'` or a `'resume'` listener and their cells at an explicit `process.exit(0)`, one `stream` action (`resumeEnd`), and cells
of `callbackify`'s argument and of `readline`'s missing stream. RED = the head before the round, `78992bbf2`, against `main` `1368f9c92`:

| family | cells | `main` = Node | RED head = Node | RED blocker cells | head = Node | blocker cells | pins |
|---|---|---|---|---|---|---|---|
| place × action, swap, task, settled, late, poison (unchanged) | 2346 | 1426 | 2035 | 0 | 2035 | 0 | 311 |
| site | 500 | 207 | 429 of 495 | 11 | 489 | 0 | 11 |
| stream | 1276 | 625 | 840 | 77 | 933 | 0 | 343 |
| thrown | 616 | 257 | 375 | 28 | 467 | 8 | 149 |
| exitThrow | 120 | 48 | 48 | 33 | 120 | 0 | 0 |
| all | 4858 | 2563 | 3727 of 4853 | 149 | 4044 | 8 | 814 |

The 8 (`thrown:exitReject/trapped:*`, `thrown:exitAwaitReject/trapped:*`) are isolated-vm's copy of a rejection's reason running a Proxy's
trap (`distribution/isolate-host-rejection-reason-copy`), declared. `main` = Node differs by 2 from the review's 2074 in round 6's cells: its
`main` run lost two `settled` reports to V8's posted GC (`settled:held:compile/throws [file]`, `settled:bare:instantiate/asyncAwait [e]`); mine did not.

**Round 8** added `attached:<exit>:<when>:<attached>/<act>` (15 ways a `'readable'` listener or an iterator got to a stream with a `'data'`
consumer — `on`, `addListener`, `once`, `prependListener`, `prependOnceListener`, `EventEmitter.prototype.on`, removed before, a pipe, an
iterator — × 9 acts × sync / microtask / `await` × natural / explicit exit), `resumed:*` (the `'resume'` event at exit, both lanes), `finished:*`
(`stream.finished` with a callback, and what it refuses), three values and a preset `exitCode` in `thrown`. RED = `bef7c4eb6`:

| family | cells | `main` = Node | RED head = Node | RED blocker cells | head = Node | blocker cells | pins |
|---|---|---|---|---|---|---|---|
| place × action, swap, task, settled, late, poison | 2346 | 1426 | 2035 | 0 | 2035 | 0 | 311 |
| site | 500 | 207 | 489 | 0 | 489 | 0 | 11 |
| stream | 1276 | 625 | 933 | 0 | 1026 | 0 | 250 |
| attached | 900 | 604 | 703 of 840 | 68 | 900 | 0 | 0 |
| resumed | 72 | 28 | 28 | 20 | 72 | 0 | 0 |
| finished | 120 | 42 | 36 | 42 | 98 | 0 | 22 |
| thrown | 968 | 383 | 661 | 56 | 689 | 32 | 279 |
| exitThrow | 120 | 48 | 120 | 0 | 120 | 0 | 0 |
| all | 6302 | 3363 | 5005 of 6242 | 186 | 5429 | 32 | 873 |

The 32 are isolated-vm's copy of a rejection's reason running a guest's getter at exit (`thrown:exitReject/*`, `thrown:exitAwaitReject/*` ×
`trapped`, `accessor`, `classGetter`, `messageToString`; `distribution/isolate-host-rejection-reason-copy`), declared.

**Round 9**: before the exit a stream behaves as on `main`. `tests/streams-before-exit.ts` (2610 generated programs: 6 sources × 8
listener sets × 18 acts × 3 times, and single shapes; names, lengths, enumerable state among them) against the column recorded
from `main` `1368f9c92`; RED on `b1d63a2c6` 1676 of 2610, then 0; the column is equal in four runs, one under 24 busy processes. The exit differential lost
round 8's `'resume'` on a tick (93 `stream` pins and 4 `resumed` back, `main`'s) and gained 3 ways a listener gets there and 2 acts. RED = `b1d63a2c6`:

| family | cells | `main` = Node | RED head = Node | RED blocker cells | head = Node | blocker cells | pins |
|---|---|---|---|---|---|---|---|
| place × action, swap, task, settled, late, poison | 2346 | 1426 | 2035 | 0 | 2035 | 0 | 311 |
| site | 500 | 207 | 489 | 0 | 489 | 0 | 11 |
| stream | 1276 | 625 | 1026 | 0 | 933 | 0 | 343 |
| attached | 1296 | 857 | 1230 | 45 | 1293 | 0 | 3 |
| resumed | 72 | 28 | 72 | 0 | 68 | 0 | 4 |
| finished | 120 | 42 | 98 | 0 | 98 | 0 | 22 |
| thrown | 968 | 383 | 689 | 32 | 689 | 32 | 279 |
| exitThrow | 120 | 48 | 120 | 0 | 120 | 0 | 0 |
| all | 6698 | 3616 | 5759 | 77 | 5725 | 32 | 973 |

**Round 10**: Node's flags left `_readableState` (a `WeakMap` by the stream). `attached` gained 5 ways (a replaced, copied or proxied
`_readableState`; a never asked `iterator({ destroyOnReturn: false })` returned before and after `on('data')`): 360 cells, RED =
`ec665bdb6` 147 blocker cells (and 156 = Node), then 0 and 312 (`main` 164; the 48 pins are `main`'s: rifty's returned iterator leaves the
stream paused). `streams-before-exit` gained 19 shapes (2629; the 2610 recorded values unchanged): RED 12, then 0. All: 7058 cells,
`main` = Node 3780, head 6037, 32 blocker cells (B), 1021 pins.

**Summary (round 6):** per-sink blockers — a sink `main` has as Node and the build does not. RED = the same cells on the
head before the round (`94457ab44`, before PR #482 was merged). `main` `1368f9c92` (with PR #482), head merged with it.

| family | cells | `main` = Node | RED head = Node | RED blocker cells | head = Node | blockers | pins |
|---|---|---|---|---|---|---|---|
| place × action | 500 | 292 | 404 | 0 | 404 | 0 | 96 |
| swap | 132 | 74 | 122 | 0 | 124 | 0 | 8 |
| task | 900 | 430 | 756 | 0 | 756 | 0 | 144 |
| settled | 80 | 56 | 80 | 0 | 80 | 0 | 0 |
| site | 435 | 207 | 294 of 415 | 64 | 429 | 0 | 6 |
| stream | 840 | 443 | 593 | 40 | 669 | 0 | 171 |
| late | 340 | 290 | 282 | 20 | 314 | 0 | 26 |
| poison / terminal | 394 | 284 | 357 | 0 | 357 | 0 | 37 |
| all | 3621 | 2076 | 2888 of 3601 | 124 | 3133 | 0 | 488 |

Before the round the guard saw nothing of this: on `cac356d64`, against `main` `9a49aba1c` and the 1926 cells without
`settled`, 1229 = Node and 531 per-sink blockers (395 `task`, 136 `poison / terminal`).

Cells are programs × 2 lanes, not behaviours: the 118 `readOnlyExit/*` are one TypeError (`#<NodeProcess>` where Node names
`#<process>`), and a `task` cell repeats one API across 12 places. 973 cells differ from Node at head, each pinned exactly
with an owner (`exit-differential.ts`); 872 of them are left out below (`exit-differential-pins.json` has them): `thrown:*` 279,
`beforeExit/*` (never emitted, process.md ❌) and `readOnlyExit/*` 221, `stream:*` 343, `finished:*` 22, `attached:*` 3, `resumed:*` 4 (io's hand-written core, `runtime-js/stream-core-node-sources`: no `unshift`,
`read()` emits no `'data'`, no `'close'` after `'end'`, …).

Earlier rounds: 452 cells `main` 266, head 350 (round 3); 632 cells `main` 364, head 512 (round 4) — 0 blockers each, inside
what those cells looked at.

Cells where head is not Node's (values `exit code` `stdout` `stderr` `files`; ⏎ a line break):

| cell | Node | main | head |
|---|---|---|---|
| `natural/fsDirect [file]` | 0 "exit#1 0\n" files {"f": ""} | = head | 0 "exit#1 0\n" files {"f": "x"} |
| `explicit/fsDirect [file]` | 0 "exit#1 0\n" files {"f": ""} | = head | 0 "exit#1 0\n" files {"f": "x"} |
| `fatal/iterate [e]` | 1 "exit#1 1\n" Error: boom | = head | 1 "exit#1 1\nit a\n" Error: boom |
| `fatal/microtask [e]` | 1 "exit#1 1\n" Error: boom | = head | 1 "exit#1 1\nmt\n" Error: boom |
| `fatal/fsDirect [file]` | 1 "exit#1 1\n" Error: boom files {"f": ""} | = head | 1 "exit#1 1\n" Error: boom files {"f": "x"} |
| `deleted/fsDirect [file]` | 0 "exit#1 0\n" files {"f": ""} | = head | 0 "exit#1 0\n" files {"f": "x"} |
| `readOnly/fsDirect [file]` | 0 "exit#1 0\n" files {"f": ""} | = head | 0 "exit#1 0\n" files {"f": "x"} |
| `readOnly/exit [e]` | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 8 "exit#1 0\n" | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnly/exit [file]` | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 8 "exit#1 0\n" | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `getter/fsDirect [file]` | 0 "exit#1 0\n" files {"f": ""} | = head | 0 "exit#1 0\n" files {"f": "x"} |
| `setter/fsDirect [file]` | 0 "exit#1 0\n" files {"f": ""} | = head | 0 "exit#1 0\n" files {"f": "x"} |
| `deletedInListener/fsDirect [file]` | 0 "exit#1 0\n" files {"f": ""} | = head | 0 "exit#1 0\n" files {"f": "x"} |
| `readOnlyInListener/fsDirect [file]` | 0 "exit#1 0\n" files {"f": ""} | = head | 0 "exit#1 0\n" files {"f": "x"} |
| `readOnlyInListener/exit [e]` | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 8 "exit#1 0\n" | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyInListener/exit [file]` | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 8 "exit#1 0\n" | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `swapTop:WeakMapGet/exit [e]` | 8 "exit#1 8\n" | 1 "" Error: swapped get | 8 "" Error: swapped get |
| `swapTop:WeakMapGet/exit [file]` | 8 "exit#1 8\n" | 1 "" Error: swapped get | 8 "" Error: swapped get |
| `swapTop:WeakMapSet/exit [e]` | 8 "exit#1 8\n" | 1 "" Error: swapped set | 8 "" Error: swapped set |
| `swapTop:WeakMapSet/exit [file]` | 8 "exit#1 8\n" | 1 "" Error: swapped set | 8 "" Error: swapped set |
| `swapTop:FunctionCall/exit [e]` | 8 "" Error: swapped call | = head | 8 "exit#1 8\n" |
| `swapTop:FunctionCall/exit [file]` | 8 "" Error: swapped call | = head | 8 "exit#1 8\n" |
| `swapTop:FunctionBind/exit [e]` | 8 "" | = head | 8 "exit#1 8\n" |
| `swapTop:FunctionBind/exit [file]` | 8 "" | = head | 8 "exit#1 8\n" |
| `flagged/task:writeStreamFinish:set [e]` | 0 "exit#1 0\n" | = head | 9 "exit#1 9\n" |
| `flagged/task:writeStreamFinish:set [file]` | 0 "exit#1 0\n" | = head | 9 "exit#1 9\n" |
| `flagged/task:writeStreamFinish:rej [e]` | 0 "exit#1 0\n" | 1 "exit#1 1\n" Error: rj | 1 "" Error: rj |
| `flagged/task:writeStreamFinish:rej [file]` | 0 "exit#1 0\n" | 1 "exit#1 1\n" Error: rj | 1 "" Error: rj |
| `poison:crash/arrayIterator [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: ai⏎⏎Node.js v⏎ |
| `poison:crash/defineProperty [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: dp⏎⏎Node.js v⏎ |
| `poison:crash/push [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crash/push [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crash/functionCall [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: fc⏎⏎Node.js v⏎ |
| `poison:crashZero/arrayIterator [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: ai⏎⏎Node.js v⏎ |
| `poison:crashZero/defineProperty [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: dp⏎⏎Node.js v⏎ |
| `poison:crashZero/push [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashZero/push [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashZero/functionCall [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: fc⏎⏎Node.js v⏎ |
| `poison:crashTimer/setIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: si⏎⏎Node.js v⏎ |
| `poison:crashTimer/arrayIterator [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: ai⏎⏎Node.js v⏎ |
| `poison:crashTimer/arrayIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: ai⏎⏎Node.js v⏎ |
| `poison:crashTimer/defineProperty [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: dp⏎⏎Node.js v⏎ |
| `poison:crashTimer/push [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashTimer/push [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashTimer/functionCall [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: fc⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/setIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: si⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/arrayIterator [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: ai⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/arrayIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: ai⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/defineProperty [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: dp⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/push [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/push [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/functionCall [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: fc⏎⏎Node.js v⏎ |
| `poison:crashInTimer/arrayIterator [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | timeout |
| `poison:crashInTimer/arrayIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | timeout |
| `poison:crashInTimer/push [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashInTimer/push [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:rejection/setIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: si⏎⏎Node.js v⏎ |
| `poison:rejection/arrayIterator [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | timeout |
| `poison:rejection/arrayIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: ai⏎⏎Node.js v⏎ |
| `poison:rejection/defineProperty [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: dp⏎⏎Node.js v⏎ |
| `poison:rejection/errorObject [e]` | 1 "" UnhandledPromiseRejection: This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch(). The promise rejected with the reason "#<Object>".⏎  code: 'ERR_UNHANDLED_REJECTION'⏎}⏎⏎Node.js v⏎ | = head | 1 "" UnhandledPromiseRejection: This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch(). The promise rejected with the reason "#<Object>". {⏎  code: 'ERR_UNHANDLED_REJECTION'⏎}⏎⏎Node.js v⏎ |
| `poison:rejection/errorObject [file]` | 1 "" UnhandledPromiseRejection: This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch(). The promise rejected with the reason "#<Object>".⏎  code: 'ERR_UNHANDLED_REJECTION'⏎}⏎⏎Node.js v⏎ | = head | 1 "" UnhandledPromiseRejection: This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch(). The promise rejected with the reason "#<Object>". {⏎  code: 'ERR_UNHANDLED_REJECTION'⏎}⏎⏎Node.js v⏎ |
| `poison:rejection/push [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:rejection/push [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:rejection/functionCall [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: fc⏎⏎Node.js v⏎ |
| `site:exit/null-net-stubs:lookupUncaught [e]` | 1 "" TypeError [ERR_INVALID_ARG_TYPE]: The "callback" argument must be of type function. Received undefined | 1 "" TypeError: callback is not a function | 1 "" TypeError: The "callback" argument must be of type function. Received undefined |
| `site:exit/null-net-stubs:lookupUncaught [file]` | 1 "" TypeError [ERR_INVALID_ARG_TYPE]: The "callback" argument must be of type function. Received undefined files {"q": "q"} | 1 "" TypeError: callback is not a function files {"q": "q"} | 1 "" TypeError: The "callback" argument must be of type function. Received undefined files {"q": "q"} |
| `site:cleared/null-net-stubs:lookupUncaught [e]` | 1 "" TypeError [ERR_INVALID_ARG_TYPE]: The "callback" argument must be of type function. Received undefined | 1 "" TypeError: callback is not a function | 1 "" TypeError: The "callback" argument must be of type function. Received undefined |
| `site:awaited/null-net-stubs:lookupUncaught [e]` | 1 "" TypeError [ERR_INVALID_ARG_TYPE]: The "callback" argument must be of type function. Received undefined | 0 "" | 1 "" TypeError: The "callback" argument must be of type function. Received undefined |
| `site:explicit/null-net-stubs:lookupUncaught [e]` | 0 "" TypeError [ERR_INVALID_ARG_TYPE]: The "callback" argument must be of type function. Received undefined | 1 "" TypeError: callback is not a function | 0 "" TypeError: The "callback" argument must be of type function. Received undefined |
| `late:throws/tick:throw:0 [file]` | 1 "" Error: boom | = head | 1 "" Error: late |
| `late:throws/tick:throw:7 [file]` | 1 "" Error: boom | = head | 1 "" Error: late |
| `late:throws/microtask:throw:0 [file]` | 1 "" Error: boom | = head | 1 "" Error: late |
| `late:throws/microtask:throw:7 [file]` | 1 "" Error: boom | = head | 1 "" Error: late |
| `late:throws/data:throw:0 [file]` | 1 "" Error: boom | = head | 1 "" Error: late |
| `late:throws/data:throw:7 [file]` | 1 "" Error: boom | = head | 1 "" Error: late |
| `late:throws/tickData:throw:0 [file]` | 1 "" Error: boom | = head | 1 "" Error: late |
| `late:throws/tickData:throw:7 [file]` | 1 "" Error: boom | = head | 1 "" Error: late |
| `late:hook:sets/throws [e]` | 1 "" Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:sets/timer [e]` | 0 "" [Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:sets/rejects [e]` | 0 "" [Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:sets/rejects [file]` | 0 "" [Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:sets/tick [e]` | 0 "" [Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:sets/listener [e]` | 1 "" Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:sets7/throws [e]` | 1 "" Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:sets7/timer [e]` | 7 "" [Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:sets7/rejects [e]` | 7 "" [Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:sets7/rejects [file]` | 7 "" [Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:sets7/tick [e]` | 7 "" [Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:sets7/listener [e]` | 1 "" Error: boom]⏎⏎Node.js v⏎ | = head | 1 "" [Error: boom]⏎⏎Node.js v⏎ |
| `late:hook:exits/throws [file]` | 6 "" | 1 "" Error: boom⏎(Use `node --trace-uncaught ...` to show where the exception was thrown)⏎⏎Node.js v⏎ | 6 "" Error: boom⏎(Use `node --trace-uncaught ...` to show where the exception was thrown)⏎⏎Node.js v⏎ |
| `late:hook:exits/timer [file]` | 6 "" | = head | 6 "" Error: boom⏎(Use `node --trace-uncaught ...` to show where the exception was thrown)⏎⏎Node.js v⏎ |
| `late:hook:exits/tick [file]` | 6 "" | = head | 6 "" Error: boom⏎(Use `node --trace-uncaught ...` to show where the exception was thrown)⏎⏎Node.js v⏎ |
| `late:hook:exits/listener [file]` | 6 "" | 1 "" Error: boom⏎(Use `node --trace-uncaught ...` to show where the exception was thrown)⏎⏎Node.js v⏎ | 6 "" Error: boom⏎(Use `node --trace-uncaught ...` to show where the exception was thrown)⏎⏎Node.js v⏎ |
| `late:hook:throws/rejects [e]` | 1 "" Error: boom⏎(Use `node --trace-uncaught ...` to show where the exception was thrown)⏎⏎Node.js v⏎ | = head | 1 "" Error: isolate-host: an unhandled rejection reason that cannot be copied out of the isolate⏎(Use `node --trace-uncaught ...` to show where the exception was thrown)⏎⏎Node.js v⏎ |
| `late:hook:throws/rejects [file]` | 1 "" Error: boom⏎(Use `node --trace-uncaught ...` to show where the exception was thrown)⏎⏎Node.js v⏎ | = head | 1 "" Error: isolate-host: an unhandled rejection reason that cannot be copied out of the isolate⏎(Use `node --trace-uncaught ...` to show where the exception was thrown)⏎⏎Node.js v⏎ |
| `site:exit/util:callbackifyNullUncaught [e]` | 1 "" TypeError [ERR_INVALID_ARG_TYPE]: The last argument must be of type function. Received null | 0 "" | 1 "" TypeError: The last argument must be of type function. Received null |
| `site:exit/util:callbackifyNullUncaught [file]` | 1 "" TypeError [ERR_INVALID_ARG_TYPE]: The last argument must be of type function. Received null files {"q": "q"} | 0 "" files {"q": "q"} | 1 "" TypeError: The last argument must be of type function. Received null files {"q": "q"} |
| `site:cleared/util:callbackifyNullUncaught [e]` | 1 "" TypeError [ERR_INVALID_ARG_TYPE]: The last argument must be of type function. Received null | 0 "" | 1 "" TypeError: The last argument must be of type function. Received null |
| `site:awaited/util:callbackifyNullUncaught [e]` | 1 "" TypeError [ERR_INVALID_ARG_TYPE]: The last argument must be of type function. Received null | 0 "" | 1 "" TypeError: The last argument must be of type function. Received null |
| `site:explicit/util:callbackifyNullUncaught [e]` | 0 "" TypeError [ERR_INVALID_ARG_TYPE]: The last argument must be of type function. Received null | 0 "" | 0 "" TypeError: The last argument must be of type function. Received null |

**Unit 8c-i (PR #516, 2026-12-01)**: the isolate runs Node's stream core. 1021 → 603 pins, the 420 stream pins → 2 (tick order);
the before-exit column is live Node's: `docs/backlog/runtime-js/reference/stream-core-isolate/README.md`.
