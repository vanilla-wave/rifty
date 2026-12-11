---
area: net
status: draft
title: http.request with a `createConnection` option and no agent ignores it without an error
created: 2026-12-09
why: "A guest that passes `createConnection` (and no agent) gets a request as if the option were absent; Node creates the connection with it (`_http_client.js:399`)"
sources: ["t3/http-client-response-shape (code read, 2026-12-09)"]
code: [packages/net/src/http/client.ts]
---

## Context

Since ADR-0600's round 1 the connection options Node's `net.connect`/`tls.connect` read (`lookup`,
`family`, `hints`, `socketPath`, `localAddress`, `localPort`, …) are classified on every request
(`packages/net/src/http/connect-options.ts`, guarded by parity `http/connect-options-keys`): no effect where
the transport already behaves that way (an IP-literal host skips the lookup, defaults), else a named
`NotImplementedError` (`http.request.<key>`, `http.Agent.<key>`). Matrix rows `request/*/agent-option/*`,
`request/loopback/no-agent/request-option/*`.

Left: `options.createConnection` without an agent (`_http_client.js:217,412`): Node calls it for the
socket; `request()` in `packages/net/src/http/client.ts` never reads it. Compat `http.md` row
`ClientRequest` members names the gap.

Also left: without an agent of its own (Node's built-in default agent) the refusal throws synchronously
from `http.request()` (`client.ts` `if (!agent)`, the ADR-0181 D3 shape main's `https.test.ts` pins);
Node's default agent connects and its socket's error reaches the request's `'error'` (row
`no-agent/request-option/lookup`: Node `error EPIN`, rifty `THROW`). An agent's refusal already arrives
that way.

## Question

Run the guest's `createConnection` as Node does (its socket then meets `onSocket`'s rule: only the request's
own exchange) or refuse it by name? Probe with a real call site first.
