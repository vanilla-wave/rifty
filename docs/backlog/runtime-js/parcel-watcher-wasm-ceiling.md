---
area: runtime-js
status: draft
title: Declared ceiling — @parcel/watcher has no working wasm twin (upstream 2.6.0 broken, 2.5.1 blocked by fs.watch buffer encoding, W8)
created: 2026-12-11
why: "@parcel/watcher-wasm@2.6.0 and 2.5.6 crash on real Node 24 (napi-wasm env.table undefined), and 2.5.1 fails in rifty on NotImplementedError fs.watch.encoding:'buffer' plus emits an extra update event vs native on real Node"
user_story: As a developer using a tool that depends on @parcel/watcher, I want filesystem watching to work in rifty, but today no parity-clean @parcel/watcher wasm twin exists
blocked_by: []
sources: [docs/backlog/npm-client/reference/registry-package-adaptations-evidence.md, docs/public/compat/incompatible-packages.md]
code: [packages/runtime-js/src/builtins/fs-watch.ts, docs/public/compat/incompatible-packages.md]
---

## Context

Verified against live Node v24.16.0 and `packages/runtime-js/src/builtins/fs-watch.ts:289-291`:

- `@parcel/watcher-wasm@2.6.0` and `2.5.6` fail on real Node 24.16.0 with `TypeError: Cannot read properties of undefined (reading 'get')` (`napi-wasm` `env.table` undefined).
- `@parcel/watcher-wasm@2.5.1` loads on real Node 24.16.0 but emits a spurious `"update"` event vs native `@parcel/watcher`, and in rifty hits `NotImplementedError("fs.watch.encoding:'buffer'")` (`packages/runtime-js/src/builtins/fs-watch.ts:290`).
- Registry check (2026-12-11): no other `@parcel/watcher` wasm twin exists on npm.
- **Fault-classes inventory record:** Class `upstream-edge` (2.6.0/2.5.6 broken on real Node 24) + `platform-gap` (`fs.watch.encoding:'buffer'` in rifty); Authority live Node 24.16.0 reproduction + `packages/runtime-js/src/builtins/fs-watch.ts:290`; Kill condition: upstream ships a Node-24-working `@parcel/watcher-wasm` without extra events AND rifty implements `fs.watch({ encoding: 'buffer' })`. Keep compat ❌ until both land.
