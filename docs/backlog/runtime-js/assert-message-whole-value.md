---
area: runtime-js
status: draft
title: "node:assert builds its message from the whole value: assert.equal of a 16 MiB typed array ends an isolate run by memory"
created: 2026-12-01
why: assert's message is JSON.stringify of the value, not Node's cut inspect text, so its size and cost grow with the value
sources: ["PR #515 review round 1"]
code: [packages/runtime-js/src/builtins/assert.ts]
---

## Context

`assert.ts` formats a value with `JSON.stringify` (`stringify`). Isolate `runCode` (256 MiB) and `node -e`
(v24.16.0), 2026-12-01, the same on main, rerun by the author:
`try { require('assert').equal(new Uint8Array(N), 1) } catch (e) { console.log(e.message.length) }`

| N | rifty | Node |
|---|---|---|
| `4 << 20` | 49220544 | 517 |
| `16 << 20` | `termination: memory` | 517 |

## Question

Node's message text (its diff and its cut) as a whole, or first a bound on the value's text?

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
