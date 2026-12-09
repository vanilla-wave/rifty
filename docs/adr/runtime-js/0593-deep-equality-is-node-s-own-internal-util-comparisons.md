# ADR 0593: Deep equality is Node's own internal/util/comparisons

Status: Accepted
Date: 2026-12

> TL;DR: `assert.deep*Equal`/`notDeep*Equal`/`partialDeepStrictEqual` and `util.isDeepStrictEqual` run Node v24.16.0's `lib/internal/util/comparisons.js`, generated from pinned sources with a drift check (the ADR-0574/0580 conveyor) over small bindings; `util.types` checks become internal-slot checks. Left: host web classes whose Node class keeps state in own symbol keys (`Blob`), two distinct `CryptoKey`s (loud), extra own string keys of arrays/typed arrays longer than 4096 elements (not listed: no JS call skips indices), `isPromise` by brand.

## Context

Contract: `backlog/runtime-js/deep-equal-internal-state` (deleted on done). rifty's `deepEqualImpl`
compared own enumerable keys after a few special cases: two different `URL`s, `Error`s, boxes,
`Blob`s, a `Map`/`Date`/array with an extra own key, `[, 1]` vs `[undefined, 1]` compared equal —
silent. Which shapes Node special-cases is a long list that moves between Node versions (the
manager's decision: Node's file, not a hand extension).

Probe (2026-12-09): the file reads `primordials`, `internalBinding('buffer').compare`,
`internalBinding('util')` (`getOwnNonIndexProperties`, two filter bits), `internalBinding('types')`,
`internal/util/types` (Node's JS over the binding; its `isKeyObject`/`isCryptoKey` read
`process.versions.openssl` and `internal/crypto/keys`), `internal/url.isURL` (duck-typed),
`internal/util.isError`, `internal/assert`, `buffer.Buffer`, and on a `CryptoKey` `internal/crypto/{util,keys}`.

## Decision

1. Vendor `lib/internal/util/{comparisons,types}.js`, `lib/internal/{assert,util,url}.js` and Node's
   `LICENSE` under `tools/publishing/node-comparisons/vendor/` (sha256 pins);
   `generate-node-comparisons.mjs` (the `node-module-set.mjs` loader, esbuild `keepNames`) writes
   `runtime-js/src/builtins/deep-equal/generated/`; `check:node-comparisons-drift`. Whole:
   `comparisons`, `types`, `assert`; selected: `isError`, `isURL`.
2. Bindings (`deep-equal/bindings.ts`): io's `primordials`; `compare` byte order of two views, a
   non-view throws Node's `argument must be a buffer`; `getOwnNonIndexProperties` from `Object.keys`
   + own symbols (a typed array: the tail after its numeric keys; an array, maybe a Proxy: every key
   tested) up to `KEY_LIST_BOUND` = 4096 elements; longer: own symbols only (§Consequences); a
   detached or out-of-bounds view has no bytes, as Node's `compare`; `internal/errors` → `ERR_INTERNAL_ASSERTION` only (unreachable: every box is one of five);
   `buffer` → rifty's `Buffer`; the set's `process.versions.openssl` set so `internal/crypto/keys` is
   asked: `isKeyObject` → `false` (rifty has no `KeyObject`), `isCryptoKey` → the host `CryptoKey`'s
   `type` getter; `internal/crypto/util` throws `NotImplementedError('util.isDeepStrictEqual.CryptoKey')`.
3. `internalBinding('types')` is `util-types.ts`, whose checks become internal-slot calls captured at
   load (`Date#getTime`, `Map`/`Set` `size`, `WeakMap`/`WeakSet#has`, `RegExp#source` but
   `RegExp.prototype`, `ArrayBuffer`/`SharedArrayBuffer` `byteLength`, boxed `valueOf`s,
   `Error.isError`, `%TypedArray%` tag): a forged `Symbol.toStringTag` or another realm's value
   answers as Node. The same object is `util.types`.
4. `util.isDeepStrictEqual(a, b, skipPrototype)` is Node's (no `try`: a throwing getter propagates);
   `assert.throws`'s object/`Error` validation compares with the same function. Also
   `assert.equal`/`notEqual`: Node's `==` with two `NaN`s equal (was `===`).

## Portability inventory

| Binding | Class / authority | Drift guard | Kill condition |
|---|---|---|---|
| `compare`, `getOwnNonIndexProperties`, filter bits | substitution-environment | shapes table, pair differential vs this Node | none |
| internal-slot `types` (`isPromise`: `[[Class]]` brand; `isNativeError` without `Error.isError`: `instanceof`) | platform-gap | `util/types` parity, differential | a side-effect-free promise brand check in JS |
| `CryptoKey`: two distinct keys throw | platform-gap (key material is async in WebCrypto) | browser-unit row | a synchronous key-material read |
| `isKeyObject` → `false` | substitution-environment (no `KeyObject` in rifty) | — | rifty ships `KeyObject` |
| `getOwnNonIndexProperties` above 4096 elements: own symbols only (an array's `length` read once more: a `Proxy` `get` trap sees it) | platform-gap (V8 `skip_indices` has no JS route) | `declared.cjs` both sides pinned, every host | an engine call listing own non-index keys (`backlog/runtime-js/deep-equal-long-array-keys`) |
| `isPromise` by `[[Class]]` brand (also above) | platform-gap | `declared.cjs` both sides pinned | a side-effect-free promise brand check (`backlog/runtime-js/util-types-is-promise-brand`) |

## Consequences

- Node's verdict for every shape on every host (parity `assert/deep-equal-shapes`, isolate
  `deep-equal.test.ts`, browser-unit `deep-equal.spec.ts`, `deep-equal.test.ts` pairs incl. `vm`
  realms), but declared: a host web class whose Node class keeps state in own enumerable symbol
  keys compares by the host's own keys — on browser hosts `new Blob(['a'])` vs `new Blob(['bb'])`
  is equal (Node: not; the isolate's `Blob` is Node's) (`backlog/runtime-js/deep-equal-host-web-classes`).
- Found in review: a `node:vm` context array's `constructor` was the host's `Array` (membrane), so Node's
  `constructor` check found the realms equal (main compared prototypes); the membrane's array wrapper now
  answers the context's `Array` (parity `vm/quickjs-array-constructor`). Left: `.map` of one gives a host
  array (`backlog/runtime-js/vm-membrane-array-host-constructor`).
- Costs (2026-12-09, linux-x64, Node v24.16.0, esbuild 0.28.0, approximate): generated file 41.6 KB
  unminified; isolate `guest.js` 8 152 755 → 8 198 568 B (+45 813; `gzip -9` 1 849 712 → 1 857 715,
  +8 003); runtime-js builtins bundled for the browser, minified 664 212 → 680 365 B (+16 153; gzip
  205 956 → 211 787, +5 831); floors ×20 unchanged (`runCode` 9: 0, 10: 20; `exec` 11: 0, 12: 20);
  an empty `runCode` no cost above the noise (alternating base/after, load 13–16). The first
  comparison of a cyclic value per realm overflows the stack once, as Node: ~30 ms in the isolate
  (Node 2–8 ms). The key-list bound (cross-review of PR #721; isolate, in-guest medians of 20 warm, `util.isDeepStrictEqual`):
  listing at every length made two equal 1 MiB `Buffer`s 125–170 ms (main 3), 16/64 MiB
  `termination: 'memory'` at the default 256 (main 17–111 ms), a 4M-element array 2.2 s (main 47 ms), 8M
  `memory`; Workbench 64 MiB 9–19 s (main 54–61 ms). Per listed element ~0.12 µs (typed array), ~0.24 µs
  (array). Set by two measurements: at 2^14 the comparison at the bound costs 2.3 / 4.3 ms (typed array /
  array; main 0.2 / 0.35) — too far from main; at 2^12 0.20 / 0.39 ms (main 0.07 / 0.13), and at the
  README floors (`runCode` 10, `exec` 13) every size that passes on main (64 KiB, 1 MiB) passes ×20.
  After the bound: 1 MiB 2.6 ms, 16 MiB 38 ms (main 1.0 / 13; Node 0.03 / 1.5), 4M-element array 16 ms
  (main 29), Workbench 64 MiB 66–76 ms (main 54–61); watched nightly by `scripts/measure-edges.mjs`. Above the bound an extra own string key is
  not seen (`backlog/runtime-js/deep-equal-long-array-keys`, compat ⚠️).
- Re-pin of Node: rerun the generator and the shapes table.
