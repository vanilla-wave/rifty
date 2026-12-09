---
area: distribution
status: draft
title: `worker_threads.Worker` in the isolate guest — a ceiling thrower no item owns; fflate's asynchronous API stops on it
created: 2026-12-09
why: Node 24 runs `new Worker(…)`; the isolate guest throws `NotImplementedError('isolate-host.worker_threads.Worker')`, so a package that offloads to a worker thread stops; compat declares it ❌ (ADR-0557) with no owner
sources: [docs/backlog/distribution/reference/document-generator-probe/README.md, docs/public/compat/isolate-host.md]
code: [packages/isolate-guest/src/guest/ceiling-threads.ts]
---

## Context

Measured 2026-12-09 (`main` 417c711b6, linux-x64, Node v24.16.0; sandbox `exec` vs `node <path>`):
`const { Worker } = require('node:worker_threads'); new Worker('require("worker_threads").parentPort.postMessage(42)', { eval: true }).on('message', (m) => console.log('from worker', m));`
— Node `from worker 42`, guest exit 1 `NotImplementedError: Not implemented:
isolate-host.worker_threads.Worker (no worker threads in the rifty isolate host, ADR-0557)`.

Consumer (document-generator probe route `fflate-async`): fflate 0.8.4's callback API (`zip`,
`gzip`, `unzip` with a callback) runs on `worker_threads` in Node (`lib/node.cjs:48`); the guest
stops at the first call. Weight low: fflate's synchronous API (`zipSync`, `gzipSync`; routes
`fflate`, `fflate-esm`) equals Node. Compat `isolate-host.md` row "Child processes, worker threads:
any use of `child_process`/`worker_threads`" ❌; a ceiling by ADR-0557 (§5; its 2026-11-24
§6 correction, extended to `worker_threads`: the module loads with Node's shape, `Worker` throws when
constructed), lifting it amends that ADR.
The browser hosts' kernel worker threads exist in runtime-js (`runtime-js/parallel-worker-threads`,
`worker-threads-*` items) — not wired into the isolate. Dedup 2026-12-09: backlog titles/`code:`,
goal maps, traps, ADR §Declined concepts — no item owns worker threads in the isolate guest.
