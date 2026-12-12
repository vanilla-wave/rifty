---
area: distribution
status: draft
title: no-COI SDK on-demand twin delivery and child-worker execution for top-level node/.bin (W3)
created: 2026-12-11
why: Top-level project.run('node ...') in no-COI runs in-place in the owner Worker, blocking async twin fetch at synchronous require() (W3), and Vite 8 loads an installed Rolldown binding requiring SharedArrayBuffer (W1)
user_story: As an SDK user on the no-COI tier, I want vite@7 build, esbuild, rollup, and lightningcss to fetch their WASM twins on demand without freezing the page, and vite@8 to fail loudly at launch or binding load on unsupported hosts, but today in-place owner execution cannot fetch twins
blocked_by: [playground/coi-on-demand-twin-delivery]
sources: [ADR-0469, ADR-0539]
code: [packages/workbench/src/workers/no-coi-toolchain-owner.ts, packages/workbench/src/workers/no-coi-project-command.ts, packages/runtime-js/src/ipc/no-coi-child-worker.ts]
---

## Context

Provisional contract for no-COI browser twin delivery using the single `redirect` hook kind (`packages/runtime-js/src/module-loader/twin-substitution.ts`). On no-COI, ADR-0539 child Workers serve sync FS over sync XHR → Service Worker → Window → owner (with binary replies bypassing Window over `MessagePort`, keeping Window `longTasks = 0`), whereas in-place `project.run('node ...')` blocks the owner event loop so async `fetch()`/`DecompressionStream`/OPFS cannot run during synchronous `require()`.

Manager's default for in-place runs: route top-level `node`/`.bin` into an ADR-0539 child Worker whenever a controlling Service Worker is active, unifying COI and no-COI on one `twin.ensure` path; measure the child-Worker routing cost quietly in this unit before treating the choice as final.

## User scenario

In fresh Chromium no-COI SDK (`crossOriginIsolated === false`), run `project.run('vite build')` on an unmodified `vite@7.3.8` tree (and `lightningcss@1.33.0`): cold fetch produces `dist/` byte-identical to live Node 24.16.0 with Window `longTasks = 0`, warm and `page.reload()` make 0 HTTP requests; running `vite@8.4.2` must fail loudly naming `SharedArrayBuffer` at launch or binding load. The installed binding currently throws `ReferenceError`. Whether to preserve that error or issue a generic capability refusal is open. Count installation traffic separately. On `cpu=wasm32` both package managers install `@rolldown/binding-wasm32-wasi` directly. It never requests a twin.

## Acceptance

1. `no-coi-toolchain-owner.ts` lazily registers `twin-delivery-owner.ts` (`twin.ensure`) with tier `'no-coi'` for catalogue redirects. Keep the shared-memory check independent of catalogue redirects, without package names in the runtime or Workbench → scenario
2. When a controlling Service Worker is active, `no-coi-project-command.ts` routes top-level `node`/`.bin` into an ADR-0539 child Worker wired with the `redirect` twin hook (quiet-host latency cost measured before finalizing); when no SW controls the page, cached twins can resolve in-place. Launching the esbuild service still needs the child transport (`child_process.spawn.service-worker`). Cache misses throw `NotImplementedError('twin-delivery.no-coi-requires-service-worker')` → scenario
3. Chromium no-COI `tests/no-coi/twin-delivery-nocoi.spec.ts` passes (`esbuild@0.28.2`, `rollup@4.70.1`/`4.70.2`, `lightningcss@1.33.0`, `vite@7.3.8` byte-identical to live Node, cold/warm/reload, Window `longTasks = 0`; `vite@8.4.2` loud shared-memory refusal, zero Rolldown twin requests); `pnpm test:client-bundles` passes within budget → scenario

## Fault matrix

| axis × operation | honest outcome | artifact / fault target | trace |
|---|---|---|---|
| `false-fallback` × installed Rolldown binding on no-COI | loud failure naming SharedArrayBuffer at launch or load, zero Rolldown twin requests | `tests/no-coi/twin-delivery-nocoi.spec.ts` | → scenario |
| `quota-perm-fail` / SW absent × twin cache miss in no-SW in-place run | loud `NotImplementedError('twin-delivery.no-coi-requires-service-worker')` | `no-coi-project-command.test.ts` | → ADR-0539 |
| `torn-state` × SW killed mid-`twin.ensure` sync XHR | child throws transport error; owner staging dir never committed | `twin-delivery-owner.fault.test.ts` | → ADR-0539 |

## Out of scope

Running `rolldown`/Vite 8 on no-COI (`npm-client/rolldown-wasm-shared-memory-ceiling`); direct sync XHR from the owner Worker; any hook kind other than `redirect`.

## Decisions

- Manager's default for in-place runs: route top-level `node`/`.bin` into an ADR-0539 child Worker when a Service Worker controls the page; quiet-host cost to be measured in this unit before finalizing.
- Single hook kind: `redirect` only.
