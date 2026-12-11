---
area: net
status: draft
title: "Which TLS options of an `https` request or agent are no effect over the page fetch (`minVersion: 'TLSv1.2'`, …) rather than refused"
created: 2026-12-11
why: every TLS option Node's `tls.connect` reads now refuses by name when set (ADR-0600 `connect-options.ts`), on the request and on its agent; a value the browser's TLS already holds (Chromium's TLS 1.2 floor) may be no effect, and refusing it breaks a client that pins it
sources: [docs/adr/net/0181-client-node-https-request-and-get-over-browser-fetch.md, docs/adr/net/0600-http-agent-and-https-agent-run-as-in-node-the-transport-takes-the-connection-node-would-make.md]
code: [packages/net/src/http/connect-options.ts]
---

## Context

Before ADR-0600's round 1, `guardTlsAndSocketOptions` (`https.ts`) refused on the request only nine names
(ADR-0181 D3) and dropped the rest silently. Now the base `createConnection` and the no-agent path classify
every key Node v24.16.0's `tls.connect`/`createSecureContext`/`configSecureContext` read
(`packages/net/src/http/connect-options.ts`, guarded by parity `http/connect-options-keys`): any set value
refuses (`node:https.<name>`, `node:https.Agent.<name>`), except `rejectUnauthorized: true`,
`minDHSize: 1024` and `servername` equal to the host (no effect, matrix rows `https-agent-inert/*`).

## Question

Which set values are no effect because the page fetch already behaves that way (e.g. `minVersion: 'TLSv1.2'`
where Chromium's floor is TLS 1.2, `ciphers` naming only suites the browser offers)? Needs a per-option
Node-vs-rifty probe and the browser's actual TLS floor/ceiling before moving any from refused to no effect.
