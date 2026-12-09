---
area: runtime-js
status: draft
title: The ESM import-binding rewriter's scope analysis disagrees with JavaScript's — a `var` in a nested block (and its kin) does not shadow an import
created: 2026-12-09
why: rifty rewrites each read/write of an imported name to a namespace access unless a local binding shadows it; its scope model misses function-scoped `var`s declared inside nested blocks (and a parameter's TDZ), so the import is read silently where Node reads the local, and a write there throws `ReferenceError` (@react-pdf/renderer 4.9.2 stops at load)
user_story: As a developer running an ES module (or `require` of one) whose code declares `var x` inside a block of a function while the module imports `x`, I want `x` to be the local as in Node, but today the guest reads the import (silent) or throws `ReferenceError: Invalid left-hand side in assignment`
sources: [docs/backlog/runtime-js/reference/esm-import-binding-scope/README.md, docs/backlog/distribution/reference/document-generator-probe/README.md, docs/public/compat/modules.md]
code: [packages/runtime-js/src/module-loader/esm-declaration-plan.ts, packages/runtime-js/src/module-loader/esm-ast.ts]
---

## Context

Found by the document-generator probe (2026-12-09, `main` 417c711b6, isolate-host sandbox `exec` vs
live Node v24.16.0): @react-pdf/renderer 4.9.2 (10.8 M weekly) stops at load, both as `require`
of the package and from a `.mjs`: `@react-pdf/reconciler/lib/reconciler-23.js` (rollup's
`getAugmentedNamespace`) does `if (…) { var n = function e() {…} } else n = {}` in a module that
has `import * as n from "scheduler"` → guest `ReferenceError: Invalid left-hand side in assignment`
(the `n = {}` rewritten to the namespace access). Minimal (x.mjs `export const x = 1`):
`import * as n from './x.mjs'; function l(c) { if (c) { var n = 1; } else n = {}; return n; }
console.log(typeof l(0));` — Node `object`, guest that `ReferenceError`. Its silent form:
`… function l(c) { if (c) { var n = 1; } return n; } console.log(l(0));` — Node `undefined`,
guest the namespace object, exit 0.

The class, table `reference/esm-import-binding-scope/` (`cases.mjs`, `run.mjs`, `results.json`;
one sandbox, every case as `.mjs` and as `require(esm)` from a `.cjs`, the two forms agree on every
case): 46 binding forms — **22 `= Node`, 23 silent, 1 loud**. Every miss is a function-scoped
binding declared inside a nested block or a parameter list: `var` in a block / `if` branch / loop
body / `for` head / `for (var … in|of)` / `try`-`catch`-`finally` blocks, `var` destructuring in a
block, the same inside arrows, nested functions, methods, class field initializers, static blocks,
generators and async functions; and a default parameter that reads a later parameter (Node's TDZ
`ReferenceError`; the guest reads the import). `var` in a `switch` case, `var` declared after its
use at function level, block function/class declarations, `catch` parameters, class and function
expression names, parameters, labels, `let`/`const` in blocks are `= Node`. Not this class but in
the table: `arguments` stays mapped to a parameter (sloppy module code,
`runtime-js/esm-module-code-sloppy-mode`); a parse error's report reads `ModuleLoadError: Failed to
parse ESM source …` where Node prints `SyntaxError` (exit 1 both).

Compat: `modules.md` §Known limitations said "Same-name local shadowing of imported bindings is
handled correctly" (corrected 2026-12-09 to point here). Every host by source (one runtime-js
loader); measured on the isolate host only.

The fix must come as **one scope model** (JavaScript's: var/function scopes vs block scopes,
parameter scope with TDZ, Annex-B-free strict module code) proved by this table, grown by a
generated corpus (binding form × nesting × read/write position), not as a patch per row.
Sibling: a write to an import binding does not throw (`runtime-js/esm-import-binding-write-no-throw`).

| group | form | verdict | Node | guest |
|---|---|---|---|---|
| S-a | var in nested block, read after | silent | `r=1` | `r=IMPORT` |
| S-a | var in if-branch not taken, read | silent | `r=undefined` | `r=IMPORT` |
| S-a | var in if-branch, write in else | silent | `r=2` | `r=IMPORT` |
| S-a | namespace: var in if-branch, write in else (react-pdf) | loud | `r=object ns=string` | `r!ReferenceError ns=string` |
| S-a | var in for head | silent | `r=2` | `r=IMPORT` |
| S-a | for (var … in) | silent | `r=a` | `r=IMPORT` |
| S-a | for (var … of) | silent | `r=7` | `r=IMPORT` |
| S-a | for (var [x] of …) destructuring | silent | `r=23` | `r=IMPORT` |
| S-a | var in while body | silent | `r=3` | `r=IMPORT` |
| S-a | var in switch case, write in default | = Node | `r=5` | `r=5` |
| S-a | var in try block | silent | `r=6` | `r=IMPORT` |
| S-a | var in catch block | silent | `r=7` | `r=IMPORT` |
| S-a | var in finally block | silent | `r=8` | `r=IMPORT` |
| S-a | var after its use (hoisting), read | = Node | `r=undefined,9` | `r=undefined,9` |
| S-a | var after its use (hoisting), write | = Node | `r=10 import=IMPORT` | `r=10 import=IMPORT` |
| S-a | function declaration in a block, read outside (strict: block-scoped) | = Node | `r=string` | `r=string` |
| S-a | function declaration in a block, call inside | = Node | `r=11` | `r=11` |
| S-a | function declaration hoisted in its function | = Node | `r=12` | `r=12` |
| S-a | catch parameter | = Node | `r=13` | `r=13` |
| S-a | catch parameter, destructured | = Node | `r=14` | `r=14` |
| S-a | class declaration | = Node | `r=15` | `r=15` |
| S-a | class declaration in a block, read outside | = Node | `r=string` | `r=string` |
| S-a | class expression inner name | = Node | `r=function` | `r=function` |
| S-a | named function expression own name | = Node | `r=function` | `r=function` |
| S-a | parameter | = Node | `r=18` | `r=18` |
| S-a | default parameter reads a later parameter (TDZ) | silent | `r!ReferenceError` | `r=IMPORT` |
| S-a | default parameter vs body var (separate scopes) | = Node | `r=IMPORT,1` | `r=IMPORT,1` |
| S-a | arrow default parameter | = Node | `r=36` | `r=36` |
| S-a | destructured parameter | = Node | `r=20` | `r=20` |
| S-a | rest parameter | = Node | `r=2` | `r=2` |
| S-a | var array destructuring in block | silent | `r=21` | `r=IMPORT` |
| S-a | var object pattern with default in block | silent | `r=39` | `r=IMPORT` |
| S-a | let destructuring in block, read outside | = Node | `r=IMPORT` | `r=IMPORT` |
| S-a | let in for-of head, read outside | = Node | `r=IMPORT` | `r=IMPORT` |
| S-a | label of the same name | = Node | `r=IMPORT` | `r=IMPORT` |
| S-a | arguments vs a parameter (strict: unmapped; sloppy-mode item) | silent | `r=25,1` | `r=0,1` |
| S-a | let in a block, TDZ typeof | = Node | `r!ReferenceError` | `r!ReferenceError` |
| S-a | nested arrow reads a block var of its function | silent | `r=undefined` | `r=IMPORT` |
| S-a | nested arrow: var in block in the arrow | silent | `r=26` | `r=IMPORT` |
| S-a | nested function: inner var in block, outer read | silent | `r=32,string` | `r=IMPORT,string` |
| S-a | object method: var in block | silent | `r=28` | `r=IMPORT` |
| S-a | class field initializer: var in block | silent | `r=30` | `r=IMPORT` |
| S-a | class static block: var in block | silent | `r=31` | `r=IMPORT` |
| S-a | generator: var in block | silent | `r=35` | `r=IMPORT` |
| S-a | async function: var in block | silent | `async=37` | `async=IMPORT` |
| S-a | module top level: var redeclaring an import | = Node | `exit 1: SyntaxError: Identifier 'x' has already been declared` | `exit 1: ModuleLoadError: Failed to parse ESM source for /workspace/c45` |
