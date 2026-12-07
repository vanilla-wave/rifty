---
area: toolchain-build
status: draft
title: Dev-server routes — `/__e2e-fixtures` root check without a separator; malformed `%` crashes the Node-test registry server
created: 2026-12-07
why: same family as PR #643 (a request path escaping its root) left outside its class; no exploit today, nothing guards it
sources: [apps/playground/vite.config.ts, tools/registry/src/registry-route.ts, node_modules/.pnpm/vite@5.4.21_@types+node@22.19.19/node_modules/vite/dist/node/chunks/dep-BK3b2jBa.js]
code: [apps/playground/vite.config.ts, tools/registry/src/registry-route.ts]
---

## Context

Found in the PR #643 review (registry route upstream escape); dedup: no backlog item, trap or declined concept names `/__e2e-fixtures` or the route's decode.

1. `/__e2e-fixtures` (`e2eFixturesPlugin`, dev + `vite preview`) confines reads with `join(fixturesDir, normalize(decodeURIComponent(url))).startsWith(fixturesDir)` — no separator, so a sibling `tests/e2e/fixtures*` passes. None exists today (`ls tests/e2e`). A browser script cannot climb: its path reaches the middleware absolute, and `normalize` of an absolute path drops leading `..`. A raw client can: Vite 5.4.21's connect keeps the protohost of an absolute-form request target (`dep-BK3b2jBa.js:41246,41298`), so `GET http://h/__e2e-fixtures/..%2f..%2f..%2ffixtures-x/f` gives `req.url = http://h/../../../fixtures-x/f` → `normalize` → `../fixtures-x/f` → `tests/e2e/fixtures-x/f`, passing the check (path arithmetic checked with `node -e`; the end-to-end request not probed).
2. A malformed `%` (`GET /%E0`): `registry-route.ts` handler calls `decodeURIComponent` synchronously at entry → `URIError`. Under Vite connect that is a 500; in the standalone Node-test registry server (plain `createServer`) the process exits 1 (reviewer probe, PR #643). `/__e2e-fixtures` decodes inside an async IIFE → unhandled rejection.

Reach: dev/preview servers and Node-test lanes only; production (Netlify, Caddy) has neither route.

## Question

Where does the fixtures plugin live so a row can instantiate it (today it is private to `vite.config.ts`), and is a refused malformed `%` a `400` in both routes (the route's other refusals are `410` + `x-rifty-registry`)?
