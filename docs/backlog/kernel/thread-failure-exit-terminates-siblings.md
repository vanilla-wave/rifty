---
area: kernel
status: draft
title: A worker_threads record's `failure` exit SIGTERMs its parent's other threads and children
created: 2026-12-07
why: a thread shares its parent's pid, so the failure path's `terminateDescendants(pid)` walks the parent's tree; Node never touches siblings when a thread dies
sources: [issue 565, probe run 47741276485, packages/kernel/src/process-manager.ts]
code: [packages/kernel/src/process-manager.ts]
---

## Context

A kernel `worker_threads` record is unpublished and carries its parent's pid
(`treeParentPid` = that pid too). `_finishTerminal` (`process-manager.ts`, outcome
`exit` + cause `failure`) calls `manager.terminateDescendants(pid, 'SIGTERM')`, which walks
records whose `treeParentPid === pid`: every other thread and child of the parent.
`killRecordTree` guards the same walk with `record.published`; this path does not.

Observed in #565 before `'error'` delivery: thread 1's wasm trap reached the browser
`'error'` (`_workerError` → `failure`) and SIGTERMed thread 2 mid-boot (probe 2 snapshot).
Since PR `t3/worker-thread-error-event` a guest fatal leaves through `ipc:error` +
`requestExit` (no `failure`); row `worker-error-sibling-survives` matches Node.

Still reachable, no guest path found: `_failStdioProtocol` (stdio protocol fault),
`_workerError` when the thread's control port is already closed (`fatalToParent` returns
null), `record.fail`; also, by reading, not run: a thread whose bootstrap fails before its
realm trap is installed (module load, init) and a crashed or out-of-memory browser Worker (Node:
`ERR_WORKER_INIT_FAILED` / `ERR_WORKER_OUT_OF_MEMORY` as `'error'`) — each ends with `'exit'` 1
and no `'error'`. Attempted: the node-file rows above; none reaches these.

Guest path, by reading (#622 review r4, unrun): a thread's `process.on('exit', () => { throw … })`
on its natural exit — `beginNatural()`'s emit throws a plain Error out of the bootstrap into
worker-entry's catch (stderr, status 1), never `fatalToParent`; Node: `'error'`, then `'exit'` 0.
Likewise an `'exit'` listener's rejection (the terminal is set already). Also by reading: a guest
getter calling `process.exit(n)` while the serializer reads it — rifty's catch keeps serializing and
posts an `'error'` after the exit request (Node: exit n, no `'error'`).

Open question (#622 review): a thread whose control port is closed can neither post its
`'error'` nor request its exit (`#requestSelfExit` throws), so it never ends. No guest path sets
`#controlClosed` since #622 (a message's clone throw keeps the port); should a closed control
still end the thread (`self.close()`, the parent's `'exit'`), so a future path cannot hang it?

Compat: none — no guest-observable row today.
