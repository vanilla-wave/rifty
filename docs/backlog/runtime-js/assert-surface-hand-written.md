---
area: runtime-js
status: draft
title: "`node:assert` outside deep equality is hand-written: `throws` validation, missing arguments and `Assert` differ from Node"
created: 2026-12-09
why: `assert.throws(fn, { code: undefined })` passes where Node fails — a test that must fail passes; Node's `Assert` class is absent
sources: [PR-t3/deep-equal-as-node]
code: [packages/runtime-js/src/builtins/assert.ts]
---

## Context

PR t3/deep-equal-as-node (ADR-0593) moved the deep comparison and `equal`/`notEqual` to Node's
rules; the rest of `assert.ts` is rifty's. Probe 2026-12-09, parity runner (in-process rifty) vs
`node` v24.16.0, one CJS file:

| call | Node | rifty |
|---|---|---|
| `assert.throws(() => { throw new Error('x') }, { code: undefined })` | `ERR_ASSERTION` | passes |
| `assert.throws(() => { throw Object.assign(new Error('x'), { n: 12 }) }, { n: /1/ })` | `ERR_ASSERTION` | passes |
| `typeof assert.Assert` | `'function'` | `'undefined'` |
| `assert.deepEqual(1)` | `ERR_MISSING_ARGS` | `ERR_ASSERTION` |

Cause by reading: `matchesExpected` reads `e[k]` without Node's `key in actual` check, and tests a
`RegExp` value against `String(e[k])` where Node's `expectedException` matches only a string value
and deep-compares otherwise; no `arguments.length` checks; no `Assert`. Every host (one builtin).
Siblings, same file: `assert-throws-regexp-against-message` (the `RegExp` form of `expected`),
`assert-message-whole-value` (the message text; also the deep comparisons' message: rifty
`{"a":1} deepStrictEqual {"a":2}`, Node `Expected values to be strictly deep-equal:` and a diff).

## Question

Node's `lib/assert.js` (+ `internal/assert/*`) generated on the ADR-0593 conveyor, absorbing the
two siblings, or the rows fixed by hand?

## Challenge

challenge: 2026-12-09 — not run (factual capture; no direction adopted)
