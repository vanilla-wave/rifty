---
area: net
status: draft
title: net.Socket is not a stream.Duplex, and constructing one prints a deprecated-alias warning Node does not
created: 2026-11-30
why: code that checks `instanceof stream.Duplex`, pipes a `net.Socket` through Node's stream functions, or reads a program's stderr gets rifty's EventEmitter and an extra line
sources: [docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md]
code: [packages/net/src/net.ts]
---

## Context

Found by unit 8b's consumer rows (`g-class-chain.cjs` rows «net.Socket», `g-net-server.cjs` row
«new net.Socket()»), against live Node v24.16.0 — Node's side 300 of 300 sequential and 300
of 300 at 16 in parallel per stdin kind, rifty's one outcome in 50 of 50 runs per host (8b branch, 2026-11-30):

- Node: `net.Socket.prototype instanceof stream.Duplex` true, `new net.Socket()` true, `isReadable`/
  `isWritable` true; stderr empty.
- rifty (Workbench, SDK): `HttpFramedSocket` is an `EventEmitter`: `instanceof stream.Duplex` false,
  `isReadable`/`isWritable` null; construction prints `[rifty/net] net.Socket is a deprecated alias …`
  on stderr.

Compat: no `node:net` row. Dedup: `net-framed-socket-sync-data-write-dropped` (a connection's reply,
chunk type, `destroy(err)`), `net/http-objects-stream-lifecycle` (http sockets).

PR-1 browser stream-object matrix (2026-12-11, `tests/integration/browser-stream-objects.test.ts`,
in-process vs live Node v24.16.0): `HttpFramedSocket.write(chunk)` (`packages/net/src/net.ts:49`)
ignores its callback argument, so `Duplex.from({ readable, writable: sock }).write('D', cb)` hangs
(`does not settle`) on `main` today (Node: `cb null`). Under Node's generated stream core (`8a`)
over unchanged `HttpFramedSocket`/`net.Socket`, `pairWritable` is lost (no `writable: true`),
`pairRead` gives `false success` (`ended "" [error ABORT_ERR]` where Node does not settle), and
`finishedOnFinish` (plus `pipelineInto` on unconnected `new net.Socket()`) remain `false success`.

## Next

Owner net; trigger: a guest that tests or pipes a `net.Socket` as a stream. RED first: the 8b rows.
