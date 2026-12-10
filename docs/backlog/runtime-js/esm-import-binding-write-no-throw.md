---
area: runtime-js
status: draft
title: A write to an imported binding does not throw in rifty's ES modules — Node throws `TypeError`
created: 2026-12-09
epic: isolate-guest-modern-code
why: an import binding is immutable; Node throws `TypeError` on every write form, the guest runs on with no throw and the import unchanged (a write to the namespace binding itself throws `ReferenceError` instead)
user_story: As a developer whose ES module writes to an imported name by mistake (`x = …`, `x++`, `[x] = …`), I want Node's `TypeError`, but today rifty runs on as if the write happened nowhere
sources: [docs/backlog/distribution/reference/document-generator-probe/README.md, docs/public/compat/modules.md, tools/node-parity-runner/cases/modules/esm-import-binding-corpus-main-writes.ts]
code: [packages/runtime-js/src/module-loader/esm-import-references.ts, packages/runtime-js/src/module-loader/esm-edits.ts, packages/runtime-js/src/module-loader/esm-tla-sites.ts]
---

## Context

Found by the document-generator probe (2026-12-09, branch at 59468b802, loader = `main`
417c711b6; isolate-host sandbox `exec` vs live Node v24.16.0), group S-b (every case as `.mjs` and
as `require(esm)`, the forms agree; the scope sibling S-a fixed by PR #746). x.mjs `export const x = 'IMPORT'`; `import { x } from './x.mjs'; let r = 'no throw';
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

Compat: `modules.md` row "ESM import binding writes" ❌. Every host. Pinned today (PR #746): the
import-binding corpus maps Node's answer to main's where a write reaches the import
(`esm-import-binding-corpus-main-writes.ts`: sloppy code ignores the write; class code throws
`TypeError: Cannot set property x of [object Module] which has only a getter`; a namespace binding
throws `ReferenceError: Invalid left-hand side …` at the write, or fails the module's compile as a
destructuring or logical target); isolate row "a write to an import at the top level". A fix
deletes the mapping file and that pin.

One write differs from main (PR #746, form `pattern-default`): a shorthand target with a default,
`({ x = 'D' } = {})`, `for ({ x = 'D' } of …)`, `[{ x = 'D' }] = …`. Main rendered
`{ (<access>) = 'D' }`, a compile error: the module failed to load (Node loads it and throws
`TypeError` when the write runs). PR #746's shorthand expansion renders `{ x: <access> = 'D' }`: the
module loads, the write is ignored like the rest; a namespace import still fails the load
(`Invalid destructuring assignment target`). Corpus access `shorthand-default-target` (scope,
param, context; context also the nested and `for (… of)` forms). In a pattern `{ __proto__ }` now
renders `["__proto__"]:` (main `__proto__:`): an ordinary Get there, same behaviour.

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

## Seed: what PR #746 learned (4 review rounds, 2026-12-09; the write rendering left the PR)

Mechanism tried: a write assigns the generated `const` (`__riftyObject`, V8's own `TypeError`
after the RHS); compound/update/logical read through a box `({ v: <access> }).v op= …`; an
anonymous function/class written to a single-name target named by `({ "x": V })["x"]`. Every
confirmed finding of four rounds sat in rendering a write; scope, ASI and receiver (replacement
edits only) held.

- **Edit-list defect.** `applyEdits` takes a flat list from three producers (declaration plan,
  references, await-site markers `esm-tla-sites.ts`). A wrapper is two zero-length edits; nobody
  owns their order at an equal offset across producers, the reference filter `isForbidden` drops a
  half at a declaration boundary (inclusive containment), the overlap filter drops silently.
  Replaced (branch `t3/esm-edit-model`) by the required shape below: `esm-edits.ts`, a write
  rendering emits through it (a wrap or a replacement; rank: declaration plan, references, await sites).
- **Required shape.** An opener/closer pair is one record (span, open, close); edits ordered by
  containment (outer opens first, closes last); a producer rank only for equal ranges; a lost or
  overlapping edit throws, never drops. Axes first: every producer pair × equal offsets.
- **NamedEvaluation (V8 = Node).** Only a single-name target of `=`, `&&=`/`||=`/`??=` or a default
  names; a parenthesized target `(x) = …` does not (IsIdentifierRef false). A literal key
  `({ "x": V })` keeps a class's own static `name` (method, getter, field); a computed key `[k]`
  overwrites it; `__proto__` must stay computed (a literal sets the prototype) — its own-`name`
  class stays a residual unless a different carrier is found.
- **Red programs** (`x.mjs`: `export const x = 1`; each Node `TypeError` unless said):
  `export default x++;` / `x += 2` (the wrapper rendered them silent); `export const f = () => x++`
  then a line without `;` (Node loads; rifty compile error); `export default (0, x++);`;
  `import{x}from'./x.mjs';x++;`; `export default x = class {}`; `export class C{}x++`;
  `try { for await (const a of [1]) x += await 0 } catch {}` (TLA marker inside the opener);
  `(x) = class { static { s.push(this.name) } }` (Node `""`); `x ||= () => ++x`,
  `x += () => x = class {}` (closer order); `[x] = class {}` (no naming of a source);
  `x = class { static name() {} static { … } }` (own `name` kept); an import named
  `__proto__`/`__riftyObject` written a class.
- **Corpus axes removed with it** (`esm-import-binding-corpus.ts` before PR #746's last head):
  write forms `compound`, `update-prefix`, `logical-*`, `array-target`, `object-target`,
  `shorthand-default-target`, `rest-target`, `nested-target`, `for-of|in-target`, `rhs-order`,
  `array-target-stops`, class-naming writes; family `write` (form × enclosing × construct);
  `write-value` (12 forms × 14 values incl. own-static-name classes, async/generator functions,
  arrow tails; nesting depth 1–3; top-level `await` as operand, operand tail, in a class heritage).
