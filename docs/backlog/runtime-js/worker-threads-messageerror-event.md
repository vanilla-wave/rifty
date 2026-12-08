---
area: runtime-js
status: draft
title: Kernel `worker_threads.Worker` never emits `'messageerror'`
created: 2026-12-07
why: Node's Worker emits `'messageerror'` when a message fails to deserialize; rifty's kernel path has no such event, and a control frame the parent cannot deserialize fails the child as a protocol error instead
sources: [https://github.com/rifty-labs/rifty/issues/649]
code: [packages/runtime-js/src/builtins/worker_threads.ts, packages/kernel/src/process-manager.ts]
---

## Context

Seen in #649's sweep (`t3/worker-error-before-exit`, 2026-12-07), by reading:
`worker_threads.ts` subscribes to `'message'` and `'ipc:error'` on the kernel handle, never to
`'messageerror'`. The kernel emits the Worker's global `messageerror` as handle `'messageerror'`
(`process-manager.ts`, `spawnResult.onMessageError`). A control-port frame it cannot deserialize
(`ports.ipc.onmessageerror`) goes to `_failStdioProtocol` (exit 1, a diagnostic on stderr).
This is not #649's shape: there is no deferred emit guarded by `exited`.

## Question

What makes Node v24.16.0's `Worker` emit `'messageerror'`, a thread-to-parent message that
serializes but fails to deserialize? No trigger was reproduced in the sweep. A Node run that
produces it is the first artifact. Until then, whether rifty can meet one, and what it does
then, is open. Owner: runtime-js. Trigger: a guest or parity row that reaches it, or the next
kernel Worker messaging unit.

Dedup: no `messageerror` match in `docs/backlog`, `traps.md` or ADR §Declined concepts
(2026-12-07). The send side (a `DataCloneError` at the caller) is as Node since 2026-12-07
(compat process.md "`worker_threads` `postMessage` of an uncloneable value").
