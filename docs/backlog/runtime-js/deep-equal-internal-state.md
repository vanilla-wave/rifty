---
area: runtime-js
status: draft
title: "`assert.deep(Strict)Equal` and `util.isDeepStrictEqual` tell apart objects whose state is internal (`URL`, `Error`, `Number`/`Boolean` boxes, `Blob`) as Node does"
created: 2026-12-07
why: rifty's deep equality compares own enumerable keys (and, strict, the prototype), so two different `URL`s, `Error`s, `Number`s or `Blob`s compare equal — silently, a test that should fail passes
sources: [PR-658-review-round-3, packages/isolate-host/tests/corpus.ts]
code: [packages/runtime-js/src/builtins/assert.ts, packages/runtime-js/src/builtins/util.ts]
---

## Context

Found by the PR #658 review (ADR-0590), round 3, outside its unit. Measured 2026-12-07, one CommonJS
file, live `node` v24.16.0 vs isolate-host `runCode` (head `f2f10c5d5`):

| call | Node | rifty |
|---|---|---|
| `util.isDeepStrictEqual(new URL('http://a/'), new URL('http://b/'))` | `false` | `true` |
| `util.isDeepStrictEqual(new Error('a'), new Error('b'))` | `false` | `true` |
| `util.isDeepStrictEqual(new Number(1), new Number(2))` | `false` | `true` |
| `util.isDeepStrictEqual(new Blob(['a']), new Blob(['bb']))` | `false` | `true` |
| `assert.deepStrictEqual({ u: new URL('http://x/a') }, { u: new URL('http://x/b') })` | `ERR_ASSERTION` | passes |
| `assert.deepEqual(new URL('http://x/a'), new URL('http://x/b'))` | `ERR_ASSERTION` | passes |

A second run, same class: a `Map`, `Date` or array with an extra own key `x` equals one without,
`[, 1]` equals `[undefined, 1]`, `new Boolean(true)` equals `new Boolean(false)` (Node `false` for
each; rifty `true`); `Set`/`RegExp` by code read — the `Date`/`RegExp`/buffer/
`Set`/`Map`/array branches return before own keys are compared. Equal to Node: `new String('a')` vs
`('b')` (index keys differ), two `Date`s of different time, `URLSearchParams` (Node `true` too). Cause: `deepEqualImpl` (`assert.ts`)
special-cases `Date`, `RegExp`, buffers, views, `Set`, `Map`, arrays, then compares `Object.keys`;
a value kept in internal slots or private fields has no own key; `util.isDeepStrictEqual` is
`deepStrictEqual` in a `try`. Shared runtime code, so every host (browser hosts by code read, not
measured). In the isolate guest the `URL` rows became reachable with PR #658: its `URL` is Node's
class (state in private fields); before, it was a ceiling. Owner: runtime-js `assert`/`util`.
Trigger: a test runner or library asserting on such values. RED row: isolate-host corpus
`deep-equal-internal-state` (expected failure). Compat ❌ modules.md row "deep equality of objects
whose state is internal". Dedup: `util-surface-completions` lists `isDeepStrictEqual` as shipped
(Map/Set/typed arrays), not these shapes; no other match.

## Question

Node's own `internal/util/comparisons.js` generated for the runtime (as `events`, `url`, ADR-0574/
ADR-0590), or rifty's comparison extended per Node's rules (boxed primitives, errors' `message`/
`name`/`cause`/`errors`, `URL` by `href`, `KeyObject`, …)? Which shapes Node special-cases is read
from its source, not assumed.
