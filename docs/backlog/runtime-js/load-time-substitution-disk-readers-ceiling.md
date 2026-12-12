---
area: runtime-js
status: draft
title: Declared ceiling — disk-readers and bundler-internal resolvers bypass load-time twin substitution (W6)
created: 2026-12-11
why: Because node_modules holds unmodified original tarballs on disk, tools that read package files via fs or own resolvers (vite optimizeDeps/this.resolve/SSR noExternal, esbuild onLoad, rollup, package.json main + readFileSync) see original native wrappers rather than twins
user_story: As a developer bundling or inspecting native-backed packages inside rifty, I want clear documentation of what load-time substitution covers vs where disk-readers see the original tarball
blocked_by: []
sources: [docs/backlog/npm-client/reference/registry-package-adaptations-evidence.md, docs/public/compat/incompatible-packages.md]
code: [packages/runtime-js/src/module-loader/resolver.ts, packages/runtime-js/src/module-loader/twin-substitution.ts, docs/public/compat/incompatible-packages.md]
---

## Context

Load-time twin substitution (`packages/runtime-js/src/module-loader/twin-substitution.ts`) intercepts module-loader resolution (`require`, `import`, `require.resolve`, `import.meta.resolve`, `createRequire`, and package-internal relative imports) while leaving `node_modules` on disk byte-identical to what npm or pnpm wrote.

- Build-time outputs of programs that inspect `node_modules` directly via `fs` or their own resolvers (`vite 7/8` `optimizeDeps`, `esbuild` `build`/`onLoad`, `rollup` bundling `rollup/dist/native.js`) are **byte-identical to live Node** (they read original on-disk files) and diverge only if the resulting bundle is executed inside rifty.
- Executing a bundle that inlined a native wrapper (`vite 8` SSR `noExternal: ['lightningcss']` + exec) or evaluating `fs.readFileSync` of a literal/`package.json`-derived path throws loudly at runtime (missing native binary/addon).
- `this.resolve(pkg)` inside Vite plugins returns the on-disk path (`!== require.resolve(pkg)`, which returns the twin path only for redirected files).
- Project lockfiles still identify the original packages. A separately supplied twin is outside project lock integrity. The delivery host owns its integrity check.
- **Fault-classes inventory record:** Class `substitution-environment`; Authority `docs/public/compat/incompatible-packages.md` + `docs/backlog/npm-client/reference/registry-package-adaptations-evidence.md`; Kill condition: `none` (permanent consequence of keeping `node_modules` unmodified on disk without VFS-level file lying).
