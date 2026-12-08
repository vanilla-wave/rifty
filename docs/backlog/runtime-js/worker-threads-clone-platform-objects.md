---
area: runtime-js
status: draft
title: Kernel `worker_threads` clone of a platform object Chromium refuses — Node clones or words it otherwise
created: 2026-12-08
why: Chromium's serializer refuses many platform objects (`URL`, `URLSearchParams`, `Headers`, `TextEncoder`, `AbortSignal`, `EventTarget`, …) that are JS classes in Node; Node clones some as a plain object (`AbortSignal`, `TextEncoder` → `{}`) and refuses others with `Cannot clone object of unsupported type.` (`URL`, `URLSearchParams`, `Headers`), so rifty throws a named NotImplementedError where Node delivers a value or its own refusal
sources: [tests/browser-unit/fixtures/worker-data-programs.ts, docs/adr/runtime-js/0448-carry-advanced-fork-ipc-as-a-native-structured-clone.md, https://github.com/rifty-labs/rifty/pull/668]
code: [packages/runtime-js/src/builtins/worker_threads-clone-error.ts]
---

## Context

Kernel clone surfaces: `new Worker(file, { workerData })`, `Worker#postMessage`,
`parentPort.postMessage`. Each runs Chromium's structured clone; a platform object
it refuses reads `Failed to execute '<op>' on '<interface>': <Interface> object could
not be cloned.`, a text Node never prints. Since PR #668 that refusal is
`NotImplementedError('<surface>.host-object')` (compat process.md ❌); before, the
postMessage surfaces threw a `DataCloneError` with Blink's text and `workerData`
threw `NotImplementedError('worker_threads.workerData.structuredClone')`.

Node v24.16.0, row `worker-data-host-object` (`node main.js`, 2026-12-08: 20/20 runs identical idle and 20/20 beside 8 busy loops):
`AbortSignal.abort()` and `new TextEncoder()` cross as `{}` (`Object`); `new URL()`
throws `DOMException` `DataCloneError` 25 `Cannot clone object of unsupported type.`
on all three surfaces. In `workerData` (one run, same Node): `URLSearchParams`,
`Headers` refused alike, `EventEmitter` a plain object; `Blob`, `File`, `DOMException`, `CryptoKey` cross as
themselves (Chromium clones those natively too).

Same boundary in advanced fork IPC: ADR-0448 `…advanced.host-object`.

## Question

Which carrier gives Node's per-interface outcome without running guest code
before the native clone: a table of Node's refused interfaces (URL family, fetch
classes, …) answered with Node's `DataCloneError` and the rest re-cloned as a plain
object of own enumerable data properties — or a walk that rewrites platform
objects before the clone (ADR-0448 §Rejected turned down a preflight walk for IPC: it saw keys V8
skips and threw where Node sends)?
Owner runtime-js; trigger: a user scenario passing a platform object through a
kernel Worker, or the ADR-0448 `…advanced.host-object` gap, whichever first.

## Reversibility

REVERSIBLE — replaces a named throw with Node's value or text; no API change.
