---
area: runtime-js
status: draft
title: Guest `process` constructor name is `NodeProcess`, Node's is `process`
created: 2026-11-17
why: name-based output differs from Node — `util.inspect(process)` header, rejection reason, `ERR_INVALID_ARG_TYPE` text — now that the `Symbol.toStringTag` brand already matches
sources: [docs/adr/runtime-js/0345-expose-exact-node-24-0-0-process-release-identity.md, docs/adr/playground/0157-unified-spec-seeded-mutable-node-process-at-pre-entry-gated-to-node-workers.md, docs/public/compat/process.md]
code: [packages/runtime-js/src/builtins/process.ts, packages/runtime-js/src/repl/inspect.ts, packages/runtime-js/src/builtins/process-lifecycle-events.ts, packages/runtime-js/src/builtins/vm/index.ts]
---

## Context

REV-12 discovery of the process brand fix (branch `t3/w1-process-tag`,
ADR-0345 §Corrections 2026-11-17): the brand now matches Node, the constructor
name does not. Scratch parity cases on the `node:process` binding (default
mode), Node v24.16.0 vs rifty:

```
Object.getPrototypeOf(p).constructor.name  → Node "process"   · rifty "NodeProcess"
util.inspect(p).slice(0, 8)                → Node "process "  · rifty "NodeProc"
util.inspect(p, { depth: -1 })             → Node "[process]" · rifty "[Object]"
vm.runInContext('1', p)                    → Node "… Received an instance of process"
                                             rifty "… Received an instance of NodeProcess"
```

Node: `node -e "Promise.reject(process)"` reports `reason "#<process>"`; rifty's
`noSideEffectsToString` (`process-lifecycle-events.ts`) renders
`#<NodeProcess>` from the constructor name (code reading, not executed).
The vm message comes from `assertContextified` (`vm/index.ts`); its missing
`code` is a separate gap (`runtime-js/vm-context-arg-validation`).

The class is `NodeProcess` (`process.ts`, ADR-0157), also a published export of
the `./builtins/process` subpath — a rename touches that surface. The
same-realm child's `process` is a plain object (constructor `Object`;
`runtime-js/same-realm-child-process-object-shape`).

Latent coupling: rifty's inspect builds the header from `constructor.name` only
and ignores `Symbol.toStringTag` (`repl/inspect.ts` `formatObject`). Node prints
`<Ctor> [<tag>] {` when the two differ (`node -p` on a `class NodeProcess`
instance with own tag `'process'` → `NodeProcess [process] { a: 1 }`), so
honouring tags before the name is fixed would print `NodeProcess [process] {`
(inference) — still not Node's `process {`.

## Static inheritance (PR #770)

`E = require('node:events')`, `C = process.constructor`. Node v24.16.0 links
`Object.getPrototypeOf(C.prototype) === E.prototype` but leaves
`Object.getPrototypeOf(C) === Function.prototype`. rifty's `class NodeProcess extends EventEmitter`
also inherits the statics. Production Chromium with one runtime copy and Node
both deliver `process.on(E.errorMonitor, …)` before the error handler.

| Probe | Node | Chromium main `92efd5ea6` | Chromium `0e1a5c6e3` |
| --- | --- | --- | --- |
| `typeof C.errorMonitor` | undefined | symbol | symbol |
| `typeof C.addAbortListener` | undefined | function | function |
| `C.errorMonitor === E.errorMonitor`, `C.addAbortListener === E.addAbortListener` | false | false | true |
| `process instanceof E` | true | false | true |

The two copies on main hid the static identity difference. Preserve instance
inheritance and monitor delivery when correcting the constructor.

## Next

Owner runtime-js. Trigger: a program or tool whose output or branch depends on
`process.constructor.name`, `util.inspect(process)` or the rejection text.
Parity first on the `node:process` binding (in-process the free global is the
host's): constructor name, inspect header (default and `depth: -1`),
`Promise.reject(process)` reason, the `Received an instance of …` text.
