---
area: runtime-js
status: draft
title: "`require('domain')` fails as a missing module instead of a named gap"
created: 2026-11-29
why: Node v24.16.0 ships `node:domain` (deprecated, still loaded by packages); rifty resolves it as an absent package (`Cannot find module 'domain'`, `MODULE_NOT_FOUND`), which reads as a user error, not a declared ceiling
sources: [packages/isolate-host/tests/node-events-suite.ts]
code: [packages/runtime-js/src/builtins/index.ts]
---

## Context

Found by unit E's carrier (Node's own `test-event-emitter-no-error-provided-to-error-event.js`,
`packages/isolate-host/tests/fixtures/node-events/`), 2026-11-29: Node v24.16.0 `require('domain')`
→ the module (`domain.create()`); the isolate guest → `Error: Cannot find module 'domain'`,
`code: 'MODULE_NOT_FOUND'`. `node:domain` is not in the builtin registry nor among the loud stubs, and
compat `modules.md` row `node:domain` ❌ (added in #635). `events.js` reads `EventEmitter.usingDomains` (false) only.

## Next

Owner runtime-js. A named throw (`NotImplementedError('domain')`) + compat ❌, or Node's
`lib/domain.js` through the Node-sources conveyor; trigger: a package requiring `domain`.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
