# ADR 0600: http.Agent and https.Agent ride the transport; their connection creation is bypassed

Status: Proposed
Date: 2026-12

> TL;DR: `http.Agent`/`https.Agent` are Node v24.16.0's (`_http_agent.js`, `https.js` transcribed): they
> construct, subclass, are called without `new`. A request resolves its agent as `_http_client.js` does and
> runs its methods by ordinary dispatch, a subclass's too. Only the base `createConnection` decides: on the
> options Node would hand `net.connect`/`tls.connect` it hands out the request's own transport exchange, or
> refuses by name. No pool. Supersedes the Agent clauses of ADR-0181 D2/D3 and ADR-0464 §4.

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
2. **Agent resolved as Node** (`_http_client.js:215`, `http/client.ts`): `options.agent`, else
   `options._defaultAgent` (`node:https` passes its current `globalAgent`, `https.js:626`), else the current
   `http.globalAgent` (an accessor, assignable; the loader-local `node:http` shares it); `false` → a fresh
   `new defaultAgent.constructor()`. The built-in default (`http.globalAgent` as made, `https.globalAgent`'s
   config object) keeps rifty's own no-agent path, which is Node 24's default agent (keep-alive, 5000 ms)
   without its books.
3. **The decision is where Node takes it.** `agent.addRequest(req, options)` runs; the base `createSocket`
   (transcribed) calls `this.createConnection(options, oncreate)` by dispatch, with the request in a
   synchronous slot. The base `createConnection` (`http/agent.ts` `connectExchange`; https: `tls.connect`)
   classifies the options it was given (`http/connect-options.ts`) and returns the request's own transport
   exchange. Classification, from Node's sources (each list cites its site; parity
   `http/connect-options-keys` fails on a key a site reads that is not classified):
   - host/port equal to the request's own target (host case-folded, port as `validatePort` takes it, a
     string port included); else refused `http.Agent.host`/`port` — another route is
     `net/http-agent-connect-intent`'s;
   - no effect, each with a row: the lookup keys (`lookup`, `family`, `hints`, `autoSelectFamily*`) for an
     IP-literal host (Node skips the lookup), defaults (`family: 0`, `localPort: 0`, `noDelay: true`,
     `rejectUnauthorized: true`, `minDHSize: 1024`, `servername` = the host), `timeout` (the exchange's),
     keep-alive (the transport's own, compat), `emitClose`/`autoDestroy`/`decodeStrings` (Node's `Socket`
     overrides them);
   - any other value of a key Node's connect reads → the exchange's connect error,
     `NotImplementedError('http.Agent.<key>')` when the agent's option, `http.request.<key>` when the
     request's, `node:https[.Agent].<key>` for TLS. Keys Node's connect does not read are ignored as there.
   A request without an agent classifies its own options the same way, at creation. The base
   `createConnection` with no request (called directly, a fake request) →
   `NotImplementedError('http.Agent.createConnection')` (`https.Agent.createConnection`). An agent's own
   connect (an override, a proxy agent) runs as in Node and meets rifty's `net.connect`/`net.Socket`/
   `req._implicitHeader`, each a named refusal; a `proxyEnv` agent's `createConnection` refuses
   `http.Agent.proxyEnv`. A rewritten `req.path` is sent (origin-form; an absolute form →
   `http.request.path`). A socket handed in via `req.onSocket` → `http.ClientRequest.onSocket`; an error
   handed in is the request's `'error'`, as `onSocketNT`.
4. **No pool.** A finished exchange leaves the agent's books (`agentRemove`): `freeSockets` stays empty,
   `reusedSocket` `false`, `keepSocketAlive`/`reuseSocket` never called; a queued request gets a fresh
   exchange (`createSocket` per Node reuse). Declared, not refused: the request still completes as in Node;
   the transport keeps its own connection reuse. `QueuedRequest` (`_http_agent.js:357`) is not transcribed:
   rifty's `AsyncResource` captures no store (parity `queue-als` rows, backlog
   `runtime-js/async-local-storage-await-context`).
5. **TLS session cache** (`_getSession`/`_cacheSession`/`_evictSession`) is not carried: only Node's TLS
   `createConnection` uses it (`https.js:352/421/427`).

## Consequences

- Plain agents in got/axios/node-fetch work over real tarballs (acceptance `http/agent-clients`).
- A subclass's `addRequest`/`createSocket`/`createConnection` runs; one that keeps the request's target and
  calls the base rides the transport.
- Proxy agents and `@npmcli/agent` run their own connect and stay loud at rifty's socket layer until
  `net/http-agent-connect-intent`.
- `http.globalAgent` is exported, assignable; the built-in one keeps the no-agent path, its books empty (compat `http.md`).
