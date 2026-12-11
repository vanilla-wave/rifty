---
area: net
status: draft
title: http.request ignores the connection options it does not read (lookup, family, socketPath, localAddress…) without an error
created: 2026-12-09
why: "A guest that passes `socketPath`, `lookup`, `family`, `localAddress`, `localPort`, `createConnection` or `hints` gets a request as if the option were absent: no error, no named gap; with `socketPath` the request goes to `localhost:80` where Node talks to the Unix socket"
sources: ["t3/http-client-response-shape (code read, 2026-12-09)"]
code: [packages/net/src/http/client.ts]
---

## Context

`request()` in `packages/net/src/http/client.ts` reads `method`, `host`, `hostname`, `port`, `path`,
`headers`, `protocol`, `agent` (`false`/nullish; any other value without `addRequest` throws `ERR_INVALID_ARG_TYPE`, an `http.Agent` carries it (ADR-0600; one creating its own connections `NotImplementedError('http.request.agent')`); `https` maps its `globalAgent` to none), `setHost`, `timeout`, `auth`, `signal`
(`https` adds a guard over TLS material and `rejectUnauthorized: false`, on the request or its `https.Agent`). Every other
Node `http.request` option is dropped without a trace — and so is an agent's `localAddress`/`family`/`lookup`, which Node
merges into the connection options (`agent-option/*` cells of parity `http/agent-matrix` show no difference on loopback). The connection options have no carrier on the
fetch or port-registry routes (no socket the guest can choose), so the honest form is likely a
`NotImplementedError` per option — but `family: 4`/`6` and a `lookup` returning the same host may be
harmless and are set by libraries (got sets `lookup` via `cacheable-lookup` when asked).
Compat `http.md` row `ClientRequest` members names the gap.

## Question

Which options refuse loudly, and which are honoured because the transport already behaves that way
(e.g. `family` matching the address it reaches)? Needs a Node-vs-rifty probe per option with a real
library call site before deciding.
