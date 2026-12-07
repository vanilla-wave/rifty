---
area: service-worker
status: draft
title: Decide the SW registration type SDK pages use when Workbench registers the same script classic
created: 2026-12-07
why: `registerServiceWorker` defaults to `module` and `createSandbox` relies on it, while Workbench registers classic; on one scope and script URL each type flip is an SW update — the per-load churn #630 removed from the playground (#627)
user_story: As an embedder using `@riftydev/sdk` and `@riftydev/workbench` on one origin, I want one installed service worker, but today `createSandbox` and `openWorkbench` may register the same `/sw.js` with different types, installing and claiming a new version on each switch
sources: [https://github.com/rifty-labs/rifty/pull/630, https://github.com/rifty-labs/rifty/issues/627, docs/backlog/distribution/reference/workbench-sandbox-support-consumer-challenge.md]
code: [packages/service-worker/src/register.ts, packages/rifty/src/sandbox.ts, packages/workbench/src/workbench/open-workbench.ts, packages/workbench/src/workbench/internal/browser-workbench-composition.ts]
---

## Question

Can an embedder's page register `/sw.js` through the SDK's default `module` type
while Workbench registers it classic on the same scope, and if so which type
must the public entry points share? No carrier chosen. Not run.

## Context

Registration type per entry point today (from the code at #630's head):

| Entry point | Script / scope | Type | Where |
|---|---|---|---|
| `@riftydev/workbench` `openWorkbench` | `options.serviceWorker.url` / `.scope` | classic (no `type`) | `open-workbench.ts:194`, `browser-workbench-composition.ts:37` |
| `@riftydev/sdk` `createSandbox` | `serviceWorkerUrl ?? '/sw.js'` / `/` | module (helper default) | `sandbox.ts:756` → `register.ts:40` |
| `registerServiceWorker` (`@riftydev/service-worker`, `@riftydev/sdk/service-worker`) | caller's / `/` | `module` unless `type` passed | `register.ts:38-41` |
| playground `bootstrapPlayground` (app, not public) | `/sw.js` / `/` | classic since #630 | `apps/playground/src/boot.ts:182` |

- A register whose type differs from the newest worker's is an update (SW spec
  Register); `sw.ts` runs `skipWaiting` + `clients.claim` on each.
- Workbench publishes an IIFE `sw.js` (`tools/publishing/build-workbench-assets.mjs:84`);
  SDK embedders bundle `@riftydev/service-worker/sw` themselves
  (`packages/rifty/README.md:105`). An IIFE with no import/export evaluates as
  either type, so a mismatch churns rather than fails.
- The sandbox-support report mirrors both compositions (COI: classic required,
  non-COI: module optional) — consumer challenge P1 in `sources`.

## Reachability

Not run: no test or fixture registers through `createSandbox` and `openWorkbench`
on one scope with one script URL. Next attempt: a page doing both, CDP
`ServiceWorker.workerVersionUpdated` counting versions over load + reload (as
`tests/e2e/service-worker-single-version.spec.ts`).

Owner: service-worker. Trigger: SDK + Workbench composition work or an
embedder report. Dedup: no backlog item on the registration-type default
(searched `registerServiceWorker`, `type: 'module'`, `registration type`).
