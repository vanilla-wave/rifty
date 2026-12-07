# ADR 0171: Function constructor dynamic import routing

Status: Accepted
Date: 2026-06

> TL;DR: Route `import()` created by runtime `Function` constructors through the same VFS module loader as static ESM and CJS `import()`, with the importing module id baked at construction time; keep `node:vm` and host infra outside this patch, and document global/pre-captured escapes as loud ceilings.

## Context

Prettier 3-class CLIs build their ESM importer at runtime:

```js
new Function("module", "return import(module)")
```

Load-time ESM and CJS transforms cannot see that `import()` because it lives in a string until user code calls the constructor. Without routing, V8 uses the host dynamic-import path, not rifty's VFS resolver, so relative VFS specifiers fail outside the loader. This blocks real package tooling even after `.bin` execution, CJS `import()` routing, and child-realm keepalive are present.

The risky part is base resolution: the dynamic import must resolve relative to the module that constructed the function, not the later caller. A global monkey-patch with no module context would silently resolve against the wrong base.

## Decision

**1. Route constructors only inside the module-loader execution context.**
`createModuleLoader` injects a proxy over the real `Function` constructor into ESM and CJS module execution. The proxy keeps native `Function` observables (`name`, `length`, prototype chain, `instanceof`) while rewriting only real `ImportExpression` nodes in the constructed body, then compiles a real JS function that closes over the loader's dynamic-import helper. Bodies without an `import` token use the native constructor unchanged. `AsyncFunction`/generator constructors are not Node global bindings; derived constructor access remains a ceiling.

**2. Bake the module id at construction time.**
The routed constructor closes over `resolved.id`, so `new Function(... "import('./x.mjs')")` constructed by `/pkg/bin.cjs` resolves `./x.mjs` from `/pkg/bin.cjs` even if the returned function is stored and invoked later.

**3. Keep `node:vm` and host infra out of scope.**
`node:vm` uses its own QuickJS/default-realm path and is not patched by this loader-scoped mechanism. Kernel/runtime infra that uses native `new Function` outside module execution remains native.

**4. Honest ceilings.**
`globalThis.Function`, derived host constructors such as `fn.constructor` / `asyncFn.constructor` / generator constructors, pre-captured host constructor references, and functions built outside the rifty module-loader context do not get a trustworthy module base. Because the lexical binding is a proxy, `Function === globalThis.Function` and `Function.prototype.constructor === Function` are also not claimed. These stay explicit compat ceilings rather than pretending to work with a guessed base.

## Consequences

- (+) Prettier-style runtime-built importers can load VFS modules.
- (+) The patch is scoped to guest module execution; no process-wide realm mutation leaks into `node:vm` or kernel internals.
- (+) The same dynamic-import keepalive path is reused, so detached constructor-built imports keep run-to-completion children alive until settle.
- (-) This is not a full browser constructor monkey-patch. Code that intentionally reaches `globalThis.Function` or a derived host constructor can still escape; public compat must call that out.
- Guard: `tests/conformance/modules/resolver.test.ts` covers ESM/CJS runtime-built `Function` import routing and constructor shape; parity cases `modules/function-constructor-import-{cjs,esm}` pin the claimed observables against Node.

## Corrections (active)

- 2026-12-07 (manager decision, option H; the user may overturn). §2 was wrong: Node v24.16.0 resolves `import()` in `Function`/indirect-`eval` code from the module whose code calls the constructor (top frame), not from the module that bound the `Function` value (parity `modules/function-import-base-across-modules`; conformance `function-identity-ceilings` live oracle). Per-module proxies also made `Function` unequal across modules (pdf-lib forms threw on every `save()`). Now: every module of a realm sees one value (`sharedFunction`); only a `Function` at exactly one of the shapes of `ROUTED_FORMS` (`function-construct-sites.ts`, one ordered table; each shape has a CJS and an ESM row in parity `modules/function-import-base-across-modules`, conformance `function-routed-forms` holds the two equal) is renamed (same length) to the module's routed constructor. The table is the contract, not a criterion: every other spelling (computed member, optional chain, bind as tag, compositions) is the same ceiling; a new shape is added only for a real package, with its row. import()-bearing source through any other path — a `Function` passed between modules, an in-module alias (`const F = Function; new F(src)`), `(0, Function)(…)`, a stored `Function.bind(…)` (Node: base of the module that calls it), `class extends Function` (routing its heritage would make `Object.getPrototypeOf(X) === Function` silently false), `new Function` in an ES module's runtime-built direct-`eval` text (the loader rewrites only a static eval string, never one naming `Function`) — builds the function, whose `import()` rejects with `module-loader.function-constructor-passed` (`backlog/runtime-js/function-constructor-passed-import-base`); What this costs, a class not a list: a construct call that runs in the module writing `Function` but reaches the constructor through a followed value — alias, stored `bind`, a value passed inside the module, destructured `Reflect`, `(0, Function)`, subclass `super`, text inside an ESM direct `eval` — equalled Node at `main` (there the base was the module that writes `Function`) and is `function-constructor-passed` now when the body carries `import()` (conformance `function-identity-ceilings` rows `aliasInA` … `reflectAliasInA`; a working path now loud: why this needed a decision, AGENTS §Fidelity); passed values and a stored `bind` called in another module resolved silently against the wrong module at `main`. Why it stands: one `Function` is a measured failure fixed (every pdf-lib form save), the table's shapes keep Node's base, only `import()`-bearing bodies on that class turn loud, and no stackless way to know the calling module exists (the stack one is the class the user cut). Kill condition: a real package on such a path, or a stackless way to know the calling module. Any other member of `Function` (`Function.valueOf()`, `Function.foo`) reads the shared value, so V8 messages name `Function`. The routed path's load-time ceilings (nested `Function`, dynamic scope) apply to the shared value too. Rejected: base from the guest's stack (as the user removed caller detection for DEP0169, ADR-0574 §4 note 2026-11-24); both mechanisms together (no package needs it). Still not claimed (§4): `fn.constructor === Function`, `Function.prototype.constructor === Function`, `Function === globalThis.Function` — they need the realm mutation §3 excludes (`backlog/runtime-js/function-host-constructor-identity`); reading `globalThis.Function` stays a load-time ceiling, its message now says the module reads it.
