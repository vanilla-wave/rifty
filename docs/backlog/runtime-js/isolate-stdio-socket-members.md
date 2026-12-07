---
area: runtime-js
status: draft
title: In the isolate guest, process.stdout and process.stderr are net.Sockets without Node's Socket.prototype members (_handle, setNoDelay, bytesWritten, ref/unref, address, …)
created: 2026-12-07
why: Node's piped stdout is a `net.Socket` over a `Pipe` handle; the guest's is a core Duplex whose class is the guest's `net.Socket`, a ceiling with no members of its own, so a program that reads `process.stdout._handle` or calls `process.stdout.unref()` gets `undefined` or a TypeError where Node answers
sources: [docs/backlog/runtime-js/process-stdio-writable-end-surface.md]
code: [packages/isolate-guest/src/guest/stdio-streams.ts, packages/isolate-guest/src/guest/egress-net.ts]
---

## Context

`process.stdout`/`stderr` in the isolate guest are core streams of Node v24.16.0's pipe shape (`stdio-streams.ts`, 2026-12-07):
`instanceof net.Socket`, `constructor.name` `Socket`, chain `Socket → Duplex → Readable → Stream → EventEmitter`, Node's own
fields (`_type`, `fd`, `_isStdio`, `destroySoon`, `dummyDestroy`) and the core's members. The guest's `net.Socket` is the loud
class of `egress-net.ts`: its prototype has none of Node's `Socket.prototype` members (live Node: `_unrefTimer`, `setTimeout`,
`setNoDelay`, `setKeepAlive`, `address`, `pending`, `readyState`, `bufferSize`, `bytesRead`, `bytesWritten`, `remoteAddress`…,
`ref`, `unref`, `_handle`, `_writeGeneric`, `_getpeername`, `resetAndDestroy`…). On stdout: `undefined` (a call: TypeError);
`_write`/`_writev`/`_final` are own members (Node's are on the prototype), and Node's constructor fields (`connecting`,
`_hadError`, `_host`, `server`, …) and its `'end'` listener (`onReadableStreamEnd`) are absent.

What real programs read: `process.stdout._handle?.setBlocking?.(true)` (CLIs flushing before exit; harmless here, writes
complete in the call), `process.stdout.unref()` / `ref()`, `bytesWritten`. None of `stream-lifecycle`'s cells reads them.

Fault: `provenance-lie` (a member of Node's class reads `undefined`). Owner: runtime-js with the isolate guest's `net`.
Trigger: a claimed program that reads one of them on stdout/stderr. Kill: the guest's `net.Socket` with Node's prototype
members over a stdio pipe handle (Node's `lib/net.js` over a guest `Pipe` binding on the host bridge), or each member a
named gap at its read.
