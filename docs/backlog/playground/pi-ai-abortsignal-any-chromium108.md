---
area: playground
status: draft
title: Playground AI panel bundles @earendil-works/pi-ai AbortSignal.any call absent on Chromium 108
created: 2026-12-11
why: Extending tools/checks/es-floor.mjs to AbortSignal.any (ADR-0469 Chromium 108 floor) surfaced an unconditional AbortSignal.any call inside shipped @earendil-works/pi-ai@1.6.0/dist/models.js bundled into apps/playground/dist/assets/AiChatPanel-*.js; on Chromium 108 (AbortSignal.any landed in Chromium 116) Models.refresh() rejects with TypeError.
user_story: As a playground user on Chromium 108 opening AI chat model refresh, I want model refresh not to fail on missing AbortSignal.any, but today pi-ai 1.6.0 calls AbortSignal.any unconditionally.
sources: [ADR-0469, docs/public/compat/browsers.md, docs/process/rules/fault-classes.md]
code: [tools/checks/es-floor-third-party.mjs, tools/checks/es-floor.test.ts, apps/playground/vite.config.ts]
---

## Ceiling inventory entry (`fault-classes.md` §Guest-package adaptations)

| Field | Value |
|---|---|
| Adaptation / ceiling | Declared Chromium < 116 ceiling for `@earendil-works/pi-ai@1.6.0` `Models.refresh()` (`AbortSignal.any`) in playground AI panel |
| Class | `platform-gap` (third-party ES/Web API floor ceiling; Chromium 108–115 lacks `AbortSignal.any`) |
| Authority | ADR-0469; measured on real Chromium 108.0.5359.29 vs Chromium 148.0.7778.96 (`createModels().setProvider(...); refresh({ allowNetwork: false })` rejects `TypeError: AbortSignal.any is not a function` on 108, resolves `{ aborted: false, errors: Map(0) }` on 148); declared ⚠️ in `docs/public/compat/browsers.md` |
| Loud drift anchor | `tools/checks/es-floor-third-party.mjs` (`isPiAiAbortAny`) pins exact package `@earendil-works/pi-ai@1.6.0` (boundary-checked against version prefixes), bundle `apps/playground/dist/assets/AiChatPanel-*.js`, file `dist/models.js`, line 190, exact call expression, max 1 occurrence; version bump, new bundle, moved line, or extra call reds `pnpm check:es-floor` (`tools/checks/es-floor.test.ts`) |
| Kill condition | Upstream `@earendil-works/pi-ai` removes/guards unconditional `AbortSignal.any`, or rifty raises the browser floor to Chromium >= 116 |

## Context

Discovered while extending `tools/checks/es-floor.mjs` to check `AbortSignal.any` across all 373 shipped browser bundles on `origin/main` (`5b0b9550e`).

- Source: `node_modules/@earendil-works/pi-ai/dist/models.js:190` (`@earendil-works/pi-ai@1.6.0`), inside `Models.refresh()` (`Promise.all` async callback):
  `const signal = AbortSignal.any([callerSignal, controller.signal]);`
- Shipped bundle: `apps/playground/dist/assets/AiChatPanel-*.js` (sourcemap points to `models.js:190`).
- Observed on real Chromium 108 (`108.0.5359.29`, Playwright 1.28.1 `chromium-1033`): `typeof AbortSignal.any === 'undefined'`; `Models.refresh()` rejects its Promise with `TypeError: AbortSignal.any is not a function`. On Chromium 148 (`148.0.7778.96`), it resolves `{ aborted: false, errors: Map(0) }`.
- Dedup: searched `docs/backlog/` (no existing item for `pi-ai` `AbortSignal.any`) and `docs/adr/README.md` §Declined concepts (no match).

## Question

Should the playground AI panel remain declared unsupported on Chromium < 116 (ADR-0469 tier boundary), or should a floor-compatible `AbortSignal.any` shim / upstream `pi-ai` change close `Models.refresh()` on Chromium 108?
