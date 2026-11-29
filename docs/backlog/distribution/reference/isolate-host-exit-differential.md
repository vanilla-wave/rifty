# isolate host — the exit differential (2026-11-29)

PR #486 review rounds 2–3: a generated matrix — where an action runs (`natural`: an `'exit'` listener at a natural
exit; `explicit`: one at `process.exit(0)`; `fatal`: one at an uncaught throw from a timer; `beforeExit`; `flagged`:
top level after `process._exiting = true`; `deleted` / `readOnly` / `getter` / `setter`: `_exiting` deleted, made
read-only `false`, a getter returning `false`, or a logging setter, before a natural exit; `readOnlyExit`: read-only
then `process.exit(3)`; `deletedInListener` / `readOnlyInListener`: the same inside the listener) × what it does
(stream `write` / `end` / `push` / `pipe`, async `iterate`, `Readable.from` `'data'`, `nextTick`, `queueMicrotask`,
`setImmediate`, an fs callback outside the run's directory, `fsDirect` / `fsQueued` / `fsAwait` / `fsPromises` /
`fsAppend` on a file `f` the run created empty, a rejection, `exitCode`, `exit()`, clearing `_exiting`) — each observed
per sink: stdout (with one `exit#<n> <code>` line per `'exit'` emission), the first error line of stderr, the exit code
and, `[file]` lane, the files the run leaves (name → contents). Lanes: `[e]` `runCode` vs `node -e`, `[file]` a
sandbox's `exec` vs `node <file>`, each in a fresh directory. Not compared: `getter/exit` and `deletedInListener/exit`
(`exit()` re-enters until a `RangeError` in Node too; the count is the stack's depth). Generator
`packages/isolate-host/tests/exit-differential-cells.ts`; carrier `packages/isolate-host/tests/exit-differential.test.ts`
(head vs live Node; a declared cell equals its exact pin in `exit-differential-pins.json` and the pin is not Node's).

Command (repo root; each build its own `…/dist` under `packages/isolate-host/`, one per process — the pool is a
process-wide singleton and `index.js` starts its worker from `../dist/child.js`):
`node --no-node-snapshot docs/backlog/distribution/reference/isolate-host-exit-differential-probe.mjs run <dist> > <out.jsonl>`,
then `… compare main.jsonl head.jsonl`. Node v24.16.0, linux-x64; `main` = `origin/main` `d57f31f18`, round-2 head
`cc9b06a4d`, head = this branch after review round 3.

**Summary:** 452 cells. Node's in 266 on `main`, 248 on the round-2 head (184 per-sink blockers — a sink `main` has as Node and the build does not), **350 on head, 0 blockers**; 84 cells fixed against `main`; 102 where head ≠ Node, every one pinned to its exact output with an owner — 37 `beforeExit` (never emitted, process.md ❌); the read-only `_exiting` cells (`readOnlyExit/*`, `*/exit` under a read-only property) carry Node's status and output and name `#<NodeProcess>` in the TypeError where Node says `#<process>` (pinned to head's output, `main` further from Node).

Cells where `main` or head is not Node's (`= Node`: that build equals Node; values `exit code` `stdout` `stderr line` `files`), `beforeExit` omitted:

| cell | Node | main | head |
|---|---|---|---|
| `natural/pipe [e]` | 0 "exit#1 0\n" | 0 "exit#1 0\nw Q\n" | 0 "exit#1 0\nw Q\n" |
| `natural/pipe [file]` | 0 "exit#1 0\n" files {} | 0 "exit#1 0\nw Q\n" files {} | 0 "exit#1 0\nw Q\n" files {} |
| `natural/iterate [e]` | 6 "exit#1 0\nit a\n" | 0 "exit#1 0\n" | = Node |
| `natural/iterate [file]` | 6 "exit#1 0\nit a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `natural/tick [e]` | 0 "exit#1 0\n" | 0 "exit#1 0\ntick\n" | = Node |
| `natural/tick [file]` | 0 "exit#1 0\n" files {} | 0 "exit#1 0\ntick\n" files {} | = Node |
| `natural/microtask [e]` | 3 "exit#1 0\nmt\n" | 0 "exit#1 0\nmt\n" | = Node |
| `natural/microtask [file]` | 3 "exit#1 0\nmt\n" files {} | 0 "exit#1 0\nmt\n" files {} | = Node |
| `natural/fsDirect [file]` | 0 "exit#1 0\n" files {"f":""} | 0 "exit#1 0\n" files {"f":"x"} | 0 "exit#1 0\n" files {"f":"x"} |
| `natural/reject [e]` | 1 "exit#1 0\n" Error: rj | 0 "exit#1 0\n" | = Node |
| `natural/reject [file]` | 1 "exit#1 0\n" Error: rj files {} | 0 "exit#1 0\n" files {} | = Node |
| `explicit/write [e]` | 0 "exit#1 0\nW\n" | 0 "exit#1 0\n" | 0 "exit#1 0\n" |
| `explicit/write [file]` | 0 "exit#1 0\nW\n" files {} | 0 "exit#1 0\n" files {} | 0 "exit#1 0\n" files {} |
| `explicit/end [e]` | 0 "exit#1 0\nE\n" | 0 "exit#1 0\n" | 0 "exit#1 0\n" |
| `explicit/end [file]` | 0 "exit#1 0\nE\n" files {} | 0 "exit#1 0\n" files {} | 0 "exit#1 0\n" files {} |
| `explicit/fsDirect [file]` | 0 "exit#1 0\n" files {"f":""} | 0 "exit#1 0\n" files {"f":"x"} | 0 "exit#1 0\n" files {"f":"x"} |
| `fatal/write [file]` | 1 "exit#1 1\nW\n" Error: boom files {} | 1 "exit#1 1\n" Error: boom files {} | 1 "exit#1 1\n" Error: boom files {} |
| `fatal/end [file]` | 1 "exit#1 1\nE\n" Error: boom files {} | 1 "exit#1 1\n" Error: boom files {} | 1 "exit#1 1\n" Error: boom files {} |
| `fatal/push [file]` | 1 "exit#1 1\nd P\n" Error: boom files {} | 1 "exit#1 1\n" Error: boom files {} | 1 "exit#1 1\n" Error: boom files {} |
| `fatal/pipe [e]` | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\nw Q\n" Error: boom | 1 "exit#1 1\nw Q\n" Error: boom |
| `fatal/iterate [e]` | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\nit a\n" Error: boom | 1 "exit#1 1\nit a\n" Error: boom |
| `fatal/fromData [e]` | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\nfd a\n" Error: boom | = Node |
| `fatal/tick [e]` | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\ntick\n" Error: boom | = Node |
| `fatal/microtask [e]` | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\nmt\n" Error: boom | 1 "exit#1 1\nmt\n" Error: boom |
| `fatal/fsDirect [file]` | 1 "exit#1 1\n" Error: boom files {"f":""} | 1 "exit#1 1\n" Error: boom files {"f":"x"} | 1 "exit#1 1\n" Error: boom files {"f":"x"} |
| `fatal/exitCode [e]` | 9 "exit#1 1\n" Error: boom | 1 "exit#1 1\n" Error: boom | = Node |
| `fatal/clearFlag [e]` | 2 "exit#1 1\n" Error: boom | 1 "exit#1 1\n" Error: boom | = Node |
| `flagged/pipe [e]` | 0 "exit#1 0\n" | 0 "w Q\nexit#1 0\n" | 0 "w Q\nexit#1 0\n" |
| `flagged/pipe [file]` | 0 "exit#1 0\n" files {} | 0 "w Q\nexit#1 0\n" files {} | 0 "w Q\nexit#1 0\n" files {} |
| `flagged/fromData [e]` | 0 "exit#1 0\n" | 4 "fd a\nexit#1 4\n" | = Node |
| `flagged/fromData [file]` | 0 "exit#1 0\n" files {} | 4 "fd a\nexit#1 4\n" files {} | = Node |
| `flagged/tick [e]` | 0 "exit#1 0\n" | 5 "tick\nexit#1 5\n" | = Node |
| `flagged/tick [file]` | 0 "exit#1 0\n" files {} | 5 "tick\nexit#1 5\n" files {} | = Node |
| `flagged/reject [e]` | 1 "" Error: rj | 1 "exit#1 1\n" Error: rj | = Node |
| `flagged/reject [file]` | 1 "" Error: rj files {} | 1 "exit#1 1\n" Error: rj files {} | = Node |
| `flagged/exit [e]` | 8 "" | 8 "exit#1 8\n" | = Node |
| `flagged/exit [file]` | 8 "" files {} | 8 "exit#1 8\n" files {} | = Node |
| `deleted/iterate [e]` | 6 "exit#1 0\nit a\n" | 0 "exit#1 0\n" | = Node |
| `deleted/iterate [file]` | 6 "exit#1 0\nit a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `deleted/fromData [e]` | 4 "exit#1 0\nfd a\n" | 0 "exit#1 0\n" | = Node |
| `deleted/fromData [file]` | 4 "exit#1 0\nfd a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `deleted/tick [e]` | 5 "exit#1 0\ntick\n" | 0 "exit#1 0\ntick\n" | = Node |
| `deleted/tick [file]` | 5 "exit#1 0\ntick\n" files {} | 0 "exit#1 0\ntick\n" files {} | = Node |
| `deleted/microtask [e]` | 3 "exit#1 0\nmt\n" | 0 "exit#1 0\nmt\n" | = Node |
| `deleted/microtask [file]` | 3 "exit#1 0\nmt\n" files {} | 0 "exit#1 0\nmt\n" files {} | = Node |
| `deleted/fsDirect [file]` | 0 "exit#1 0\n" files {"f":""} | 0 "exit#1 0\n" files {"f":"x"} | 0 "exit#1 0\n" files {"f":"x"} |
| `deleted/reject [e]` | 1 "exit#1 0\nexit#2 1\n" Error: rj | 0 "exit#1 0\n" | = Node |
| `deleted/reject [file]` | 1 "exit#1 0\nexit#2 1\n" Error: rj files {} | 0 "exit#1 0\n" files {} | = Node |
| `deleted/exit [e]` | 8 "exit#1 0\nexit#2 8\n" | 8 "exit#1 0\n" | = Node |
| `deleted/exit [file]` | 8 "exit#1 0\nexit#2 8\n" files {} | 8 "exit#1 0\n" files {} | = Node |
| `readOnly/iterate [e]` | 6 "exit#1 0\nit a\n" | 0 "exit#1 0\n" | = Node |
| `readOnly/iterate [file]` | 6 "exit#1 0\nit a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `readOnly/fromData [e]` | 4 "exit#1 0\nfd a\n" | 0 "exit#1 0\n" | = Node |
| `readOnly/fromData [file]` | 4 "exit#1 0\nfd a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `readOnly/tick [e]` | 5 "exit#1 0\ntick\n" | 0 "exit#1 0\ntick\n" | = Node |
| `readOnly/tick [file]` | 5 "exit#1 0\ntick\n" files {} | 0 "exit#1 0\ntick\n" files {} | = Node |
| `readOnly/microtask [e]` | 3 "exit#1 0\nmt\n" | 0 "exit#1 0\nmt\n" | = Node |
| `readOnly/microtask [file]` | 3 "exit#1 0\nmt\n" files {} | 0 "exit#1 0\nmt\n" files {} | = Node |
| `readOnly/fsDirect [file]` | 0 "exit#1 0\n" files {"f":""} | 0 "exit#1 0\n" files {"f":"x"} | 0 "exit#1 0\n" files {"f":"x"} |
| `readOnly/reject [e]` | 1 "exit#1 0\n" Error: rj | 0 "exit#1 0\n" | = Node |
| `readOnly/reject [file]` | 1 "exit#1 0\n" Error: rj files {} | 0 "exit#1 0\n" files {} | = Node |
| `readOnly/exit [e]` | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 8 "exit#1 0\n" | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnly/exit [file]` | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 8 "exit#1 0\n" files {} | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/write [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/write [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 3 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/end [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/end [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 3 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/push [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/push [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 3 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/pipe [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/pipe [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 3 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/iterate [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/iterate [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 3 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/fromData [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/fromData [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 3 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/tick [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/tick [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 3 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/microtask [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/microtask [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 3 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/immediate [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/immediate [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 3 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/fsCallback [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/fsCallback [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 3 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/fsDirect [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/fsDirect [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {"f":""} | 3 "exit#1 3\n" files {"f":"x"} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {"f":""} |
| `readOnlyExit/fsQueued [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/fsQueued [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {"f":""} | 3 "exit#1 3\n" files {"f":""} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {"f":""} |
| `readOnlyExit/fsAwait [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/fsAwait [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {"f":""} | 3 "exit#1 3\n" files {"f":""} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {"f":""} |
| `readOnlyExit/fsPromises [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/fsPromises [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {"f":""} | 3 "exit#1 3\n" files {"f":""} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {"f":""} |
| `readOnlyExit/fsAppend [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/fsAppend [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {"f":""} | 3 "exit#1 3\n" files {"f":""} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {"f":""} |
| `readOnlyExit/reject [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 3 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/reject [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 3 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/exitCode [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 9 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/exitCode [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 9 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/exit [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 8 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/exit [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 8 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `readOnlyExit/clearFlag [e]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 4 "exit#1 3\n" | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyExit/clearFlag [file]` | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 4 "exit#1 3\n" files {} | 3 "" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
| `getter/iterate [e]` | 6 "exit#1 0\nit a\n" | 0 "exit#1 0\n" | = Node |
| `getter/iterate [file]` | 6 "exit#1 0\nit a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `getter/fromData [e]` | 4 "exit#1 0\nfd a\n" | 0 "exit#1 0\n" | = Node |
| `getter/fromData [file]` | 4 "exit#1 0\nfd a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `getter/tick [e]` | 5 "exit#1 0\ntick\n" | 0 "exit#1 0\ntick\n" | = Node |
| `getter/tick [file]` | 5 "exit#1 0\ntick\n" files {} | 0 "exit#1 0\ntick\n" files {} | = Node |
| `getter/microtask [e]` | 3 "exit#1 0\nmt\n" | 0 "exit#1 0\nmt\n" | = Node |
| `getter/microtask [file]` | 3 "exit#1 0\nmt\n" files {} | 0 "exit#1 0\nmt\n" files {} | = Node |
| `getter/fsDirect [file]` | 0 "exit#1 0\n" files {"f":""} | 0 "exit#1 0\n" files {"f":"x"} | 0 "exit#1 0\n" files {"f":"x"} |
| `getter/reject [e]` | 1 "exit#1 0\nexit#2 1\n" Error: rj | 0 "exit#1 0\n" | = Node |
| `getter/reject [file]` | 1 "exit#1 0\nexit#2 1\n" Error: rj files {} | 0 "exit#1 0\n" files {} | = Node |
| `setter/iterate [e]` | 6 "exit#1 0\nit a\n" | 0 "exit#1 0\n" | = Node |
| `setter/iterate [file]` | 6 "exit#1 0\nit a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `setter/fromData [e]` | 4 "exit#1 0\nfd a\n" | 0 "exit#1 0\n" | = Node |
| `setter/fromData [file]` | 4 "exit#1 0\nfd a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `setter/tick [e]` | 5 "exit#1 0\ntick\n" | 0 "exit#1 0\ntick\n" | = Node |
| `setter/tick [file]` | 5 "exit#1 0\ntick\n" files {} | 0 "exit#1 0\ntick\n" files {} | = Node |
| `setter/microtask [e]` | 3 "exit#1 0\nmt\n" | 0 "exit#1 0\nmt\n" | = Node |
| `setter/microtask [file]` | 3 "exit#1 0\nmt\n" files {} | 0 "exit#1 0\nmt\n" files {} | = Node |
| `setter/fsDirect [file]` | 0 "exit#1 0\n" files {"f":""} | 0 "exit#1 0\n" files {"f":"x"} | 0 "exit#1 0\n" files {"f":"x"} |
| `setter/reject [e]` | 1 "exit#1 0\nset true\nexit#2 1\n" Error: rj | 0 "exit#1 0\n" | = Node |
| `setter/reject [file]` | 1 "exit#1 0\nset true\nexit#2 1\n" Error: rj files {} | 0 "exit#1 0\n" files {} | = Node |
| `setter/exit [e]` | 8 "exit#1 0\nset true\nexit#2 8\n" | 8 "exit#1 0\n" | = Node |
| `setter/exit [file]` | 8 "exit#1 0\nset true\nexit#2 8\n" files {} | 8 "exit#1 0\n" files {} | = Node |
| `deletedInListener/iterate [e]` | 6 "exit#1 0\nit a\n" | 0 "exit#1 0\n" | = Node |
| `deletedInListener/iterate [file]` | 6 "exit#1 0\nit a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `deletedInListener/fromData [e]` | 4 "exit#1 0\nfd a\n" | 0 "exit#1 0\n" | = Node |
| `deletedInListener/fromData [file]` | 4 "exit#1 0\nfd a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `deletedInListener/tick [e]` | 5 "exit#1 0\ntick\n" | 0 "exit#1 0\ntick\n" | = Node |
| `deletedInListener/tick [file]` | 5 "exit#1 0\ntick\n" files {} | 0 "exit#1 0\ntick\n" files {} | = Node |
| `deletedInListener/microtask [e]` | 3 "exit#1 0\nmt\n" | 0 "exit#1 0\nmt\n" | = Node |
| `deletedInListener/microtask [file]` | 3 "exit#1 0\nmt\n" files {} | 0 "exit#1 0\nmt\n" files {} | = Node |
| `deletedInListener/fsDirect [file]` | 0 "exit#1 0\n" files {"f":""} | 0 "exit#1 0\n" files {"f":"x"} | 0 "exit#1 0\n" files {"f":"x"} |
| `deletedInListener/reject [e]` | 1 "exit#1 0\nexit#2 1\n" Error: rj | 0 "exit#1 0\n" | = Node |
| `deletedInListener/reject [file]` | 1 "exit#1 0\nexit#2 1\n" Error: rj files {} | 0 "exit#1 0\n" files {} | = Node |
| `readOnlyInListener/iterate [e]` | 6 "exit#1 0\nit a\n" | 0 "exit#1 0\n" | = Node |
| `readOnlyInListener/iterate [file]` | 6 "exit#1 0\nit a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `readOnlyInListener/fromData [e]` | 4 "exit#1 0\nfd a\n" | 0 "exit#1 0\n" | = Node |
| `readOnlyInListener/fromData [file]` | 4 "exit#1 0\nfd a\n" files {} | 0 "exit#1 0\n" files {} | = Node |
| `readOnlyInListener/tick [e]` | 5 "exit#1 0\ntick\n" | 0 "exit#1 0\ntick\n" | = Node |
| `readOnlyInListener/tick [file]` | 5 "exit#1 0\ntick\n" files {} | 0 "exit#1 0\ntick\n" files {} | = Node |
| `readOnlyInListener/microtask [e]` | 3 "exit#1 0\nmt\n" | 0 "exit#1 0\nmt\n" | = Node |
| `readOnlyInListener/microtask [file]` | 3 "exit#1 0\nmt\n" files {} | 0 "exit#1 0\nmt\n" files {} | = Node |
| `readOnlyInListener/fsDirect [file]` | 0 "exit#1 0\n" files {"f":""} | 0 "exit#1 0\n" files {"f":"x"} | 0 "exit#1 0\n" files {"f":"x"} |
| `readOnlyInListener/reject [e]` | 1 "exit#1 0\n" Error: rj | 0 "exit#1 0\n" | = Node |
| `readOnlyInListener/reject [file]` | 1 "exit#1 0\n" Error: rj files {} | 0 "exit#1 0\n" files {} | = Node |
| `readOnlyInListener/exit [e]` | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' | 8 "exit#1 0\n" | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' |
| `readOnlyInListener/exit [file]` | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<process>' files {} | 8 "exit#1 0\n" files {} | 8 "exit#1 0\n" TypeError: Cannot assign to read only property '_exiting' of object '#<NodeProcess>' files {} |
