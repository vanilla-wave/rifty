---
area: runtime-js
status: draft
title: child.stdin.destroy() never ends the child's stdin, so a child reading to EOF hangs
created: 2026-11-29
why: Node closes the pipe on destroy and the child sees 'end'; rifty's same-realm stdin Writable has no destroy path to the child, which waits for an EOF that never comes
sources: [docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md]
code: [packages/runtime-js/src/builtins/child_process-exec.ts]
---

## Context

Found by unit 8b's consumer rows (program `packages/isolate-host/tests/fixtures/streams-scenario/g-child-stdio.cjs`,
row «child.stdin.destroy() before a write»): the child is
`process.stdin.on('data', …); process.stdin.on('end', () => { process.exitCode = 3; })`; the parent calls
`child.stdin.destroy()` before any write.

- Node v24.16.0: `stdin` `destroyed=true, close`; the child sees EOF, `exit 3`, `close 3`.
- rifty in-process (same-realm route, `SameRealmStdinPipe`, `child_process-exec.ts:62`), main
  `d57f31f18`: `destroyed=true, close`; the child never ends (row `TIMEOUT`, killed by its cleanup:
  `exit null SIGTERM`).

- rifty on Workbench (kernel-Worker child, `kernel/worker-stdin-writer.ts`): the same — the child
  never ends (`TIMEOUT`, then `exit null SIGTERM`). SDK (no-COI stdin, `no-coi-child-process.ts:50`): the same — `TIMEOUT`,
  then `exit null SIGTERM`, `close null SIGTERM`.

Each stdin `Writable` signals the child only from `final` (`end()`); `destroy()` skips `final`, so the
EOF (`#ended`/`'end'`, `stdin:eof`) is never sent.

Dedup: no item names stdin destroy/EOF (`child-*`, `same-realm-*`, kernel items).

## Next

Owner runtime-js (child stdio). RED first: the 8b row.
