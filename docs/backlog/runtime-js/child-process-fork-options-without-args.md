---
area: runtime-js
status: draft
title: "`child_process.fork(modulePath, options)` throws `TypeError: args is not iterable`; Node takes options as the 2nd argument"
created: 2026-12-11
why: "Node's signature is `fork(modulePath[, args][, options])`; rifty's `fork(modulePath, args = [], opts = {})` spreads the options object as `args`, so the common two-argument call throws instead of forking"
sources: [packages/runtime-js/src/builtins/child_process.ts]
code: [packages/runtime-js/src/builtins/child_process.ts]
---

## Context

Found in the PR #763 review (mid-task). `child_process.ts` `fork(modulePath, args = [], opts = {})`
spreads `[modulePath, ...args]`; no caller normalizes, so an options object (or `null`) as the 2nd
argument throws `TypeError: args is not iterable` — seen in a Workbench `node -e` child running
`fork(path.join(__dirname, 'c.js'), { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })`.
Code marker: `TODO(backlog: …)` at `fork`. Compat `process.md` row «Recursive `spawn('node', …)` /
`fork()`» ✅ does not name the gap.

Node artifact (v24.16.0, `/home/user/.local/node/node-v24.16.0-linux-x64/bin/node p.js`):
`p.js` = `fork(join(__dirname,'c.js'), { stdio: ['ignore','ignore','ignore','ipc'] })`,
`c.js` sends `typeof process.stdout.fd` and disconnects → prints
`message child stdio=["number"]` then `exit 0` (options honoured, no args).

Workaround in #763's fixture: `fork(path, [], opts)` (`tests/browser-unit/fixtures/exit-output-seal-programs.ts`).

Also differs (code read): `fork(p, 'abc')` — Node throws `ERR_INVALID_ARG_TYPE`, rifty spreads the string into argv.

## Next

Owner runtime-js. Red rows first: parity cells `fork(path, opts)`, `fork(path, null, opts)`,
`fork(path, 'abc')` vs Node (`fork(path, undefined, opts)` already works: regression cell), then
follow Node's argument handling.
