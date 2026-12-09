---
area: runtime-js
status: draft
title: ESM module code runs in sloppy mode, with an object top-level `this` and a global `this` in an unbound call
created: 2026-09-23
why: ESM code is always strict with `this` undefined; rifty compiles module bodies as sloppy `new Function`, so undeclared writes create globals and `this` checks (UMD wrappers, receiver guards) see an object
sources: [docs/backlog/runtime-js/reference/builtin-static-names-prototype-methods-final-green.json, docs/public/compat/modules.md]
code: [packages/runtime-js/src/module-loader/esm-job-preparation.ts]
---

## Context

REV-12 discovery at the `runtime-js/reference/builtin-static-names-prototype-methods-evidence.md`
Final+GREEN review: an imported `cwd` is called with a receiver, so no
committed carrier makes an unbound call. Re-probed and widened at land
2026-09-23 on `t3code/vitest-run-browser` (Node v24.16.0; temporary parity
case `kind: 'esm'`, `pnpm test:parity <case>`). `lib.mjs` exports
`who() { return this === undefined ? 'undefined' : this === globalThis ? 'global' : typeof this }`,
`strictLib()` (`undeclaredLibVar = 1` in try/catch) and `libThis = typeof this`;
the entry imports them, calls `who()`, `const alias = who; alias()`, does
the same undeclared write and an IIFE `this` check:

```
- {"direct":"undefined","alias":"undefined","nsCall":"ns","strictLib":"ReferenceError","libThis":"undefined","entryStrict":"ReferenceError","plain":"undefined"}
+ {"direct":"object","alias":"global","nsCall":"ns","strictLib":"sloppy","libThis":"object","entryStrict":"sloppy","plain":"object"}
```

Mechanism: the module body is compiled by `new Function` without a
strict directive (`esm-job-preparation.ts:100`, `:139`); the browser realm
shares it. Re-run 2026-12-09 on PR `t3/esm-import-binding-as-node`, which
calls an import with no receiver (`(0, __mN().name)()`): `direct` is now
`global` (was `object`, the namespace), as `alias`; strict callees (CJS
`'use strict'`, class methods, an ESM function's own `'use strict'`) equal
Node (corpus family `receiver`). What stays ≠ Node is the callee's sloppy body. Compat ❌ `docs/public/compat/modules.md` row
"ESM module code strict mode".

More strict-only rows, probed 2026-12-09 beside PR `t3/esm-import-binding-as-node`
(temporary parity case, Node v24.16.0; excluded from its import-binding corpus):

```
- n.x = 5 (import * as n)          → TypeError: Cannot assign to read only property 'x' of object '[object Module]'
+                                  → silent, n.x stays 1
- function f(a){arguments[0]=2;return a} f(1) → 1
+                                             → 2 (mapped arguments)
- (function g(){ g = 1; return typeof g })()  → TypeError: Assignment to constant variable.
+                                             → 'function' (write ignored)
```

## Next

Owner runtime-js; trigger: a package whose ESM path branches on `this` or
relies on strict-mode throws, or any module-loader transform unit.
Parity case first; `"use strict"` in the factory may break transform code
that relies on sloppy semantics — check before adopting.
