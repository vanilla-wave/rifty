---
area: runtime-js
status: draft
title: A held WebAssembly call whose result a guest `then` never resolves keeps the run to its deadline
created: 2026-11-29
why: Node exits with the compile promise pending; ADR-0529's hold releases only at settle, so a guest `then` on `WebAssembly.Module.prototype`/`Object.prototype` that never calls back turns Node's exit 0 into a `timeout`, and the held copy looks the result's `then` up a second time.
sources: [docs/adr/runtime-js/0529-count-host-task-async-node-surface-requests-in-child-realm-keepalive.md, docs/public/compat/isolate-host.md]
code: [packages/runtime-js/src/builtins/host-async-keepalive.ts]
---

## Context

PR #485 review round 3 (R2), measured 2026-11-29, Linux x64, Node v24.16.0, `runCode`/sandbox
`exec` of `3ce3b77bd`, `moduleBytes` = `packages/isolate-host/tests/fixtures/wasm/module-bytes.cjs`.
`hold()` releases its ref when V8's own `compile`/`instantiate` promise settles; V8 resolves that
promise with the `Module` (or `{module, instance}`) and looks up `then` on it.

- `WebAssembly.Module.prototype.then = function () { console.log('then called'); }; WebAssembly.compile(moduleBytes({ functions: 1, adds: 1 })).then(() => console.log('settled')); console.log('end of script');`
  → Node exit 0 in ~23 ms, `end of script` + `then called`; guest the same output, then
  `termination: 'timeout'` at `timeoutMs` (5 s here). Same with an `Object.prototype.then` and
  `instantiate(bytes)`. On `main` (no hold in the isolate guest) exit 0. Browser hosts have held
  WebAssembly since ADR-0529: there the run reaches the ADR-0152 cap (not measured in a browser).
- The held copy resolves with the result again: a counting `then` getter on
  `WebAssembly.Module.prototype` prints `get 1` in Node, `get 1`, `get 2` here; a `then` that
  answers its first call and never its second loses a continuation Node runs.
- The hold also lets work run that Node never runs: a `Module.prototype.then` that resolves from
  an `unref()`'d timer (`setTimeout(() => resolve(42), 10).unref()`) — Node prints `end` and exits;
  guest `end`, `settled 42`, exit 0 (3/3).

Pinned against live Node: `packages/isolate-host/tests/async-wasm.test.ts` «declared: a guest then
on the result object». Compat ⚠️ row «A guest `then` on the result of a held `compile`/`instantiate`» in
`docs/public/compat/isolate-host.md`.

Bounded attempt (PR #485 round 3), none exact: no JS-visible point says «V8's job is done» other
than the promise settling (resolved-to-a-thenable is not observable as distinct from pending);
handing the guest the native promise with the release on a side branch marks it handled, so an
unobserved rejection would no longer be reported (or a re-raised copy would report a handled one).
Owner: runtime-js; trigger: an engine/embedder signal for job completion (isolated-vm or V8), or a
user scenario that defines `then` on these prototypes.

## Challenge

challenge: 2026-11-29 — not run (factual capture)
