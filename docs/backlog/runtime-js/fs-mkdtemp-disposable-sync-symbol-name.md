---
area: runtime-js
status: draft
title: fs.mkdtempDisposableSync() returns a null-prototype object whose [Symbol.dispose] aliases remove instead of Node's Object.prototype and "[Symbol.dispose]" method
created: 2026-12-11
why: On live Node v24.16.0, fs.mkdtempDisposableSync() returns an Object.prototype object whose [Symbol.dispose] is a separate function named "[Symbol.dispose]" (d[Symbol.dispose] !== d.remove); in rifty (packages/runtime-js/src/builtins/fs.ts:971), the result has prototype null (String(d) throws, instanceof Object is false) and [dispose] directly aliases remove (d[Symbol.dispose] === d.remove, name "remove").
sources: [packages/runtime-js/src/builtins/fs.ts]
code: [packages/runtime-js/src/builtins/fs.ts]
---

## Context

Observed during PR #767 cross-review (2026-12-11; pre-existing on `main`, unchanged by PR #767):

- **Live Node v24.16.0** (`node -e "const fs = require('node:fs'); const d = fs.mkdtempDisposableSync('/tmp/node-check-'); try { console.log({ protoIsObj: Object.getPrototypeOf(d) === Object.prototype, str: String(d), sameFn: d[Symbol.dispose] === d.remove, disposeName: d[Symbol.dispose].name, removeName: d.remove.name }); } finally { d.remove(); }"`):
  `{ protoIsObj: true, str: '[object Object]', sameFn: false, disposeName: '[Symbol.dispose]', removeName: 'remove' }`.
- **Rifty** (`packages/runtime-js/src/builtins/fs.ts:971`):
  - `Object.getPrototypeOf(d)` is `null` (`String(d)` throws `TypeError: Cannot convert object to primitive value`, `d.hasOwnProperty` is `undefined`, `d instanceof Object` is `false`).
  - `[dispose]: remove` gives `sameFn: true`, `disposeName: 'remove'`, `removeName: 'remove'`.
- By contrast, `fs.promises.mkdtempDisposable()` already defines a separate async `[asyncDispose]` method matching Node's `name` and identity.

Dedup: searched `docs/backlog/` (`mkdtempDisposable` matches only historical `pr728-review-probe.cjs`; no open item), `docs/process/traps.md`, and `docs/adr/README.md` §Declined concepts (no match).

## Question

Should `fs.mkdtempDisposableSync()` return a plain `Object.prototype` object with `[dispose]() { remove(); }` as its own method (matching Node v24.16.0's prototype, function identity, and `name`) with a parity row alongside `fs.promises.mkdtempDisposable()`?
