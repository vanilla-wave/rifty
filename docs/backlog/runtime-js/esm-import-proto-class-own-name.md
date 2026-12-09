---
area: runtime-js
status: draft
title: An anonymous class with its own static `name` written to an import named `__proto__` sees `"__proto__"`
created: 2026-12-09
why: a write to an import names its anonymous value by a literal key (`({ "x": V })["x"]`); for `__proto__` the key must be computed (a literal one sets the prototype), and V8's computed-key naming overrides a class's own static `name` member before its static code runs
sources: [packages/isolate-host/tests/esm-files-rows.ts, docs/public/compat/modules.md]
code: [packages/runtime-js/src/module-loader/esm-import-references.ts]
---

## Context

Probed 2026-12-09 (PR `t3/esm-import-binding-as-node`), Node v24.16.0; pinned isolate-host row
"an anonymous class with its own static name written to an import named __proto__":

```
- import { x as __proto__ } …; __proto__ = class { static name() {} static { log(typeof this.name) } }
-   function, then TypeError: Assignment to constant variable.
+   string, then the same TypeError
```

Only the local name `__proto__`, only static code of a class that defines its own `name`, only
before the write's `TypeError`. Compat ⚠️ `docs/public/compat/modules.md` §Known limitations.

## Next

Owner runtime-js; trigger: a consumer hitting it, or any change of the naming wrapper in
`esm-import-references.ts` (`walkNamed`). A naming form that keeps both the own member and the
prototype semantics of `__proto__`, then drop the pin.
