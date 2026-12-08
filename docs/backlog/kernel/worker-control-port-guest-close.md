---
area: kernel
status: draft
title: A guest that closes or transfers a Worker child's raw control port leaves its parent waiting for the control seal
created: 2026-12-07
why: #649's control seal is recorded once posted; a port closed past the runtime's close wrap drops it, and the parent's terminal waits for a seal that cannot arrive until a SIGKILL
sources: [https://github.com/rifty-labs/rifty/pull/657, docs/adr/kernel/0340-sequenced-worker-stdio-reconstructs-cross-port-write-order.md]
code: [packages/kernel/src/worker-stdio-drain.ts, packages/kernel/src/worker-entry.ts]
---

## Context

#657's review (known limit, 2026-12-07), by reading. `sealWorkerControl` skips a control port the
runtime closed itself (`watchWorkerControlClose` wraps the port's own `close`), and otherwise posts
the seal and records it. A port closed past that wrap (`MessagePort.prototype.close.call(ipc)`) or
moved away in a transfer list drops the posted seal, yet the record says it was posted. The
parent's cut reads the record and drains to the seal: no `'exit'`, no `'close'`. Chromium's
`MessagePort` has no close event to observe this (row 1 of `kernel-process-terminal-drain.spec.ts`:
`hasOnClose: false`).

What ends the wait: a SIGKILL (`Worker#terminate()`, `kill('SIGKILL')`) abandons the terminal
drain. A SIGTERM does not: its cut reads the same record.

Reach: guest code must hold the raw control port, which the runtime keeps private
(`process.ts` `#ipcPort`, the bootstrap spec). No path from guest code to it is known; none was
searched beyond reading those two owners. ADR-0332 model: guest code that tampers with kernel
internals.

## Question

Is there a guest-reachable reference to the raw control port? If one exists, the seal needs a
record that a dropped post cannot fake (or the cut a bound that is not a timer). Owner: kernel.
Trigger: such a path found, or the next change to the control seal.

Dedup: no match for the control seal, `watchWorkerControlClose` or a raw control-port close in
`docs/backlog`, `traps.md` or ADR §Declined concepts (2026-12-07).
