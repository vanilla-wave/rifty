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

2026-12-07, seen again in the #635 review (parity runner, one process, in-process kernel `node -e` vs live Node v24.16.0, merge-base `1f4e313a7`): a timer's throw inside `domain.create().run()` with
an `'error'` listener, beside a queued timer. Node: `dom:a`, `queued`, exit 0. rifty (kernel child, not
only the isolate): the runner refused the row, as rifty's raw eval stderr carries the loader's absolute
frame (`at moduleNotFound (…/packages/runtime-js/src/module-loader/resolver.ts:311:12)`); the same program
as a file through `runInRifty` throws `Cannot find module 'domain'` (`Require stack: - /work/main.js`),
nothing printed. Compat: isolate-host.md
lists `domain` (❌); `modules.md` still has no row for the other hosts.

## Next

Owner runtime-js. A named throw (`NotImplementedError('domain')`) + compat ❌, or Node's
`lib/domain.js` through the Node-sources conveyor; trigger: a package requiring `domain`.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
