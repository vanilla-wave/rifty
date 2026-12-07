---
area: runtime-js
status: draft
title: import() in source built through a passed or aliased Function resolves from the calling module, as in Node
created: 2026-12-07
why: since ADR-0171 §Corrections 2026-12-07 every module sees one `Function`; only a `Function` at exactly the shapes of parity `modules/function-import-base-across-modules` carries its module's import() base, so `import()` in source built through any other path rejects where Node resolves it
user_story: As a developer whose package builds an importer through a `Function` held in a variable or received from another module, I want `import()` in it to load the module Node loads, but today that `import()` rejects with `NotImplementedError('module-loader.function-constructor-passed')`
sources: [ADR-0171, docs/public/compat/modules.md, tests/conformance/modules/function-identity-ceilings.test.ts]
code: [packages/runtime-js/src/module-loader/function-import-routing.ts, packages/runtime-js/src/module-loader/cjs.ts, packages/runtime-js/src/module-loader/esm.ts]
---

## Context

Measured 2026-12-07, Node v24.16.0 linux-x64 vs rifty in-process loader (conformance
`function-identity-ceilings`, oracle live over the same files; `a/` and the entry dir each hold
an `x.mjs` exporting its dir name; body `return import('./x.mjs')…`):

| row | Node | rifty |
|---|---|---|
| `new a.F(src)` in main (`a.F` = a's `Function`) | main-dir | `function-constructor-passed` |
| `a.buildWith(Function, src)` → `new C(src)` in a | a-dir | same |
| in a: `const F = Function; new F(src)` | a-dir | same (equalled Node before ADR-0171 §Corrections) |
| in a: `(0, Function)(src)` | a-dir | same (equalled Node before) |
| ESM `new m.F(src)` in main | main-dir | same |
| `a.bound(src)` in main (`a.bound = Function.bind(null)`) | main-dir | same |
| in a: `class extends Function { constructor(s) { super(s) } }`, `new` in main | a-dir | same (equalled Node before) |
| in ESM a: `eval('new Function(' + JSON.stringify(src) + ')')` | a-dir | same (equalled Node before) |
| in a: `const B = Function.bind(null); B(src)` | a-dir | same (equalled Node before) |
| in a: `const { apply } = Reflect; apply(Function, null, [src])` | a-dir | same (equalled Node before) |
| in a: `Function['call'](null, src)` | a-dir | same (equalled Node before) |
| in a: `Function.call.call(Function, null, src)` | a-dir | same (equalled Node before) |

Node's base is the module whose code calls the constructor (V8: the top frame's script),
not the module the `Function` value came from. Before the correction rifty answered the first,
second, fifth and sixth rows silently wrong (the base of the module that bound its own proxy).
A body without `import` works through any path, as Node. Compat ❌: `modules.md` §Known
limitations (`module-loader.function-constructor-passed`).

## Decisions

- 2026-12-07 manager (option H, ADR-0171 §Corrections): one `Function` value over per-module
  identity. Cost, a class not a list: a construct call that runs in the module writing `Function` but reaches the constructor through a followed value — alias, stored `bind`, a value passed inside the module, destructured `Reflect`, `(0, Function)`, subclass `super`, text inside an ESM direct `eval` — equalled Node at `main` (there the base was the module that writes `Function`) and is `function-constructor-passed` now when the body carries `import()` (rows 3, 4, 7–10). The user may overturn. Kill
  condition: a real package on such a path, or a stackless way to know the calling module.
- 2026-12-07 manager: the routed shapes are exactly the parity case's rows; every other spelling
  (computed member, optional chain, bind as tag, compositions — rows 11, 12) is this ceiling; a
  new shape only for a real package, with its row.
- 2026-12-07 manager: no base read from the guest's stack, by analogy with the user's removal of
  DEP0169 caller detection (`docs/adr/README.md` §Corrections, 0574 §4 note 2026-11-24).

## Question

Which route, if any: wider static alias tracking (reaches in-module aliases and `(0, Function)`,
not values passed between modules)? Settled by a real package that needs it.

Owner: runtime-js module-loader. Trigger: a real package building import()-bearing source
through an aliased or passed `Function` (none in the repo's `node_modules` 2026-12-07; the
hits there — playwright-core `coreBundle.js:8245`, tinypool `utils-B--2TaWv.js:6` — are in place).
