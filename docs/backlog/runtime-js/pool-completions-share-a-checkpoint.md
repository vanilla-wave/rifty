---
area: runtime-js
status: draft
title: Two pool completions one call queued (async crypto) run in one microtask checkpoint, not as two loop turns
created: 2026-12-06
why: Node runs each threadpool completion as its own loop turn, its ticks and microtasks before the next; rifty delivers both as microtasks of one checkpoint, so the first one's microtasks run after the second callback.
sources: [docs/backlog/runtime-js/next-tick-order-as-node.md, docs/adr/distribution/0587-the-isolate-guest-runs-node-s-tick-loop-over-asynchronous-host-re-entry.md]
code: [packages/io/src/deferral.ts, packages/runtime-js/src/builtins/crypto-random-cache.ts, packages/runtime-js/src/builtins/fs-io-turn.ts]
---

## Context

PR #585 outside review (2026-12-06, Node v24.16.0, linux-x64). `require('crypto').randomBytes(8, P('a'));
require('crypto').randomBytes(8, P('b'))`, each `P` logging its name, then a tick and a `queueMicrotask`:
Node `a,at,aq,b,bt,bq` (80/80, `randomFill` too); isolate `runCode` / `exec` `a,at,b,bt,aq,bq` (ADR-0587: each
completion a callback scope, `io/deferral.ts` patched in the guest bundle), `main` `9dd518c8c` `a,b,at,bt,aq,bq`.
`deferPool` queues every completion as a microtask; fs takes its own host turn per completion (`fs-io-turn.ts`) and
is Node's here (`fs.stat` ×2 `a,at,aq,b,bt,bq`). Pinned: `isolate-host/tests/next-tick-order.test.ts` «R1, two
crypto.randomBytes callbacks». Other hosts: not measured.

## Question

Should a `deferPool` completion take an I/O completion turn as fs does (`queueIoCompletion`: Node's later order
where Node races against timers and immediates, one host turn each), and at what cost?

## Challenge

challenge: 2026-12-06 — finding capture; no premise critic (README §Challenge)
