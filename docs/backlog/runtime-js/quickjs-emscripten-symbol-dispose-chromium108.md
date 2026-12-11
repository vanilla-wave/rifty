---
area: runtime-js
status: draft
title: Shipped quickjs-emscripten-core@0.32.0 defines [Symbol.dispose] on prototypes as string key "undefined" on Chromium 108
created: 2026-12-11
why: Extending tools/checks/es-floor.mjs to Symbol.dispose (ADR-0469 Chromium 108 floor) surfaced three Symbol.dispose sites in third-party quickjs-emscripten-core@0.32.0 bundled into workbench assets and playground workers; on Chromium 108 (Symbol.dispose landed in Chromium 125) both UsingDisposable.prototype and QuickJSContext.prototype receive a string-keyed "undefined" method.
user_story: As a browser runtime consumer on Chromium 108 using node:vm (QuickJS), I want bundled dependencies not to define accidental "undefined" prototype properties from bare Symbol.dispose, but today quickjs-emscripten-core@0.32.0 evaluates [Symbol.dispose]() at module load.
sources: [ADR-0469, ADR-0142]
code: [tools/checks/es-floor-third-party.mjs, packages/runtime-js/src/builtins/vm/quickjs-loader.ts]
---

## Context

Discovered while extending `tools/checks/es-floor.mjs` to check `Symbol.dispose` across all shipped browser bundles on `origin/main` (`5b0b9550e`).

- Source: `node_modules/quickjs-emscripten-core/dist/chunk-V2S4ZYJR.mjs` (`quickjs-emscripten-core@0.32.0`), bundled into `packages/workbench/dist/assets/chunk-*.js` and `apps/playground/dist/assets/*.js`:
  1. `UsingDisposable`: `[Symbol.dispose]() { return this.dispose(); }`
  2. `var SymbolDispose = Symbol.dispose ?? Symbol.for("Symbol.dispose");` (safe fallback on 108)
  3. `QuickJSContext`: `[Symbol.dispose]() { return this.dispose(); }`
- On real Chromium 108 (`108.0.5359.29`), `Symbol.dispose === undefined`. Evaluating the class definitions does not throw, and `UsingDisposable` also attaches `Symbol.for("Symbol.dispose")`, but both `UsingDisposable.prototype` and `QuickJSContext.prototype` end up with an own method keyed by string `"undefined"`.
- Dedup: searched `docs/backlog/` (no existing item for `quickjs-emscripten-core` `Symbol.dispose`) and `docs/adr/README.md` §Declined concepts (no match).
- Currently pinned narrowly by exact AST shape in `tools/checks/es-floor-third-party.mjs` (`isQuickJsDispose`) so `pnpm check:es-floor` still rejects any bare `Symbol.dispose` in rifty product code or other dependencies.

## Question

Is the harmless `"undefined"` method on internal `quickjs-emscripten-core` prototypes acceptable until upstream removes bare `[Symbol.dispose]()` or the floor moves past Chromium 125, or should `quickjs-emscripten-core` be patched/upgraded?
