---
area: runtime-js
status: draft
title: "process.env has not Node's prototype chain: an object with an anonymous own `constructor` over `Object.prototype`"
created: 2026-11-30
why: rifty's default-realm process.env has a null prototype (`process.env.hasOwnProperty` is undefined, Node's inherits it) and a spec-seeded one a plain `Object.prototype`; neither is Node's chain
sources: ["PR #482 review rounds 2–3"]
code: [packages/runtime-js/src/builtins/process.ts, packages/workbench/src/workers/no-coi-project-command.ts, packages/workbench/src/workers/dev-server-child-bootstrap.ts]
---

## Context

Node v24.16.0 (`node -e`, stable over 20 runs): `Object.getPrototypeOf(process.env)` is an object whose
only own key is `constructor` (function, name `''`, length 0; writable, non-enumerable, configurable;
`constructor.prototype` is that object), over `Object.prototype`; `console.log(process.env)` prints
`{ FOO: 'bar' }`; `process.env.hasOwnProperty('FOO')` true. rifty: `Object.create(null)` in the default
realm process, `{ ...spec.env }` in a spec-seeded one (code); both print `{ FOO: 'bar' }`.

Tried and withdrawn in PR #482: one shared `function () {}` prototype and `Object.assign` onto it. Three
traps found by its review round 3:
- a minifier names the function: esbuild 0.28.0 over the file — `constructor.name` `''` plain, `'a'` with
  `--minify`, `'NodeEnvConstructor'` with `--minify-syntax`; the production Workbench printed
  `rA { … }`. An explicit `name: ''` is needed, and a check on a minified build;
- `Object.assign(…, { __proto__: 'test' })` and `process.env.__proto__ = 'test'` lose the key once
  `Object.prototype` is on the chain (Node and main's null prototype make an own key);
- `process.env.N = 1` stores a number (Node: the string `'1'`).
Coupled: inspect's null-prototype prefix (`runtime-js/inspect-null-prototype-prefix`) may land only
after this.

## Question

Node's chain alone, or an exotic env object (string coercion, `__proto__` as a plain key) with it? The
second needs a Proxy and so `runtime-js/format-inspect-proxy-traps`.

## Challenge

challenge: 2026-11-30 — finding capture; no premise critic (README §Challenge)
