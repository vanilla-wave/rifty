---
area: net
status: draft
title: A guest http.request to the outside follows redirects; Node returns the 3xx itself
created: 2026-12-09
why: Node's http.request never follows a redirect — a client library (got, axios, node-fetch) reads the 3xx and decides; over rifty's host fetch the guest gets the target's 200, so a client's own redirect policy, cookies per hop and 3xx handling never run
sources: [docs/public/compat/http.md]
code: [packages/net/src/http/client.ts, packages/runtime-js/src/builtins/fetch/network.ts]
---

## Context

Found in PR #726 review (`t3/http-client-response-shape`). Probe 2026-12-09, parity runner
(`runInNode`/`runInRifty`, rifty in the Node host, branch head `0af2e2aa4` + working tree), a host
server at a non-loopback address answering `/r` with `302 location: /t`:

```
node v24.16.0: redirect: 302 /t moved
rifty:         redirect: 200 undefined target
```

`client.ts` hands the request to the host `fetch` with its default `redirect: 'follow'`. The Node
host's fetch (undici) can return the 3xx with `redirect: 'manual'`; Chromium answers `manual` with an
`opaqueredirect` (status 0, no headers), so the browser route cannot deliver Node's answer.

Compat: `http.md` row «Redirects over the host `fetch`» ❌ links here.

## Question

On the browser route the 3xx is not observable from a page: is that a declared ceiling (loud, the
row stays ❌ there), or does a carrier exist that sees it (service worker, a proxy)? The Node host
can return it as Node does.

## Next

Owner net. Trigger: a guest client library whose redirect handling matters (got's `followRedirect`,
cookie jars per hop), or the next egress unit. RED first: the probe above as a parity row.
