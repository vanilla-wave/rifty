---
area: runtime-js
status: draft
title: "util.inspect ends an isolate run by memory, or overflows the stack, on long values other than typed arrays"
created: 2026-12-01
why: printing a holed 8 Mi array, a Proxy of a 16 MiB typed array, a 16 Mi String object or a Buffer that holds itself ends an isolate run; Node prints each
sources: ["PR #515 review round 1", docs/backlog/runtime-js/inspect-long-typed-array-extra-keys.md]
code: [packages/runtime-js/src/repl/inspect.ts]
---

## Context

The same on main and PR #515's head. Isolate `runCode` (256 MiB) and `node -e` (v24.16.0), 2026-12-01, rerun
by the author:

| program (`console.log(require('util').inspect(v).length)`) | rifty | Node |
|---|---|---|
| `v = Array.from({ length: 4 << 20 }, () => 1); delete v[0]` | 129, run 1.2 s | 628 |
| the same, `8 << 20` | `termination: memory` (`formatArray`'s sparse branch reads `Object.keys`) | 628 |
| `v = { v: new Proxy(new Uint8Array(16 << 20), {}) }` | `termination: memory` (no Proxy can be told in pure JS) | 399 |
| `v = new String('x'.repeat(16 << 20))` | `termination: memory` (printed by index keys) | 10040, 6.2 s |
| `v = Buffer.alloc(3); v.self = v` (printed) | `RangeError: Maximum call stack size exceeded` | nested `<Buffer …, self: <Buffer …` |
| `v = Buffer.alloc(65536); v.self = v` | `termination: memory` (no depth or circular check in `formatBuffer`) | 112075 |
| `v = Buffer.alloc(65537); v.self = v` | 179 (extras not listed, `inspect-long-typed-array-extra-keys`) | 112075 |

Not a gap: a plain object of 2e6 keys (0.7 s, 255 characters; Node 1.5 s, 28 888 892) and a function of 2e6
keys (2 ms); the rest of those 2–3 s runs builds the keys.

## Question

Which of these does a program meet, and what bound does `inspect` give each (Node caps at 100 items and by depth)?

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
