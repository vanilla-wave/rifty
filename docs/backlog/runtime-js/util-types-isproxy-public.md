---
area: runtime-js
status: draft
title: Public util.types.isProxy throws, so got@11 fails every request once a ClientRequest emits 'socket'
created: 2026-12-09
why: "got@11's `@szmarczak/http-timer` calls `util.types.isProxy(socket)` in its `'socket'` listener; rifty's public `isProxy` throws by design, so every got request rejects `ERR_GOT_REQUEST_ERROR` where Node answers"
sources: ["t3/http-client-response-shape (library probe, 2026-12-09)", docs/adr/runtime-js/0541-run-node-fetch-classes-over-the-browser-i-o-boundary.md]
code: [packages/runtime-js/src/builtins/util-types.ts, packages/runtime-js/src/internal/proxy-identity.ts]
---

## Context

`t3/http-client-response-shape` gives `ClientRequest` Node's `'socket'` event. Probe: original got 11 tarball
tree, guest `got(url, { retry: 0 }).json()` against a real host server (gzip and plain JSON), parity
runner (rifty module loader in a Node worker), Node v24.16.0 alongside:

- Node: both `ok`.
- rifty before the branch: plain `ok` (no `'socket'` event, so http-timer never ran `onSocket`); gzip
  `zlib.createUnzip` not implemented.
- rifty on the branch: both `RequestError: util.types.isProxy is not detectable in a pure-JS realm`,
  stack `util-types.ts:139` ← `@szmarczak/http-timer/dist/source/index.js:59` `onSocket` ←
  `got/dist/source/core/index.js:958` `_onRequest`.

`isProxy` throws because no JS surface detects a Proxy. `proxy-identity.ts` tracks every
`Proxy`/`Proxy.revocable` product made after the realm's bootstrap (ADR-0541 uses it privately), and
ADR-0541 says: do not claim general public `util.types.isProxy` support for pre-bootstrap host objects.

## Question

May public `util.types.isProxy` answer from the bootstrap tracker (guest-made proxies `true`, other values
`false`), with a named gap for what the tracker cannot see? Or does it stay a throw, leaving got (and any
`http-timer` user) failing on every request? This needs an ADR-0541 amendment either way.
