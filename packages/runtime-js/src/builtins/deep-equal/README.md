# Deep equality owner (ADR-0593)

`generated/`: Node v24.16.0 `lib/internal/util/comparisons.js`, `internal/util/types.js`,
`internal/assert.js` whole and the statements read of `internal/{util,url}.js`, with source hashes
and license; generator only (`tools/publishing/generate-node-comparisons.mjs`, vendored text in
`tools/publishing/node-comparisons/vendor/`). `bindings.ts`: what upstream reads from Node's
internals (`compare`, `getOwnNonIndexProperties`, the types binding = `../util-types.ts`, crypto
keys, `Buffer`) and the three exported comparisons. No hand-written comparison.

Proof: `deep-equal.test.ts` (pairs vs this Node; the declared rows `tests/fixtures/deep-equal/declared.cjs`, both sides pinned), parity `assert/deep-equal-shapes`,
`packages/isolate-host/tests/deep-equal.test.ts`, `tests/browser-unit/deep-equal.spec.ts`.
