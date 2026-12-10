---
area: runtime-js
status: draft
title: "A `node` child of `sh` reads a private copy of sh's stdin: bytes it leaves are lost to the next command"
created: 2026-12-09
why: "`sh -c 'node noop.js; cat'` with stdin `abc` prints `abc` in Node (dash's children share fd 0) and nothing in rifty; a script whose later command reads stdin silently loses input"
sources: [docs/public/compat/process.md, tools/node-parity-runner/cases/child_process/sh-shared-stdin-matrix.case.ts]
code: [packages/runtime-js/src/builtins/child_process.ts, packages/kernel/src/worker-stdin.ts, packages/shell/src/child-commands.ts, packages/runtime-js/src/ipc/no-coi-child-process.ts]
---

## Context

Found in PR #729 review r7 (C1). Parity `child_process/sh-shared-stdin-matrix`, Node v24.16.0: first command
{`node noop.js`, `node -e 0`, `true`} × reader {`cat`, `node echo.js`} × parent write, ordered by what the parent
observes (never timed — a 200 ms write raced rifty's first child under load, CI run 48432934328): `at-once` (in the
spawn's turn), `after-first` (on the line sh prints after the first command exited), `after-reader` (reader
`node echo.js` only, on the line it prints before listening). Node: `[0,"abc"]` in all 15 cells, 40/40 runs. rifty:
`[0,""]` in the 8 cells where `node` runs first and the write lands before the reader runs (`at-once`,
`after-first`), 40/40; `true` first and `after-reader` match Node. So the lost window: bytes reaching sh's stdin from
a `node` child's start until the next command reads. The case pins those 8 cells both ways (`declared` line).

Cause: `spawnUnder` (child_process.ts) spawns sh's `node` child with `stdio: 'pipe'` and pumps sh's
`StdinReader` into `child.stdin` eagerly. The kernel's `WorkerInput` (worker-stdin.ts; `stdinMode: 'pull'`, spawn-worker.ts) holds the
bytes until the child reads; a child that never reads takes them with it at close (`close()` drops
`#chunks`), and a chunk the pump read after the child's close is dropped too. Linux: sh's children inherit
fd 0 itself; unread bytes stay in the pipe.

Same class as `child-process-stdio-stream-slot` (rifty copies where Node shares an fd), different surface.

## Question

How do sh's commands share one stdin, so bytes a child leaves stay for the next? A coordination mechanism:
§Class-kill inventory first. One fork read off the code (not spiked): the kernel `WorkerInput` fills on the
child's read and hands unread bytes back at close, a pushback reader per sh process shared by every command.
Open: the no-COI child route (`no-coi-child-process.ts`) posts each write over a port with no demand
signal — the same pull over its port, or a declared gap there?
