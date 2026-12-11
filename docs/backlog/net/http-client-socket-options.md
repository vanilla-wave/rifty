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

Since ADR-0600 every request goes through an agent object and the options Node's `net.connect`/`tls.connect`
read are decided where Node connects (`packages/net/src/http/connect-options.ts`, guarded by parity
`http/connect-options-keys` and the generated connect-option boundary matrix).

Left: `options.createConnection` without an agent (`_http_client.js:220,420`). Node calls it for the socket;
rifty takes the default agent and does not call it (`resolveAgent` in `packages/net/src/http/client.ts`,
the one branch of `_http_client.js` that is not an agent). Real `ws` takes this path (its `netConnect`/
`tlsConnect` connect to the request's own target), so the request is the one Node makes; what differs is
declared in parity `http/agent-matrix`:
- `create-connection/own-target`: equal but the function is not called (Node `calls=1`, rifty `calls=0`);
- `create-connection/throws`, `returns-nothing`: Node's request error / no answer; rifty completes;
- `create-connection/with-agent`: equal (Node ignores the option for an agent).
The function connecting elsewhere (`create-connection/other-target`) is a wrong destination owned by
`net/http-agent-connect-intent`. Compat `http.md` ⚠️ row `http.request({ createConnection })`.

## Question

Once `net/http-agent-connect-intent` lands (a `net.connect`/`tls.connect` to the request's own target rides
the transport), call the guest's `createConnection` as Node does — its socket then meets `onSocket`'s rule —
and drop the default-agent branch?
