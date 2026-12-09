---
area: net
status: draft
title: Over the host fetch, a response destroyed in its 'response' listener is aborted; Node completes a body that came with the head
created: 2026-12-09
why: a client that destroys the request or response in its 'response' listener — follow-redirects (axios's Node transport) on a 3xx, once egress returns the 3xx (net/http-client-egress-follows-redirects), or any status filter — Node's parser has the small body of that read already and ends the response ('end', socket freed), the host fetch delivers the body after 'response', so the response is aborted and an 'error' listener on it gets ECONNRESET
sources: [docs/public/compat/http.md, tools/node-parity-runner/cases/http/client-teardown-matrix.declared.ts]
code: [packages/net/src/http/request.ts, packages/net/src/http/client-request.ts]
---

## Context

Found in PR #726 review round 1 (`t3/http-client-response-shape`), stage `at-response` of the
generated matrix `tools/node-parity-runner/cases/http/client-teardown-matrix`: the action in the
request's `'response'` listener, a host server answering `res.end('ok')` (head and body in one
write). Cell `egress/at-response/req.destroy()/RS/keep-alive`, rifty in the Node host, full matrix
run (Node 3 runs, stable):

```
node v24.16.0: ACT, res:end, req:close, socket:free, res:close, socket:close
rifty:         ACT, res:aborted, req:close, socket:close, res:error ECONNRESET:aborted, res:close
```

Node emits `'response'` from `parserOnHeadersComplete` inside `parser.execute`; after the listener
returns, the same `execute` parses the rest of the read — the body and the message end — so
`res.complete` is `true` before the socket's close reaches `socketCloseListener`. The host `fetch`
hands over the head first and the body as a stream read later; nothing tells, at `'response'`,
that the body has already arrived. Waiting for the first body read before `'response'` would delay
it for every head that comes ahead of its body (SSE, long polls). The port registry route matches
Node here (its body arrives before the socket's close).

Declared cells: `egress/at-response/{req.destroy(),req.destroy(err),req.abort(),signal,req.destroy()+res.destroy()}/*`
(`BODY_IN_HEADER_READ`). Compat: `http.md` row Client `IncomingMessage` links here.

## Question

Is there a fetch signal that a body is already complete when the head is delivered (a known
length fully buffered), so rifty can complete it before the socket closes as Node's parser does —
or is this a declared ceiling of the host fetch?

## Next

Owner net. Trigger: a client whose behaviour depends on it (an `'error'` listener on a response it
destroys in `'response'`; follow-redirects does not attach one), or the next egress unit. Over the host
`fetch` follow-redirects reaches it only after `net/http-client-egress-follows-redirects` (today fetch
follows the 3xx itself).
