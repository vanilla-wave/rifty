---
area: runtime-js
status: draft
title: "`Reflect.construct(Function, [body], O)` with an `import()` body gives the function `O.prototype`, as in Node"
created: 2026-12-07
why: the routed constructor compiles an `import()`-bearing body without `newTarget`, so the function's prototype is `Function.prototype`, not `O.prototype` — a silent difference
sources: [tests/conformance/modules/function-identity-ceilings.test.ts, docs/public/compat/modules.md, ADR-0171]
code: [packages/runtime-js/src/module-loader/function-import-routing.ts]
---

## Context

Found by the PR #619 cross-review (round 3), measured 2026-12-07, Node v24.16.0 vs rifty
in-process loader (conformance `function-identity-ceilings` row `newTargetProto`, live oracle over
the same files): in module `a`, `Reflect.construct(Function, ["return import('./x.mjs')…"], O)`;
`Object.getPrototypeOf(f) === O.prototype` → Node `true`, rifty `false`. A body without `import`
equals Node. Also on the merge-base of PR #619 (pre-existing).

Mechanism: `routeOrCompile` (`function-import-routing.ts`) compiles the rewritten body through
`RealFunction(helper, source)` and returns that function; the `construct` trap's `newTarget`
reaches only the unrouted fallback. Compat ⚠️: `modules.md` §Known limitations.

Owner: runtime-js module-loader. Trigger: a real package constructing `Function` with a
`newTarget` and an `import()` body (none known 2026-12-07).

## Challenge

challenge: 2026-12-07 — finding capture; no premise critic (README §Challenge)
