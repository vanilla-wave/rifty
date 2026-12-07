---
area: runtime-js
status: draft
title: util.inspect differs from Node for null-prototype objects, boxed primitives, an Error's own props and long strings
created: 2026-11-24
why: Every surface built on rifty's inspect (console.log, util.format %s/%o, Node error messages) prints these shapes differently from Node, silently; found by the isolate egress-modules parity (header-validation and argument-value messages).
sources: [packages/isolate-host/tests/egress-modules.test.ts]
code: [packages/runtime-js/src/repl/inspect.ts]
---

## Context

Probe 2026-11-24, isolate guest `runCode` vs live `node -e` v24.16.0:
`console.log(require('util').inspect(Object.create(null)), require('util').inspect({ __proto__: null, a: 1 }))`
→ Node `[Object: null prototype] {} [Object: null prototype] { a: 1 }`, rifty `{} { a: 1 }`.
More shapes, same probe (`util.inspect(v)` unless noted): `new Number(5)` → Node `[Number: 5]`,
rifty `Number {}` (also `new String('x')` → `[String: 'x']`/`String { 0: 'x' }`, `new Boolean(true)`
→ `[Boolean: true]`/`Boolean {}`); `{ a: Object.create(null) }` at depth 0 (`%s`) → Node
`{ a: [Object: null prototype] {} }`, rifty `{ a: [Object] }`; an `Error` with an own `code` and a
`cause` → Node the stack then `{ code: 'E_BAD', [cause]: … }`, rifty the stack alone; a 140-char
string → Node in full (`maxStringLength` 10 000), rifty cut at ~120 with `…'` (so Node's
`ERR_INVALID_ARG_VALUE` cut at 128 + `...` differs: `new http.Agent({ scheduling: 'x'.repeat(140) })`).
Reached through Node's `%s`: `http.validateHeaderName(Object.create(null))` → Node
`Header name must be a valid HTTP token ["[Object: null prototype] {}"]`, guest `["{}"]` —
rows declared in `egress-modules.test.ts` (`DECLARED_FORMAT_ROWS`); a fix turns them red.
Silent (no throw): a printed value differs from Node. Browser hosts share `repl/inspect.ts` by
source, not probed there.

Also through `inspect(v, { depth: -1 })` (2026-12-06, in-process, PR t3/buffer-legacy-ctor-slice-view):
`Buffer.from(Object.create(null))` (and `new Buffer(…)`/`Buffer(…)` of it) → Node `ERR_INVALID_ARG_TYPE …
Received [Object: null prototype] {}`, rifty `… Received [Object]`.

Also through `%s` (PR #462 review N6, verified in-process 2026-11-26; every host shares the
formatter): `new StringDecoder(Object.create(null))` and `readable.setEncoding(Object.create(null))`
→ Node `Unknown encoding: [Object: null prototype] {}`, rifty `Unknown encoding: {}`.

## Challenge

challenge: 2026-11-24 — none yet (factual capture, unit distribution/isolate-host-egress-modules-load)

Tried and withdrawn, PR #482 (rounds 1–3): printing `[Object: null prototype]` for an own `null`
prototype. It also prefixed `process.env` (rifty's default-realm env has a null prototype, Node's does
not: `runtime-js/process-env-node-prototype`) and a Proxy whose `getPrototypeOf` trap returns `null`
(Node inspects the target). Both first, then the prefix. In `node:events` a null-prototype listener or
signal reads `Received [Object: null prototype]` (its own namer; Node adds ` {}` to a key-less one).

Sweep 2026-11-29 (PR #482 review round 2; `-e` in-process vs live Node v24.16.0, prototype of each
guest-visible value): equal — `require.cache`, `require.extensions`, `querystring.parse`,
`url.parse(…, true).query`, `vm.constants`, `zlib.constants`, `new EventEmitter()._events`,
`res.getHeaders()` (null in both), `module.paths`, `process.versions`/`release`/`features`,
`util.types`, `path.parse`, `http.STATUS_CODES`, `fs.statSync` (`Stats`). Differs, rifty
`Object.prototype` where Node's is `null`: `os.userInfo()`, `os.constants` (its
`signals`/`errno`/`priority`/`dlopen` too), `fs.constants`, `crypto.constants`.
