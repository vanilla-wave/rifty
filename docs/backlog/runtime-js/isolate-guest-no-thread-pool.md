---
area: runtime-js
status: draft
title: "Isolate guest has no thread pool: async pool work runs serially and unbounded on the guest thread — a long job queued first completes first, and many concurrent zlib calls hold every state at once and slow down superlinearly"
created: 2026-12-06
why: Node runs zlib's and fs's async work on libuv's pool (4 threads), so concurrent calls complete by their own cost and at most four are in progress; the guest runs every queued call's work in its own turn, in call order, before any completion, so completion order follows the queue and every queued zlib call's state (~250 KB of wasm memory) is alive at once
sources: [PR-586, packages/isolate-host/tests/fixtures/zlib-programs/scheduling.js, packages/isolate-host/tests/fixtures/zlib-programs/concurrent.js, packages/runtime-js/src/builtins/fs-io-turn.ts]
code: [packages/isolate-guest/src/guest/node-streams.ts, packages/runtime-js/src/zlib-engine/handle.ts, packages/runtime-js/src/builtins/fs-io-turn.ts]
---

## Context

Found in the outside review of PR #586 (`node:zlib` in the isolate guest), 2026-12-06. Since that PR,
zlib's async write takes async fs's turns (`fs-io-turn.ts`, manager decision 2026-12-06): its work in
an immediate, its callback in the next I/O completion turn. Turn order is Node's where Node does not
race (`scheduling.js` row `deflate beside immediates`); parallelism is not: work runs a round at a
time (one per output chunk), in the order queued, so a long round delays the calls behind it (a job of
many rounds interleaves with them: 4 MiB of noise gives Node's `short long`). Node v24.16.0 linux-x64,
30/30 each, also on one CPU under load; guest = `exec`:

| program | Node | guest |
|---|---|---|
| `zlib.gzip(Buffer.alloc(4 << 20), cb('long')); zlib.gzip('x', cb('short'))` | `short long` | `long short` |
| `fs.readFile(<64 MiB file>, cb('big')); fs.stat('data.txt', cb('small'))` | `small big` | `big small` |

Pinned: `zlib-programs.test.ts` row `concurrent one-shots`; compat `isolate-host.md` row
`node:zlib` async completion. fs: same class, not pinned (no fs row yet). Node with one pool thread
(`UV_THREADPOOL_SIZE=1`) prints the guest's `long short`: the order is the pool's width. crypto: `pbkdf2`,
`scrypt` are not in the guest (`crypto.pbkdf2 is not a function`; `runtime-js/crypto-sync-subset-expansion`):
when they enter, they join this item; `randomBytes`/`randomFill` complete in a microtask (io
`deferPool`, user's decision of 2026-11-29 in `deferral.ts`), not a pool turn.

### Unbounded outstanding work (same cause, seen as cost)

Found by the same review (Claude reviewer; re-run by the review thread), `exec`, `memoryLimitMb` 512,
2026-12-06, linux-x64, approximate:

| `promisify(zlib.gzip)('hello ' + i)`, N | Node sequential / concurrent | guest sequential / concurrent |
|---|---|---|
| 1000 | 0.16 s / 0.07 s | 0.50 s / 1.4–1.8 s (2.4–31 s under a load average of 40–80) |
| 3000 | 0.36 s / 0.18 s | 1.36 s / 50 s |

Reviewer's runs: 3000 at `memoryLimitMb` 256 → 81 s, exit 0; 5000 at 512 → `termination: 'timeout'` at
120 s. The engine alone in a Node process (`swap-binding.cjs`), 4000 concurrent: 1.8 s, RSS 1 GB (Node
0.2 s, 100 MB). Results are Node's bytes; no false success. Cause, measured: sequential is linear;
concurrent holds every state at once — each write's work (the lazy `deflateInit2_` touches its
~250 KB) runs before any completion, so nothing closes until all have started; Node's pool has at most
four in progress and closes each before more start. Watched, not pinned: `scripts/measure-edges.mjs`
(nightly) times 500 concurrent one-shots (about 0.5 s, red past 2.5 s); their bytes: `zlib-programs.test.ts`
`concurrent.js 500 = Node`.

Open streams (state alive in Node too), reviewer's runs: 2000 `createGzip()` + `write('x')` took 16–39 s at
`memoryLimitMb` 512, 99 s at 256, 0.9 s at 2048 (Node 26 ms): wasm memory growth inside the isolate
churns its GC. Its own line below.

Goal `node-zlib-on-every-host`'s declared residual said (computed, not run): «≈ 3000 at 256 —
outcome `termination: 'memory'`»; measured: no `memory` termination, minutes of slowness or a `timeout`
(the computed ceiling itself was reached in no run: none at 64, none past 2000 open streams).
The goal carries the measured outcome since 2026-12-09 (user's «ок»).

Kill paths, in order (manager, 2026-12-06; none built):
1. A guest-side pool of pool-kind work with Node's four slots: at most four works outstanding, the rest
   FIFO, the next started in a completion turn — bounds live states to Node's (this cost); on workers
   (above) it also gives parallel completion order (the table at the top). One mechanism for both.
2. Engine-side allocation: Node's `zalloc` is `malloc` (`src/node_zlib.cc` `AllocForZlib` →
   `UncheckedMalloc`), the wasm's default `zcalloc` clears each block — though `deflate.c` itself clears
   window, prev and head, so the gain is the rest (pending buffer, state); and wasm memory growth in
   larger steps. Partial: does not bound live states.
3. Open streams' GC churn as wasm memory grows inside the isolate: its own measurement and fix.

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
