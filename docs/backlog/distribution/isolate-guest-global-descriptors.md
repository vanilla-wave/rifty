---
area: distribution
status: draft
title: "The isolate guest's globals are not Node's own keys: `Object.keys(globalThis)` lists `process` and `Buffer`, not the timers, `fetch`, `structuredClone`"
created: 2026-12-06
why: code that enumerates globals sees a different set; Node's `test/common` leak check fails every test on it («Unexpected global(s) found: process, Buffer»), so Node's own tests cannot run as a corpus
sources: [PR-zlib-isolate]
code: [packages/isolate-guest/src/guest/entry.ts]
---

## Context

Isolate guest (PR t3/zlib-isolate's build; main's install is the same code) vs Node v24.16.0, 2026-12-06, `node a.js` / `exec`:

| probe | Node | rifty isolate |
|---|---|---|
| `Object.keys(globalThis)` | `global,clearImmediate,setImmediate,clearInterval,clearTimeout,setInterval,setTimeout,queueMicrotask,structuredClone,atob,btoa,performance,fetch,crypto,navigator` | `process,global,Buffer,navigator` |
| `process` descriptor | accessor (get/set), not enumerable, configurable | data, writable, enumerable, configurable |
| `Buffer` descriptor | accessor (get/set), not enumerable, configurable | data, writable, enumerable, configurable |

Not compared: each other global's descriptor one by one; browser hosts.

Reach: Node's `test/common/index.js` leak check (20 of 47 `test/parallel/test-zlib*.js` stop there in the isolate trial,
`docs/backlog/epics/node-zlib-on-every-host/map.md` §Open questions).

Dedup 2026-12-06: `browser-host-guest-navigator` (browser `navigator` only), `node-eval-bindings-assign-not-define` (eval
bindings), `process-non-ipc-member-over-export` (process' members): none is the global set.

## Challenge

challenge: 2026-12-06 — not run (factual capture; no direction adopted)
