---
area: runtime-js
status: draft
title: "util.inspect prints no extra string keys of a typed array longer than 2^16 elements"
created: 2026-12-01
why: Node prints `buf.foo = 1` at any length; no pure-JS route on V8 lists a typed array's non-index keys without one string per index, so rifty lists none past the dense limit
sources: [docs/public/compat/process.md, docs/public/compat/isolate-host.md]
code: [packages/runtime-js/src/repl/inspect.ts]
---

## Context

`repl/inspect.ts` `DENSE_KEYS_LIMIT` (2^16): a longer dense array or typed array is not asked for its string
keys (typed arrays since this item; were enumerated at any length, 8 MiB ended an isolate run by memory).
Lost in print: own string keys of a Buffer past 2^16 elements (printed before, up to 7 MiB in the isolate);
of another typed array past 2^16, their part of `N more keys` (the count is `length - 30`). Node v24.16.0
`util.inspect(Object.assign(Buffer.alloc(65537), { foo: 1 }))` ends `… 65487 more bytes, foo: 1>`. Pinned:
`packages/runtime-js/src/repl/inspect-typed-array-keys.test.ts` «declared».

Engine facts, 2026-12-01 (load 2–12, no lock; Uint8Array with one string and one symbol extra):

- V8 has the filter (`skip_indices`), JS does not reach it. `grep -rn "skip_indices\|kSkipIndices" src include`
  over Node v24.16.0 `deps/v8`, `v8/v8` 10.8-lkgr (`0767189`, Chromium 108) and 14.8-lkgr (`4ea375d`,
  Chromium 148): its only setters outside `objects/keys.{cc,h}` are the C++ API (`api.cc`, what Node's
  `getOwnNonIndexProperties` calls) and the debugger's property iterator. `keys.cc`
  `CollectOwnElementIndices` returns early for `SKIP_STRINGS || skip_indices_` only:
  `Object.getOwnPropertySymbols` is free at any length (0 ms at 128 MiB), every string listing is not.
- Timed on Node 24.16.0 at 2^20, all length-proportional: `Object.keys`, `getOwnPropertyNames`,
  `Reflect.ownKeys`, `for…in` (also broken at the first key, also over `Object.create(t)`), `entries`, `values`,
  spread, rest, `assign` (to `[]` and to `Uint8Array(0)`), `defineProperties`, a Proxy without and with an
  `ownKeys` trap, `getOwnPropertyDescriptors`, `JSON.stringify`. `Object.seal` throws at once and says
  nothing of extras; `structuredClone` drops them.
- `Object.keys`, ms, Node 24 / isolate / Chromium 148 / 108: 2^16 3.4 / 4–5 / 5–6 / 3–6; 2^20
  92 / 118–131 / 55–63 / 124–165. 2^24 on Node 2032 and +512 MiB heap; isolate (256 MiB) memory from 2^23.
- Cheaper, partial: `Object.values(t).length - t.length` is the count of own enumerable string extras (no
  names; runs own getters Node does not run on an array): 2^20 9.5 / 6–15 / 9–13 / 9–22 ms, 8 B an element;
  isolate 2^24 122 ms, 2^25 251 ms, 2^26 memory. Not taken (the manager, 2026-12-01): costs by length
  between 2^16 and 2^20, a second mechanism and limit.
- Firefox 150: `keys` 33–63, `values` 14–15 ms at 2^20. Not measured: Blink-only APIs, WebKit.

Neighbours, not typed arrays by brand, still by length (isolate, 2026-12-01): `inspect` of
`new Proxy(new Uint8Array(16 << 20), {})` and of `new String('x'.repeat(16 << 20))` end the run by memory
(Node 399 characters; `[String: '…']` in 7.5 s). A Proxy cannot be told in pure JS; the String form is
`util-surface-completions`.

## Question

Does a later V8 give JS the non-index own keys, or is a partial route (`Object.values` presence) worth its
cost once a program needs the keys of a long typed array printed?

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
