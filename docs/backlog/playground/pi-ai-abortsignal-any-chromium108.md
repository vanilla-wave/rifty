---
area: playground
status: draft
title: Playground AI panel bundles @earendil-works/pi-ai AbortSignal.any call absent on Chromium 108
created: 2026-12-11
why: Extending tools/checks/es-floor.mjs to AbortSignal.any (ADR-0469 Chromium 108 floor) surfaced an unconditional AbortSignal.any call inside shipped @earendil-works/pi-ai@1.6.0/dist/models.js bundled into apps/playground/dist/assets/AiChatPanel-*.js; on Chromium 108 (AbortSignal.any landed in Chromium 116) Models.refresh() throws TypeError.
user_story: As a playground user on Chromium 108 opening AI chat model refresh, I want model refresh not to fail on missing AbortSignal.any, but today pi-ai 1.6.0 calls AbortSignal.any unconditionally.
sources: [ADR-0469]
code: [tools/checks/es-floor-third-party.mjs, apps/playground/vite.config.ts]
---

## Context

Discovered while extending `tools/checks/es-floor.mjs` to check `AbortSignal.any` across all 379 shipped bundles on `origin/main` (`5b0b9550e`).

- Source: `node_modules/@earendil-works/pi-ai/dist/models.js:190` (`@earendil-works/pi-ai@1.6.0`), inside `Models.refresh()`:
  `const signal = AbortSignal.any([callerSignal, controller.signal]);`
- Shipped bundle: `apps/playground/dist/assets/AiChatPanel-*.js` (sourcemap points to `models.js:190`).
- Observed on real Chromium 108 (`108.0.5359.29`, Playwright 1.28.1 `chromium-1033`): `typeof AbortSignal.any === 'undefined'`. Calling `AbortSignal.any(...)` throws `TypeError: AbortSignal.any is not a function`.
- Dedup: searched `docs/backlog/` (no existing item for `pi-ai` `AbortSignal.any`) and `docs/adr/README.md` §Declined concepts (no match).
- Currently pinned narrowly by exact package version, path, and expression in `tools/checks/es-floor-third-party.mjs` (`PI_AI_ABORT_ANY`) so `pnpm check:es-floor` still rejects any new `AbortSignal.any` call in product code or other dependencies.

## Question

Should the playground AI panel remain declared unsupported on Chromium < 116 (ADR-0469 tier boundary), or should a floor-compatible `AbortSignal.any` shim / upstream `pi-ai` change close `Models.refresh()` on Chromium 108?
