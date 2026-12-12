---
area: runtime-js
status: draft
title: Chromium 108 guests lack disposal stacks, SuppressedError and iterator disposers
created: 2026-12-11
why: The two worker symbols let guests call existing disposers. Lowered await using still rejects iterators such as events.on() on the supported floor.
sources: [ADR-0469, ADR-0580, docs/public/compat/browsers.md]
code: [packages/io/src/events/generated/node-events.js, tests/browser-floor/fixtures/disposal-family.cjs, tests/browser-floor/guest-symbol-dispose-global.spec.ts]
---

## Context

Node v24.16.0, from the repository root:

```sh
node -e "console.log(require('./tests/browser-floor/fixtures/disposal-family.cjs')('.'))"
```

All 16 fields read `function`. Through the worker CJS loader on Chromium 108.0.5359.29
(`pnpm test:browser-floor guest-symbol-dispose-global.spec.ts --workers=1`),
`stack`, `asyncStack`, `suppressed`, `iterator`, `asyncIterator`, `events`, `dirIterator`,
`interval` and `webIterator` read `undefined`. The same probe on Chromium
148.0.7778.96 returns `function` for these nine. Intermediate releases unmeasured.

`events.on()` inherits its disposer from `AsyncIteratorPrototype`. On 108,
TypeScript 5.9.3 and esbuild 0.28.0 lowered `await using` throw
`TypeError: Object not disposable` (TypeScript adds a period). Neither installs the method.
The two symbols alone do not provide the constructors or iterator behavior.

[Browser matrix](../../public/compat/browsers.md) separates the all-version
`Dir`, guest stream, readline and watch gaps. Dedup search of backlog items,
epic maps, traps and declined concepts found only the narrower `events.on()`
report, expanded here. No browser-floor policy change decided.
