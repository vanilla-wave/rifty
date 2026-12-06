---
area: distribution
status: draft
title: Isolate host — a rejection handled later in Node's tick loop, after the host re-entered, is reported unhandled
created: 2026-12-06
why: A false failure ADR-0587 brings where main equals Node — exit 1 with the report (or an extra `unhandledRejection` call) for a promise the program handles before Node checks it, in ordinary code that awaits a stream before a failed task.
user_story: As a program that starts two async tasks and awaits the one reading a stream before the one that fails, I want Node's exit 0 with my catch's output, but today the isolate exits 1 with the rejection's report.
sources: [docs/adr/distribution/0587-the-isolate-guest-runs-node-s-tick-loop-over-asynchronous-host-re-entry.md, docs/backlog/runtime-js/next-tick-order-as-node.md, docs/backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc.md, docs/public/compat/isolate-host.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-guest/src/guest/tick-loop.ts, packages/isolate-guest/src/guest/entry.ts]
---

## Context

Found by PR #585's outside review (2026-12-06, Node v24.16.0, linux-x64; `main` `9dd518c8c`, branch
`t3/next-tick-order-isolate` `f1b26602b`, `runCode` and `exec` alike, every run the same line):

| program | Node | main | branch |
|---|---|---|---|
| `const p = Promise.reject(Error('x')); queueMicrotask(() => process.nextTick(() => p.catch(…)))` (also after `await null`, from a thenable's `then`) | exit 0 | = | exit 1, the report; with an `unhandledRejection` listener it runs after the catch |
| `const a = read(), b = fail(); await a; try { await b } catch {}` — `read` a `for await` over `Readable.from(['a'])` | `a`, `caught x`, exit 0 | = | same output, then exit 1 with the report |
| a rejected promise caught after `for await` over `Readable.from`, after `await pipeline(…)` (`stream/promises`), after `await once(ee, …)` emitted from a tick | exit 0 | = | exit 1 |
| a stream async iterator's pending `next()` rejected by `destroy(err)`, caught from a tick after `await null` | exit 0 | = | exit 1 |

Node (`lib/internal/process/task_queues.js` `processTicksAndRejections`) checks rejections only when no tick is
left after a checkpoint, so a handler attached anywhere in that tick/microtask cascade withdraws the rejection
(`handledRejection` drops it from `maybeUnhandledPromises`). In the isolate the cascade spans host calls: each
batch of ticks a promise job queues is one more call (ADR-0587). isolated-vm 7.0.2 decides per call (read:
`src/isolate/environment.cc`): `PromiseRejectCallback` records a `kPromiseRejectWithNoHandler` promise by weak
handle, `kPromiseHandlerAddedAfterReject` clears it only in the list of the task running, and `TaskEpilogue`
reports what is left and empties the list. The embedder gets a copy of the reason, no identity; a handler added in a
later call lands in an empty list. The host already delivers the rejections after its tick loop (`settleTurn`),
but it cannot withdraw one. Before ADR-0587 the ticks were microtasks of the same checkpoint, so the handler
came before the epilogue.

Not reachable from the guest: JS has no hook on a promise's rejection or on a handler added to it, and a
`then` patch is what ADR-0587 removed.

What an isolated-vm change would have to do (read, not built): let the embedder decide when rejections are
checked — keep each `kPromiseRejectWithNoHandler` record across tasks, clear it on
`kPromiseHandlerAddedAfterReject` in any later task, and report on the embedder's call (after its tick loop)
instead of in every `TaskEpilogue`. Kept by strong handle until reported or handled, the same records would
also close `distribution/isolate-host-unhandled-rejection-lost-to-gc` (laverdet/isolated-vm#589: a GC drops the
weak record before the epilogue reads it): one change, by reading.

Install (read, `isolated-vm@7.0.2/package.json`): `node-gyp-build` loads the prebuilds the package ships for
Node 24 (ABI 137: linux x64/arm64 glibc and musl, darwin arm64, win32 x64) and compiles from source only
where none fits, so a patched source reaches a consumer only with prebuilds of its own (the user declined a
fork with prebuilds 2026-11-19 and an upstream PR 2026-11-25: `isolate-host-unhandled-rejection-lost-to-gc`
§Decisions).

Rows (RED against live Node, both APIs, with and without a listener): `isolate-host/tests/next-tick-order.test.ts`
«a rejection handled later in Node's tick loop».

## Question

Owner: the user. Ship ADR-0587 with this declared (a false failure where main equals Node, compat ⚠️), change
isolated-vm (above; native code with prebuilds), or keep the isolate on main's order?

## Challenge

challenge: 2026-12-06 — finding capture; no premise critic (README §Challenge)
