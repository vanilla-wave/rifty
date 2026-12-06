---
area: runtime-js
status: draft
title: "Isolate guest has no thread pool: async pool work runs serially on the guest thread, so a long job queued first completes before a short one queued after it"
created: 2026-12-06
why: Node runs zlib's and fs's async work on libuv's pool (4 threads), so concurrent calls complete by their own cost; the guest runs each call's work in its own turn, in call order, so completion order follows the queue and a long job delays every call behind it
sources: [PR-586, packages/isolate-host/tests/fixtures/zlib-programs/scheduling.js, packages/runtime-js/src/builtins/fs-io-turn.ts]
code: [packages/isolate-guest/src/guest/node-streams.ts, packages/runtime-js/src/builtins/fs-io-turn.ts]
---

## Context

Found in the outside review of PR #586 (`node:zlib` in the isolate guest), 2026-12-06. Since that PR,
zlib's async write takes async fs's turns (`fs-io-turn.ts`, manager decision 2026-12-06): its work in
an immediate, its callback in the next I/O completion turn. Turn order is Node's where Node does not
race (`scheduling.js` row `deflate beside immediates`); parallelism is not. Node v24.16.0 linux-x64,
30/30 each, also on one CPU under load; guest = `exec`:

| program | Node | guest |
|---|---|---|
| `zlib.gzip(Buffer.alloc(4 << 20), cb('long')); zlib.gzip('x', cb('short'))` | `short long` | `long short` |
| `fs.readFile(<64 MiB file>, cb('big')); fs.stat('data.txt', cb('small'))` | `small big` | `big small` |

Pinned: `zlib-programs.test.ts` row `concurrent one-shots`; compat `isolate-host.md` row
`node:zlib` async completion. fs: same class, not pinned (no fs row yet). crypto's pool work
(`pbkdf2`, `scrypt`, `randomFill` callbacks) is not in the guest (`crypto.pbkdf2 is not a function`;
`runtime-js/crypto-sync-subset-expansion`): when it enters, it joins this item.

Related, not this class: how many rounds an fs operation takes (`fs-async-op-io-rounds`), which
phase a turn is (`loop-phase-of-current-turn`).

Kill condition: the guest runs pool-kind work off its thread — a pool of workers (wasm engine
instance per worker for zlib; the VFS for fs), each call's input transferred or copied at the call
(zlib already copies, ADR-0573 §1), its result delivered in the I/O completion turn. Needs: worker
creation inside the isolate host (today `worker_threads` is a named gap), a shared or proxied VFS,
and a cost measured against `memoryLimitMb` floors. Not built: filed by the manager (option C,
2026-12-06).

Dedup 2026-12-06: no item on a pool or parallel completion (titles, `code:`, ADR §Declined
concepts, traps); nearest `fs-async-op-io-rounds`, `loop-phase-of-current-turn` (other classes).

## Challenge

challenge: 2026-12-06 — not run (factual capture; no direction adopted)
