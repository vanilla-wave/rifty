# isolate host — the exit differential (2026-11-29)

PR #486 review round 2: a generated matrix — where an action runs (`natural`: an `'exit'` listener at a
natural exit; `explicit`: one at `process.exit(0)`; `fatal`: one at an uncaught throw from a timer;
`beforeExit`; `flagged`: top level after `process._exiting = true`) × what it does (stream `write` / `end` /
`push` / `pipe`, async `iterate`, `Readable.from` `'data'`, `nextTick`, `queueMicrotask`, `setImmediate`, an fs
callback, a rejection, `exitCode`, `exit()`, clearing `_exiting`) — each observed as stdout (with one
`exit#<n> <code>` line per `'exit'` emission), the first error line of stderr and the exit code, in both lanes
(`[e]`: `runCode` vs `node -e`; `[file]`: a sandbox's `exec` vs `node <file>`). Generator
`packages/isolate-host/tests/exit-differential-cells.ts`; carrier `packages/isolate-host/tests/exit-differential.test.ts`
(head vs live Node, declared cells `it.fails`).

Command (repo root; a `main` build at `packages/isolate-host/main-build/dist`, this tree's at `packages/isolate-host/dist`;
one build per process — the pool is a process-wide singleton):
`node --no-node-snapshot docs/backlog/distribution/reference/isolate-host-exit-differential-probe.mjs run <dist> > <out.jsonl>`,
then `… compare main.jsonl head.jsonl`. Node v24.16.0, linux-x64; `main` = `origin/main` `b8008af5d`, head = this
branch after review round 2. Re-measured after merging `main` `d57f31f18` (#472): the same summary and table.

**Summary:** 140 cells; Node's in 78 on `main`, 96 on head; **0 blockers** (main = Node ≠ head); 18 fixed (main ≠ Node = head); 44 where head ≠ Node, every one declared in the carrier — 28 of them `beforeExit` (never emitted, process.md ❌; `main` the same).

Cells where `main` or head is not Node's (`= Node`: that build equals Node; values `exit code` `stdout` `stderr line`), `beforeExit` omitted:

| cell | Node | main | head |
|---|---|---|---|
| `natural/pipe [e]` | 0 "exit#1 0\n" | 0 "exit#1 0\nw Q\n" | 0 "exit#1 0\nw Q\n" |
| `natural/pipe [file]` | 0 "exit#1 0\n" | 0 "exit#1 0\nw Q\n" | 0 "exit#1 0\nw Q\n" |
| `natural/iterate [e]` | 6 "exit#1 0\nit a\n" | 0 "exit#1 0\n" | = Node |
| `natural/iterate [file]` | 6 "exit#1 0\nit a\n" | 0 "exit#1 0\n" | = Node |
| `natural/tick [e]` | 0 "exit#1 0\n" | 0 "exit#1 0\ntick\n" | = Node |
| `natural/tick [file]` | 0 "exit#1 0\n" | 0 "exit#1 0\ntick\n" | = Node |
| `natural/microtask [e]` | 3 "exit#1 0\nmt\n" | 0 "exit#1 0\nmt\n" | = Node |
| `natural/microtask [file]` | 3 "exit#1 0\nmt\n" | 0 "exit#1 0\nmt\n" | = Node |
| `natural/reject [e]` | 1 "exit#1 0\n" Error: rj | 0 "exit#1 0\n" | = Node |
| `natural/reject [file]` | 1 "exit#1 0\n" Error: rj | 0 "exit#1 0\n" | = Node |
| `explicit/write [e]` | 0 "exit#1 0\nW\n" | 0 "exit#1 0\n" | 0 "exit#1 0\n" |
| `explicit/write [file]` | 0 "exit#1 0\nW\n" | 0 "exit#1 0\n" | 0 "exit#1 0\n" |
| `explicit/end [e]` | 0 "exit#1 0\nE\n" | 0 "exit#1 0\n" | 0 "exit#1 0\n" |
| `explicit/end [file]` | 0 "exit#1 0\nE\n" | 0 "exit#1 0\n" | 0 "exit#1 0\n" |
| `fatal/write [file]` | 1 "exit#1 1\nW\n" Error: boom | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\n" Error: boom |
| `fatal/end [file]` | 1 "exit#1 1\nE\n" Error: boom | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\n" Error: boom |
| `fatal/push [file]` | 1 "exit#1 1\nd P\n" Error: boom | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\n" Error: boom |
| `fatal/pipe [e]` | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\nw Q\n" Error: boom | 1 "exit#1 1\nw Q\n" Error: boom |
| `fatal/iterate [e]` | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\nit a\n" Error: boom | 1 "exit#1 1\nit a\n" Error: boom |
| `fatal/fromData [e]` | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\nfd a\n" Error: boom | = Node |
| `fatal/tick [e]` | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\ntick\n" Error: boom | = Node |
| `fatal/microtask [e]` | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\nmt\n" Error: boom | 1 "exit#1 1\nmt\n" Error: boom |
| `fatal/exitCode [e]` | 9 "exit#1 1\n" Error: boom | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\n" Error: boom |
| `fatal/clearFlag [e]` | 2 "exit#1 1\n" Error: boom | 1 "exit#1 1\n" Error: boom | 1 "exit#1 1\n" Error: boom |
| `flagged/pipe [e]` | 0 "exit#1 0\n" | 0 "w Q\nexit#1 0\n" | 0 "w Q\nexit#1 0\n" |
| `flagged/pipe [file]` | 0 "exit#1 0\n" | 0 "w Q\nexit#1 0\n" | 0 "w Q\nexit#1 0\n" |
| `flagged/fromData [e]` | 0 "exit#1 0\n" | 4 "fd a\nexit#1 4\n" | = Node |
| `flagged/fromData [file]` | 0 "exit#1 0\n" | 4 "fd a\nexit#1 4\n" | = Node |
| `flagged/tick [e]` | 0 "exit#1 0\n" | 5 "tick\nexit#1 5\n" | = Node |
| `flagged/tick [file]` | 0 "exit#1 0\n" | 5 "tick\nexit#1 5\n" | = Node |
| `flagged/reject [e]` | 1 "" Error: rj | 1 "exit#1 1\n" Error: rj | = Node |
| `flagged/reject [file]` | 1 "" Error: rj | 1 "exit#1 1\n" Error: rj | = Node |
| `flagged/exit [e]` | 8 "" | 8 "exit#1 8\n" | = Node |
| `flagged/exit [file]` | 8 "" | 8 "exit#1 8\n" | = Node |
