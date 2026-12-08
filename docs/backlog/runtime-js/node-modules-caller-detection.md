---
area: runtime-js
status: draft
title: "rifty never emits DEP0005 / DEP0169: no `isInsideNodeModules` caller test"
created: 2026-12-06
why: Node warns once per process when `Buffer()`/`new Buffer()` (DEP0005) or `url.parse` (DEP0169) is called from code outside `node_modules`; rifty never does, so a user's own deprecated call gets no warning, no `'warning'` event and no `--throw-deprecation` exit
sources: [docs/adr/runtime-js/0574-generate-legacy-node-url-and-node-querystring-from-pinned-node-sources.md, PR-buffer-legacy-ctor-slice-view]
code: [packages/io/src/buffer.ts, packages/runtime-js/src/builtins/url-legacy/bindings.ts]
---

## Context

Node v24.16.0 decides both warnings by `isInsideNodeModules` (`src/node_util.cc`): the first stack
frame whose script is not `node:` decides; a path with `node_modules` → no warning. DEP0005
(`lib/buffer.js` `showFlaggedDeprecation`): `isInsideNodeModules(3)` (DEP0169 `urlParse`: `(4)`);
under `--pending-deprecation` the test is skipped, so a `node_modules` caller warns too; at most
once per process; gives up after 10 000 checks (read from `process.binding('natives')`, v24.16.0).

rifty has no caller test: ADR-0574 §Corrections (the user's choice 2026-11-24) removed the DEP0169
walk after three review rounds broke it through the guest's `Error` state. DEP0005: the manager's
decision 2026-12-06 (ADR-0574 §Corrections; the user may overturn) extends that ceiling to the legacy
`Buffer` constructor (PR t3/buffer-legacy-ctor-slice-view): it never emits DEP0005.

Measured 2026-12-06, isolate `runCode` vs live `node -e` v24.16.0:
`new Buffer('x'); Buffer(1); console.log('ok')` → Node stdout `ok`, stderr
`(node:<pid>) [DEP0005] DeprecationWarning: Buffer() is deprecated due to security and usability issues. …`;
rifty `ok`, empty stderr. Pinned: `packages/isolate-host/tests/buffer-legacy.test.ts` (declared row).
From a `node_modules` caller both are silent (parity `buffer/legacy-constructor-node-modules`, every host).
Compat: buffer.md `new Buffer(…)` ⚠️, modules.md `node:url` (DEP0169).

## Next

Owner runtime-js. The fix unpins both: DEP0005 — `packages/isolate-host/tests/buffer-legacy.test.ts`
(`declared: no DEP0005 …`), compat buffer.md `new Buffer(…)`; DEP0169 — ADR-0574's rows
(`dep0169-rows.cjs`, `error-state-rows.cjs`, `guest-rows.cjs`, `dep0169-ceiling.cjs` in
`packages/isolate-host/tests/url-legacy.test.ts`, `tests/browser-unit/url-legacy.spec.ts`), compat
modules.md `node:url`. Kill condition (ADR-0574): a caller test that cannot break under any guest
`Error` state (non-writable `stackTraceLimit`, frozen `Error`, a replaced `prepareStackTrace`,
patched descriptor reads). Trigger: a user scenario that needs the warning (a tool reading
`'warning'` events, `--throw-deprecation`), or such a caller test existing for another reason.

## Challenge

challenge: 2026-12-06 — not run (factual capture; no direction adopted)
