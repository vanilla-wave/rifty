---
area: net
status: draft
title: "`https.request` drops TLS options outside its nine-name guard (`minVersion`, `maxVersion`, `crl`, `sigalgs`, …) without a trace"
created: 2026-12-11
why: a client pinning `minVersion: 'TLSv1.3'` or a `crl` on the request believes the connection honours it; rifty's fetch ignores it silently, a dropped security choice (AGENTS §Fidelity)
sources: [docs/adr/net/0181-client-node-https-request-and-get-over-browser-fetch.md, docs/adr/net/0600-http-agent-and-https-agent-ride-the-transport-their-connection-creation-is-bypassed.md]
code: [packages/net/src/https.ts, packages/net/src/https-agent.ts]
---

## Context

`guardTlsAndSocketOptions` (`packages/net/src/https.ts`) refuses on the request only `cert`, `key`, `ca`,
`pfx`, `passphrase`, `ciphers`, `secureProtocol`, `servername` and `rejectUnauthorized: false`
(ADR-0181 D3). Node v24.16.0 passes every TLS option of the request to `tls.connect` (`https.js`
`createConnection`); the ones Node's `https.Agent.getName` keys on (`https.js:484`, rifty `TLS_NAME_KEYS`)
include `clientCertEngine`, `minVersion`, `maxVersion`, `crl`, `honorCipherOrder`, `ecdhCurve`,
`dhparam`, `secureOptions`, `sessionIdContext`, `sigalgs`, `privateKeyIdentifier`, `privateKeyEngine`.

The agent-on-fetch PR (ADR-0600) refuses all of those on an `https.Agent`'s options
(`node:https.Agent.<name>`, parity `http/agent-matrix` cells `https-agent-option/*`); the same option on
the request itself still passes unrefused and unapplied. Not changed there: its brief keeps requests'
own options as they are.

## Question

Refuse each on the request as on the agent (`node:https.<name>`), or are some honoured because the page
fetch already behaves that way (e.g. `minVersion: 'TLSv1.2'` where Chromium's floor is TLS 1.2)? Needs a
per-option Node-vs-rifty probe and the browser's actual TLS floor/ceiling before deciding.
