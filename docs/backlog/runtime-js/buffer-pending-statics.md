---
area: runtime-js
status: draft
title: Buffer pending statics — poolSize / constants / transcode / kStringMaxLength / kMaxLength
created: 2026-06-08
why: unimplemented Buffer surface awaiting a real consumer — compat rows ❌ Pending
user_story: As a dev using a lib that reads `Buffer.poolSize`/`Buffer.constants`/`kMaxLength`/`kStringMaxLength` or calls `Buffer.transcode(buf, fromEnc, toEnc)`, I want those to work; currently they are unimplemented (compat ❌, transcode would loud-throw).
sources: [compat/buffer.md]
---
## Context
Open ❌ rows in docs/public/compat/buffer.md (stable public matrix): `Buffer.poolSize` + `Buffer.constants` (no real consumer hit yet), `Buffer.transcode(buffer, fromEnc, toEnc)`, and the `kStringMaxLength` / `kMaxLength` constants. Today `require('node:buffer').transcode` reads `undefined` (Node v24.16.0: `function`; 2026-11-25), not a loud throw. The Buffer class itself (real Uint8Array subclass, ADR-0030) is otherwise implemented/tested; these are the residual static surface no package has forced yet.
## Options / Next
2026-12-06: `Buffer.poolSize` is `8192` as Node (PR t3/buffer-legacy-ctor-slice-view); the pool behind it as Node since `t3/buffer-pool-as-node`.

2026-12-06, consumer: Node's `lib/zlib.js` in the isolate guest (ADR-0573 unit 3) reads `kMaxLength` from the stream core's `buffer` binding (Node's 2^53 - 1), not from `require('buffer')`: a patch made before zlib loads (Node's test-zlib-kmaxlength-rangeerror) bounds nothing; `require('buffer').kMaxLength` is `undefined`. Pinned: `packages/isolate-host/tests/zlib-programs.test.ts` (`kmaxlength.js`).

2026-12-06, consumer (PR #586 review round 2, isolate guest, not run on other hosts): tar@8.1.3 `extractSync` of a gzip archive throws `TypeError: Cannot read properties of undefined (reading 'MAX_LENGTH')` — `require('node:buffer').constants` is `undefined`; its `createSync` equals Node's bytes.

2026-12-09, consumer (document-generator probe, isolate guest): jimp 2.3.0 (4.6 M weekly; its PNG
decoder `@jimp/pngjs` `zlib.js:60` reads `require('buffer').constants.MAX_LENGTH`, `zlib-stream.js:32` rethrows) — every
`Jimp.read` of a PNG fails `Invalid compressed data: Cannot read properties of undefined (reading
'MAX_LENGTH')`; as ES module the import fails at link (`The requested module 'node:buffer' does not
provide an export named 'constants'`). Repro: `console.log(typeof require('buffer').constants)` —
Node `object`, guest `undefined`. With the program setting Node v24's values first, a reduced jimp
program (diagnostic route `past-jimp`: read a JPEG and a PNG, resize, composite, `write` PNG)
equals Node's; the full route's font `print`, `greyscale`/`crop` and JPEG `getBuffer` are not
measured past the stop.

Next (per consumer that hits one): expose `Buffer.poolSize`/`Buffer.constants`/`kMaxLength`/`kStringMaxLength` with honest values for the rifty environment; implement `Buffer.transcode` over the existing codec path (or throw `NotImplementedError('buffer.transcode')` until needed — no fake value). Flip the relevant compat row to ✅ on landing. Add per-method coverage only when a real failure mode is articulable (don't bulk-implement to fill the matrix).
## Reversibility
Reversible — additive statics on the existing Buffer surface, no cross-package API change, no dep. Gate: a real consumer. `transcode` must be loud-throw if deferred, never a placeholder.
