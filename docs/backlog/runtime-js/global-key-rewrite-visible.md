---
area: runtime-js
status: draft
title: "The global-key rewrite stays invisible: V8 messages name the written member"
created: 2026-11-23
why: "`new global[k]()` reports `global[__riftyGlobalKey(...)] is not a constructor`; Node: `global[k] is not a constructor`"
sources: [docs/public/compat/modules.md, docs/backlog/runtime-js/reference/pr-425-final-green.json]
code: [packages/runtime-js/src/module-loader/global-write-key.ts, packages/runtime-js/src/module-loader/cjs-source-rewrite.ts]
---

## Context

Found by the PR #425 cross-review (round 1), reproduced 2026-11-23 (isolate
`runCode` vs Node v24.16.0, a file `require`d from `-e`). Its `Function` rows are
fixed 2026-12-07 (ADR-0171 §Corrections: a value-position `Function` is no longer
rewritten): shorthand `{ Function }` columns (corpus row `throw-in-shorthand-function`,
`1:63` as Node) and `Function.foo is not a function` (parity
`modules/function-identity-across-modules-*` row `message`).

What stays, measured 2026-12-07 (in-process loader, CJS): `const k = 'Xq' + Math.random();
new global[k]()` → rifty `global[__riftyGlobalKey(...)] is not a constructor`, Node
`global[k] is not a constructor`. V8 builds the message from the rewritten source text
(ADR-0444 key check); that line's columns and `fn.toString()` show the helper too
(`modules.md`).

Fault class `provenance-lie` at the rewrite boundary.

Owner: runtime-js (module loader, global-key check). Trigger: an agent misled
by a message or column on a line holding a computed global read.

## Challenge

challenge: 2026-11-23 — finding capture; no premise critic (README §Challenge)
