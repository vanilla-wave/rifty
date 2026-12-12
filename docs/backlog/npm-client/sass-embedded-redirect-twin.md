---
area: npm-client
status: draft
title: Deliver sass-embedded as a self-contained redirect twin (eliminates overlay, fixes W4 pnpm & W5 readFile)
created: 2026-12-11
why: An overlay hook for sass-embedded breaks under pnpm strict isolation (W4), fails require.resolve + readFileSync (W5), and hardcodes info 1.100.0
user_story: As a developer using sass-embedded in Vite under npm or pnpm, I want SCSS compilation and require.resolve + readFileSync to work identically to Node without an overlay hook, but today overlay breaks on pnpm and readFileSync
blocked_by: [playground/coi-on-demand-twin-delivery]
sources: [ADR-0344, ADR-0384]
code: [tools/shadow-registry/src/internal/catalog-source.ts, tools/shadow-registry/src/twins/catalogue.ts]
---

## Context

Provisional contract for adding `sass-embedded` to `@riftydev/shadow-registry/twins` using the single `redirect` hook kind (`packages/runtime-js/src/module-loader/twin-substitution.ts`).

`SASS_EMBEDDED_FACADE_CJS/ESM` (`tools/shadow-registry/src/internal/catalog-source.ts`) requires only `sass` and `node:url` — zero relative imports into `sass-embedded`'s own files. Materializing a version-parameterized facade (`facade.info = 'sass-embedded\t' + ver`, `require('sass')`) beside `sass@<ver>` (+ its pure-JS deps) inside `/.rifty/twins/sass-embedded-facade@<ver>/` expresses `sass-embedded` as a plain `redirect`, avoiding `overlay`, fixing pnpm strict isolation (W4) and `require.resolve` + `readFileSync` (W5), and removing hardcoded `1.100.0` drift.

## User scenario

Install unmodified `sass-embedded@1.109.0` with real `npm --ignore-scripts` and real `pnpm --ignore-scripts`, then run `compile`, `compileString`, `compileStringAsync`, `initCompiler`, `initAsyncCompiler`, `sass.info`, and `fs.readFileSync(require.resolve('sass-embedded'))` + `new Function`: all match live Node 24.16.0 native `sass-embedded@1.109.0`.

## Acceptance

1. `tools/shadow-registry/src/twins/sass-facade.ts` generates the version-parameterized CJS/ESM facade requiring `'sass'` (never `'../../../sass/sass.node.js'`), registered in `catalogue.ts` as a `redirect` entry with synthetic facade materialization → scenario
2. `twin-delivery-owner.ts` generically writes synthetic facade files into the staging dir beside unpacked tarball deps before atomic marker commit (zero package names in `workbench`) → ADR-0384
3. Node parity differential passes on BOTH npm and pnpm symlink trees for `sass-embedded@1.109.0` (and `1.100.0`), including `require.resolve` + `fs.readFileSync` + `new Function` → scenario
4. Chromium COI `tests/browser-unit/sass-embedded-twin.spec.ts` builds a Vite 7 + SCSS app from an original `sass-embedded@1.109.0` tarball, matching live Node CSS sha256 → scenario

## Reference contract

- Oracle: Live Node v24.16.0 native `sass-embedded@1.109.0` and `1.100.0`
- Mechanism: Pure-JS `sass@<same-version>` wrapped by ADR-0344's adapted facade

## Parity cases

1. `compile` / `compileString` / `compileStringAsync` / `initCompiler` / `initAsyncCompiler` / `dispose` / `info === 'sass-embedded\t1.109.0'` / exception span & stack formatting on npm and pnpm symlink layouts vs live Node native `sass-embedded@1.109.0` → scenario
2. `fs.readFileSync(require.resolve('sass-embedded'))` evaluated via `new Function`: compiles `.a { .b { color: red } }` identically to live Node → scenario

## Out of scope

`sass-embedded.cli` (`bin/sass` loud throw); `sync-compile-async-importer` divergence; `compiler-internal-reflection` and `compiler-construction-liveness` loud throws (all declared per ADR-0344); any hook kind other than `redirect`.

## Decisions

- Use self-contained `redirect` with bundled `sass@<ver>` instead of `overlay` (single hook kind).
