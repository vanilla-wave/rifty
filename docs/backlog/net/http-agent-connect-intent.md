---
area: net
status: draft
title: "An agent's own `net.connect`/`tls.connect` to its request's target rides the transport (npm's `@npmcli/agent`); any other connect stays loud"
created: 2026-12-11
why: real npm 11.21.3 cannot make its first request — `@npmcli/agent` (agent-base 7) opens connections in `connect()` with rifty's `net.connect`/`tls.connect`, which have no socket; the same calls are every proxy agent's, so only where it connects tells npm's direct agent from a proxy
user_story: As a developer running real npm in rifty, I want `npm install` to reach the registry through npm's own agent, but today its connect ends in `NotImplementedError('net.connect')` (`ERR_INVALID_PROTOCOL` before connect on HTTPS)
sources: [docs/adr/net/0600-http-agent-and-https-agent-run-as-in-node-the-transport-takes-the-connection-node-would-make.md, docs/public/compat/http.md, tools/node-parity-runner/cases/http/agent-matrix.declared.ts]
code: [packages/net/src/http/client.ts, packages/net/src/http/agent.ts, packages/net/src/net.ts, packages/runtime-js/src/builtins/null-net-stubs.ts]
---

## Context

The agent-on-fetch PR (ADR-0600) resolves a request's agent as `_http_client.js`
does and runs its methods by dispatch; the one decision point is the base
`createConnection` (`agent.ts` `connectExchange`): on the options Node would
connect with, the request's own target rides the transport, anything else is
refused by name (`connect-options.ts`). An agent with its own connect
(`@npmcli/agent`, proxy agents, an override not calling the base) runs it as in
Node and meets rifty's socket layer: `net.connect`, `net.Socket#connect`,
`tls.connect`, `dns.lookup` refuse; `http-proxy-agent` refuses earlier at
`req._implicitHeader`. Matrix rows `request/*/package/*`,
`request/*/override/createConnection|own createConnection property`,
`request/*/(globalAgent|defaultAgent)/*proxy-agent*`.

**Owned here, wrong destination (declared silent difference):** matrix cell
`request/loopback/create-connection/other-target` — `http.request` with
`options.createConnection` and no agent, the function connecting to another
loopback port. Node calls it and reaches that server (`status 200 body other
calls=1`); rifty takes the default agent (`resolveAgent`, `client.ts`), does
not call the function and reaches the URL's target (`calls=0`). The rest of
that branch (function not called, own target) is `net/http-client-socket-options`.
Kill: the cell equals Node or refuses by name.

What remains here: an agent's own `net.connect`/`tls.connect` (or
`net.createConnection`) to its in-flight request's own target rides the
transport, classified as the base `createConnection` classifies its options
(`connect-options.ts`); any other target or any byte written into that socket
stays loud.

Measured 2026-12-11, Node v24.16.0, packages at npm 11.21.3's bundled versions
(fixture `tools/node-parity-runner/fixtures/npm/npm-agents`; probe: own names +
owner of each method on the prototype chain):

| package | Node | if bypassed (route straight out) | distinguishable before connecting? |
|---|---|---|---|
| `@npmcli/agent` 4.0.2, no proxy | `connect()` → `(tls\|net).connect(options)` to the request's own host:port (`lib/agents.js:131`) | same target over fetch | — |
| `@npmcli/agent` with `proxy` (option, or `https_proxy`/`http_proxy`/`proxy` env, `lib/proxy.js`) | `connect()` → `proxy.connect(request, options)` (`agents.js:123`) | straight to the target | no: own names, chain `Agent>Agent>Agent>EventEmitter`, method owners identical to no-proxy; the proxy is a private `#proxy` |
| `http-proxy-agent` 7.0.2 | own `addRequest`: `req.path` = absolute URL, `Proxy-Authorization`, `Proxy-Connection`; `connect()` → net/tls to the proxy | straight to the target, proxy credentials sent to it | yes (`req.path` rewritten; PR 1 refuses it) |
| `https-proxy-agent` 7.0.6 | `connect()` → net/tls to the proxy (`dist/index.js:96,100`), `CONNECT`, then `tls.connect` over it (`:132`) | straight to the target | no |
| `socks-proxy-agent` 8.0.5 | `connect()` → `SocksClient.createConnection` (`dist/index.js:154`), `tls.connect` over it (`:164`) | straight to the target | no |

What agent-base 7.1.4 / `@npmcli/agent` 4.0.2 touch on the socket before the
request is written:
- agent-base `createSocket` (`dist/index.js:122`): `incrementSockets(name)`
  (`:75`) builds `new net.Socket({ writable: false })` (`:89`) as a placeholder
  whenever `maxSockets` or `maxTotalSockets` is finite (npm: `maxSockets` 15),
  pushes it into `sockets[name]`; then `this.connect(req, connectOpts)` (`:130`);
  `socket instanceof http.Agent` (`:133`); `super.createSocket` (`:144`) →
  its own `createConnection()` (`:150`) returns the socket `connect()` resolved.
- `@npmcli/agent` `connect()` (`lib/agents.js:105`): `options.lookup ??=`
  (`:108`, npm's DNS cache), `socket.setKeepAlive(keepAlive, keepAliveMsecs)`
  (`:134`), `socket.setNoDelay(keepAlive)` (`:135`), `socket.secureConnecting` /
  `socket.connecting` (`:140`), `once(socket, 'secureConnect' | 'connect')`
  (`:141`), `once(socket, 'error')` (`:149`), `socket.setTimeout(idle, …)` →
  `socket.destroy(IdleTimeoutError)` (`:156`); `addRequest`:
  `request.setHeader('connection', …)` (`:178`), `proxy.setRequestProps` (`:175`).
- Socket members the Node client then uses are in
  `/home/user/rifty-npm-pnpm-research/virtual-socket-prototype.md` §4 (npm column).

Today `net.connect`/`net.createConnection` throw (`packages/net/src/net.ts:269`),
`tls.connect` throws (`packages/runtime-js/src/builtins/null-net-stubs.ts:270`).

Found by ADR-0600's round 1 (matrix row `request/egress/globalAgent/https-proxy-agent`,
declared): agent-base 7's `protocol` getter, with no `secureEndpoint`/`protocol`
option, sniffs `new Error().stack` for `(https.js:` / `node:https:` frames
(`agent-base/dist/index.js` `isSecureEndpoint`). Rifty's `node:https` shows no such
frame, so an agent-base agent on an `https:` request reports `http:` and
`https.request` throws `ERR_INVALID_PROTOCOL` before its connect runs.

This affects npm 11's own HTTPS agent too. Its bundled `make-fetch-happen` retries GET failures
including `FETCH_ERROR` and `ERR_INVALID_PROTOCOL` when retries are enabled, without falling back
to a direct request.

Also owned here: HTTP connect listeners for fetch and sibling-realm connections. No connection
notification is available before sending. The broker posts URL, headers and body before
`accept`. An assigned socket works without that event. With no assignment, a callback passed
to the base fails by name, but a wrapper waiting on `socket.once('connect', …)` can hang.
Refusing on listener presence also breaks an observer with an independent delayed assignment.
A deferred call to the base outside `createSocket` is refused. Kill when both listener forms
have Node's ordering and error delivery without sending before assignment or breaking delayed
completion (matrix `connect-callback/*`, `connect-event/*`).

## Question

Can the socket-layer boundary answer an agent's connection by its intent —
`net.connect`/`tls.connect`/`net.createConnection` called inside an agent's
connection path for an in-flight request, with the request's own target →
a transport-backed socket (the request rides fetch / the port registry);
another address, or any byte written into that socket → loud
`NotImplementedError` — with the base `createConnection`'s classification
(`connect-options.ts`) as the one rule for both?

Open points the answer must carry:
- **Tie to its request, not its address.** 15 parallel npm requests to one
  registry all ask for the same host:port. A tie by address hands request A's
  exchange to request B (wrong body, wrong headers, cross-delivery). The tie
  is checkable at `req.onSocket(socket)` (`client-request.ts`: only the
  request's own minted exchange is accepted) — the connect call must mint for
  the request whose `createSocket` is on the stack, and `onSocket` must see
  that same request.
- The placeholder `new net.Socket({ writable: false })` under a finite
  `maxSockets` must construct without connecting.
- `connect()` is async (`await`ed `once(socket, 'connect')`): the correlation
  outlives the synchronous `createSocket` frame — a new correlation mechanism:
  `docs/process/rules/fault-classes.md` §Class-kill inventory before code.
- The intent rule must survive a later HTTP-speaking virtual socket
  (`/home/user/rifty-npm-pnpm-research/virtual-socket-prototype.md`) returning
  real sockets from the same calls: state it as "a connect for an in-flight
  request to that request's own target", not "a connect returns a fake".
- **Open, not decided:** `@npmcli/agent`'s connect passes `lookup` (a caching
  wrapper over `dns.lookup`, `lib/agents.js:108`) and `family: 0`. The base
  `createConnection` today refuses a set `lookup` for a hostname target
  (`http.Agent.lookup`; no effect for an IP literal) and treats `family: 0` as
  no effect. Whether npm's wrapper is "no effect over the transport" (it resolves
  the same host the transport resolves) or a refusal needs a probe with npm's
  own call site (matrix row `package/@npmcli/agent` information cells).
- agent-base's stack-sniffed `protocol` on `https:` (Context): set
  `secureEndpoint`, show a `node:https` frame, or refuse by name.

## Next

Owner net, after ADR-0600 lands. Its own matrix (the agent matrix's
`package/*`, `override/createConnection` and `*proxy-agent*` rows move from refused
to equal, or stay loud by where they connect) and the §Class-kill sweep before code.
