---
area: runtime-js
status: draft
title: Kernel `worker_threads` `postMessage` and `new Worker` drop their `transferList`
created: 2026-12-07
why: Node transfers what the list names (a sender's ArrayBuffer is detached, a port moves to the thread) and refuses a bad list with its own errors; rifty's kernel path ignores the list, so a buffer is copied, a port throws NotImplementedError, and a list Node refuses is accepted
sources: [docs/public/compat/process.md, https://github.com/rifty-labs/rifty/issues/649, tests/browser-unit/fixtures/worker-data-programs.ts]
code: [packages/runtime-js/src/builtins/worker_threads.ts, packages/runtime-js/src/builtins/worker_threads-clone-error.ts, packages/kernel/src/process-manager.ts]
---

## Context

`Worker#postMessage(value, transferList)` and the kernel `parentPort.postMessage` pass only the
value to the kernel handle (`send(message)`). Pinned (node-file, COI):
`worker-post-transfer-buffer` (sender keeps `byteLength` 4, Node 0) and
`worker-post-transfer-port` (`NotImplementedError('worker_threads.Worker.postMessage.transferList.MessagePort')`;
Node moves the port). Compat process.md "`worker_threads` `postMessage` `transferList`" ⚠️.

Node v24.16.0, parent → thread, `w.postMessage(value, list)` (each line 20 of 20 runs; the
thread → parent direction gave the same texts for the forms tried there). Every refusal is
`DOMException` `DataCloneError` code 25 unless named; nothing is detached on a refusal:

| list | Node |
|---|---|
| `[buf, buf]` | `Transfer list contains duplicate ArrayBuffer` |
| `[port, port]` | `Transfer list contains duplicate MessagePort` |
| a detached buffer, a `markAsUntransferable` buffer | `Cannot transfer object of unsupported type.` |
| a port transferred or closed earlier | `MessagePort in transfer list is already detached` |
| `[{}]`, `[1]`, `[u8]` (a view), `[sab]`, `[, buf]` (a hole) | `Found invalid value in transferList.` |
| `5`, `'ab'` | `TypeError` `ERR_INVALID_ARG_TYPE` `Optional transferList argument must be an iterable` |
| `{ transfer: 5 }` | `TypeError` `ERR_INVALID_ARG_TYPE` `Optional options.transfer argument must be an iterable` |
| `null`, `{}`, `{ transfer: undefined }`, a function | accepted, nothing transferred |
| a `Set`, a generator, `{ transfer: [buf] }` | accepted, transferred |
| a port in the message, not in the list | `Object that needs transfer was found in message but not listed in transferList` (rifty: as Node) |
| a port transferred away earlier, in the message | `Cannot clone object of unsupported type.` (rifty: `Object that needs transfer…`, Chromium words both alike) |
| `{ f() {} }` with a valid list | `f() {} could not be cloned.`; the listed buffer stays whole |
| `[buf, buf]` with `{ f() {} }` | the list's error first |

Probe: a parent posting each form to `new Worker(src, { eval: true })` in a `try`, printing
`e.constructor.name, e.name, e.code, JSON.stringify(e.message)` and the buffers' `byteLength`
after the call; `node probe.cjs`, Node v24.16.0, 2026-12-07 (author thread of #649's follow-up).

The constructor's `transferList` option (`new Worker(file, { workerData, transferList })`) is the
same gap: a listed buffer or port throws
`NotImplementedError('worker_threads.Worker.transferList.ArrayBuffer' | '…MessagePort')` at
`new Worker` (pinned row `worker-data-transfer-list`; Node 10/10: a buffer in the list, in
`workerData` or not, is detached in the parent (one in `workerData` reaches the thread whole); a listed port in
`workerData` moves and works in the thread). Other entries are ignored; Node, 3 of 3 runs:
`[{}]`, `[1]`, `[sab]`, `[u8]`, `'ab'` → `DataCloneError` `Found invalid value in transferList.`;
`5`, `null`, `new Set()` → constructed.

Chromium 148 refuses the same lists with other words (`Port at index 0 is already neutered.`,
`ArrayBuffer at index 1 is a duplicate of an earlier ArrayBuffer.`), so Node's texts take rifty's
own check of the list, in Node's order, before the native `postMessage(frame, transfer)`.

## Next

Owner runtime-js; trigger: the next kernel Worker messaging unit (PR 2 of #649's follow-up). The
pinned rows above turn `"node"`; a port in the list moves to the thread (ADR-0447's transfer wrap
already covers the native call) or stays a named throw with its reason.

Dedup: `worker-threads-ignored-options` holds the constructor's other options (and its
same-realm `transferList`); `message-port-post-message-node-shape` is `MessagePort#postMessage`; no other
`transferList` match in `docs/backlog`, `traps.md` or ADR §Declined concepts (2026-12-07).
