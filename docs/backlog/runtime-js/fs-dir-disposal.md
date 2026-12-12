---
area: runtime-js
status: draft
title: fs.Dir lacks the sync and async disposers of Node 24
created: 2026-12-12
why: A guest using a directory handle as a disposable cannot rely on automatic close, even on current Chromium.
sources: [docs/public/compat/fs.md, docs/public/compat/browsers.md]
code: [packages/runtime-js/src/builtins/fs-dir.ts, tests/browser-floor/fixtures/disposal-family.cjs, tests/browser-floor/guest-symbol-dispose-global.spec.ts]
---

## Context

`node -e "console.log(require('./tests/browser-floor/fixtures/disposal-family.cjs')('.'))"`
on Node v24.16.0 prints `function` for `dir`, `dirAsync` and `dirIterator`.
The guest CJS loader (`pnpm test:browser-floor guest-symbol-dispose-global.spec.ts --workers=1`)
on Chromium 108.0.5359.29 reports three `undefined` values. Chromium 148.0.7778.96
reports `undefined`, `undefined`, `function`. The async generator's inherited
disposer belongs to [browser intrinsics](explicit-resource-management-browser-intrinsics.md).

The handle returned by `fs.opendirSync()` exposes `closeSync()` and `close()`,
but neither symbol method ([compat ❌](../../public/compat/fs.md)).
Dedup search of backlog items, epic maps, traps and declined concepts found only
adjacent Dir entries/option gaps and the separate FileHandle work.
