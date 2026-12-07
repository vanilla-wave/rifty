---
area: runtime-js
status: draft
title: require('node:wasi') emits no ExperimentalWarning
created: 2026-12-07
why: Node v24 prints `(node:PID) ExperimentalWarning: WASI is an experimental feature and might change at any time` (+ the `--trace-warnings` hint) to stderr on the first `require('node:wasi')`; rifty prints nothing and emits no 'warning' event
sources: [docs/public/compat/wasi.md]
code: [packages/runtime-js/src/builtins/wasi.ts]
---

## Context

Probe 2026-12-07, Node v24.16.0: `node -e "require('node:wasi')"` → stderr two lines (warning +
`(Use \`node --trace-warnings ...\` to show where the warning was created)`), once per process
(two constructions: one warning); `process.on('warning', w => …)` sees `ExperimentalWarning`,
message `WASI is an experimental feature and might change at any time`. rifty: no event, no
output (code read: `builtins/index.ts` registers `wasi` with no `process.emitWarning`). Parity
rows that read stderr drop it with `process.removeAllListeners('warning')`
(`tools/node-parity-runner/cases/wasi/guest.ts`).
Fault: missing diagnostic (stderr bytes) at the builtin.
Dedup: git grep docs/backlog for ExperimentalWarning/emitExperimentalWarning/wasi: no match.

## Question

Emit it through rifty's `process.emitWarning` on the first `node:wasi` load (thread realms not
probed)? Trigger: a claimed program whose stderr is compared.
