---
area: runtime-js
status: draft
title: A `Function` passed between CommonJS modules compares equal, as in Node
created: 2026-12-07
why: the loader binds each CJS module's lexical `Function` to a proxy of its own (ADR-0171 import routing), so a `Function` value passed from one module and compared with `===` in another is unequal; pdf-lib's form code throws on every field appearance update, and other identity checks go silently false
user_story: As an agent filling a PDF form with pdf-lib in the isolate sandbox, I want `form.getTextField('name').setText(…)` then `doc.save()` to write the filled PDF as in Node, but today it throws `TypeError: Right-hand side of 'instanceof' is not an object`
sources: [docs/backlog/distribution/reference/isolate-library-probe/README.md, ADR-0171, docs/public/compat/modules.md]
code: [packages/runtime-js/src/module-loader/cjs.ts, packages/runtime-js/src/module-loader/function-import-routing.ts]
---

## Context

Measured 2026-12-07 at `5dbf7d077`, isolate-host `createSandbox` + `exec` vs Node v24.16.0, linux-x64
(`gen/diag-function-identity.cjs` of the isolate library probe, lines in `results-routes.json`):

```js
// a.js
module.exports = [Function];
// main.js
console.log(require('./a')[0] === Function);
```

Node `true`; rifty `false`, exit 0. Within one module `[Function][0] === Function` is `true` and
`(() => 1) instanceof Function` is `true` in both; `Object`/`Array` exported the same way compare
equal. Within one module the proxy differs from Node too (cross-review of PR #617, 2026-12-07, same
host, Node / rifty): `(function(){}).constructor === Function` `true` / `false`,
`Function.prototype.constructor === Function` `true` / `false`, `new Map([[Function, 1]]).get(fn.constructor)`
`1` / `undefined`, `Function.toString()` `function Function() { [native code] }` /
`function () { [native code] }`. The first two are the declared ADR-0171 §4 ceiling
(`modules.md` §Known limitations); `toString` was undeclared (now in §Known limitations too). So one
proxy shared by all modules closes this item (pdf-lib's check) and leaves those; only the realm's
own `Function` as each module's binding removes both. Cause (source, not traced further): `cjs.ts:1777` builds
`createFunctionImportRouting(dynamicImport, filename)` per module and passes
`routedConstructors.Function` as the module's `Function` binding (`cjs.ts:1805`);
`function-import-routing.ts:61` makes a new `runtimeProxy(RealFunction, …)` per module. Two modules
hold two proxies. Not checked: ESM modules (`esm.ts` routes the same way by source) and the browser
hosts (same loader, by source).

Real path (isolate library probe, `gen/pdf-forms.cjs`): pdf-lib 1.17.1
`PDFTextField.updateAppearances` calls `assertOrUndefined(provider, 'provider', [Function])`
(`cjs/api/form/PDFTextField.js:709`); `validators.js` `isType` tests `type === Function` with its
own `Function`, falls through to `value instanceof type[0]` (`:102`) and throws. The same assertion
sits in all six field classes (`PDFButton`, `PDFCheckBox`, `PDFDropdown`, `PDFOptionList`,
`PDFRadioGroup`, `PDFTextField`), reached by `form.updateFieldAppearances()`, `form.flatten()`
(read from source) and by the shortest fill — `getTextField('name').setText(…)`, `check()`,
`doc.save()` (`gen/pdf-forms-save.cjs`, measured: same throw through `defaultUpdateAppearances`).
Reading the fields works (the probe's guest printed their list before the throw). Same cross-review:
creating a field (`createTextField` → `setText` → `addToPage` → `save()`) throws the same way; a
loaded form saved unchanged, or `setText` then `save({ updateFieldAppearances: false })`, writes
Node's PDF — the workaround for a consumer today.

Declared today only in part: `compat/modules.md` §Known limitations puts
`Function === globalThis.Function` outside the claim; the cross-module case had no row (row added
by this probe). Related, not the same: `cjs-global-function-assignment` (writes),
`function-constructor-exhaustive-metaprogramming-ceiling` (alias guards). Side observation in the
same probe: a module whose only `Function` use is the read `Function === globalThis.Function`
throws `NotImplementedError('module-loader.cjs-global-function-assignment')` (declared ceiling),
whose message says the module *assigns* the binding — owned by `cjs-global-function-assignment`.

Owner: runtime-js module-loader. Trigger: any package that passes `Function` across modules as a
type tag (pdf-lib forms measured).

## Challenge

challenge: 2026-12-07 — finding capture; no premise critic (README §Challenge)
