---
area: runtime-js
status: draft
title: A write to an imported binding does not throw in rifty's ES modules — Node throws `TypeError`
created: 2026-12-09
epic: isolate-guest-modern-code
why: an import binding is immutable; Node throws `TypeError` on every write form, the guest runs on with no throw and the import unchanged (a write to the namespace binding itself throws `ReferenceError` instead)
user_story: As a developer whose ES module writes to an imported name by mistake (`x = …`, `x++`, `[x] = …`), I want Node's `TypeError`, but today rifty runs on as if the write happened nowhere
sources: [docs/backlog/runtime-js/reference/esm-import-binding-scope/README.md, docs/backlog/distribution/reference/document-generator-probe/README.md, docs/public/compat/modules.md]
code: [packages/runtime-js/src/module-loader/esm-declaration-plan.ts, packages/runtime-js/src/module-loader/esm-job-preparation.ts]
---

## Context

Found by the document-generator probe (2026-12-09, branch at 59468b802, loader = `main`
417c711b6; isolate-host sandbox `exec` vs live Node v24.16.0), table
`reference/esm-import-binding-scope/` (group S-b; every case as `.mjs` and as `require(esm)`, the
forms agree). x.mjs `export const x = 'IMPORT'`; `import { x } from './x.mjs'; let r = 'no throw';
try { x = 5 } catch (e) { r = e.constructor.name } console.log(r, x);` — Node `TypeError IMPORT`,
guest `no throw IMPORT`.

16 forms — 3 `= Node`, 12 silent, 1 loud. Silent (Node `TypeError`, the guest no throw, import
unchanged): `=`, `+=`, `&&=` (writing), `++`, `--`, array and object destructuring targets,
`for (x of …)`, `for (x in …)`, a write inside a nested function, a namespace member write
(`n.x = 5`), and a write at module top level with no `try` (Node exit 1 `TypeError: Assignment to
constant variable.`, guest exit 0). Loud, another class: assigning the namespace binding itself
(`n = {}`): Node `TypeError`, guest `ReferenceError` (`Invalid left-hand side in assignment`).
`= Node`: `||=` on a truthy import and `??=` on a non-nullish one (no write in either), `delete x`
(a parse-time `SyntaxError` in Node; the guest's report reads `ModuleLoadError` with acorn's
message, `runtime-js/module-compile-error-node-syntax-error`). The table records the error class
only; Node's message is recorded for the top-level row alone.

Module code is strict in Node in every case. The guest compiles module bodies sloppy
(`runtime-js/esm-module-code-sloppy-mode`, compat `modules.md` "ESM module code strict mode" ❌),
where a write to a getter-only namespace property is ignored — the likely mechanism, by source, not
isolated. A fix needs Node's error class and message for every form above.

Compat: `modules.md` §Known limitations names it since 2026-12-09 ("ESM live bindings" ✅ covers
reads). Every host by source; measured on the isolate host only. Sibling:
`runtime-js/esm-import-binding-scope` (S-a).

| form | verdict | Node | guest |
|---|---|---|---|
| = (named) | silent | `r!TypeError import=IMPORT` | `r=no throw import=IMPORT` |
| = (namespace binding) | loud | `r!TypeError import=object` | `r!ReferenceError import=object` |
| namespace member = | silent | `r!TypeError import=IMPORT` | `r=no throw import=IMPORT` |
| compound += | silent | `r!TypeError import=IMPORT` | `r=no throw import=IMPORT` |
| \|\|= on a truthy import (no write) | = Node | `r=no throw import=IMPORT` | `r=no throw import=IMPORT` |
| ??= on a non-nullish import (no write) | = Node | `r=no throw import=IMPORT` | `r=no throw import=IMPORT` |
| &&= (writes) | silent | `r!TypeError import=IMPORT` | `r=no throw import=IMPORT` |
| ++ postfix | silent | `r!TypeError import=IMPORT` | `r=no throw import=IMPORT` |
| -- prefix | silent | `r!TypeError import=IMPORT` | `r=no throw import=IMPORT` |
| array destructuring target | silent | `r!TypeError import=IMPORT` | `r=no throw import=IMPORT` |
| object destructuring target | silent | `r!TypeError import=IMPORT` | `r=no throw import=IMPORT` |
| for (… of) target | silent | `r!TypeError import=IMPORT` | `r=no throw import=IMPORT` |
| for (… in) target | silent | `r!TypeError import=IMPORT` | `r=no throw import=IMPORT` |
| delete of the binding (strict: SyntaxError at parse) | = Node | `exit 1: SyntaxError: Delete of an unqualified identifier in strict mode.` | `exit 1: ModuleLoadError: Failed to parse ESM source for /workspace/c61.mjs: Deleting local variable in strict mode (5:15)` |
| write inside a nested function | silent | `r!TypeError import=IMPORT` | `r=no throw import=IMPORT` |
| write at module top level (no try) | silent | `exit 1: TypeError: Assignment to constant variable.` | `import=IMPORT` |
