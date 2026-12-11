---
area: toolchain-build
status: draft
title: Syntactic limits of tools/checks/es-floor.mjs miss aliased/computed post-floor reads and flag locally shadowed globals
created: 2026-12-11
why: PR #767 cross-review confirmed pre-existing syntactic limits in tools/checks/es-floor.mjs: intrinsicName uses memberName instead of lexical binding resolution, so static aliases (const S = Symbol; S.dispose) and computed template/const keys pass green while breaking on Chromium 108, and locally shadowed names (function f(Symbol){return Symbol.dispose}) fail red despite being harmless on 108.
sources: [ADR-0469, tools/checks/es-floor.mjs, tools/checks/es-floor.test.ts]
code: [tools/checks/es-floor.mjs]
---

## Context

Observed on `tools/checks/es-floor.mjs` during PR #767 cross-review (2026-12-11; pre-existing on `main` for `Promise.withResolvers` and shared by `Symbol.dispose`, `Symbol.asyncDispose`, and `AbortSignal.any`). Runtime protection against real floor breaks is carried by the blocking Chromium 108 worker-realm lane (`tests/browser-floor/`), so these syntactic checker limits were split out of PR #767.

Measured mutants (`bundleViolations('packages/io/dist/product.js', src)` vs real Chromium 108.0.5359.29 and Chromium 148.0.7778.96):

| Mutant | `es-floor.mjs` result | Chromium 108 behavior | Chromium 148 behavior | Defect class |
|---|---|---|---|---|
| `const S = Symbol; const d = { [S.asyncDispose]() {} };` | Green (0 errors) | Defines string key `"undefined"` | Defines `Symbol(Symbol.asyncDispose)` | False negative (alias) |
| `const { Symbol: S } = globalThis; S.dispose;` | Green (0 errors) | Evaluates to `undefined` | Evaluates to `Symbol.dispose` | False negative (alias) |
| `const P = Promise; P.withResolvers();` | Green (0 errors) | Throws `TypeError: P.withResolvers is not a function` | Returns `{ promise, resolve, reject }` | False negative (alias) |
| `const A = AbortSignal; A.any([]);` | Green (0 errors) | Throws `TypeError: A.any is not a function` | Returns `AbortSignal` | False negative (alias) |
| `` Symbol[`dispose`]; `` | Green (0 errors) | Evaluates to `undefined` | Evaluates to `Symbol.dispose` | False negative (computed template key) |
| `const k = 'dispose'; Symbol[k];` | Green (0 errors) | Evaluates to `undefined` | Evaluates to `Symbol.dispose` | False negative (computed const key) |
| `function f(Symbol) { return Symbol.dispose; } f({ dispose: 42 });` | Red (`post-ES2022 builtin Symbol.dispose`) | Returns `42` | Returns `42` | False positive (lexical shadow) |
| `const Symbol = { dispose: 42 }; Symbol.dispose;` | Red (`post-ES2022 builtin Symbol.dispose`) | Returns `42` | Returns `42` | False positive (lexical shadow) |
| `export const d = Reflect.get(Symbol, 'dispose');` | Green (0 errors; `presenceGuarded` sees 0 in-file uses) | Exports `undefined` without guard | Exports `Symbol.dispose` | False negative (exported unguarded by-name binding) |
| `globalThis.self.Symbol.dispose;` / `(0, Symbol).dispose;` | Green (0 errors; `GLOBAL_PREFIX` stripped once, sequence expr ignored) | Evaluates to `undefined` | Evaluates to `Symbol.dispose` | False negative (nested global / sequence expr) |
| `Object.defineProperty(Symbol, 'dispose', { value: s });` | Red (`post-ES2022 builtin Symbol.dispose (by name)`) | Defines property safely (Node v20 polyfill shape) | Throws on non-configurable native `Symbol.dispose` unless guarded | False positive (by-name write flagged as read; affects `guest-symbol-dispose-below-chromium-125`) |

Dedup: searched `docs/backlog/` (`es-floor` references historical PR #362 evidence only; no open draft for alias/computed/shadowing classification), `docs/process/traps.md`, and `docs/adr/README.md` §Declined concepts (no match).

## Question

Should `intrinsicName` in `tools/checks/es-floor.mjs` be moved onto `nativeName` / `stringValue` / `binding()` (already present in the file for `FEATURE_DETECTED` and by-name calls) so aliases, computed constant keys, and lexical shadowing classify accurately, or are the syntactic limits acceptable while the blocking Chromium 108 lane guards shipped behavior?
