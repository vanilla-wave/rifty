---
area: toolchain-build
status: draft
title: Dev-server routes — `/__e2e-fixtures` root check and malformed-`%` crash; registry-route leftovers from PR #643
created: 2026-12-07
why: left outside PR #643 (registry route upstream escape); the root check has no exploit today (no sibling dir), the `/__e2e-fixtures` malformed-`%` crash is one same-origin fetch that ends the dev server
sources: [apps/playground/vite.config.ts, tools/registry/src/registry-route.ts]
code: [apps/playground/vite.config.ts, tools/registry/src/registry-route.ts]
---

## Context

Found in the PR #643 review (rounds 1–3); dedup: no backlog item, trap or declined concept names `/__e2e-fixtures` or these route behaviors.

1. `/__e2e-fixtures` (`e2eFixturesPlugin`, dev + `vite preview`) confines reads with `join(fixturesDir, normalize(decodeURIComponent(url))).startsWith(fixturesDir)` — no separator, so a sibling `tests/e2e/fixtures*` passes. None exists today (`ls tests/e2e`). A browser script cannot climb: its path reaches the middleware absolute, and `normalize` of an absolute path drops leading `..`. A raw client can: Vite 5.4.21's bundled connect keeps the protohost of an absolute-form request target (`dist/node/chunks/dep-BK3b2jBa.js`, `getProtohost`, `req.url = protohost + …`), so `GET http://h/__e2e-fixtures/..%2f..%2f..%2ffixtures-x/f` gives `req.url = http://h/..%2f..%2f..%2ffixtures-x/f` → `decodeURIComponent` → `http://h/../../../fixtures-x/f` → `normalize` → `../fixtures-x/f` → `tests/e2e/fixtures-x/f`, passing the check (reviewer probe through the installed Vite middleware, PR #643 round 2).
2. `/__e2e-fixtures/%E0`: `decodeURIComponent` throws inside `void (async () => …)()` before its `try` → unhandled rejection → the Vite dev/preview process exits (Node ≥ 15 default; Vite 5.4.21's dist installs no `unhandledRejection` handler — grep). Reviewer probe of the same shape under Node 24.16.0: exit 1; not probed end to end against `pnpm dev`. One `fetch` from any same-origin script, guest code included, ends the dev server or an e2e lane's webServer. (The registry route's own malformed-`%` crash was fixed in PR #643: `410 refused-malformed`.)
3. Registry route, no harm on registry.npmjs.org today (reviewer + `curl` probes, PR #643 round 3):
   - a decoded `%2F` inside an allowlisted first segment passes the lock verdict under that name while the encoded path goes upstream: `/esbuild-wasm%2F..%2Flodash`, `/@rollup%2Fwasm-node%2F..%2F..%2Flodash`, `/%2Fesbuild-wasm` → forwarded as sent; npmjs answers 405/404 (it does not normalize decoded `..`). An upstream that decodes `%2F` and then normalizes would read lodash.
   - `forward` passes the upstream's hop-by-hop response headers (`connection`, `keep-alive`) to the client; a `Connection: close` client waited for the keep-alive timeout (~30 s) in a probe.
   - refusal keys: `escape`/`malformed` log the raw url, `metadata`/`tarball`/`method` the decoded path.
   - in live mode a malformed percent-escape (`GET /pkg%zz`) is answered by the route's own `410 refused-malformed`, where the live contract (pass-through) would give the upstream's answer (PR #643 body; before #643: a crash).

Reach: dev/preview servers and Node-test lanes only. Production serves `/npm-registry` through Netlify `_redirects` and Caddy, neither of these implementations, and has no `/__e2e-fixtures`.

## Question

Where does the fixtures plugin live so a row can instantiate it (today it is private to `vite.config.ts`); does the lock verdict refuse a decoded path with an empty or dot segment (item 3, first bullet) or keep it as npmjs answers it?
