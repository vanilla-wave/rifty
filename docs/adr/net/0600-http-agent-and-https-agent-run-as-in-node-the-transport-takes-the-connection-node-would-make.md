# ADR 0600: http.Agent and https.Agent run as in Node; the transport takes the connection Node would make

Status: Proposed
Date: 2026-12

> TL;DR: `http.Agent`/`https.Agent` are Node v24.16.0's (`_http_agent.js`, `https.js` transcribed). Every
> request goes through an agent object — the built-in `http.globalAgent`/`https.globalAgent` are real
> instances — resolved as `_http_client.js` does and run by ordinary dispatch down to the base
> `createConnection`. There, on the options Node would hand `net.connect`/`tls.connect`, read and
> validated as Node reads them, the request's own transport exchange is created (its scheme: the
> connection's, TLS or not) or refused by name. No pool. Supersedes the Agent clauses of ADR-0181 D2/D3 and
> ADR-0464 §4.

## Context

`new http.Agent()`/`new https.Agent()` threw (ADR-0464 §4, ADR-0181 D3); a request with an agent other than
`globalAgent`/`false` threw. Every npm HTTP client passing a plain keep-alive agent (got `agent:{http,https}`,
axios `httpAgent`/`httpsAgent`, node-fetch `agent`) failed. The agent's job is choosing and pooling
connections; rifty's transport (port registry, host `fetch`) owns connections and pools out of sight.
Two review rounds found requests leaving by another route than Node's (a structural pre-check; the
built-in global agent skipped by identity, a shared «unset» test, the URL's scheme): one path, Node's, is
the fix. Whole matrix vs Node: generated parity `http/agent-matrix` (declared cells in
`agent-matrix.declared.ts`) and the generated connect-option boundary matrix.

## Decision

1. **Object as Node.** Constructor (`proxyEnv` parsed as `internal/http.js` does — an invalid URL is
   `ERR_PROXY_INVALID_CONFIG` at construction), options validation, members, `getName`, `addRequest`,
   `createSocket`, `removeSocket`, `keepSocketAlive`, `reuseSocket`, `destroy`, the `'free'` handler,
   keylog listener: transcribed, each citing its Node line (`packages/net/src/http/agent.ts`,
   `https-agent.ts`, `http/proxy-config.ts`).
2. **One path** (`_http_client.js:215-256`, `http/client.ts`): `options.agent`, else `options._defaultAgent`
   (`node:https` passes its current `globalAgent`, `https.js:626`), else the current `http.globalAgent`
   (accessor, assignable); `false` → `new defaultAgent.constructor()`. The global agents are real
   instances (`{keepAlive: true, scheduling: 'lifo', timeout: 5000}`), mutated in place as in Node. The
   protocol check (`ERR_INVALID_PROTOCOL`), `defaultPort` and the port/host defaults are Node's. One
   exception, declared: no agent and an `options.createConnection` function — Node calls the function
   (`:220,420`); rifty takes the default agent and does not call it (rows `create-connection/*`; a
   function connecting elsewhere is a silent wrong destination owned by `net/http-agent-connect-intent`).
3. **The decision is where Node takes it.** The base `createSocket` calls `this.createConnection(options,
   oncreate)` by dispatch, with the request in a synchronous slot. The base `createConnection`
   (`http/agent.ts` `connectExchange`; https: `tls.connect`):
   - a `proxyEnv` that proxies this request (`checkShouldUseProxy`) → `http.Agent.proxyEnv`; otherwise
     direct, as Node;
   - the options are read in Node's order with Node's own «is set» predicate and validation per key
     (`http/connect-options.ts`, each entry citing its Node line): JS validation throws Node's error
     from there, synchronously; a set value the transport cannot apply → the exchange's connect error,
     `NotImplementedError('http.Agent.<key>')` (agent's option), `http.request.<key>` (request's),
     `node:https[.Agent].<key>` (TLS); a final host/port other than the request's target → `http.Agent.host`/
     `port` (another route is `net/http-agent-connect-intent`'s). Keys Node's connect does not read are
     ignored, as there; one it reads and rifty does not classify refuses (parity
     `http/connect-options-keys`);
   - the exchange's scheme is the connection's (`tls.connect` → `https:`), not the URL's; a TLS
     connection to a loopback host → `node:https.loopback` (the port registry serves plaintext).
   The base `createConnection` with no request (direct call, fake request) →
   `http.Agent.createConnection`/`https.Agent.createConnection`. An agent's own connect (an override, a
   proxy agent) runs as in Node and meets rifty's `net.connect`/`net.Socket`/`req._implicitHeader`, each a
   named refusal. A rewritten `req.path` is sent (origin-form; an absolute form → `http.request.path`). A
   socket handed in via `req.onSocket` → `http.ClientRequest.onSocket`; an error handed in is the
   request's `'error'`, as `onSocketNT`.
4. **No pool.** A finished exchange leaves the agent's books (`agentRemove`): `freeSockets` stays empty,
   `reusedSocket` `false`, `keepSocketAlive`/`reuseSocket` never called; a queued request gets a fresh
   exchange (`createSocket` per Node reuse). Declared, not refused: the request still completes as in Node;
   the transport keeps its own connection reuse. `QueuedRequest` (`_http_agent.js:357`) is not transcribed:
   rifty's `AsyncResource` captures no store (parity `queue-als` rows, backlog
   `runtime-js/async-local-storage-await-context`).
5. **TLS session cache** (`_getSession`/`_cacheSession`/`_evictSession`) is not carried: only Node's TLS
   `createConnection` uses it (`https.js:352/421/427`).

## Guest ownership and connection callbacks

The loader binds HTTP and HTTPS namespaces through the io registry's host-only factory.
Process-wide modules would share agent mutations across entries. Reading the current process at
request time would give a retained client the next guest's proxy. Constructors stay shared.
The loader binds the owning process at startup. A no-COI invocation follows replacements of
`process.env` until its existing scope ends, then retains the final object before host restore.
Standalone loaders sharing the REPL process keep their last observed env when replaced.
Like Node, the parsed proxy configuration is a symbol property inherited through agent wrappers.
An HTTP request exposes its absolute target and proxy headers before the connection refuses.
`NODE_USE_ENV_PROXY=1` is captured at loader creation. Any initial proxy loads HTTP then, otherwise
first import does. HTTPS reads its own proxy on module load. TLS reads the guest's
`NODE_TLS_REJECT_UNAUTHORIZED` default at connect, before spreading options. No guest trust-store
configuration or fetch proxy support. Native handles and OpenSSL payload checks stay named refusals.

A registered local port proves the HTTP connection. The base callback and socket listeners
share one `connect` event. Subclasses may translate socket errors before completing the request.
Fetch and the sibling broker require assignment before dispatch. There, a callback passed to
the base without assigning the socket gets `http.Agent.createConnection`. A socket assigned
immediately or later carries the request without notification. A wrapper assigning only from
`socket.once('connect', …)` can hang. An observer alongside an independent delayed assignment
looks identical before assignment (`net/http-agent-connect-intent`). A deferred call to the
base outside `createSocket` stays refused.

## Consequences

- Plain agents in got/axios/node-fetch work over real tarballs (acceptance `http/agent-clients`); real TLS
  requests through `https.Agent`/`https.globalAgent` complete against an offline CA.
- A subclass's `addRequest`/`createSocket`/`createConnection` runs — on the global agent too; one that keeps
  the request's target and calls the base rides the transport.
- `http.request('https://…')` is `ERR_INVALID_PROTOCOL`, as in Node: hosts use `node:https` for https
  (rifty's git plugin does).
- Option refusals and Node's validation errors arrive where Node's do (validation synchronously out of
  `http.request`; refusals as the request's `'error'`), not as an early synchronous guard.
- Proxy agents and `@npmcli/agent` run their own connect and stay loud at rifty's socket layer until
  `net/http-agent-connect-intent`.
