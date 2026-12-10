---
area: net
status: draft
title: ClientRequest.write counts only body bytes toward the 64 KiB mark, and calls back before the transport takes them
created: 2026-12-09
why: Node's `write()` turns `false` once the queued wire bytes — the request head and chunked framing included — reach 64 KiB, and calls a write back after the socket wrote it (after `'drain'`); rifty counts the body alone and calls back when the chunk is queued, so a write near the mark with a large head returns `true`, and a big write whose callback ends the request never emits `'drain'`
sources: [tools/node-parity-runner/cases/http/client-write-backpressure.case.ts, docs/public/compat/http.md]
code: [packages/net/src/http/client-request.ts]
---

## Context

PR #726 fix-commit review (Node v24.16.0, 3 runs each, probes `runInNode`/`runInRifty`):

| row | Node | rifty |
|---|---|---|
| 1024-char `X-Pad` header, then `write(65000 bytes)` before the socket | `false` | `true` |
| after `'socket'`: `write(70000 bytes, cb)`, `end()` in `cb` | `write:false, drain, writecb, finish` | `write:false, writecb, finish` |

Node: `_send` prepends the head, chunked writes add `<hex>\r\n…\r\n` (`_http_outgoing.js`), `_writeRaw`
counts them in `outputSize` before the socket, the socket's `writableLength` after; the callback rides
the socket write (`afterWrite`: `'drain'` then callbacks). rifty's body is a `ReadableStream` of body
bytes the host fetch (or the port registry) serialises; the callback is not tied to the transport's read.

## Question

Can the request count Node's wire bytes (it would need Node's head serialisation and framing, which
fetch does instead) and hold each callback until the transport reads its chunk — or is the body-only
count a declared ceiling? Which library observes either (form-data, got's upload progress)?
