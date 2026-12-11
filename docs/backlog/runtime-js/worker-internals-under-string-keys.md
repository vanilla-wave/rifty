---
area: runtime-js
status: draft
title: "A guest's own `Worker` properties and subclass methods never reach rifty's internals"
created: 2026-12-10
why: rifty's `Worker` keeps its state and internal methods under TS-`private` string keys (`exited`, `references`, `stdio`, `finish`, `fail`, `start`, `emitToOwner`, …); a subclass or expando with one of those names breaks the start, `terminate()` or `'exit'` where Node is untouched — Node's internals are module-private symbols (`kHandle`, `kOnExit`, …)
sources: [PR #759 review 2026-12-10, tools/node-parity-runner/cases/worker_threads/terminate-guest-properties.case.ts]
code: [packages/runtime-js/src/builtins/worker_threads.ts]
---

## Context

Program (parity `worker-env`, `w.cjs` = `setInterval(() => {}, 1000)`):

```js
const { Worker } = require('node:worker_threads');
class W extends Worker { /* MEMBER */ }
const worker = new W(require('node:path').resolve('w.cjs'));
worker.on('exit', (code) => console.log('exit', code));
worker.on('online', () => worker.terminate().then((code) => console.log('settled', code)));
```

Node 24.16.0: `exit 1 / settled 1`, 20/20 for each member. rifty
(`pnpm test:parity`, names as on main, PR #759 dev head 2026-12-10, one run each):

| MEMBER | rifty |
|---|---|
| `constructor(f) { super(f); this.references = 'guest'; }` | `TypeError: this.references.dispose is not a function` |
| `constructor(f) { super(f); this.stdio = 'guest'; }` | `TypeError: this.stdio?.attach is not a function` — in `startViaKernel`, before `'online'`: the start breaks, `terminate()` never runs |
| `constructor(f) { super(f); this.exited = 'guest'; }` | nothing printed, the thread never exits (case timeout 30 s); by reading `terminate()` takes its already-exited path |
| `finish() {}` | nothing printed (keepalive drain cap) |
| `start() {}` | nothing printed, no thread starts (keepalive drain cap) |
| `constructor(f) { super(f); this.workerHandle = 'guest'; }` | = Node (overwritten at start) |

`start` is the likeliest real collision (`Pool extends Worker { start() {} }`).
By reading, unrun: `fail() {}` — only on the start-failure / `peererror`
paths, the `'error'` + `'exit'` there lost; `emitToOwner` — every event.
Node's symbols: `node --expose-internals -p "require('internal/worker').Worker.toString()"`
(v24.16.0, `this[kHandle]`, `[kOnExit](…)`).

PR #759 moved the names it added (`kThreadEnded`, `kEnd`) to module-private
symbols; a Proxy forwards symbol keys, so `new Proxy(worker, {})` keeps working
(`#` fields throw there: parity `worker_threads/terminate-proxy`). rifty's
symbols are not Node's: `Object.getOwnPropertySymbols(worker)` lists
`Symbol(kThreadEnded)`, Node's list differs (compat process.md «reference
objects' shape»). The rest is this item. Other builtins' guest-subclassable
classes likely share the shape (not swept).

## Question

Which carrier keeps every `Worker` internal out of guest names and through a
Proxy (module-private symbols as #759's `kThreadEnded`, a module `WeakMap`, …),
and is a cross-builtin sweep (other TS-`private` classes a guest can subclass)
in scope?
