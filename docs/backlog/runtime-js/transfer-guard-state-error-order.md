---
area: runtime-js
status: draft
title: A pooled view enqueued into a closed byte stream throws "not detachable" where Node throws its state error
created: 2026-12-09
why: rifty's transfer guard checks the untransferable mark before the native byte-stream call runs its state checks, so a closed or errored byte stream given a pooled Buffer throws a different TypeError (no `code`) than Node's `ERR_INVALID_STATE`.
sources: [branch t3/buffer-pool-as-node (Buffer pool as Node, 2026-12-09)]
code: [packages/io/src/untransferable.ts]
---

## Context

Node v24.16.0, 2026-12-09:

```js
let c; new ReadableStream({ type: 'bytes', start(x) { c = x; } }); c.close();
c.enqueue(Buffer.from('ab'));
// Node:  TypeError ERR_INVALID_STATE 'Invalid state: ReadableStream is already closed'
// rifty (Node host, packages/io installTransferGuard over Node's ReadableStream):
//        TypeError (no code) 'ArrayBuffer is not detachable and could not be cloned.'
```

Errored stream: Node answers the same `ERR_INVALID_STATE` for a pooled and a plain view. BYOB
`read(pooled view)` (fresh review of this draft, Node v24.16.0): on a released reader Node rejects
`TypeError ERR_INVALID_STATE 'Invalid state: The reader is not attached to a stream'`, on an errored
stream with the stored error; the guard rejects with its own error first in both. On an open stream
Node and the guard both throw 'ArrayBuffer is not detachable and could not be cloned.' (no `code`).

Reachable path: the browser runtime — `installCloneAdmission` (`packages/runtime-js/src/internal/clone-admission.ts`)
installs the guard over Chromium's native streams in each process realm. The repro above is the
guard over Node's `ReadableStream` (tsx, `installTransferGuard()` from `packages/io/src`), not a
shipped host; Chromium not measured. Isolate host: no `ReadableStream`
(`NotImplementedError('isolate-host.ReadableStream')`), not reachable.

## Question

Can the guard let the native call's own state checks answer first (Node runs them before the
detach check) without re-implementing the stream state machine, or is the order a declared ceiling?
Rows first: each state (open, closed, errored, released reader) × call (`enqueue`,
`respondWithNewView`, BYOB `read`), Node and Chromium.
