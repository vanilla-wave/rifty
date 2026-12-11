---
area: runtime-js
status: draft
title: A guest on Chromium below 125 has no Symbol.dispose (below 127 no Symbol.asyncDispose), where Node 24 has both
created: 2026-11-25
why: ADR-0469's tier floor is Chromium 108; rifty seeds only internal primordials (`Symbol.for('nodejs.dispose')` / `Symbol.for('nodejs.asyncDispose')`) and does not define global `Symbol.dispose` / `Symbol.asyncDispose` in the guest realm, so lowered guest `using` / `await using` fails loudly without a pre-load polyfill
sources: [docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, docs/public/compat/process.md, docs/public/compat/fs.md, docs/public/compat/browsers.md, docs/backlog/runtime-js/stream-core-node-sources.md]
code: [packages/io/src/primordials/node-primordials.ts, packages/runtime-js/src/builtins/events.ts, packages/runtime-js/src/builtins/fs.ts, packages/runtime-js/src/builtins/fs-filehandle.ts]
---

## Context

- `@mdn/browser-compat-data` 8.1.10 (2026-11-19): Chrome `Symbol.dispose` 125, `Symbol.asyncDispose` 127,
  `using`/`await using` 134. Node v24.16.0 has both symbols natively.
- **Node v20.19.0's two-part rule** (verified against live `node@20.19.0` and Node v20.19.0 source):
  1. `lib/internal/util.js:919`: `SymbolDispose = Symbol.dispose || SymbolFor('nodejs.dispose')` and
     `SymbolAsyncDispose = Symbol.asyncDispose || SymbolFor('nodejs.asyncDispose')`.
  2. `lib/internal/process/pre_execution.js:167-190` (`setupSymbolDisposePolyfill`): installs those
     symbols on global `Symbol` before guest modules run via `ObjectDefineProperty(Symbol, 'dispose',
     { __proto__: null, value: SymbolDispose, writable: false, enumerable: false, configurable: false })`
     (and matching `'asyncDispose'`), so guest code sees `Symbol.dispose === Symbol.for('nodejs.dispose')`.
- **Current rifty state (PR #767, 2026-12-11):** rifty implements only half (1) in
  `packages/io/src/primordials/node-primordials.ts` (reading what the realm reads at load and
  seeding `Symbol.for('nodejs.dispose')` / `Symbol.for('nodejs.asyncDispose')` only when absent).
  All internal dispose surfaces — `events.addAbortListener` / `events.on`, `stream` (`Readable` /
  `Writable`), `fs.mkdtempDisposableSync()`, `fs.promises.mkdtempDisposable()`, and
  `FileHandle.prototype` — read `primordials.SymbolDispose` / `primordials.SymbolAsyncDispose` and
  never create `"undefined"` string keys; `pnpm check:es-floor` rejects new bare reads of
  `Symbol.dispose` and `Symbol.asyncDispose` in browser bundles.
- **Guest-realm gap:** rifty does not yet install global `Symbol.dispose` / `Symbol.asyncDispose`
  below Chromium 125/127. Measured on real **Chromium 108.0.5359.29** (Playwright 1.28.1
  `chromium-1033`, worker and page realms) across all three `fs` disposable surfaces
  (`mkdtempDisposableSync`, `promises.mkdtempDisposable`, `FileHandle`) with TypeScript 5.9.3 and
  esbuild 0.28.0 downleveled `using` / `await using`:

| Guest setup on Chromium 108 | TypeScript 5.9.3 downleveled `using` / `await using` | esbuild 0.28.0 downleveled `using` / `await using` | Outcome |
|---|---|---|---|
| No polyfill | Throws `TypeError: Symbol.dispose is not defined.` / `Symbol.asyncDispose is not defined.` | Throws `TypeError: Object not disposable` (falls back to `Symbol.for('Symbol.dispose')`) | Loud throw (no silent non-disposal) |
| Post-load polyfill (`core-js@3.51.0` or `disposablestack@1.1.8` loaded after rifty) | Throws `TypeError: Object not disposable.` (polyfill symbols differ from load-time `nodejs.*` symbols) | Throws `TypeError: Object not disposable` | Loud throw (no silent non-disposal) |
| Pre-load polyfill (defined on `Symbol` before rifty loads) | Disposes cleanly (temp dir removed, `FileHandle.fd === -1`) | Disposes cleanly (temp dir removed, `FileHandle.fd === -1`) | Works |

- Every failure on head is loud (no silent non-disposal); note that `mkdtempDisposable*` may have
  created the directory before the downlevel helper rejects the returned disposable.
- Hosts: browser hosts below Chromium 125/127 only; in-process and isolate run Node 24's V8.
- Public declaration: `docs/public/compat/fs.md` and `docs/public/compat/browsers.md`.

## Question

Owner: the user (tier floor behaviour; manager queued as next small PR after #767). Options seen:
- define `Symbol.dispose`/`Symbol.asyncDispose` in the guest realm at startup when absent, matching
  Node v20.19.0 `setupSymbolDisposePolyfill` (`writable: false, enumerable: false, configurable: false`);
- keep the gap declared below Chromium 125/127 per member (compat ⚠️/❌).

## Challenge

challenge: 2026-11-25 — finding capture; no premise critic (README §Challenge)
