---
area: net
status: draft
title: In Chromium a failed connection to the outside is a TypeError with no code, where Node gives ECONNREFUSED/ENOTFOUND/ECONNRESET
created: 2026-12-09
why: Retry logic in axios, got and make-fetch-happen decides on `err.code`; in the browser hosts a refused port, an unknown host and a reset all arrive as the transport's `TypeError: Failed to fetch`, no `code`, no `cause`, so nothing retries and messages name no reason
sources: [tools/node-parity-runner/cases/http/client-egress-connect-error.test.ts, docs/public/compat/http.md]
code: [packages/net/src/http/client-request.ts, packages/net/src/http/client-socket.ts]
---

## Context

On the Node host the host fetch (undici) carries the socket's system error as its failure's `cause`;
`systemCause` (`client-socket.ts`) emits it as Node's socket would (parity
`http/client-egress-connect-error`, PR #726). Chromium's `fetch` rejects with a bare `TypeError` for every
network failure (CORS, refused, DNS, reset, mixed content alike); the guest gets that `TypeError`.

## Question

Is there any signal in Chromium that tells these apart (a preflight-free probe, timing, the SW's view,
`navigator.onLine`)? If none, the gap is a declared ceiling: which `code`, if any, may honestly be given
(none can be inferred), and what the compat row says.
