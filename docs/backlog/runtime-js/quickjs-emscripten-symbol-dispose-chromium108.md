---
area: runtime-js
status: draft
title: Shipped quickjs-emscripten-core@0.32.0 defines [Symbol.dispose] on prototypes as string key "undefined" on Chromium 108
created: 2026-12-11
why: Extending tools/checks/es-floor.mjs to Symbol.dispose (ADR-0469 Chromium 108 floor) surfaced three Symbol.dispose sites in third-party quickjs-emscripten-core@0.32.0 bundled into workbench assets and playground workers; on Chromium 108 (Symbol.dispose landed in Chromium 125) both UsingDisposable.prototype and ContextMemory.prototype receive a string-keyed "undefined" method.
user_story: As a browser runtime consumer on Chromium 108 using node:vm (QuickJS), I want bundled dependencies not to define accidental "undefined" prototype properties from bare Symbol.dispose, but today quickjs-emscripten-core@0.32.0 evaluates [Symbol.dispose]() at module load.
sources: [ADR-0469, ADR-0142, docs/public/compat/browsers.md, docs/process/rules/fault-classes.md]
code: [tools/checks/es-floor-third-party.mjs, tools/checks/es-floor.test.ts, packages/runtime-js/src/builtins/vm/quickjs-loader.ts]
---

## Ceiling inventory entry (`fault-classes.md` §Guest-package adaptations)

| Field | Value |
|---|---|
| Adaptation / ceiling | Declared Chromium < 125 ceiling for `quickjs-emscripten-core@0.32.0` bare `[Symbol.dispose]()` on `UsingDisposable.prototype` and `ContextMemory.prototype` |
| Class | `platform-gap` (third-party ES floor ceiling; Chromium 108–124 lacks `Symbol.dispose`) |
| Authority | ADR-0469, ADR-0142; measured on real Chromium 108.0.5359.29 vs Chromium 148.0.7778.96 (`UsingDisposable.prototype` and `ContextMemory.prototype` gain an own `"undefined"` method on 108; `QuickJSContext.prototype`'s `undefined` property is its legitimate JS-undefined handle getter on both engines); declared ⚠️ in `docs/public/compat/browsers.md` |
| Loud drift anchor | `tools/checks/es-floor-third-party.mjs` (`isQuickJsDispose`) pins exact package `quickjs-emscripten-core@0.32.0`, file `dist/chunk-V2S4ZYJR.mjs`, shipped playground worker/entry bundles (via sourcemap) and `packages/workbench/dist/assets/*.js` (via `.bundle-inputs.json`), and exact 3 sites (max 1 occurrence each per bundle); version bump, unrelated product code, or duplicate sites red `pnpm check:es-floor` (`tools/checks/es-floor.test.ts`) |
| Kill condition | Upstream `quickjs-emscripten-core` stops evaluating bare `[Symbol.dispose]()` at class definition time, or rifty raises the browser floor to Chromium >= 125 |

## Context

Discovered while extending `tools/checks/es-floor.mjs` to check `Symbol.dispose` across all 373 shipped browser bundles on `origin/main` (`5b0b9550e`).

- Source: `node_modules/quickjs-emscripten-core/dist/chunk-V2S4ZYJR.mjs` (`quickjs-emscripten-core@0.32.0`), bundled into `packages/workbench/dist/assets/chunk-*.js` and `apps/playground/dist/assets/*.js`:
  1. `UsingDisposable`: `[Symbol.dispose]() { return this.dispose(); }`
  2. `var SymbolDispose = Symbol.dispose ?? Symbol.for("Symbol.dispose");` (safe fallback on 108)
  3. `ContextMemory` (internal `ModuleMemory` subclass carrying `consumeJSCharPointer`): `[Symbol.dispose]() { return this.dispose(); }`
- Note: `QuickJSContext.prototype` has a legitimate `get undefined()` getter (returning a QuickJS `undefined` handle) on all engines; it is not one of the `[Symbol.dispose]` sites.
- On real Chromium 108 (`108.0.5359.29`), `Symbol.dispose === undefined`. Evaluating the class definitions does not throw, and `UsingDisposable` also attaches `Symbol.for("Symbol.dispose")`, but both `UsingDisposable.prototype` and `ContextMemory.prototype` end up with an own method keyed by string `"undefined"`.
- Dedup: searched `docs/backlog/` (no existing item for `quickjs-emscripten-core` `Symbol.dispose`) and `docs/adr/README.md` §Declined concepts (no match).

## Question

Is the `"undefined"` method on internal `quickjs-emscripten-core` prototypes acceptable until upstream removes bare `[Symbol.dispose]()` or the floor moves past Chromium 125, or should `quickjs-emscripten-core` be patched/upgraded?
