---
area: runtime-js
status: draft
title: ESM link errors use Node's text; concurrent roots evaluate in Node's order
created: 2026-10-25
why: link-error messages name absolute ids and one generic reason where Node names the specifier and the specific cause; concurrent roots over a shared awaiting module evaluate in preparation order where Node keeps import order
user_story: As a developer whose ESM import fails to link, I want the same error text as in Node, but today rifty names absolute ids and one generic reason.
blocked_by: []
sources: [ADR-0348, PR-158-salvage-probe-2026-10-25]
code: [packages/runtime-js/src/module-loader/esm-job.ts, packages/runtime-js/src/module-loader/esm-job-state.ts, packages/runtime-js/src/module-loader/esm-job-evaluation.ts, packages/runtime-js/src/module-loader/esm-job-linker.ts, packages/runtime-js/src/module-loader/esm-declaration-plan.ts]
---

## Context

Salvaged from PR #158 (2026-07-19 audit draft); re-verified on main
`7d038adb0` against Node v24.16.0 (probes = uncommitted scratch vitest).
Most of the original draft is closed by the ADR-0348 job graph: link phase `linkPreparedGraph`
(`esm-job-linker.ts:192`) rejects missing named/default imports and
re-exports before effects; TDZ, star fixed point, ambiguity exclusion,
same-binding convergence, SCC order, sticky evaluation-error identity,
one-time bodies and top-level-await rejection (sync and in a cycle; probe
only, no test) match Node (`esm-job-regressions.test.ts`, parity
`modules/require-esm-cycle`, `modules/require-esm-evaluation-error`).

Residuals:

2. Link-error text: one message for every cause
   (`esm-job-linker.ts:147-155`). Node: missing export names the request
   specifier (rifty: absolute id + `(imported by …)`); ambiguity →
   `contains conflicting star exports for name 'x'`; re-export-only cycle →
   `Detected cycle while resolving name 'x' in './b.mjs'` (rifty returns
   `null` at `:100`). TDZ `ReferenceError` names the export key
   (`esm-job-state.ts:283`) or, for a source ES module, the exporter's local
   via its slot getter (`esm-declaration-plan.ts:195`; `export { loc as t }` →
   `'loc'`, 2026-12-09) where Node names the
   importer's local binding.
3. Nested star ambiguity: V8 resolves `export * from './amb.mjs'` +
   `export * from './x3.mjs'` order-dependently (namespace `{x:3}`, named
   import throws naming `./amb.mjs`); rifty follows the spec
   (`esm-job-linker.ts:139`). Low value; record before claiming parity.
4. Repeat import after a link error: Node import path rethrows the cached
   error; rifty retries (ADR-0348 D1 "link failures remain retryable"). An
   ADR-0348 question, not this item's to flip silently.
5. Concurrent roots over a shared top-level-await module, one root's
   preparation slower (`ts-esm`: `ra.ts` imports `s.ts` and a 3000-line
   `big.ts`, `rb.ts` imports `s.ts`; `Promise.all([import ra, import rb])`):
   Node v24.16.0 (tsx) `s0,s1,ra,rb` 5/5, also with an async `load` hook
   delaying ra 4–30 ms; rifty `s0,s1,rb,ra` (main and PR
   esm-tla-cycle-and-exit alike, 10/10): the root prepared first evaluates
   first. Node loads a graph's modules synchronously in its link
   (`ModuleJobBase.syncLink`), so only root loads interleave; rifty prepares
   every module asynchronously. Delivered part: an `import()` of a module
   another graph prepares evaluates after that graph (matrix
   `diamond+<m>@6ms`). Open: an `import()` of a module a slower graph
   reaches only later evaluates first (`diamond+d@6ms
   [c:tla-throw,d:tla-throw]`, the 12 orders where a is prepared after d's
   import, a > 6 ms; declared per cell, the matrix's delays on a virtual
   clock; on real timers these cells were red or not by load, 2–17 of 24,
   while Node's answer held 40/40 under load). Importers of a module already started resume
   in the order they reached it (unit `esm-job-concurrency`, parity g11).
6. Resume order after an awaiting module settles. Node runs the gathered
   ancestors sorted by `[[AsyncEvaluationOrder]]`, synchronously, and
   settles `import()` promises after them: `R → G, B`, `G → A → s`, `B → s`,
   s `await null` → Node `s,A,G,B`, rifty `s,A,B,G` (main `s,B,A,G`);
   `import(c → s)` then `import(s)` while s awaits → Node `c,is`, rifty
   `is,c`; `import(b)`, `import(a)` of a pending cycle's member and root →
   Node in call order, rifty the root's first (a member settles a tick
   after its root). Rifty resumes each importer on a promise reaction in the
   order it reached the module (PR esm-tla-cycle-and-exit review, 2026-12-09).
7. Re-import after a failed link. Node keeps the jobs whose own link
   finished (an importer whose dependency was still on the link stack counts
   as linked) and a later import reaches them without linking them again;
   rifty drops the failed graph and walks it again. `R → a → b → c → a, d`,
   `b → missing-b`, `c → missing-c`: `import(R)`, `(a)`, `(b)` all
   `missing-c` on both; then `import(c)`: Node `missing-c` (a kept), rifty
   `missing-b` (main alike). 16 cycle groups of the ESM graph matrix
   (`pnpm test:esm-graph-matrix`), declared in `esm-graph-matrix-cli.ts`.
   **Right on main in these orders, wrong since PR esm-tla-cycle-and-exit**
   (14 cells; main is order-dependent and wrong in the other orders and
   neighbouring cells of the class, which the PR removes; manager decision
   2026-12-09: declared, not fixed there):
   - `diamond-cycle [a:missing,b:missing]`, the 12 orders where a's
     preparation finishes before b's (a0,b4,c8,d12; a0,b4,c12,d8;
     a0,b8,c4,d12; a0,b8,c12,d4; a0,b12,c4,d8; a0,b12,c8,d4; a4,b8,c0,d12;
     a4,b8,c12,d0; a4,b12,c0,d8; a4,b12,c8,d0; a8,b12,c0,d4; a8,b12,c4,d0):
     Node `R=missing:a a=missing:a b=missing:b`, head `… b=missing:a`
     (main in the other 12: `R=missing:b`).
   - `diamond-cycle+require-c [a:missing,b:missing]` (sync): Node
     `c=missing:a R=missing:a a=missing:a b=missing:b`, head `… b=missing:a`.
   - `diamond-cycle+require-c [b:syntax,c:missing]` (sync): Node
     `c=missing:c R=syntax:b`, head `c=missing:c R=missing:c`.
   Matching needs a mark that survives the failed graph's rollback (linked:
   skip its subtree when selecting a later graph's error). Node's state after such a partial
   link is unsound: from the operation after it Node v24.16.0 throws
   `ERR_INTERNAL_ASSERTION` or an internal `TypeError` (the matrix compares
   operations up to there), and in 8 groups aborts in V8
   (`Module::Evaluate` check, `import(b)` after a TLA-throw cycle failed;
   excluded).
8. Open, no repro: a job a rolled-back graph hands to another observing
   graph (`rollbackAsyncGraph`) gets no `ownerLinked` from its new owner, so
   an `import()` of it would not wait for that owner's link. No matrix cell
   reds it (PR esm-tla-cycle-and-exit review, 2026-12-09).

Namespace reflection over TDZ bindings (`Object.keys(ns)`) is owned by
`runtime-js/cjs-esm-static-named-exports`. Compat `modules.md` "ESM cycles"
row is ⚠️ for the TDZ naming in residual 2. Delivered: a cycle root's error
shared by every member (`[[CycleRoot]]`, parity `modules/esm-cycle-root-async`);
a graph's error chosen by Node's link order whatever order preparations
finish in, an unresolvable import counted at its place in its module's
imports, an evaluation error failing waiting importers at once, importers
before the module's own `import()`s (ESM graph matrix; parity
`modules/esm-preparation-errors`, `modules/esm-evaluation-rejection-order`);
a re-`import()` of a refused `require()`'s module waits for the evaluation
its own first `import()` started (matrix `diamond+require-*+slow-*`).

## Question

Which link-error texts are in scope? Settled at PICKUP with Node RED parity
for residual 2; 3–7 need a recorded decision before any parity claim.
