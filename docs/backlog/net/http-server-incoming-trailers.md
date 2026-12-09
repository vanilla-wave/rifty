---
area: net
status: draft
title: The server-side IncomingMessage has no trailers/rawTrailers (undefined where Node gives {} and [])
created: 2026-12-09
why: "A server handler reading `req.trailers`/`req.rawTrailers` after `'end'` gets `undefined` where Node v24.16.0 gives `{}`/`[]`; a member that is silently undefined"
sources: ["t3/http-client-response-shape (probe, 2026-12-09)"]
code: [packages/net/src/http/request.ts]
---

## Context

Same guest program in Node v24.16.0 and the parity runner (rifty module loader in a Node worker):
server `q.on('end', () => console.log(JSON.stringify(q.trailers), JSON.stringify(q.rawTrailers)))`
on a plain POST from `http.request` → Node `{} []`, rifty `undefined undefined`. The client
`IncomingMessage` got both on `t3/http-client-response-shape`; the server class
(`IncomingMessage` in `request.ts`) did not (that branch's boundary was the client side). Trailers never
arrive over the fetch/SW bridge, so `{}`/`[]` is Node's value for every request rifty can receive.
