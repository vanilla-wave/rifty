---
area: runtime-js
status: draft
title: A same-realm `worker_threads.Worker` shares its parent's `process`, so the worker's `process.exit(0)` ends the whole program
created: 2026-12-09
why: Node ends only the worker thread; rifty's same-realm fallback runs the worker in the parent realm, so `pnpm install` (whose pool worker exits with `process.exit(0)`) exits 0 having done nothing — a silent wrong result
sources: [/home/user/rifty-npm-pnpm-research/real-pnpm-in-rifty.md]
code: [packages/runtime-js/src/builtins/worker_threads-launch.ts:51, packages/runtime-js/src/builtins/worker_threads.ts:300]
---

## Context

Report W5 (real pnpm 11.5.2, `pnpm install`, probe harness without a kernel Worker URL): the pool worker's
`process.exit(0)` on shutdown (pnpm's `worker.js:12259`) ended the main program, exit 0, nothing installed.

Repro (this branch, 2026-12-09, Node v24.16.0; in-process parity runner, the same-realm route):
`/app/w.mjs` = `import { parentPort } from 'node:worker_threads'; parentPort.postMessage('hi'); setTimeout(() => process.exit(0), 20);`,
main = `new Worker(path.resolve('w.mjs'))` + `'message'`/`'exit'` listeners + a 200 ms timer printing
`main still running`. Node: `message hi`, `worker exit 0`, `main still running`, `main exit 0`. rifty: the
runner process itself ends at the worker's `exit(0)`, nothing after it printed.
Same route, CommonJS worker scripts (compiled with `new Function('parentPort', 'workerData', source)`):
`const { parentPort } = require('node:worker_threads')` → `SyntaxError: Identifier 'parentPort' has already
been declared`; any `require(…)` → `ReferenceError: require is not defined`.

Where the product reaches the fallback (from the code): `resolveWorkerLaunch` picks it when not
`isSabIpcSupported() && getKernelWorkerUrl() && getNodeEntryWorkerUrl()`
(`worker_threads-launch.ts:51`).
- Workbench: requires cross-origin isolation (`open-workbench.ts:709`) and configures both URLs for its node
  workers (`node-worker-runtime-config.ts`) → kernel-backed, never the fallback.
- no-COI toolchain (SDK `createSandbox({ toolchain, requireCrossOriginIsolation: false })`) and its no-COI
  children: the realm is claimed as the toolchain realm (`no-coi-toolchain-owner.ts:56`,
  `no-coi-child-worker.ts:54`) → `new Worker` throws `NotImplementedError('worker_threads.Worker')` (compat
  process.md row 18), never the fallback.
- Isolate host: `worker_threads` is a ceiling module (`isolate-guest` `ceiling-threads.ts`).
- Generic SDK sandbox (`createSandbox({ workerUrl })`, the `@riftydev/runtime-js/worker` realm,
  `worker-entry.ts`): sets neither URL and is not a toolchain realm → **the fallback**, with or without
  cross-origin isolation. Chromium COI measured below. The non-COI generic path is inferred.
- In-process (Node realm: the parity runner, unit tests): the fallback.

Compat: no row says a same-realm Worker shares `process`; the `worker_threads` rows describe the
kernel-backed and no-COI paths.

2026-12-12, in-process probes on `92efd5ea6` and `121a39b6d` against Node v24.16.0.
Redefine the owner's `process.arch` and `platform`, then launch an ES module Worker
from a same-realm child. Both builds report the owner's replacement values via
`node:process`. On `121a39b6d` the Worker's `os.arch()` and `os.platform()` follow
them too. After the Worker starts, calling the owner's retained `createRequire`
again for the same file returns a different CJS export object. Node reports its
original CPU and platform and retains the cached object. Chromium Workbench
kernel Worker after the same owner changes reports `wasm32` / `rifty` through
both modules.

After #778 (`b188b58fb` merged into #774), the same probe retains the cached
object as in Node. The fallback still replaces the realm's `createRequire`
implementation, but the owner's retained function now keeps its loader.
The shared process and OS discrepancy remains.

Chromium COI, generic SDK (W5, 2026-12-12, `92efd5ea6`, `121a39b6d`, `1cf4252b6`).
An ES module Worker reads the owner's process and global markers. Its writes
reach the owner in turn. On `121a39b6d` both sides' OS readings follow the
changes too. A require created before startup retained the owner's object,
but a newly created one saw the Worker's. On `1cf4252b6` both kept the owner's.
The pnpm init-store probe stops earlier on `node:sqlite` here. Workbench kernel
Worker reports success and leaves the marker. Evidence in
`/home/user/rifty-npm-pnpm-research/worker-lifecycle/`.

## Question

The generic SDK sandbox: a kernel-backed Worker there, a loud `NotImplementedError` (as the no-COI
toolchain), or a same-realm Worker whose `process` is its own — which one the generic sandbox's contract
admits is open.

## Challenge

challenge: 2026-12-09 — not run (factual capture)
