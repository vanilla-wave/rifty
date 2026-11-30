---
area: runtime-js
status: draft
title: A guest `then` on a held WebAssembly result can hold the run to its deadline or lose a continuation
created: 2026-11-29
why: ADR-0529's hold releases at settle and resolves a copy with the result, so a guest `then` on `WebAssembly.Module.prototype`/`Object.prototype` can turn Node's exit 0 into a `timeout`, or lose a continuation Node runs with exit 0 and no report.
sources: [docs/adr/runtime-js/0529-count-host-task-async-node-surface-requests-in-child-realm-keepalive.md, docs/public/compat/isolate-host.md, docs/public/compat/process.md]
code: [packages/runtime-js/src/builtins/host-async-hold.ts, packages/isolate-host/tests/async-wasm.test.ts]
---

## Context

PR #485 review rounds 3–4; re-measured 2026-11-30 at `674208646`, Linux x64, Node v24.16.0, `runCode`
(`timeoutMs` 3000), `moduleBytes` = `packages/isolate-host/tests/fixtures/wasm/module-bytes.cjs`,
`T` = `moduleBytes({ functions: 1, adds: 1 })`. `hold()` releases its ref when V8's `compile`/
`instantiate` promise settles (V8 resolves it with the result, looking up its `then`), then resolves
its copy with the result: a second lookup. Four effects, all regressions of
the hold: `main` `0e6fe48a7` (none in the isolate guest) gives Node's output in each
(20 runs per lane, effect 1 one).

1. **Held to the deadline.** `WebAssembly.Module.prototype.then = function () {}` (never answers), or an
   `Object.prototype.then` with `instantiate(T)`: Node exits 0 with the promise pending; here the same
   output, then `termination: 'timeout'`. Pinned.
2. **Second lookup.** A counting getter: Node `get 1`; here `get 1`, `get 2`. Pinned.
3. **Lost continuation, exit 0, silent.** A `then` not callable at the first lookup and callable without
   answering at the second: `let n = 0; Object.defineProperty(WebAssembly.Module.prototype, 'then', { configurable: true, get() { return n++ ? () => {} : undefined; } }); WebAssembly.compile(T).then(log)`
   → Node runs `log`; here exit 0, empty stdout and stderr. If the second lookup throws, or its `then`
   rejects: Node fulfils, here the promise rejects. All three pinned. (A `then` that answers only its first call is
   no divergence of this kind: `r(42)` prints alike; `r(this)` recurses in Node too, then effect 1.)
4. **Work Node never runs.** A `then` that resolves from an `unref()`'d timer: Node exits first; here its
   continuation runs. Pinned.

Pinned rows: `packages/isolate-host/tests/async-wasm.test.ts` «declared: a guest then on the result
object». Compat ⚠️ row «A guest `then` on the result of a held `compile`/`instantiate`».

Browser hosts have held WebAssembly since ADR-0529. Not measured there; by code the outcome of 1 depends
on the path: no drain cap for a program and a worker thread (`node-entry-bootstrap.ts`
`capMs: Infinity`), 600 s in the no-COI commands and children, the default 30 s for a drain without
`capMs`.

What was tried, plain Node only, nothing in rifty:
- Effect 1, one realm: no JS-visible point for «V8's job is done» other than the settle was found
  (`v8.promiseHooks.onSettled` does not fire either). A second V8 context not reachable by the guest
  (`vm.createContext`, its `WebAssembly.compile`, then `Object.setPrototypeOf(module, guestPrototype)`)
  did release and kept Node's output for `compile`; open there: a foreign-realm `CompileError`,
  `instantiate`, how the isolate would get such a context, browsers (none known).
- Effects 2 and 3: shadowing the result's `then` with an own `undefined` while the copy is resolved, then
  deleting it, gave `get 1` and the continuation; open there: a non-extensible or Proxy result, an own
  `then`. Returning the native promise with the release on a side branch is not exact: it marks the
  promise handled, so an unobserved rejection is not reported (or a re-raised copy reports a handled one).

Dedup 2026-11-30: no item, ADR row or trap on a thenable result («thenable», «then lookup»); neighbours:
`runtime-js/post-guest-paths-use-replaceable-intrinsics` (intrinsics, not result objects),
`runtime-js/keepalive-residual-gaps`. Owner: runtime-js; trigger: a user scenario that defines `then` on
these prototypes, or a decision to try the two probes above in rifty.

## Challenge

challenge: 2026-11-29 — not run (factual capture)
