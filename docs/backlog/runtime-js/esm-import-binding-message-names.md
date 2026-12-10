---
area: runtime-js
status: draft
title: V8 messages naming an imported binding show rifty's rewrite instead of the importer's name
created: 2026-12-09
why: calling, constructing or tagging a non-callable import reports `(0 , __m0(...).x) is not a function` where Node reports `x is not a function`; same class, message text leaks the loader rewrite
sources: [tools/node-parity-runner/cases/modules/esm-import-binding-corpus.ts, docs/public/compat/modules.md]
code: [packages/runtime-js/src/module-loader/esm-import-references.ts, packages/runtime-js/src/module-loader/esm-declaration-plan.ts]
---

## Context

Found by the import-binding corpus (PR `t3/esm-import-binding-as-node`); probed
2026-12-09, temporary parity case, Node v24.16.0. `b.mjs` exports `x = 1`,
`default`, `'x y'`; the entry imports them as `x`, `dflt`, `* as n`, `xy`:

```
- x() / new x() / x`a` / dflt() / n() / xy()
-   TypeError: x is not a function | x is not a constructor | x is not a function | dflt … | n … | xy …
+   TypeError: (0 , __m0(...).x) is not a function | __m0(...).x is not a constructor | (0 , __m0(...).x) is not a function
+              (0 , __m1(...).default) … | (0 , __m2(...)) … | (0 , __m3(...).x y) …
```

Mechanism: an imported identifier is rewritten to `(__mN().name)`, as a callee or tag
`(0, __mN().name)` (no receiver; `esm-declaration-plan.ts` `renderImportBinding`), and V8
prints the callee's source text (shapes re-run 2026-12-09).
Every host (rewrite is shared). Class and throw point equal Node; only
`e.message` (and stack header) differ. Corpus rows mask it via `errNamed`
(contexts callee, optional call, tag, new, method call). The TDZ message of a
cycle import is `runtime-js/esm-module-job-graph-parity` residual 2. Compat
⚠️ `docs/public/compat/modules.md` §Known limitations.

## Next

Owner runtime-js; trigger: a consumer matching on the message, or any rewrite
change in `esm-import-references.ts`. Drop the `errNamed` mask in the corpus
first (red), then decide the carrier.
