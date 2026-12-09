---
area: runtime-js
status: draft
title: Direct eval in an ES module does not see the module's import bindings
created: 2026-12-09
why: `import { x } from './b.mjs'; eval('x')` returns the import in Node; rifty throws `ReferenceError: x is not defined` because imports exist only as rewritten source text, never as bindings eval code can resolve
sources: [docs/public/compat/modules.md]
code: [packages/runtime-js/src/module-loader/esm-import-references.ts, packages/runtime-js/src/module-loader/esm-declaration-plan.ts, packages/runtime-js/src/module-loader/direct-eval-import.ts]
---

## Context

Found beside PR `t3/esm-import-binding-as-node`; probed 2026-12-09, temporary
parity case, Node v24.16.0. Entry imports `x` (named) and `* as n` from
`b.mjs` (`export const x = 1`):

```
- eval('x') → 1        eval('n.x') → 1
+ ReferenceError: x is not defined    ReferenceError: n is not defined
```

Mechanism: the loader rewrites each import reference in the module source to
`(__mN().name)` (`esm-declaration-plan.ts:220`); a direct `eval`'s string is
rewritten only for `import()` (`direct-eval-import.ts`), identifiers naming an
import are not, and no `x`/`n` binding exists in the module function's scope. Every host. Loud
(`ReferenceError`), not silent, unless a global of that name exists — then
eval reads the global (inferred from the mechanism, not probed). Compat ❌ `docs/public/compat/modules.md` §Known
limitations.

## Next

Owner runtime-js; trigger: a package evaluating code that names an import
through direct `eval`. Parity case first (read, TDZ, write → `TypeError`,
shadowing inside the eval'd code).
