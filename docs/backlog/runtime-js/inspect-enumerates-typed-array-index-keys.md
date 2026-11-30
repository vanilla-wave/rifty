---
area: runtime-js
status: draft
title: "util.inspect enumerates a typed array's index keys: time and memory grow with its size, console.log of an object holding a 16 MiB buffer ends an isolate run"
created: 2026-11-30
why: rifty's inspect calls Object.keys on a Buffer, an Uint8Array, every typed array, so printing an object with a response body costs 0.1 s per MiB and 8 MiB ends an isolate run with termination memory; Node reads no index keys
sources: ["PR #482 review round 5", docs/adr/runtime-js/0580-node-events-is-node-v24-16-0-s-lib-events-js-generated-with-keepnames-on-every-host.md]
code: [packages/runtime-js/src/repl/inspect.ts]
---

## Context

`formatBuffer` and `formatObject` read `Object.keys(value)`: one string per index. Isolate `runCode`
(`memoryLimitMb` 256), main `4f5ef7884`/`27e026bac`, 2026-11-30, load 4–7, no lock; only the isolate was measured:

| program | main |
|---|---|
| `util.inspect({ body: Buffer.alloc(N) })`, 1 / 4 MiB | 191 characters, 112 / 767 ms |
| 8, 16 MiB | `termination: memory` |
| `console.log({ body: Buffer.alloc(16 << 20) })` | `termination: memory` |

Node v24.16.0: `{ body: <Buffer 00 … 16777166 more bytes> }`, 50 bytes and a count at any size.

Since PR #482 (`node:events` is Node's file) the same cost is in `emit('error', value)` with no listener and
a non-Error value: `ERR_UNHANDLED_ERROR`'s message is `inspect(value)`. `{ code: 1, body: Buffer.alloc(N) }`,
characters and time, review's run and the author's (ms):

| N | main | PR #482 |
|---|---|---|
| 1 MiB | 40, 0–1 | 219, 95–114 |
| 4 MiB | 40, 0 | 219, 706–711 |
| 8 MiB | 40, 0 | `termination: memory` (review) |
| 16 MiB | 40, 1 | `termination: memory` |

Also at 16 MiB (author): the Buffer or Uint8Array itself, one in an array, two levels deep, in a Map:
`memory`; `Float64Array` of 16 MiB 165 ms; `DataView`, `ArrayBuffer` 0–1 ms (no index keys).
A `try/catch` does not help. Pinned: `packages/isolate-host/tests/node-events-rows.test.ts` «an unhandled
non-Error holding a Buffer» (red when this lands: the fixer moves it to Node's line).

Candidate, not a design (the manager, 2026-11-30): do not enumerate index keys — Node's
`getOwnNonIndexProperties(value, ONLY_ENUMERABLE)`, which a pure-JS realm has not; own keys without the
indices need another route.

Own unit after #482 merges (the manager).

## Question

How does a pure-JS realm list a typed array's non-index keys without one string per index, on every engine
of the measured tiers?

## Challenge

challenge: 2026-11-30 — finding capture; no premise critic (README §Challenge)
