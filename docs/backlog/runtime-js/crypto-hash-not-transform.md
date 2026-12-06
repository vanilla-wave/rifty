---
area: runtime-js
status: draft
title: crypto.createHash/createHmac return plain objects, not Transform streams, so pipeline(src, createHash()) throws
created: 2026-11-29
why: Node's Hash and Hmac are Transform streams (`pipeline(fs.createReadStream(f), createHash('sha256'))` is a common pattern); rifty's are plain classes and its pipeline refuses them
sources: [docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md]
code: [packages/runtime-js/src/builtins/crypto.ts]
---

## Context

Found by unit 8b's consumer rows (program `packages/isolate-host/tests/fixtures/streams-scenario/g-class-chain.cjs`,
rows `crypto.Hash`, `crypto.Hmac`, `pipeline(Readable.from, createHash(sha256))`):

- Node v24.16.0: `Hash.prototype instanceof stream.Transform` true; `pipeline(Readable.from(['abc']),
  createHash('sha256'), cb)` → `cb` `args=2`, digest `ba7816bf…`.
- rifty, main `d57f31f18`, in-process and isolate: not a `Transform`; `pipeline` throws `TypeError`
  (`argument must be a stream`). `crypto.ts:13,50`.

Dedup: `crypto-sync-subset-expansion` covers algorithms, not the stream shape; none else.

## Next

Owner runtime-js (crypto). Under 8c, Node's `pipeline` also refuses a non-stream; the fix is the
class shape.

Isolate under Node's core (unit 8c-i, PR #516): `pipeline(Readable.from, createHash(…))` throws `ERR_INVALID_ARG_TYPE` (was rifty's
`TypeError: pipeline: argument must be a stream …`); Node pipes.
