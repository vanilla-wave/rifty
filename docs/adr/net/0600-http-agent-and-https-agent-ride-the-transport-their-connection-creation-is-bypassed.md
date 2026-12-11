# ADR 0600: http.Agent and https.Agent ride the transport; their connection creation is bypassed

Status: Proposed
Date: 2026-12

> TL;DR: `http.Agent`/`https.Agent` are Node v24.16.0's (`_http_agent.js`, `https.js` transcribed): they
> construct, subclass, are called without `new`; a request through one runs Node's `addRequest` →
> `createSocket`, which mints the request's own transport exchange in place of `createConnection`. No pool.
> An agent that creates its own connections, or would send the request elsewhere or drop a TLS choice, is
> refused loudly on the request. Supersedes the Agent clauses of ADR-0181 D2/D3 and ADR-0464 §4.

## Context

`new http.Agent()`/`new https.Agent()` threw (ADR-0464 §4, ADR-0181 D3); a request with an agent other than
`globalAgent`/`false` threw. Every npm HTTP client passing a plain keep-alive agent (got `agent:{http,https}`,
axios `httpAgent`/`httpsAgent`, node-fetch `agent`) failed. The agent's job is choosing and pooling
connections; rifty's transport (port registry, host `fetch`) owns connections and pools out of sight.
Whole matrix vs Node: generated parity `http/agent-matrix` (declared cells in `agent-matrix.declared.ts`).

## Decision

1. **Object as Node.** Constructor, options validation, members, `getName`, `addRequest`, `removeSocket`,
   `keepSocketAlive`, `reuseSocket`, `destroy`, the `'free'` handler, keylog listener: transcribed, each
   citing its Node line (`packages/net/src/http/agent.ts`, `https-agent.ts`).
2. **Connection bypassed.** The base `createSocket` takes the request's transport exchange
   (kept per request in `transportExchange`) instead of calling `createConnection`; the queue under `maxSockets`/
   `maxTotalSockets`, `'free'`, `destroy()`, timeouts run Node's code over it. The base `createConnection`
   called directly (no request to ride) → `NotImplementedError('http.Agent.createConnection')`
   (`https.Agent.createConnection`).
3. **No pool.** A finished exchange leaves the agent's books (`agentRemove`): `freeSockets` stays empty,
   `reusedSocket` `false`, `keepSocketAlive`/`reuseSocket` never called; a queued request gets a fresh
   exchange. Declared, not refused: the request still completes as in Node; the transport keeps its own
   connection reuse.
4. **One decision point, `assertAgentRoute`** (`http/client.ts`), on the request: resolved `createSocket` or
   `createConnection` not the base one (structural identity, no package knowledge) →
   `NotImplementedError('http.request.agent')`; agent `host`/`port`/`socketPath` other than the target or a
   `proxyEnv` → `http.Agent.<key>`. An agent rewriting `req.path` → `http.request.path`; handing the request
   a socket of its own via `req.onSocket` → `http.ClientRequest.onSocket`. Connect intent (running an
   agent's own connection path) is backlog `net/http-agent-connect-intent`; it replaces the first clause.
5. **TLS.** An `https.Agent`'s TLS options (`ca`, `cert`, `rejectUnauthorized: false`, …) are refused as on
   the request (`node:https.Agent.<name>`): the page fetch performs its own validated TLS. The TLS session
   cache (`_getSession`/`_cacheSession`/`_evictSession`) is not carried: only Node's TLS `createConnection`
   uses it (`https.js:352/421/427`).

## Consequences

- Plain agents in got/axios/node-fetch work over real tarballs (acceptance `http/agent-clients`).
- Proxy agents (`http-proxy-agent`, `https-proxy-agent`, `socks-proxy-agent`, `agent-base`) and
  `@npmcli/agent` stay loud until connect intent lands.
- `http.globalAgent` is still not exported (backlog `net/http-module-export-list`).
