---
area: runtime-js
status: draft
title: A module's Function is the host constructor, as in Node
created: 2026-12-07
why: a module's `Function` is rifty's routing proxy (ADR-0171), one value for every module but not the host constructor every function's prototype chain reaches, so constructor-identity checks are false and reading `globalThis.Function` is a load-time ceiling
user_story: As a package author testing `value.constructor === Function` or comparing `Function` with `globalThis.Function`, I want Node's `true`, but today rifty answers `false` or refuses to load the module
sources: [ADR-0171, docs/public/compat/modules.md, tests/conformance/modules/function-identity-ceilings.test.ts]
code: [packages/runtime-js/src/module-loader/function-import-routing.ts, packages/runtime-js/src/module-loader/cjs.ts, packages/runtime-js/src/module-loader/esm.ts]
---

## Context

Measured 2026-12-07, Node v24.16.0 vs rifty in-process loader (conformance
`function-identity-ceilings`, live oracle):

| row | Node | rifty |
|---|---|---|
| `(function () {}).constructor === Function` | true | false |
| `a.made.constructor === Function` (made in another module) | true | false |
| `Function.prototype.constructor === Function` | true | false |
| `new Function('return Function')() === Function` | true | false |
| `Object.getPrototypeOf(AsyncFunction) === Function` (`AsyncFunction` via `async function` proto) | true | false |
| `require('node:vm').runInThisContext('Function') === Function` | true | false |
| `String(Function)` | `function Function() { [native code] }` | `function () { [native code] }` |

`Function` across modules is one value since ADR-0171 §Corrections 2026-12-07 (parity
`modules/function-identity-across-modules-*`); `===`, `instanceof`, Map keys hold. What stays: the
host constructor every function's prototype chain reaches is not that value. Compat ❌:
`modules.md` §Known limitations.

Boundaries: reading `globalThis.Function` (a load-time throw, Node `Function === globalThis.Function`
is `true`) is owned by `cjs-global-function-assignment`; compiling import()-bearing source through
`fn.constructor` by `function-constructor-derived-host`. This item owns the identity values only.

## Question

Which mechanism, if any? Known forks, none probed: (a) replace the realm's `globalThis.Function` /
`Function.prototype.constructor` — ADR-0171 §3 keeps realm mutation out ("no process-wide realm
mutation leaks into `node:vm` or kernel internals"); (b) a module's `Function` = the host
constructor — every path not renamed in place then reaches the host's `import()` instead of the
loud `function-constructor-passed` throw.

Owner: runtime-js module-loader. Trigger: a real package whose result depends on one of the rows
(none observed; the repo's `node_modules` not searched for it).
