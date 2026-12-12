---
area: runtime-js
status: draft
title: child_process.fork(modulePath, options) throws TypeError args is not iterable
created: 2026-12-11
why: Node accepts the 2-argument overload fork(modulePath, options) without an args array; rifty spreads args unconditionally so passing an options object as the second argument throws TypeError
sources: [docs/public/compat/process.md]
code: [packages/runtime-js/src/builtins/child_process.ts]
---

## Context

Found during PR #769 stream-object inventory review (`t3/browser-stream-objects-table`, 2026-12-11) on `main` (`5b0b9550e`), against live Node v24.16.0:

```js
const fs = require('node:fs');
fs.writeFileSync('k.cjs', 'process.exit(0);');
const c = require('node:child_process').fork('k.cjs', { silent: true });
```

| host | result |
|---|---|
| Node v24.16.0 | returns `ChildProcess` (`typeof c.stdout === 'object'`) |
| rifty (in-process) | throws `TypeError: args is not iterable` |

With an explicit empty array (`fork('k.cjs', [], { silent: true })`), rifty spawns and returns a `core` `stdout`/`stderr`/`stdin`. Cause: `packages/runtime-js/src/builtins/child_process.ts:725-732` types `args: string[] = []` and executes `spawn('node', [modulePath, ...args], ...)` without checking whether the second argument is an options object (`!Array.isArray(args)`).

Compat: `docs/public/compat/process.md` (`Child stdio and fork IPC` ⚠️). Dedup: searched `docs/backlog/`, `docs/adr/`, `docs/process/traps.md` (`runtime-js/coi-fork-ipc-hang` covers COI IPC hang; ADR-0449 covers `execArgv` ceilings; no item covers the 2-arg `fork(modulePath, options)` signature).

## Next

Owner runtime-js. Trigger: a guest calling `child_process.fork(modulePath, options)` without `args`. RED first: parity case covering `fork(path, { silent: true })` (and `fork(path, null/undefined, opts)`) against live Node v24.16.0.
