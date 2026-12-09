---
area: runtime-js
status: draft
title: The ESM import-binding rewriter's scope analysis disagrees with JavaScript's — a `var` in a nested block (and its kin) does not shadow an import
created: 2026-12-09
epic: isolate-guest-modern-code
why: rifty rewrites each read/write of an imported name to a namespace access unless a local binding shadows it; its scope model misses function-scoped `var`s declared inside nested blocks (and a parameter's TDZ), so the guest reads the import where Node reads the local (silent), and a write there goes to the import — ignored for a named import, `ReferenceError` for a namespace import (@react-pdf/renderer 4.9.2 stops at load)
user_story: As a developer running an ES module (or `require` of one) whose code declares `var x` inside a block of a function while the module imports `x`, I want `x` to be the local as in Node, but today the guest reads the import, or throws `ReferenceError: Invalid left-hand side in assignment` when `x` is a namespace import written to
sources: [docs/backlog/runtime-js/reference/esm-import-binding-scope/README.md, docs/backlog/distribution/reference/document-generator-probe/README.md, docs/public/compat/modules.md, docs/adr/runtime-js/0009-ast-based-esm-transform.md]
code: [packages/runtime-js/src/module-loader/esm-declaration-plan.ts, packages/runtime-js/src/module-loader/esm-ast.ts]
---

## Context

Found by the document-generator probe (2026-12-09, branch at 59468b802, loader = `main`
417c711b6; isolate-host sandbox `exec` vs live Node v24.16.0): @react-pdf/renderer 4.9.2 (10.8 M
weekly) stops at load, both as `require` of the package and from a `.mjs`:
`@react-pdf/reconciler/lib/reconciler-23.js` does `if (…) { var n = function e() {…} } else n = {}`
(the shape of rollup's `getAugmentedNamespace`; attribution by shape) in a module that has
`import * as n from "scheduler"` → guest `ReferenceError: Invalid left-hand side in assignment`
(the `n = {}` rewritten to the namespace access). Minimal (x.mjs `export const x = 1`):
`import * as n from './x.mjs'; function l(c) { if (c) { var n = 1; } else n = {}; return n; }
console.log(typeof l(0));` — Node `object`, guest that `ReferenceError`. Its silent form:
`… function l(c) { if (c) { var n = 1; } return n; } console.log(l(0));` — Node `undefined`,
guest the namespace object, exit 0.

The class, table `reference/esm-import-binding-scope/` (`cases.mjs`, `run.mjs`, `results.json`;
one sandbox, every case as `.mjs` and as `require(esm)` from a `.cjs`, the two forms agree on every
case): 47 binding forms — **23 `= Node`, 23 silent, 1 loud**. Every miss is a function-scoped
binding declared inside a nested block or a parameter list: `var` in a block / `if` branch (taken
or not, named or namespace import) / loop body / `for` head / `for (var … in|of)` /
`try`-`catch`-`finally` blocks, `var` destructuring in a block, the same inside arrows, nested
functions, methods, class field initializers, static blocks, generators and async functions; and a
default parameter that reads a later parameter (Node's TDZ `ReferenceError`; the guest reads the
import). A write in those positions goes to the import: a named import is left unchanged with no
throw (the S-b mechanism), a namespace import throws `ReferenceError` (the one loud row). `var` in a
`switch` case, `var` declared after its use at function level, block function/class declarations,
`catch` parameters, class and function expression names, parameters, labels, `let`/`const` in
blocks are `= Node`.

In the table, not this class: `arguments` stays mapped to a parameter (silent; sloppy module code,
`runtime-js/esm-module-code-sloppy-mode` — the likely common root of that row and of S-b); a parse
error's report reads `ModuleLoadError: Failed to parse ESM source …` with acorn's message where Node
prints `SyntaxError` with V8's (exit 1 both; `runtime-js/module-compile-error-node-syntax-error`).
Same rewriter, another defect: `runtime-js/esm-import-binding-asi`.

Compat: `modules.md` §Known limitations said "Same-name local shadowing of imported bindings is
handled correctly"; corrected 2026-12-09 to the measured forms, pointing here (no ❌ table row: the
gap is a sub-case of "ESM live bindings"). Every host by source (one runtime-js loader, ADR-0009);
measured on the isolate host only.

The fix must come as **one scope model** (JavaScript's: var/function scopes vs block scopes,
parameter scope with TDZ, Annex-B-free strict module code) proved by this table, grown by a
generated corpus (binding form × nesting × read/write position), not as a patch per row.
Sibling: a write to an import binding does not throw (`runtime-js/esm-import-binding-write-no-throw`).

| form | verdict | Node | guest |
|---|---|---|---|
| var in nested block, read after | silent | `r=1` | `r=IMPORT` |
| var in if-branch not taken, read | silent | `r=undefined` | `r=IMPORT` |
| var in if-branch, write in else | silent | `r=2` | `r=IMPORT` |
| namespace: var in if-branch, write in else (react-pdf) | loud | `r=object ns=string` | `r!ReferenceError ns=string` |
| namespace: var in if-branch not taken, read | silent | `r=undefined` | `r=object` |
| var in for head | silent | `r=2` | `r=IMPORT` |
| for (var … in) | silent | `r=a` | `r=IMPORT` |
| for (var … of) | silent | `r=7` | `r=IMPORT` |
| for (var [x] of …) destructuring | silent | `r=23` | `r=IMPORT` |
| var in while body | silent | `r=3` | `r=IMPORT` |
| var in switch case, write in default | = Node | `r=5` | `r=5` |
| var in try block | silent | `r=6` | `r=IMPORT` |
| var in catch block | silent | `r=7` | `r=IMPORT` |
| var in finally block | silent | `r=8` | `r=IMPORT` |
| var after its use (hoisting), read | = Node | `r=undefined,9` | `r=undefined,9` |
| var after its use (hoisting), write | = Node | `r=10 import=IMPORT` | `r=10 import=IMPORT` |
| function declaration in a block, read outside (strict: block-scoped) | = Node | `r=string` | `r=string` |
| function declaration in a block, call inside | = Node | `r=11` | `r=11` |
| function declaration hoisted in its function | = Node | `r=12` | `r=12` |
| catch parameter | = Node | `r=13` | `r=13` |
| catch parameter, destructured | = Node | `r=14` | `r=14` |
| class declaration | = Node | `r=15` | `r=15` |
| class declaration in a block, read outside | = Node | `r=string` | `r=string` |
| class expression inner name | = Node | `r=function` | `r=function` |
| named function expression own name | = Node | `r=function` | `r=function` |
| parameter | = Node | `r=18` | `r=18` |
| default parameter reads a later parameter (TDZ) | silent | `r!ReferenceError` | `r=IMPORT` |
| default parameter vs body var (separate scopes) | = Node | `r=IMPORT,1` | `r=IMPORT,1` |
| arrow default parameter | = Node | `r=36` | `r=36` |
| destructured parameter | = Node | `r=20` | `r=20` |
| rest parameter | = Node | `r=2` | `r=2` |
| var array destructuring in block | silent | `r=21` | `r=IMPORT` |
| var object pattern with default in block | silent | `r=39` | `r=IMPORT` |
| let destructuring in block, read outside | = Node | `r=IMPORT` | `r=IMPORT` |
| const in a block, read outside | = Node | `r=IMPORT` | `r=IMPORT` |
| let in for-of head, read outside | = Node | `r=IMPORT` | `r=IMPORT` |
| label of the same name | = Node | `r=IMPORT` | `r=IMPORT` |
| arguments vs a parameter (strict: unmapped; sloppy-mode item) | silent | `r=25,1` | `r=0,1` |
| let in a block, TDZ typeof | = Node | `r!ReferenceError` | `r!ReferenceError` |
| nested arrow reads a block var of its function | silent | `r=undefined` | `r=IMPORT` |
| nested arrow: var in block in the arrow | silent | `r=26` | `r=IMPORT` |
| nested function: inner var in block, outer read | silent | `r=32,string` | `r=IMPORT,string` |
| object method: var in block | silent | `r=28` | `r=IMPORT` |
| class field initializer: var in block | silent | `r=30` | `r=IMPORT` |
| class static block: var in block | silent | `r=31` | `r=IMPORT` |
| generator: var in block | silent | `r=35` | `r=IMPORT` |
| async function: var in block | silent | `async=37` | `async=IMPORT` |
| module top level: var redeclaring an import | = Node | `exit 1: SyntaxError: Identifier 'x' has already been declared` | `exit 1: ModuleLoadError: Failed to parse ESM source for /workspace/c47.mjs: Identifier 'x' has already been declared (5:6)` |
