---
area: runtime-js
status: draft
title: A worker_threads thread's fd 1/2 writes go through its stdio streams; Node writes the host fd past a Worker's capture
created: 2026-12-07
why: in a thread, `fs.writeSync(2, …)` and node:wasi guest fd 2 land in `worker.stderr` of a `new Worker(file, { stderr: true })`; in Node they reach the process's fd 2 and the captured stream stays empty
sources: [docs/public/compat/wasi.md]
code: [packages/runtime-js/src/builtins/fs-stdio.ts, packages/runtime-js/src/builtins/wasi.ts]
---

## Context

Found 2026-12-07 while routing `node:wasi` stdio (ADR-0589). Probe: `worker-env` parity shape
(physical thread realm), Node v24.16.0. Thread: `new WASI({version:'preview1'})` guest
`fd_write(2, "w2\n")`, then `require('node:fs').writeSync(2, 'fs2\n')`; parent:
`new Worker(thread, { stderr: true })`, collects `worker.stderr` until 'exit'.
- Node: captured `""`; process stderr `w2\nfs2\n`.
- rifty: captured `"w2\nfs2\n"` (`fs-stdio.ts` `writeStdio` writes the realm's
  `process.stderr` source, which in a thread is the Worker's stdio pipe).

Default Workers (no capture) end on the process's stderr in both, so incident #565's
shape is unaffected (`cases/wasi/thread-stderr-default.case.ts`). Also: in Node such a
write is synchronous on the host fd, so its order against the parent's own writes or a
`parentPort` message differs from rifty's piped delivery (not probed beyond this row).
Fault: observable-order / stdio routing at the thread → process boundary.
Dedup: git grep docs/backlog, traps.md, ADR §Declined for writeSync(2/fd-direct/
stderr: true/bypass: no match; `worker-threads-stdio-streams-empty-exec-argv-evidence.md`
covers the streams' own capture, not fd writes.

## Question

Give a thread realm the process's fds for fd-level writes (`fs.writeSync(1/2)`, `node:wasi`),
separate from its `process.stdout/stderr` streams? Trigger: a claimed package that captures
Worker stdio while a thread writes fd 1/2 directly (vitest threads pool + a WASI/`fs.writeSync`
writer).
