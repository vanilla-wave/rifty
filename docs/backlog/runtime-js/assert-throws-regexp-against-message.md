---
area: runtime-js
status: draft
title: "`assert.throws(fn, /re/)` tests the RegExp against `err.message`; Node tests `String(err)`, so an anchored `/^Error: x$/` fails"
created: 2026-12-06
why: a test that passes on Node fails on rifty (`AssertionError ... {} throws {}`); Node's own test suite anchors on `^Error:` / `^TypeError:` often
sources: [PR-zlib-isolate]
code: [packages/runtime-js/src/builtins/assert.ts]
---

## Context

Isolate guest vs Node v24.16.0, 2026-12-06:

| program | Node | rifty |
|---|---|---|
| `assert.throws(() => { throw new Error('x') }, /^Error: x$/)` | passes | `AssertionError`: message `{} throws {}` |
| `assert.throws(() => { throw new Error('x') }, /x/)` | passes | passes |

Cause by reading: `matchesExpected` (`assert.ts`) runs `expected.test(err instanceof Error ? err.message : String(err))`; Node's
`expectedException` (lib/assert.js) tests `String(actual)`. Second gap in the same row: the failure message (`{} throws {}`) is not
Node's (`The input did not match the regular expression /…/. Input: …`); see `assert-message-whole-value`. Every host (one builtin).
`assert.rejects` and `doesNotThrow` share the function.

Reach: Node's `test/parallel/test-zlib-from-gzip-with-trailing-garbage.js` among others (the trial in
`docs/backlog/epics/node-zlib-on-every-host/map.md` §Node's own tests).

Dedup 2026-12-06: `assert-message-whole-value` is the message text, not the match; no other assert item.

## Challenge

challenge: 2026-12-06 — not run (factual capture; no direction adopted)
