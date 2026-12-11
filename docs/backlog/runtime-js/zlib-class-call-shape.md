---
area: runtime-js
status: draft
title: "zlib stream classes accept Node's call-without-`new` and `X.call(this)` forms: Gzip constructs, ceilings throw their reason"
created: 2026-11-18
why: Node 24's zlib classes (except Zstd*) are callable legacy constructors; rifty's ES classes throw V8's bare class-constructor TypeError, so the PR #403 reasoned ceiling is never reached on that path
epic: node-zlib-on-every-host
sources: [docs/adr/runtime-js/0178-node-zlib-gzip-transform-stream-subset.md, docs/adr/runtime-js/0353-callable-node-stream-constructors-preserve-legacy-initialization.md, docs/adr/runtime-js/0464-named-loud-members-for-charted-unclaimed-mode-ceilings.md, docs/adr/net/0600-http-agent-and-https-agent-run-as-in-node-the-transport-takes-the-connection-node-would-make.md]
code: [packages/runtime-js/src/builtins/zlib.ts, packages/io/src/streams/callable-constructor.ts]
---

## Context

Goal `node-zlib-on-every-host` (map, 2026-11-24): absorbed by unit 3 (`runtime-js/zlib-node-lib-port`) — the classes become Node's own `lib/zlib.js` constructors in one step with the engine (the `Next` shapes below are superseded: no intermediate callable ceilings, no zlib-local publisher); this item closes when unit 3's browser half lands. Isolate guest: Node's own since 2026-12-06 (PR t3/zlib-isolate; `packages/isolate-host/tests/zlib-programs.test.ts`).

This was found while PR #403 was being delivered: the PR body lists it as an outside finding.
`http.Agent` had the same defect class (fixed: Node's function constructor transcribed, ADR-0600).

Node v24.16.0, probe 2026-11-18:
- `Gzip`, `Gunzip`, `Deflate`, `Inflate`, `DeflateRaw`, `InflateRaw`, `Unzip` and `Brotli*` are
  `function X(opts) { if (!(this instanceof X)) return deprecateInstantiation(X, 'DEP0184', opts); … }`.
  - Calling one without `new` gives a working stream and one DEP0184 per process.
  - `util.inherits(Sub, zlib.X); zlib.X.call(this, o)` initializes in place, with no warning.
- `ZstdCompress` / `ZstdDecompress` are ES classes: calling them throws `TypeError: Class constructor ZstdCompress cannot be invoked without 'new'`.
- `name` and `length` are `"Gzip"` 1, and the same for the others.

Rifty @ 39cf60307 (guest `require('zlib')` via `runNodeEntry` eval):
- `Gzip()` and `Gzip.call(this)` throw `TypeError: Class constructor Gzip cannot be invoked without 'new'`.
- The 10 `unsupportedClass` ceilings (`zlib.ts:61`) are anonymous classes (`name` `""`, `length` 0). Calling one throws `TypeError: Class constructors cannot be invoked without 'new'`. Only `new` reaches the reasoned `NotImplementedError`.
- `stream.Transform()` and `inherits` + `Transform.call` work (ADR-0353).

Consumer shape: pngjs `lib/sync-inflate.js`, bundled in playwright-core 1.60.0
`utilsBundle.js`. It does `util.inherits(Inflate, zlib.Inflate)` + `zlib.Inflate.call(this, opts)`
for `PNG.sync.read`. Node → ok; rifty → bare TypeError.
- That path also needs a sync engine and zlib internals, so the best rifty
  outcome there is the reasoned ceiling.

Coverage gaps:
- `zlib-ceiling-reasons.test.ts` keeps only `NotImplementedError`s, so the call path is skipped.
- `zlib/surface.case.ts` pins `typeof` only.
- compat `zlib.md`'s "every throwing export names its working async alternative" holds for `new` only.

## Next

Owner runtime-js, with the next zlib stream work or a guest reaching the call
form. The fix shape for each class:
- `Gzip`: callable. Its setup moves to a receiver initializer, and DEP0184 is
  emitted once. Open fork: export ADR-0353's io-package-private
  `makeCallableStreamConstructor` (a public-API ADR) or use a zlib-local
  publisher.
- Ceilings: a named function with `length` 1 whose call and construct paths both
  throw the reasoned ceiling. `Zstd*` keep Node's TypeError, named.

Parity first: no-`new`, `inherits` + `call`, `name` / `length`.

The pattern recurs: EventEmitter, streams and StringDecoder are fixed; http.Agent
and zlib are open. A repo-wide inventory of the remaining ES-class builtins is
not taken.

2026-11-24 (PR #438 (isolate ceiling modules), Node v24.16.0 shape dump): Node's
classes chain through unexported bases — `Gzip` → `Zlib` (`params`) → `ZlibBase` (`flush`,
`close`, `reset`, `_transform`, `_processChunk`, …) → `Transform`; `Brotli*` → `Brotli` → `Zlib`;
`Zstd*` → `Zstd` (`class`) → `ZlibBase`. The `create*` members are named `value`, length 1,
read-only (`EC-`); `constants`/`codes` are read-only and non-configurable. The isolate guest
carries Node's own (2026-12-06, `surface.js` = Node); browser hosts' `zlib.ts` does not (not measured there per member).

