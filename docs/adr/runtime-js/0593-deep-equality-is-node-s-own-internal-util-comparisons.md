# ADR 0593: Deep equality is Node's own internal/util/comparisons

Status: Accepted
Date: 2026-12

> TL;DR: `assert.deep*Equal`/`notDeep*Equal`/`partialDeepStrictEqual` and `util.isDeepStrictEqual` run Node v24.16.0's `lib/internal/util/comparisons.js`, generated from pinned sources with a drift check (the ADR-0574/0580 conveyor) over small bindings; `util.types` checks become internal-slot checks. Left: host web classes whose Node class keeps state in own symbol keys (`Blob`), two distinct `CryptoKey`s (loud), O(n) key enumeration of typed arrays.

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
   tested); `internal/errors` → `ERR_INTERNAL_ASSERTION` only (unreachable: every box is one of five);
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

## Consequences

- Node's verdict for every shape on every host (parity `assert/deep-equal-shapes`, isolate
  `deep-equal.test.ts`, browser-unit `deep-equal.spec.ts`, `deep-equal.test.ts` pairs incl. `vm`
  realms), but declared: a host web class whose Node class keeps state in own enumerable symbol
  keys compares by the host's own keys — on browser hosts `new Blob(['a'])` vs `new Blob(['bb'])`
  is equal (Node: not; the isolate's `Blob` is Node's) (`backlog/runtime-js/deep-equal-host-web-classes`).
- Costs (2026-12-09, linux-x64, Node v24.16.0, esbuild 0.28.0, approximate): generated file 41.6 KB
  unminified; isolate `guest.js` 8 152 755 → 8 197 770 B (+45 015; `gzip -9` 1 851 184 → 1 858 985,
  +7 801); runtime-js builtins bundled for the browser, minified 664 212 → 680 365 B (+16 153; gzip
  205 956 → 211 787, +5 831); floors ×20 unchanged (`runCode` 9: 0, 10: 20; `exec` 11: 0, 12: 20);
  an empty `runCode` no cost above the noise (alternating base/after, load 13–16). The first
  comparison of a cyclic value per realm overflows the stack once, as Node: ~30 ms in the isolate
  (Node 2–8 ms). A typed array's own keys are enumerated (no JS call lists only its named keys): 1 MiB
  `Uint8Array` ~130–180 ms (Node ~0.05 ms; rifty before ~3.3 ms, without the extra-key check), an
  array of 65 536 numbers ~7–17 ms (Node ~0.15; before ~1.6), in-process, warm.
- Re-pin of Node: rerun the generator and the shapes table.
