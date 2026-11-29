---
area: runtime-js
status: draft
title: Node realms start with Node 24's default `Error.prepareStackTrace`, not Chromium's `undefined`
created: 2026-09-24
why: Node 24 installs `ErrorPrepareStackTrace` as a writable data property in every main/worker realm; Chromium has none, so code that delegates to or feature-detects the default hook takes another branch in rifty
sources: [docs/backlog/runtime-js/reference/vm-run-in-this-context-offsets-evidence.md, docs/adr/runtime-js/0450-project-vm-script-offsets-through-one-owned-stack-hook.md, docs/public/compat/modules.md]
code: [packages/runtime-js/src/builtins/vm/script-offsets.ts]
---

## Context

REV-12 discovery of `runtime-js/reference/vm-run-in-this-context-offsets-evidence.md`
(vitest-run-in-browser item 10; evidence §Discovered 4, unit Out of scope
"route to backlog at land", not filed then); pre-existing, realm-wide (not
vm-specific). Re-run 2026-09-24:

```
$ node -e "const d=Object.getOwnPropertyDescriptor(Error,'prepareStackTrace'); console.log(process.version, typeof d.value, d.value.name, d.writable, d.enumerable, d.configurable)"
v24.16.0 function ErrorPrepareStackTrace true false true
(worker_threads Worker, eval) worker function ErrorPrepareStackTrace
$ (Playwright chromium page) typeof Error.prepareStackTrace, own?
148.0.7778.96 undefined own false
```

The parity runner cannot show it (rifty runs in the Node host, whose realm
has Node's default). After an offset script ran, ADR-0450's owner accessor
answers a default — a separate compat ❌ row.

## Next

Owner runtime-js. Trigger: a claimed consumer that reads or calls the
default hook before installing its own (source-map support chaining), or
the next realm-bootstrap unit. Parity first in Chromium browser-unit
against the live Node oracle: descriptor shape, `name`, and output of
`Error.prepareStackTrace(err, callSites)` vs the native `stack`.

## Unit E gap (PR #482, ADR-0580)

Node's generated `events` (`packages/io/src/events/generated/node-events.js`) carries Node's own
`internal/errors`, whose `ERR_*` classes set `message` after `super()`. On every guest realm
(isolate, Workbench, SDK) the `stack` header is fixed before that, so it reads the bare class name:
`e.stack.split('\n')[0]` is `TypeError` where Node prints `TypeError [ERR_INVALID_ARG_TYPE]: …`.
`message`, `code` and `context` equal Node's on every host. Visible regression against main: an
unhandled `emit('error', 'str')` prints `Error` + frames + `{ code: 'ERR_UNHANDLED_ERROR', context:
'str' }` (main: `Error: Unhandled 'error' event: str`; Node `Error [ERR_UNHANDLED_ERROR]: Unhandled
error. ('str')`).

Guard rows (pin the bare header; red once it becomes Node's):
- `packages/isolate-host/tests/node-events-suite.ts` `STACK_HEADER_PROGRAM` (four `ERR_*` throws
  through `node:events`), `BARE_HEADERS`, `stackHeaderRows`;
- `packages/isolate-host/tests/node-events-rows.test.ts` «isolate: the stack header of Node errors
  (declared, ADR-0580)» (both rows, including the unhandled `emit('error', 'str')` fatal header);
- `tests/browser-unit/node-events.spec.ts` and `tests/no-coi/node-events.spec.ts`, soft rows
  `stack-header: pinned bare header` (and `stack-header: message, code, context`, already Node's).

Kill condition: the fix makes those rows red. The fixer flips them to Node's header, binds the
generated `internal/errors` copy to `settleNodeErrorStack` / the realm-wide `kIsNodeError` (the
generated copy's module-local `kIsNodeError` must not stay), and removes the declared row from
`docs/public/compat/modules.md` `node:events`. Lands with whichever of PR #482 / #487 merges second.
