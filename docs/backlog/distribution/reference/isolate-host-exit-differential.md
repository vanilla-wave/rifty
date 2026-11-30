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
`packages/isolate-host/tests/exit-differential-cells.ts`; carrier `packages/isolate-host/tests/exit-differential.test.ts`
(head vs live Node; a declared cell equals its exact pin in `exit-differential-pins.json` and the pin is not Node's).

Command (repo root; each build its own `…/dist` under `packages/isolate-host/`, one per process — the pool is a
process-wide singleton and `index.js` starts its worker from `../dist/child.js`):
`node --no-node-snapshot docs/backlog/distribution/reference/isolate-host-exit-differential-probe.mjs run <dist> > <out.jsonl>`,
then `… compare main.jsonl head.jsonl`. Node v24.16.0, linux-x64; `main` = `origin/main` `9a49aba1c`, previous head
`cac356d64`, head = this branch after review round 5 (round 3's numbers: `main` `d57f31f18`, round-2 head `cc9b06a4d`).

**Round 5** added two families. `task:<api>:<set|rej>` in every place: an API whose callback Node runs from a task (async
`crypto` ×3, `callbackify` ×2, `Readable` `'data'` ×3 / `'end'`, `Duplex`, pipes ×2, an async generator, a read and a write
stream's error, `fs.watch` `'close'`, WebAssembly compile / instantiate / invalid — WebAssembly not at top level, PR #485's), the
callback setting `exitCode` or rejecting. `poison:<shape>/<intrinsic>` and `terminal/*`: a fatal or an end meeting a
replaced intrinsic (10 shapes × 19), a caught `exit()`, `nextTick`'s argument error, `destroy()` under a throwing `_exiting`;
stderr compared in full but for the location header, the frames and Node's version. A file stream *written* in an `'exit'`
listener is no cell: Node's own write races its end (`f` was `x` in one run and empty in the next); a test beside the
differential pins that rifty keeps the bytes.

**Summary (round 5):** per-sink blockers — a sink `main` has as Node and the build does not.

| family | cells | `main` = Node | `cac356d64` = Node | head = Node | blockers `cac356d64` | blockers head |
|---|---|---|---|---|---|---|
| place × action | 500 | 292 | 392 | 404 | 0 | 0 |
| swap | 132 | 72 | 120 | 121 | 0 | 0 |
| task | 900 | 430 | 487 | 756 | 395 | 0 |
| poison/terminal | 394 | 284 | 230 | 354 | 136 | 0 |
| all | 1926 | 1078 | 1229 | 1635 | 531 | 0 |

Cells are programs × 2 lanes, not behaviours: the 118 `readOnlyExit/*` are one TypeError (`#<NodeProcess>` where Node names
`#<process>`), and a `task` cell repeats one API across 12 places. 291 cells differ from Node at head, each pinned exactly
with an owner (`exit-differential.test.ts`); 221 of them, `beforeExit/*` (never emitted, process.md ❌) and `readOnlyExit/*`, are left out below.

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
| `swapTop:ObjectDefineProperty/exit [e]` | 8 "exit#1 8\n" | 1 "" Error: swapped defineProperty | 8 "exit#1 8\n" Error: swapped defineProperty |
| `swapTop:MapGet/exit [e]` | 8 "exit#1 8\n" | 1 "" Error: swapped get | 8 "" Error: swapped get |
| `swapTop:MapGet/exit [file]` | 8 "exit#1 8\n" | 1 "" Error: swapped get | 8 "" Error: swapped get |
| `swapTop:WeakMapGet/exit [e]` | 8 "exit#1 8\n" | 1 "" Error: swapped get | 8 "" Error: swapped get |
| `swapTop:WeakMapGet/exit [file]` | 8 "exit#1 8\n" | 1 "" Error: swapped get | 8 "" Error: swapped get |
| `swapTop:WeakMapSet/exit [e]` | 8 "exit#1 8\n" | 1 "" Error: swapped set | 8 "" Error: swapped set |
| `swapTop:WeakMapSet/exit [file]` | 8 "exit#1 8\n" | 1 "" Error: swapped set | 8 "" Error: swapped set |
| `swapTop:FunctionCall/exit [e]` | 8 "" Error: swapped call | = head | 8 "exit#1 8\n" |
| `swapTop:FunctionCall/exit [file]` | 8 "" Error: swapped call | = head | 8 "exit#1 8\n" |
| `swapTop:FunctionBind/exit [e]` | 8 "" | 1 "exit#1 8\n" Error: swapped bind | 8 "exit#1 8\n" Error: swapped bind |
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
| `poison:crashTimer/defineProperty [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: dp⏎⏎Node.js v⏎ |
| `poison:crashTimer/defineProperty [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: dp⏎⏎Node.js v⏎ |
| `poison:crashTimer/push [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashTimer/push [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashTimer/functionCall [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: fc⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/setIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: si⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/arrayIterator [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: ai⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/arrayIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: ai⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/defineProperty [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: dp⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/defineProperty [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: dp⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/push [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/push [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashTimerZero/functionCall [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: fc⏎⏎Node.js v⏎ |
| `poison:crashInTimer/arrayIterator [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | timeout |
| `poison:crashInTimer/arrayIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | timeout |
| `poison:crashInTimer/push [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:crashInTimer/push [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:rejection/setIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: si⏎⏎Node.js v⏎ |
| `poison:rejection/arrayIterator [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: ai⏎⏎Node.js v⏎ |
| `poison:rejection/arrayIterator [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: ai⏎⏎Node.js v⏎ |
| `poison:rejection/defineProperty [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: dp⏎⏎Node.js v⏎ |
| `poison:rejection/defineProperty [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: dp⏎⏎Node.js v⏎ |
| `poison:rejection/errorObject [e]` | 1 "" UnhandledPromiseRejection: This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch(). The promise rejected with the reason "#<Object>".⏎  code: 'ERR_UNHANDLED_REJECTION'⏎}⏎⏎Node.js v⏎ | = head | 1 "" UnhandledPromiseRejection: This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch(). The promise rejected with the reason "#<Object>". {⏎  code: 'ERR_UNHANDLED_REJECTION'⏎}⏎⏎Node.js v⏎ |
| `poison:rejection/errorObject [file]` | 1 "" UnhandledPromiseRejection: This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch(). The promise rejected with the reason "#<Object>".⏎  code: 'ERR_UNHANDLED_REJECTION'⏎}⏎⏎Node.js v⏎ | = head | 1 "" UnhandledPromiseRejection: This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch(). The promise rejected with the reason "#<Object>". {⏎  code: 'ERR_UNHANDLED_REJECTION'⏎}⏎⏎Node.js v⏎ |
| `poison:rejection/push [e]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:rejection/push [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Uncaught exception⏎⏎Node.js v⏎ |
| `poison:rejection/functionCall [file]` | 1 "" Error: boom⏎⏎Node.js v⏎ | = head | 1 "" Error: fc⏎⏎Node.js v⏎ |
