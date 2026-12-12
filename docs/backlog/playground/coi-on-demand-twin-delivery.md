---
area: playground
status: draft
title: COI browser on-demand twin delivery over Sync-RPC with SRI verification and OPFS cache
created: 2026-12-11
why: Synchronous require() in COI child Workers needs compressed twin tarballs fetched, verified, unpacked, and cached in OPFS by the async owner without preloading every twin upfront
user_story: As a user in COI Workbench running vite build on a real npm/pnpm node_modules tree, I want required WASM twins fetched on demand and persisted in OPFS across reloads, but today twin bytes must be pre-seeded in VFS
blocked_by: []
sources: [ADR-0384, ADR-0531]
code: [packages/workbench/src/workers/guest-layout.ts, packages/workbench/src/workers/workbench-owner-runtime.ts, packages/workbench/src/workers/node-entry-main.ts, packages/workbench/src/glue/owner-sync-runtime-handlers.ts]
---

## Context

Provisional contract for the COI on-demand browser twin delivery unit following the in-process load-time `redirect` hook (`packages/runtime-js/src/module-loader/twin-substitution.ts`) and data-only catalogue (`@riftydev/shadow-registry/twins`). Depends on COI unstamped-tree child admission (`t3/workbench-unstamped-tree-admission`, in flight) so externally-written `node_modules` trees launch in `/home/project`.

Production delivery reuses `createProxiedRegistryClient` / `fetchHost`, `computeIntegrity`, and `extractPackageTarGz` already bundled in the owner Worker, mounts a read-only `/.rifty/twins` area in `guest-layout.ts`, wires the single `redirect` hook kind, and relays `twin.ensure` from nested children through `owner-sync-runtime-handlers.ts`. Does not edit `*bootstrap*.ts`.

## User scenario

In fresh Chromium COI Workbench, write an unmodified npm-installed `vite@7.3.8` (and `vite@8.4.2`, `cpu=wasm32`) tree without an install stamp into `/home/project/node_modules`, run `vite build` cold, warm in a second child, and after `page.reload()`: `dist/` bytes match live Node 24.16.0 on all three phases, cold fetches `.tgz` once per twin, warm and reload make 0 HTTP requests.

## Acceptance

1. `guest-layout.ts` mounts a read-only `/.rifty/twins` area backed by owner storage. Give each package and version an immutable, distinct real root. Fully invalidate the loader before reusing a root. Guest writes into `/.rifty/twins` fail loudly (`EACCES`/`EROFS`) → scenario
2. Generic `twin-delivery-owner.ts` registers `twin.ensure` on `SyncRpcDispatcher`, fetches `.tgz` (+ runtime deps) through the configured registry proxy (`fetchHost`), verifies `sha512` SRI before any VFS write, unpacks via `extractPackageTarGz` into a staging dir, verifies redirected entrypoints, and commits atomically via `.rifty-twin-ready.json` → scenario
3. Nested child Workers relay `twin.ensure` upstream through `owner-sync-runtime-handlers.ts` to the root owner → scenario
4. Chromium COI `tests/browser-unit/twin-delivery-coi.spec.ts` passes on real `vite@7.3.8` & `vite@8.4.2` trees (cold → warm → reload OPFS 0 HTTP, `dist/` sha256 = live Node) and records quiet-host (`load ≤ 3` under `/tmp/rifty-heavy.lock`) `.tgz` + `awaitFlush` timings → scenario

## Fault matrix

| axis × operation | honest outcome | artifact / fault target | trace |
|---|---|---|---|
| `corrupt-input` × bad `sha512` SRI or truncated `.tgz` | throws `EINTEGRITY` / unpack error; zero files committed to `/.rifty/twins` | `twin-delivery-owner.fault.test.ts` | → scenario |
| `torn-state` × crash/error mid-unpack before commit marker | staging dir ignored/cleaned on next call; partial dir never trusted | `twin-delivery-owner.fault.test.ts` | → scenario |
| `concurrent-same-key` × two child Workers require same twin simultaneously | single-flight serialized fetch/unpack; both callers see complete committed tree | `twin-delivery-owner.fault.test.ts` | → scenario |
| `unbounded-read` × stalled registry response | bounded-fetch stall timeout aborts cleanly with loud error | `twin-delivery-owner.fault.test.ts` | → scenario |
| `quota-perm-fail` × OPFS write/flush failure | surfaces failure through owner durability authority; never claims durable cache | `twin-delivery-owner.fault.test.ts` | → scenario |
| `poisoned-cache` × missing/corrupt commit marker or missing twin entry file | refuses stale dir, cleans and re-fetches or throws loudly offline | `twin-delivery-owner.fault.test.ts` | → scenario |

## Out of scope

No-COI delivery (`distribution/nocoi-twin-delivery-and-w3`); `sass-embedded` facade (`npm-client/sass-embedded-redirect-twin`); disk-readers bypassing the module loader (`runtime-js/load-time-substitution-disk-readers-ceiling`); any hook kind other than `redirect`.

## Decisions

- Fetch twin `.tgz` through the deployment's configured registry route (`fetchHost`, D-004); no hardcoded external URLs.
- Atomic staging dir + `.rifty-twin-ready.json` commit marker is the sole cache-readiness authority.
- Single hook kind: `redirect` only.
