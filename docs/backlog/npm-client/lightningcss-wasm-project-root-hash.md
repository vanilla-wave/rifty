---
area: npm-client
status: draft
title: lightningcss twin ignores `projectRoot` — CSS-module class names hash the absolute path, not native's relative one
created: 2026-12-08
why: both lightningcss recipes run upstream lightningcss-wasm, which hashes the absolute filename where native lightningcss hashes the path under `projectRoot`; a Vite build with the lightningcss transformer gets other class names and asset names than a native-Node build (declared ceiling, compat ⚠️)
user_story: As a developer building a Vite project with `css.transformer: 'lightningcss'` and CSS modules in the Workbench, I want the same class names and asset names as `vite build` on my machine, but today they differ because the wasm twin hashes `/home/project/...` instead of the project-relative path
sources: [docs/public/compat/lightningcss.md, docs/public/compat/vite-command.md, tests/browser-unit/vite-css-build.spec.ts, tests/browser-unit/fixtures/vite-css-build/node-oracle.json, /home/user/rifty-ci-throughput-reports/upstream-drafts/lightningcss-wasm-project-root/]
code: [tools/shadow-registry/src/internal/catalog-source.ts]
---

## Context

Measured on Node v24.16.0 without rifty (2026-12-08), with `lightningcss` and `lightningcss-wasm` 1.32.0 and 1.33.0, through both `transform` and `bundleAsync` with `cssModules: true` and `projectRoot` set:

| | root `/a/project` | root `/b/other` | relative filename |
|---|---|---|---|
| native | `_1iyGiW_card` | `_1iyGiW_card` | `_1iyGiW_card` |
| wasm | `mdwNla_card` | `hCFEgq_card` | `_1iyGiW_card` |

Likely upstream cause: `src/css_modules.rs:295` (v1.33.0) relativizes the path only when `path.is_absolute()`. The wasm package is built for `wasm32-unknown-unknown`, where Rust's `Path::is_absolute()` is false for `/…` paths. Unchanged on master 3833b5d38 (2026-11-26). No upstream issue or PR mentions it (searched `projectRoot`, `project_root wasm`). A draft report has been written but not posted.

In rifty, the twin entry is `module.exports = require('lightningcss-wasm')`, so the fixed 1.32.0 recipe (both tiers) and the COI range recipe both show it. Vite 8.4.1 passes `projectRoot: config.root` with an absolute `filename`. With rifty's root `/home/project` the prefix is `Jk5TbG_`, where native gives `_1iyGiW_`. The other differences follow from it: the content-hashed asset names, and the `index.html` that references them. JS and CSS agree on every name (`vite-css-build.spec.ts`, declared-ceiling step). The names are stable for one root. An embedder can change the root with the Workbench option `publicProjectRoot` (ADR-0531).

Not affected:
- A relative `filename` without `projectRoot` hashes the same as native (`lightningcss-twin-parity.spec.ts`).
- Patterns without `[hash]`.
- Vite's default CSS-modules path (postcss).
- lightningcss minify (no modules).

In v1.33.0, `project_root` reaches only `CssModule::new`.

## Exits (kill condition)

1. **Upstream wasm honours `projectRoot`.** Bump the evidence set to the first fixed twin version. The range recipe picks it up for any range that admits it; a lock pinning an older version keeps the ceiling, because the declared-ceiling row is pinned to the lock's version.
2. **rifty relativizes in the twin entry.** Cost, so nobody re-derives it:
   - pass wasm a relative `filename`, and map every path back to absolute: resolver `read`/`resolve` arguments and results, `dependencies` locations, `references`, error `fileName`/`loc`, and source-map `sources`;
   - without a resolver, wasm reads the filesystem itself relative to cwd, not to `projectRoot`;
   - a literal-hash `pattern` does not work for bundles, because each imported file needs its own hash.

   This is a rifty-patched facade over upstream bytes. ADR-0543 rules out per-version facade patches, so this exit needs an ADR.

Owner: manager / user. The declared ceiling stands until one of these exits lands.
