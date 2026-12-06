---
area: runtime-js
status: draft
title: In the isolate guest, process.stdout and process.stderr are not Node's core streams, so Node's stream functions over them differ from Node in 254 of each one's 360 lifecycle cells
created: 2026-12-06
why: Node's stdout/stderr are core streams (a pipe's is a `net.Socket`); the guest's are rifty emitters carrying Node-named members (`stream-members.ts`), and a program that hands them to Node's core (`compose`, `Duplex.from`, `finished`, `pipeline`, `end`) can reach a cell that is not Node's; six stdout/stderr cells hang where Node settles (four more over stdin)
epic: node-streams-as-in-node
sources: [docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md, docs/backlog/runtime-js/reference/process-stdio-core-stream-isolate/stdio-as-core.patch, packages/isolate-host/tests/stream-lifecycle.json]
code: [packages/isolate-guest/src/guest/stream-members.ts, packages/runtime-js/src/builtins/process-stdio-writer.ts, packages/isolate-guest/src/guest/entry.ts]
---

## Context

PR #516 (unit 8c-i) gave the guest Node's stream core; stdout/stderr/stdin stayed rifty's objects with Node's
`writable`/`readable` as a named exception (8b README §Decisions; since 2026-12-06 a state holder reached
through `this`). `isolate-host/tests/stream-lifecycle.test.ts`, each object × state × operation against live
Node v24.16.0: stdout 106 of 360 cells equal, stderr 106 of 360. Ten cells hang where Node settles: the guest
cleared `writable`/`readable` itself, then read or finished a `compose`/`Duplex.from` over it (pins with
`owner` in `stream-lifecycle.json`, 3 stdout + 3 stderr + 4 stdin). The manager's brief of PR #516's outside review (2026-12-06) names it the third appearance of one class
(an object that is a stream in Node and not the core's).

Measured 2026-12-06 on PR #516's tree, an untuned prototype of 46 changed lines (`reference/process-stdio-core-stream-isolate/stdio-as-core.patch`:
stdout/stderr a core `Duplex({ readable: false, emitClose: false })` writing through the old writer, `_type`,
`fd`, `_isStdio`, `destroySoon`, Node's `dummyDestroy`). Each stdout/stderr cell's line, Node's, at `0923e6c4f`
and the prototype's: `reference/process-stdio-core-stream-isolate/cells.json`.

- guest bundle +0.7 KB; `limits.test.ts` floors (`runCode` 10 MiB, `exec` 13) pass;
- lifecycle cells equal to Node 106 → 275 of 360, for stdout and for stderr;
- forbidden cells (hang / false success) 3 → 27 each: 26 in the `ended` state (23 hangs, 3 false successes; e.g.
  `finished` never settles after `end()`), 1 in `cleared`; the prototype's undestroy is not tuned;
- 28 pinned `stream-object-ops.json` rows and 6 consumer rows (`g-http`, `g-http-abort`, `g-http-upgrade`,
  `g-net-server`, `g-process-stdio`, `g-process-stderr-pipeline`) change: to re-record against Node;
- 3 output-cap rows of `limits.test.ts` go red (1e6 writes each); not diagnosed: the prototype's write callback is
  async, Node's file stdout (`SyncWriteStream`) calls back synchronously.

stdin is not in it: its 25 `lost` cells and 7 hangs stay (3 of the hangs, `finished` while reading, whatever is decided
here). A stdin that is the core's `Readable` is the same
question with no input source in `exec` (`runtime-js/process-stdin-no-input-never-ends`).

This item owns (the manager, 2026-12-06), and its done kills: the members exception (8b README §Decisions,
`stream-members.ts`) and the six stdout/stderr hang pins above, plus stdin's four and its member if stdin
joins it (Question).

## Question

Which of Node's shapes (a pipe's `Socket`, a file's `SyncWriteStream`) per host stdout kind, and does stdin
join it here or wait for `exec` input? Order against `runtime-js/next-tick-order-as-node`: the manager's.
