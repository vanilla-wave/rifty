---
area: net
status: draft
title: "A request without an agent (default or `agent: false`) sends no `Connection` header; Node sends `keep-alive` / `close`"
created: 2026-12-11
why: a guest server reading `req.headers.connection` (or keep-alive logic keyed on it) sees none from a rifty client on loopback, and `keep-alive` on egress for `agent: false`, where Node's client says `close`
sources: [tools/node-parity-runner/cases/http/agent-matrix.declared.ts, docs/adr/net/0600-http-agent-and-https-agent-ride-the-transport-their-connection-creation-is-bypassed.md]
code: [packages/net/src/http/client-request.ts]
---

## Context

Found by the agent-on-fetch PR (ADR-0600), which renders Node's `Connection` header only for a request
through an agent (`#withConnection`, `client-request.ts`) and leaves the no-agent path unchanged (its brief).

Parity `http/agent-matrix` cell `request/<route>/agent:false/one`, Node v24.16.0 vs rifty, guest
`http.get({ port, path: '/echo', agent: false })`, server echoes `req.headers.connection`:

| route | Node | rifty |
|---|---|---|
| loopback (port registry) | `"close"` | `null` |
| egress (host fetch, undici) | `"close"` | `"keep-alive"` (undici's own) |

Node `_http_client.js` `_storeHeader` writes `Connection: keep-alive` under a keep-alive agent (the default
`globalAgent` in Node 24) and `Connection: close` otherwise. The cell is declared in
`agent-matrix.declared.ts`; it reds when this is fixed. Default-agent requests (no `agent` option) are
not a matrix cell; the loopback header is likewise absent there (same code path).

Open: on egress, Chromium drops `connection` (forbidden header) and the Node host's undici passes only
`close` — whether `agent: false`'s `close` reaching the server over egress is wanted is a question, not
a given.
