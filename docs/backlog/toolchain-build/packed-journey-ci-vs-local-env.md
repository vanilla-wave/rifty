---
area: toolchain-build
status: draft
title: CI runs the packed journey without the vitest wrapper that local `test:packed-consumer` still uses
created: 2026-12-07
why: CI and the local repro build the packed consumer under different env (NODE_ENV/VITEST/TEST), so a future env-branching bundle can red in CI and pass locally.
sources: [PR #645 cross-review round 2]
code: [.github/workflows/ci.yml, package.json, tests/integration/workbench-packed-consumer.test.ts, tests/integration/workbench-packed-consumer.mjs]
---

## Context

Since PR #645 the e2e `packed` lane runs `node tests/integration/workbench-packed-consumer.mjs --with-budgets`
directly; local `pnpm test:packed-consumer` and `test:e2e` still go through
`workbench-packed-consumer.test.ts` (vitest 2.1.9: `NODE_ENV ??= 'test'`, `VITEST=true`, `TEST=true`,
inherited by every runner subprocess — rifty's `pnpm -r run build`, the consumer's `npm run build`; Vite 5.4.21 `isProduction` reads `NODE_ENV`). The
wrapper also asserts `Packed Workbench consumer passed` in the output; CI reads the exit code only.
No reader today (2026-12-07): no `import.meta.env.DEV/PROD/MODE` or `NODE_ENV` in workbench/agent/sdk
`src` or the fixture; of the journey's 176 externals only vite and postcss read them; no
`development|production` export conditions. Not observed red.

## Question

Should CI and the local repro run the packed journey the same way — which, and does the wrapper's
pass-line assertion stay?
