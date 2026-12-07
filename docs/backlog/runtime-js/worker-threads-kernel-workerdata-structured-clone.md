---
area: runtime-js
status: draft
title: worker_threads kernel path — full structuredClone workerData (JSON-only typed bootstrap today)
created: 2026-06-21
why: the kernel-backed Worker ships workerData as JSON in typed entry bootstrap launch.workerDataJson, so structuredClone-valid values Node accepts (Date, Map, Set, TypedArray, ArrayBuffer, BigInt, -0, NaN, Infinity) loud-throw NotImplementedError instead of round-tripping
user_story: As a dev running vite 8.4.1 (8.2+ inferred; its rolldown WASI binding passes SharedArrayBuffer workerData) or passing `workerData: { when: new Date(), seen: new Map() }` to a kernel-backed `worker_threads.Worker`, I want it inside the worker like Node (structuredClone) — but today the kernel path encodes workerData as JSON, so anything JSON can't faithfully carry is loud-rejected with NotImplementedError('worker_threads.workerData.structuredClone').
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

## 2026-12-07 — vite 8.4.1 (rolldown WASI binding 1.3.4) does not start; 8.2+ inferred

User scenario: vite 8.4.1 in the COI Workbench. Past the lightningcss install
refusal (lightningcss overridden to 1.32.0; `docs/public/compat/vite-command.md`),
`vite --version` did not return within ≈296 s (300 s test timeout; 1 run, output
not captured). Real
Node v24.16.0 on the same tree: ≈0.19 s, and it loads the same WASI binding.

Order: the vite ≥ 8.2 install refusal (`lightningcss.version`) must not be
lifted before this item closes, or a loud refusal becomes a silent hang
(`npm-client/lightningcss-twin-version-ceiling`).

- Stop point. Command `node probe.cjs`: hooks on `Worker` and `Atomics.wait`,
  then `require('@rolldown/binding-wasm32-wasi')` (1.3.4, vite 8.4.1 tree), under
  a hang snapshot. 2 runs, neither settled within 30 s; the stop point is
  captured in run 2 (run 1's log does not record the command in flight).
  The binding loader calls
  `new Worker(wasi-worker.mjs, { workerData: { hostRoot, rootDir, crashFlag: Int32Array(SAB), crashReport: SAB, addonCrashFlag } })`.
  Here that call throws
  `NotImplementedError('worker_threads.workerData.structuredClone')`.
  No nested Worker realm is ever created. After the stack, the hook records no
  further JS `Atomics.wait`, and the `node` realm answers no evaluate. Rifty
  prints no Rolldown panic.
- Why a loud throw shows as a hang: the call runs inside the wasm
  `thread-spawn` import. emnapi catches the throw, prints its stack and returns
  EAGAIN to wasm (binding's emnapi source, `threadSpawn`), so no exception
  reaches guest JS. Rifty's stack is cut at 10 frames; the `threadSpawn ←
  wasm-function` frames are seen in the Node run below. There tokio's
  multi-thread runtime panics on the refused spawn.
- Real Node v24.16.0, same tree, `NAPI_RS_FORCE_WASI=1`, a `-r` preload that
  subclasses `Worker` (`EXP=throw`: the constructor throws; `EXP=delay`: the
  Worker entry `Atomics.wait`s 5 s before importing the real one):
  - `EXP=throw`, `require` or `vite --version`: Node also hangs (killed by an
    8 s timeout, exit 124). It prints `Rolldown panicked … tokio …
    multi_thread/worker.rs … OS can't spawn worker thread: Resource temporarily
    unavailable (os error 6)`.
  - Pass-through preload (`EXP=none`), the `require`: ≈0.1 s wall (2 runs).
  - `EXP=delay`, the `require`: ≈0.1 s wall (2 runs). In both modes the process
    exits before any Worker reports `online`, so at load the creator does not
    wait synchronously on its starting thread: this is not
    `worker-threads-prompt-start-atomics-wait`. The build path is not measured.
- In Node the hang is upstream's reaction to a refused spawn. In rifty that is
  inferred, not measured: rifty prints no Rolldown panic, and where rifty's
  hang sits after EAGAIN (tokio panic lost, or a wasm-level wait the JS hook
  cannot see) is unexplained. Open question for this item: after the throw is
  fixed, re-run with the spawn refused on purpose; if rifty still prints no
  panic, that silent stderr is a second divergence and gets its own item. The
  throw is the divergence this item owns.
- Affected range. Binding loaders from the npm tarballs:
  `@rolldown/binding-wasm32-wasi` 1.2.13 passes SAB in workerData, 1.2.12 does
  not (1.2.18, 1.3.0 and 1.3.4 also checked: SAB). Which binding a vite install
  gets is decided by `rolldown`'s `optionalDependencies`: rolldown 1.2.0/1.2.1
  declare binding 1.2.0/1.2.1 (no SAB), 1.2.2–1.2.18 declare no WASI binding at
  all (a different failure, not run), 1.2.19 and 1.3.x declare their own
  version (SAB). vite 8.2–8.4 declare `rolldown ~1.2.0`…`~1.3.4`, so a fresh
  install resolves 1.2.19 or 1.3.x: SAB. Only 8.4.1 was run; 8.2–8.4.0 are
  inferred. The same napi-rs loader template (SAB `crashFlag`) is in
  `@oxc-parser/binding-wasm32-wasi` 0.161.0,
  `@oxc-transform/binding-wasm32-wasi` 0.161.0 and
  `@rspack/binding-wasm32-wasi` 2.3.6: read, not run.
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
