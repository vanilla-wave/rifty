---
area: net
status: draft
title: rifty's http objects miss Node's stream lifecycle — ServerResponse has no 'close' on a client abort, ClientRequest.destroy() emits no 'close'
created: 2026-11-29
why: ServerResponse, ClientRequest, the request sockets and the upgrade sockets are hand-written EventEmitters; code that waits for 'close' (on-finished, Express, proxies) or destroys a request never hears back, and Node's stream functions on them hang or throw
sources: [docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md, docs/backlog/epics/node-streams-as-in-node/map.md]
code: [packages/net/src/http/response.ts, packages/net/src/http/server.ts, packages/net/src/http/request.ts, packages/net/src/http/upgrade-socket.ts]
---

## Context

Found by unit 8b's consumer rows (programs `packages/isolate-host/tests/fixtures/streams-scenario/g-http.cjs`,
`g-http-abort.cjs`, `g-http-upgrade.cjs`; a server and an `agent: false` client in one program). Node
v24.16.0 against rifty, main `d57f31f18`, in-process (parity runner, seeded process):

| row | Node | rifty |
|---|---|---|
| client `res.destroy()` mid-body: server `res` | `close writableFinished=false` | no `'close'` (row `TIMEOUT`) |
| `ClientRequest.destroy(err)` before `end()` | `destroyed=true`, `error`, `close` | `destroyed=true`, `error`, no `'close'` (`destroyed` since `t3/http-client-response-shape`) |
| `pipeline(src, ClientRequest)`, then the response | `finish`, `close` | `finish`, no `'close'` |
| `Readable.pipe(res)` | `finish`, `close` | `finish`, no `'close'` |
| a GET `req` nobody reads, after `res.end()` | `end`, `close` (Node dumps it) | no `'end'`/`'close'`; `finished(req)` never calls back |
| `req.socket` (`PortRegistrySocket`), client `req.socket`/`res.socket` (`ClientSocket`, an `EventEmitter`) | `finish`/`close`, `finished` → `ERR_STREAM_PREMATURE_CLOSE` | no events; `finished` never calls back |
| `addAbortSignal` + abort on `res` | `destroyed=true`, `close`, client `ECONNRESET` | uncaught `TypeError: stream.destroy is not a function`; client `200` |
| `addAbortSignal` + abort on `req.socket` | `destroyed=true`, `ABORT_ERR`, `close` | uncaught `NotImplementedError` `http.IncomingMessage.socket.destroy` |
| `addAbortSignal` + abort on `ClientRequest` | `ABORT_ERR`, `close`; server `req close` | `ABORT_ERR`, no `'close'`; server sees nothing |
| upgrade: handshake + one frame through `Readable.pipe(socket)` | client gets the bytes, `'end'` | client gets no bytes, no `'end'` |
| upgrade: client `socket.destroy(err)` after the handshake | client `error`, `close`; server `'end'` | client the same; server gets no `'end'` |
| class chain | `instanceof Stream`, `isWritable` true | `EventEmitter`: `instanceof Stream` false, `isWritable` null |

Other hosts: the rows' pins in unit 8b (isolate: `http` is loud, ADR-0557).

Scope: map `node-streams-as-in-node` §Out of scope names these objects as the next goal's candidates
(the user's «ок», 2026-11-25); this item is the owner of their 8b pins until then. Dedup:
`net/http-module-export-list` (missing exports), `net/net-framed-socket-*` (the `net` socket),
`net/preview-websocket-bridge` (preview WS proofs) — none covers these lifecycle rows.

## Next

Owner net; trigger: the next goal (Node's http objects as streams) or a consumer hitting a missing
`'close'`. RED first: the 8b rows.
