---
area: toolchain-build
status: draft
title: shared @riftydev runtime classes are duplicated per worker bundle → cross-realm class identity (Buffer instanceof) only holds via per-realm global reinstall
created: 2026-06-22
why: every `?worker&url` entry (kernel-worker-entry, dev-server-child-bootstrap, node-entry-bootstrap, real-vite-bootstrap) is self-contained, so `@riftydev/io`'s `Buffer` class (and any other shared runtime class) is emitted ONCE PER bundle. A `kind:'url'` child is `import()`ed INTO the kernel worker realm AFTER the pre-entry hook set `globalThis.Buffer` from the kernel-worker-entry copy — so the global Buffer ≠ the child's `require('buffer')` Buffer. etag (reads the global) then rejects a buffer express built → res.json crash. Patched per-realm (installBundleLocalBuffer), but that is whack-a-mole: every future child bundle must remember, and ANY shared class compared by identity across realms (instanceof) has the same latent hazard.
user_story: As a rifty maintainer I want one `@riftydev/io` Buffer class shared across worker bundles loaded into one realm, so cross-realm `Buffer.isBuffer`/`instanceof` is correct by construction — not by each child bundle remembering to reinstall the global.
sources: [ADR-0030, ADR-0071]
code: [apps/playground/vite.config.ts, apps/playground/src/workers/worker-runtime-globals.ts, apps/playground/src/workers/dev-server-child-bootstrap.ts, apps/playground/src/workers/node-entry-bootstrap.ts, apps/playground/src/workers/real-vite-bootstrap.ts]
---

## Context

Sibling of `runtime-js/worker-entry-process-globals-side-effect` — same ROOT (worker-chunk
realm hazards), different symptom. There it was a side-effect that LEAKS into another realm;
here it is a CLASS duplicated across bundles so identity (`x instanceof Buffer`,
`Buffer.isBuffer`) diverges between the realm's global and the realm's module loader.

PROD-only: in `pnpm dev` a child `import()` resolves `@riftydev/io` to the dev server's single
served ESM module URL → one class instance in the realm → no divergence. So the dev e2e is
blind to it; the build duplicates the class (verified: the `INSPECT_MAX_BYTES`/`allocUnsafeSlow`
Buffer markers appear in 4 separate worker chunks).

Current mitigation: `installBundleLocalBuffer()` in each `kind:'url'` child bootstrap pins
`globalThis.Buffer` to THAT bundle's copy (= the copy its loader's `require('buffer')` returns).
Correct + matches `runtime-js/worker-entry.ts`, but fragile (per-realm, Buffer-only).

## Options or Next

- **Dedup via a shared worker chunk.** `worker.rollupOptions.output.manualChunks` (or equivalent)
  puts `@riftydev/io` (at least its Buffer module) into ONE chunk imported by all worker entries;
  since children are `import()`ed into the kernel realm, a shared chunk → one class instance →
  the pre-entry global already matches. Removes the per-realm reinstalls. Verify: the Buffer
  marker collapses to ONE chunk in `dist/assets`. RISK: Vite worker/main chunk-sharing is finicky
  — must not break worker boot; gate behind the prod e2e + a `dist` module-graph assertion.
- **OR a build/lint assertion** that fails if a worker chunk carries a duplicated `@riftydev/io`
  Buffer class without a `globalThis.Buffer` reinstall — keeps the cheap deterministic guard even
  if dedup is deferred.

DoD (no partial delivery): pick dedup OR keep+harden per-realm; EITHER way (a) the Buffer marker
either collapses to one chunk OR every loader-bearing worker chunk reinstalls the global, asserted
deterministically on `dist`; (b) `tests/e2e-prod/buffer-realm-identity.spec.ts` stays green; (c) a
note in the CHANGELOG. Pure whack-a-mole removal (delete reinstalls without dedup) is NOT done.

## Measurement 2026-11-29 (PR #482, unit E review round 2)

Production Workbench (`pnpm build:playground`, static count of the generated `node:events` set and
of Node's `per_context/primordials.js` in the built chunks): 7 chunks each carry one copy of both.
The kernel-worker realm (where `node` runs) evaluates two of them: `quickjs-kernel-worker-host-*.js`
at worker start and the program's entry bundle (`node-entry-bootstrap-*.js`; the dev-server child's
`net-*.js` chunk) `import()`ed at `runEntry` before the program; the owner, ts-lsp and page copies
are each alone in their realm. A guest saw it: `process instanceof require('events')` false and
`EventEmitter.defaultMaxListeners = 27` not reaching `process` (Node: true / 27; program
`tests/integration/fixtures/node-events-copies.cjs`). Production Workbench 2026-11-30, PR #482 (one set
per copy) and main `0e6fe48a7` alike: `processIsEE`/`processChainCtorIsEE` false, `viaProcessCtor`/
`processMax` 10 (Node true, true, 27, 27); `fs.watch` watchers and streams are the program's
`EventEmitter` (pinned, `tests/e2e-prod/node-events-copies.spec.ts`).

Tried and withdrawn, PR #482 rounds 2–3: a realm-wide authority — the first copy publishes its
primordials and its node:events in non-configurable `Symbol.for` slots (ADR-0581 §3's mechanism), a
later copy takes them. It made those rows Node's and caused three regressions, because the shared set
keeps the first copy's bindings:
- `new EventEmitterAsyncResource().asyncResource instanceof require('async_hooks').AsyncResource` false
  (production Workbench, two bundles in Node);
- `buffer.INSPECT_MAX_BYTES = 1` not reaching `emit('error', buf)`'s message (two bundles);
- the active process read by the first copy's lookup (`setActiveNodeProcessBootstrap` in the second:
  the warning and a captured rejection went to the parent; two bundles, reachability on COI not shown).
Also: slots trusted by shape, names without a version check, a second copy evaluated after a guest
replaced `Symbol.for` not loading (simulation). 8c (`runtime-js/stream-core-node-sources`) on browser
hosts needs this item first.
Not measured: `process` as the emitter past its limit in that realm (the host copy's bindings).
The isolate guest is one bundle; the SDK, by code reading, one copy per realm.

## Reversibility

REVERSIBLE — bundling/chunking + a test; no public API or wire-format change. The per-realm
`installBundleLocalBuffer()` reinstalls stay as defence-in-depth until dedup lands and is proven.
