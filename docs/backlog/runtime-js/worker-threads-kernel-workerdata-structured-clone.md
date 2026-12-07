---
area: runtime-js
status: draft
title: worker_threads kernel path — full structuredClone workerData (JSON-only typed bootstrap today)
created: 2026-06-21
why: the kernel-backed Worker ships workerData as JSON in typed entry bootstrap launch.workerDataJson, so structuredClone-valid values Node accepts (Date, Map, Set, TypedArray, ArrayBuffer, BigInt, -0, NaN, Infinity) loud-throw NotImplementedError instead of round-tripping
user_story: As a dev running vite ≥ 8.2 (its rolldown WASI binding passes SharedArrayBuffer workerData) or passing `workerData: { when: new Date(), seen: new Map() }` to a kernel-backed `worker_threads.Worker`, I want it inside the worker like Node (structuredClone) — but today the kernel path encodes workerData as JSON, so anything JSON can't faithfully carry is loud-rejected with NotImplementedError('worker_threads.workerData.structuredClone').
sources: [packages/runtime-js/src/builtins/worker_threads.ts, Node-v24-oracle, real-COI-rifty-reproduction 2026-12-07 (rolldown binding 1.3.4)]
code: [packages/runtime-js/src/builtins/worker_threads.ts]
---

## Context

The kernel path serializes `workerData` with `JSON.stringify` into the typed,
entry-scoped Node bootstrap field `launch.workerDataJson` and `JSON.parse`s it in
the child (`encodeWorkerData`/`decodeWorkerData`). It never uses `process.env`:
Node's exact inherited/replacement guest env remains guest-owned and carries no
host bootstrap or launch control. `assertJsonCloneSafeWorkerData` walks the value
FIRST and loud-throws
`NotImplementedError('worker_threads.workerData.structuredClone')` for anything
JSON can't carry faithfully — non-plain objects (Date/Map/Set/RegExp/class
instances), TypedArray/ArrayBuffer, BigInt, functions, `undefined` holes, cycles,
and the finite-number exclusions `NaN`/`Infinity`/`-0` (the latter three because
`JSON.stringify` would silently reshape them — `-0`→`0`, `NaN`/`Infinity`→
`null`). Node's `workerData` uses structuredClone, which accepts all of these.

So the gap is an HONEST, loud divergence (NotImplementedError, never silent — the
`-0` silent hole was closed in this same cut), but it is a real parity gap: valid
Node `workerData` throws in rifty. The same-realm fallback has no such limit (it
passes `workerData` by reference in-realm), so this is kernel-path-only.

## 2026-12-07 — vite ≥ 8.2 / rolldown binding ≥ 1.2.13 does not start

User scenario: vite 8.4.1 in the COI Workbench (measured). Inferred for 8.2+ on a
fresh install, see the range below. Past the lightningcss install refusal
(`docs/public/compat/vite-command.md`), `vite --version` never returns. Real
Node takes ≈0.2 s.

- Stop point. The command was `node -e "require('@rolldown/binding-wasm32-wasi')"`,
  binding 1.3.4 (vite 8.4.1 tree). Hooks on `Worker` and `Atomics.wait`, plus a
  hang snapshot. It hangs in 2/2 runs; the stop point was captured in 1.
  At load, the emnapi wasi-threads `thread-spawn` import reaches the binding
  loader. The Node run below shows the caller is tokio's multi-thread runtime. The loader calls
  `new Worker(wasi-worker.mjs, { workerData: { hostRoot, rootDir, crashFlag: Int32Array(SAB), crashReport: SAB, addonCrashFlag } })`.
  Here that call throws
  `NotImplementedError('worker_threads.workerData.structuredClone')`.
  emnapi prints the stack and returns EAGAIN. No nested Worker realm is ever
  created. After the stack, the hook records no further JS `Atomics.wait`, and
  the `node` realm answers no evaluate. Rifty prints no Rolldown panic.
- Real Node v24.16.0, same tree, `NAPI_RS_FORCE_WASI=1`, a `-r` preload
  wrapping `Worker`:
  - With the constructor made to throw, Node also hangs. It prints `Rolldown
    panicked … tokio … OS can't spawn worker thread: Resource temporarily
    unavailable (os error 6)` (killed after 8 s).
  - Unwrapped, the require takes 83 ms.
  - With each Worker's start delayed by 5 s, it takes 65 ms. So at load the
    creator does not wait synchronously on its starting thread: this is not
    `worker-threads-prompt-start-atomics-wait`. The build path is not
    measured.
- So the hang is upstream's reaction to a refused spawn. The divergence is
  the throw, and this item owns it.
- Affected range, from the npm tarballs' loaders: `@rolldown/binding-wasm32-wasi`
  1.2.13 and later pass SAB in workerData; 1.2.12 does not. vite 8.2–8.4
  declare `rolldown ~1.2.x`/`~1.3.x`, which a fresh install resolves to ≥ 1.2.13
  (1.2.19 / 1.3.x). An old lock may still pin ≤ 1.2.12. The same napi-rs loader
  template is in `@oxc-parser/binding-wasm32-wasi` 0.161.0 and
  `@oxc-transform/binding-wasm32-wasi` 0.161.0. Those were not run.
- Beyond the plain clone gap: the binding relies on a SharedArrayBuffer being
  shared, not copied, between creator and Worker (thread crash flags). A codec
  that copies SAB, or a subset that leaves it out, keeps this scenario broken.

## Options or Next

Carry `workerData` over the typed entry-bootstrap/kernel boundary with a
structured-clone-faithful representation instead of the JSON string field —
either a structured-cloneable bootstrap value or a typed serialize/deserialize
covering the structuredClone-supported set. Keep Node guest env exact; never
reintroduce workerData as an env control key. Decide the boundary deliberately
(match structuredClone, or a documented subset with the rest still loud-throwing).
Failing test first (COI/SAB kernel path): `workerData` with a
`Date`/`Map`/`TypedArray` round-trips equal inside the worker. A
`SharedArrayBuffer` in `workerData` stays shared: a store by either side is
visible to the other (the vite ≥ 8.2 scenario above).

Until then the loud throw stays (honest gap, not a silent reshape), marked
`TODO(backlog: runtime-js/worker-threads-kernel-workerdata-structured-clone)` at the
guard.

## Reversibility

REVERSIBLE — widening the workerData codec is additive (more inputs accepted, none
break); the JSON bootstrap field vs structured bootstrap representation is
internal. Node guest-env fidelity remains unchanged. No public worker_threads API
change.
