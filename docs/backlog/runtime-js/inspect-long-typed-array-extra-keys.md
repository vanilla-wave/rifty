---
area: runtime-js
status: draft
title: "util.inspect prints no extra string keys of a typed array longer than 2^16 elements"
created: 2026-12-01
why: Node prints `buf.foo = 1` at any length; no pure-JS route on V8 lists a typed array's non-index keys without one string per index, so rifty lists none past the dense limit
sources: ["PR #515", docs/backlog/runtime-js/reference/inspect-long-typed-array-extra-keys/evidence.md, docs/public/compat/process.md, docs/public/compat/isolate-host.md]
code: [packages/runtime-js/src/repl/inspect.ts]
---

## Context

`repl/inspect.ts` `DENSE_KEYS_LIMIT` (2^16): a longer dense array or typed array is not asked for its string
keys (typed arrays since PR #515; were enumerated at any length, 8 MiB ended an isolate run by memory).
Lost in print: own string keys of a Buffer past 2^16 elements (printed before #515, up to 7 MiB in the
isolate); of another typed array past 2^16, their part of `N more keys` (the count is `length - 30`). Node
v24.16.0 `util.inspect(Object.assign(Buffer.alloc(65537), { foo: 1 }))` ends `… 65487 more bytes, foo: 1>`.
Pinned: `packages/runtime-js/src/repl/inspect-typed-array-keys.test.ts` «declared».

Engine facts (commands, tree revisions, probe and its output: `reference/inspect-long-typed-array-extra-keys/`):

- V8 has the filter (`skip_indices`); only its C++ API and its debugger set it, in Node v24.16.0's V8, 10.8
  (Chromium 108) and 14.8 (Chromium 148). `Object.getOwnPropertySymbols` is free at any length, every
  string listing is not.
- Each enumerator of the probe is length-proportional but `getOwnPropertySymbols`, `Object.seal` (says
  nothing of extras) and `structuredClone` (drops them).
- Cheaper, partial: `Object.values(t).length - t.length` counts own enumerable string extras (no names; runs
  own getters Node does not run on an array): 5–10 ms and 8 MiB at 2^20 (`keys` 29–120), a full guest dies at
  2^26. Not taken (the manager, 2026-12-01): costs by length between 2^16 and 2^20, a second mechanism and limit.
- Not measured: Blink-only APIs, WebKit.

## Question

Does a later V8 give JS the non-index own keys, or is a partial route (`Object.values` presence) worth its
cost once a program needs the keys of a long typed array printed?

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
