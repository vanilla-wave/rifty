---
area: runtime-js
status: draft
title: "A forked child's `process.send(message, callback)` throws `NotImplementedError: process.send.arguments`; Node takes `[sendHandle][, options][, callback]`"
created: 2026-12-11
why: "Node's `process.send(message[, sendHandle[, options]][, callback])`; rifty's public `send` refuses any argument past the message, so a child that passes a callback (the usual EPIPE guard) dies with exit 1 — loud, but no compat ❌ names it"
sources: [packages/runtime-js/src/builtins/process.ts, packages/runtime-js/src/builtins/child_process-exec.ts, packages/runtime-js/src/builtins/child_process-child.ts]
code: [packages/runtime-js/src/builtins/process.ts, packages/runtime-js/src/builtins/child_process-exec.ts, packages/runtime-js/src/builtins/child_process-child.ts]
---

## Context

Found in the PR #763 review (mid-task). COI Workbench, a parent `fork(c.js, [], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })`,
`c.js` = `process.send('up', () => {})` → child stderr `NotImplementedError: Not implemented: process.send.arguments
at process.send`, child close 1, no `'message'` (3/3); same child with `process.send('up')` → parent `got up` (3/3).
Throwaway probe, not committed. Gate: `process.ts` `send` (`unsupported.length > 0`), same refusal for the parent side
(`child_process.send.arguments`, `child_process-child.ts`) and `child_process-exec.ts`.

Node artifact (v24.16.0, `node main.js`, fork with piped stdio + ipc, child `process.send('up', cb)`): parent prints `got up`, rc 0.

Compat: `process.md` «Public IPC vs private process control» ✅ does not name the refused arguments (no ❌ row).

## Next

Owner runtime-js. Red parity cells first: child `send(msg, cb)` (cb called after delivery, `null` error), `send(msg, undefined, {}, cb)`,
parent `child.send(msg, cb)`, a `sendHandle` (stays a loud ❌ unless built); compat ❌ row for what stays refused.
