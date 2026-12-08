---
area: runtime-js
status: draft
title: Kernel `worker_threads` `postMessage` of a port moved away earlier reads Node's "not listed" text, not "unsupported type"
created: 2026-12-07
why: Node refuses a port transferred away earlier and posted in the message with `Cannot clone object of unsupported type.`; rifty's kernel path maps Chromium's one text for both cases to Node's `Object that needs transfer was found in message but not listed in transferList`
sources: [docs/public/compat/process.md, https://github.com/rifty-labs/rifty/issues/649]
code: [packages/runtime-js/src/builtins/worker_threads-clone-error.ts, packages/runtime-js/src/internal/message-port-ref.ts]
---

## Context

The rest of the kernel `transferList` (both directions, the constructor's
option, Node's list errors in Node's order) is Node's since 2026-12-08: rows
`worker-post-transfer-buffer`, `worker-post-transfer-port`,
`worker-transfer-list-forms`, `worker-data-transfer-list` vs live Node. The
constructor's `MessagePort` is a declared ceiling, held by
`worker-threads-prompt-start-atomics-wait` and
`worker-threads-receive-message-on-port` (compat process.md).

Residue, Node v24.16.0 (20 of 20, 2026-12-07): `w.postMessage({ port }, [])`
where `port` was transferred away earlier → `DataCloneError`
`Cannot clone object of unsupported type.`. rifty:
`Object that needs transfer was found in message but not listed in transferList`
— Chromium words a moved port and an unlisted live one alike (`A MessagePort
could not be cloned because it was not transferred.`), and
`nodeCloneError` maps that text to Node's "not listed". Not pinned by a row.

## Next

Owner runtime-js; trigger: a program that posts a moved port. Telling the two
apart needs the value's ports (`isDetachedMessagePort` per port in the
message) before the native call — a value walk the clone already does; row
first, vs live Node.
