---
area: toolchain-build
status: draft
title: Dev-server routes — `/__e2e-fixtures` root check without a separator; a malformed `%` kills the dev server or the Node-test registry server
created: 2026-12-07
why: left outside PR #643 (registry route upstream escape); the root check has no exploit today (no sibling dir), the malformed-`%` crash is one same-origin fetch
sources: [apps/playground/vite.config.ts, tools/registry/src/registry-route.ts]
code: [apps/playground/vite.config.ts, tools/registry/src/registry-route.ts]
---

## Context

Found in the PR #643 review; dedup: no backlog item, trap or declined concept names `/__e2e-fixtures` or the route's decode.

1. `/__e2e-fixtures` (`e2eFixturesPlugin`, dev + `vite preview`) confines reads with `join(fixturesDir, normalize(decodeURIComponent(url))).startsWith(fixturesDir)` — no separator, so a sibling `tests/e2e/fixtures*` passes. None exists today (`ls tests/e2e`). A browser script cannot climb: its path reaches the middleware absolute, and `normalize` of an absolute path drops leading `..`. A raw client can: Vite 5.4.21's bundled connect keeps the protohost of an absolute-form request target (`dist/node/chunks/dep-BK3b2jBa.js`, `getProtohost`, `req.url = protohost + …`), so `GET http://h/__e2e-fixtures/..%2f..%2f..%2ffixtures-x/f` gives `req.url = http://h/..%2f..%2f..%2ffixtures-x/f` → `decodeURIComponent` → `http://h/../../../fixtures-x/f` → `normalize` → `../fixtures-x/f` → `tests/e2e/fixtures-x/f`, passing the check (reviewer probe through the installed Vite middleware, PR #643 round 2).
2. A malformed `%` (`%E0`):
   - `/__e2e-fixtures/%E0`: `decodeURIComponent` throws inside `void (async () => …)()` before its `try` → unhandled rejection → the Vite dev/preview process exits (Node ≥ 15 default; Vite 5.4.21's dist installs no `unhandledRejection` handler — grep). Reviewer probe of the same shape under Node 24.16.0: exit 1; not probed end to end against `pnpm dev`. One `fetch` from any same-origin script, guest code included, ends the dev server or an e2e lane's webServer.
   - `registry-route.ts` handler: `decodeURIComponent` at entry throws synchronously → under Vite connect a 500; in the standalone Node-test registry server (plain `createServer`) the process exits 1 (reviewer probe, Node 24.16.0).

Reach: dev/preview servers and Node-test lanes only. Production serves `/npm-registry` through Netlify `_redirects` and Caddy, neither of these implementations, and has no `/__e2e-fixtures`.

## Question

Where does the fixtures plugin live so a row can instantiate it (today it is private to `vite.config.ts`), and is a refused malformed `%` a `400` in both routes (the route's other refusals are `410` + `x-rifty-registry`)?
