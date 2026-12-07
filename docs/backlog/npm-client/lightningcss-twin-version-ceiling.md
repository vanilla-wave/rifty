---
area: npm-client
status: draft
title: lightningcss twin exists at one version — vite ≥ 8.2 (`lightningcss ^1.33.0`) is refused at install
created: 2026-12-07
why: the only lightningcss recipe substitutes exact lightningcss-wasm 1.32.0 under `semver-admits`, so every vite ≥ 8.2 project (`lightningcss ^1.33.0`) fails `npm install` with `NotImplementedError('lightningcss.version')` — a "needs exact X@V" ceiling (AGENTS.md §Fidelity)
user_story: As a developer creating a vite 8.4 project in the Workbench, I want `npm install` to give me a lightningcss that works, but today the install is refused because rifty's twin exists only at 1.32.0
blocked_by: [runtime-js/worker-threads-kernel-workerdata-structured-clone]
sources: [docs/public/compat/lightningcss.md, docs/public/compat/vite-command.md, real-COI-rifty-reproduction 2026-12-07 (vite 8.4.1 lock)]
code: [tools/shadow-registry/src/internal/catalog-source.ts, tools/shadow-registry/src/internal/recipe-selection.ts, packages/npm-client/src/internal/shadow/admission.ts]
---

## Context

Measured 2026-12-07 with a vite 8.4.1 lock (rolldown and its WASI binding
1.3.4, lightningcss 1.33.0) in the COI Workbench. `npm install` fails:
`Not implemented: lightningcss.version (lightningcss@^1.33.0 refused: substitutes lightningcss@1.32.0; admission rule semver-admits)`.
`npm view vite@8.2.6 / 8.3.8 / 8.4.1 dependencies.lightningcss` all give
`^1.33.0`; vite 8.1.7 gives `^1.32.0`. `lightningcss-wasm` 1.33.0 is published.

The catalog cannot simply grow a second recipe. `builtinRecipeForTier`
(`recipe-selection.ts`) returns the first recipe for a trigger name and tier
(`find`), so a 1.33.0 recipe next to the 1.32.0 one would never be selected.

## Question

Which carrier lifts the ceiling?

- (a) Move the one twin from 1.32.0 to 1.33.0. Every `^1.32.0` requester then
  gets the new bytes: vite 8.0.16, the baked vite8 snapshot (rebake and new
  identity), the attested 1.32.0 fixtures and contract tests, and
  `docs/public/compat/lightningcss.md`. It is still one version, so the ceiling
  remains.
- (b) A COI `requested-range` recipe like esbuild's
  `rifty.shadow-substitution.esbuild.wasm-node.v1`, mapping lightningcss X to
  lightningcss-wasm X. This is an admission design. Its init in the browser is
  unverified (`playground/vite8-lightningcss-wasm-init`). The no-COI tier
  needs its own answer.

Manager's lean, recorded 2026-12-07 and reversible: (b). A twin that exists at
one version is the "needs exact X@V" ceiling; it comes after the workerData
work. Nothing is built yet.

## Order rule

The install refusal must not be lifted before
`runtime-js/worker-threads-kernel-workerdata-structured-clone` is closed, or a
loud refusal becomes a silent hang. Past the install (lightningcss overridden
to 1.32.0), vite 8.4.1 `vite --version` did not return: its rolldown WASI
binding passes SharedArrayBuffer `workerData`, and rifty refuses that inside
the wasm `thread-spawn` import, where emnapi swallows the throw (measured; see
that item's 2026-12-07 section). Lifting it also changes `vitest-run`'s
deliberate live step, which expects the latest Vite to fail with
`lightningcss.version` (`toolchain-build/e2e-installs-resolve-ranges-in-live-registry`).
