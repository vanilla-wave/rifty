---
area: runtime-js
status: draft
title: "util.inspect enumerates a typed array's index keys: time and memory grow with its size, console.log of an object holding a 16 MiB buffer ends an isolate run"
created: 2026-11-30
why: rifty's inspect calls Object.keys on a Buffer, an Uint8Array, every typed array, so printing an object with a response body costs faster than linear (1 MiB 0.1 s, 4 MiB 0.7–0.8 s, 7 MiB 1.8 s) and a Buffer or Uint8Array of 8 MiB ends an isolate run with termination memory; Node reads no index keys
sources: ["PR #482 review round 5", docs/adr/runtime-js/0580-node-events-is-node-v24-16-0-s-lib-events-js-generated-with-keepnames-on-every-host.md]
code: [packages/runtime-js/src/repl/inspect.ts]
---

## Context

`formatBuffer` and `formatObject` read `Object.keys(value)`: one string per index. Isolate `runCode`
(`memoryLimitMb` 256), 2026-11-30, load 4–7, no lock; only the isolate was measured:

| program | main | which |
|---|---|---|
| `util.inspect({ body: Buffer.alloc(N) })`, 1 / 4 MiB | 191 characters, 112 / 767 ms | author, `4f5ef7884` |
| 8, 16 MiB | `termination: memory` | author, `4f5ef7884` |
| `console.log({ body: Buffer.alloc(16 << 20) })` | `termination: memory` | PR #482 review round 5, `27e026bac` |

Node v24.16.0: `{ body: <Buffer 00 … 16777166 more bytes> }`, 50 bytes and a count at any size.

Since PR #482 (`node:events` is Node's file) the same cost is in `emit('error', value)` with no listener and
a non-Error value: `ERR_UNHANDLED_ERROR`'s message is `inspect(value)`. `{ code: 1, body: Buffer.alloc(N) }`,
characters and ms; main `4f5ef7884` and PR #482 `5325d18c9` the author's, the second figure the review's
(main `27e026bac`, same head):

| N | main | PR #482 |
|---|---|---|
| 1 MiB | 40, 0 / 1 | 219, 95 / 114 |
| 2 MiB | 40, 0 (review) | 219, 297 (review) |
| 4 MiB | 40, 0 / 0 | 219, 706 / 711 |
| 6, 7 MiB | 40, 0–1 (review) | 1113, 1777 ms (review, round 6, `f2cc5ed1e`) |
| 8 MiB | 40, 0 (review) | `termination: memory` (review) |
| 16 MiB | 40, 1 | `termination: memory` (both) |

Wider elements, in a field: `Uint16Array` 8 MiB 638 ms, `Float32Array` 8 MiB 187 ms, `Float64Array` 16 MiB
211 ms (review, round 6), 165 ms (author). At 16 MiB also `memory` (author, `5325d18c9`): a Buffer or
Uint8Array itself, a Uint8Array in an array, a Buffer two levels deep or in a Map; `DataView`, `ArrayBuffer`
0–1 ms (no index keys). For a Buffer or Uint8Array emitted itself main built a 16–33 MB string (114–184 ms).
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
