---
area: runtime-js
status: draft
title: A thread blocked in Atomics.wait on its own kernel worker_threads Worker is never woken
created: 2026-07-15
why: Node runs a Worker on its own thread, so a creator blocked in Atomics.wait (possibly also a wasm futex, not measured) is woken; in rifty COI the Worker realm is nested in the blocked realm, which must run for the Worker to be created, start, get its first messages and do sync fs — the waiter is never woken
user_story: As a dev running a library that posts shared memory to its own Worker and waits synchronously (sync-over-Worker; possibly pthread-style WASI thread pools), I want the Worker to wake me like in Node instead of my command hanging.
sources: [Node-v24-oracle, real-COI-rifty-reproduction, ADR-0270, docs/backlog/npm-client/reference/esbuild-upstream-twin-refine-evidence-2026-10-16.md, docs/backlog/runtime-js/reference/nested-worker-start-blocked-parent.mjs, docs/backlog/kernel/nested-worker-notice-drop-residuals.md]
code: [packages/runtime-js/src/builtins/worker_threads.ts, packages/kernel/src/spawn-worker.ts, packages/kernel/src/process-manager.ts, packages/workbench/src/workers/node-entry-bootstrap.ts, packages/workbench/src/workers/node-entry-remote-fs.ts, tests/browser-unit/fixtures/worker-sync-wait-programs.ts]
---

## Context

Kernel `worker_threads.Worker` = `globalProcessManager.spawnWorkerThread` →
`spawnKernelWorker` → `new Worker` inside the creating guest realm. Four
things then need that realm's thread to run:

0. rifty creates the Web Worker in a later task
   (`deferTask(() => this.start())`, `worker_threads.ts:175`) and queues
   earlier `postMessage`s (`pendingParentMessages`, `:347`): a creator that
   blocks in the constructing task has no Web Worker at all.
1. Chromium: a nested Worker neither starts nor gets the parent's early
   `postMessage` until the parent unblocks. Standalone repro
   (`reference/nested-worker-start-blocked-parent.mjs`, Chromium
   148.0.7778.96, 2026-12-07, 3/3): parent creates child, posts, blocks 3 s
   → child top level runs at ~3013 ms, right after the parent unblocks.
2. Loading the Worker's guest entry: sync remote-FS served by the creator's
   dispatcher (`node-entry-bootstrap.ts` relays it for nested Workers).
3. Every later sync `fs` call of the Worker — same relay.

Differential rows (node-file parity, COI, vs live Node v24; 2026-12-07):

| program | Node | rifty |
|---|---|---|
| `worker-threads-wait-on-starting-worker` — post SAB, `Atomics.wait(…, 5000)` | `woken=true` | `woken=false` (pin) |
| `worker-threads-wait-while-worker-reads` — Worker up; once the creator has entered its waiting task (SAB flag), `readFileSync`s, then notifies | `value=2` | `value=0` (pin) |
| `worker-threads-wait-while-worker-computes` — control: same, no `fs` | `value=2` | `value=2` |

Both post-start rows do their work only after the creator's thread is in the
task that waits, so order, not timing, decides them: without `fs` the running
Worker completes with no further task of the creator realm (the control does
not show the creator was already blocked: its store may land before the wait);
with sync `fs` it does not — the deadlock after start is the sync `fs` relay.
A flag not seen within the bound gives `value=4`, a loud mismatch.

Earlier repros of row 1: 2026-07-15 `Atomics.wait(…, 2000)` → rifty
`timed-out`, Node `ok`; 2026-10-16 twin-refine evidence `WAIT timed-out 5010`.
esbuild-wasm `*Sync` has this shape (post a SAB, `Atomics.wait` without a bound),
but today fails earlier: its constructor `transferList` names a port, a declared
ceiling (`NotImplementedError('worker_threads.Worker.transferList.MessagePort')`,
compat process.md, 2026-12-08) held until this item and
`worker-threads-receive-message-on-port` both close — moving that port would
turn the refusal into this hang. Temporary browser-unit probe
(2026-12-07, not committed): waits started 0–700 ms after `new Worker` never
woken; without a wait bound the command hangs with no output, other terminals
keep working, Ctrl-C ends it, the owner stays healthy.

Possibly the shape of synckit-style sync-over-Worker and napi-rs/emnapi WASI
thread pools (wasm futex waits) — inferred from the pattern, no package
verified. `execSync` does not share it: its child is spawned
by the realm that serves the guest's ring (`runtime-js/src/ipc/exec-sync-handler.ts`),
not nested in the blocked realm.

Separate from ADR-0270 (Vite 8: one parent frame delivered twice; Workbench
Vite A→B→A does not block its parent).

Compat: `docs/public/compat/process.md` ❌ row "A thread waiting
synchronously on its own `worker_threads.Worker` (COI)".

## Options or Next

Direction (manager decision, 2026-12-07): topology — `worker_threads` realms
spawned and served by the realm that serves the guest's ring, as `execSync`
children already are; no Workers in guest realms. It is one of the two options
left open in `kernel/nested-worker-notice-drop-residuals` (that fork stays
open there). It needs the spawn request and the first messages to leave the
constructor synchronously (point 0).

Ruled out as sufficient: owner-independent initial entry delivery / a
clone-safe initial payload (the 2026-07-15 candidates) — a nested Worker still
does not start while its creator blocks (point 1, Chromium 148), and sync `fs`
after start still deadlocks (row 2 vs control). Synchronous allocation in the
constructor alone, likewise (points 1–3 remain).

Acceptance: the three rows match Node with no mocked spawn or VFS boundary (a
spawn-call spy measures an internal order, not Node parity); Worker startup
through its first message/notify, and its sync `fs`, need no progress from the
blocked creator realm; `online`, `message` and construction faults keep Node
ordering; same-realm fallback stays an explicit non-parallel divergence.

## Reversibility

Topology change, a new public Worker option or a bootstrap wire shape = ADR
before implementation.
