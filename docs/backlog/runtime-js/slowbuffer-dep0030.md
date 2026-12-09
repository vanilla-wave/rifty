---
area: runtime-js
status: draft
title: SlowBuffer — DEP0030 never emitted
created: 2026-12-09
why: Node warns once per process on a `SlowBuffer()` call; rifty's is silent (compat ⚠️)
user_story: As a dev running a package that still calls `require('buffer').SlowBuffer(n)`, I want Node's DEP0030 warning (stderr line, `'warning'` event, `--throw-deprecation`), so deprecation tooling sees what Node shows.
sources: [compat/buffer.md]
---
## Context
Node v24.16.0: `SlowBuffer(n)` prints `[DEP0030] DeprecationWarning: SlowBuffer() is deprecated. Please use Buffer.allocUnsafeSlow()` once per process (no caller test, unlike DEP0005). rifty's `SlowBuffer` is `Buffer.allocUnsafeSlow` itself (io has no `process`): bytes and refusals as Node, no warning. Found 2026-12-09 (PR t3/node-buffer-exports, `buffer/alloc-max-length` dropped its `SlowBuffer` row for this).
## Options / Next
A runtime-js wrapper that emits through `process.emitWarning` once, then calls `allocUnsafeSlow` (Node's `SlowBuffer` is its own function: `SlowBuffer !== Buffer.allocUnsafeSlow`, `name`/`length` Node's). Parity: a stderr-comparing row. Gate: a consumer or the next Buffer pass.
## Reversibility
Reversible — one module member.
