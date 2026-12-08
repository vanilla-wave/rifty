---
area: runtime-js
status: draft
title: node:util pure-JS surface completions
created: 2026-06-20
why: Batch of node:util methods absent from default export — all pure-JS (no platform dep), several reuse existing machinery (util.deprecate, os errno table); parseArgs the headline (modern CLIs drop minimist/yargs for it).
user_story: As a CLI author, I want util.parseArgs (+MIMEType, errno helpers…), but today those remaining methods are missing from util.ts → real Node CLIs throw / divergent
sources: [docs/research/node-parity-gaps-unbacklogged-2026-06-20.md §5]
code: [packages/runtime-js/src/builtins/util.ts, packages/runtime-js/src/builtins/assert.ts, packages/runtime-js/src/builtins/os.ts, packages/runtime-js/src/builtins/process.ts]
---

## Context

All pure-JS, no platform dep. `process.stdout.isTTY=false` (process.ts:102) → color-gating off by default, Node-faithful for non-TTY.

| Feature · since | Real path | Anchor / fidelity |
|---|---|---|
| **parseArgs** v18.3/v20 (HEADLINE) | port Node's plain-JS parser: strict errors, tokens, multiple, short, allowNegative, allowPositionals | new in util.ts · low |
| styleText v20.12/v22 + stripVTControlCharacters v16.11 | ✅ landed for package-tooling: ANSI SGR table, format validation, stream color gating, Node-shaped `validateStream` edge cases, `none` no-op, and ANSI stripping are covered in `tests/conformance/builtins/util.test.ts` | shipped |
| isDeepStrictEqual v9 | ✅ landed for package-tooling: strict Map/Set/typed-array-aware comparison is covered in `tests/conformance/builtins/util.test.ts` | shipped |
| getSystemErrorName/Map/Message v9.7/v16/v23.1 | negate os.ts errno table (positive-keyed) → neg-errno→[code,msg] + libuv msg strings | **med** — sign+msg byte-exact |
| MIMEType/MIMEParams v19.9 | hand-built WHATWG MIME parser | low |
| aborted v17.3 | Promise + signal.addEventListener('abort',…,{once}); WeakRef-to-resource optional | low |
| parseEnv v21.7 | ✅ landed for Vite 8: Node 24 byte-order, UTF-8, multiline-quoted, export-prefix, comment, malformed-input, and ordinary-result-object semantics are parity-pinned | shipped |
| getCallSites v22.9 | Error.prepareStackTrace→CallSite (V8, D-001); sourceMap/eval-origin = throw-if-requested subset | **med** |
| toUSVString v11 | lone-surrogate→U+FFFD regex | low |
| isArray/_extend v0.6 (deprecated) | Array.isArray / own-enum copy; warn via deprecate() (util.ts:184) | low |

**Excluded** (the silent-divergence BUGS — inspect options-misread + single-quote, util.format %c — are already fixed; that item is closed). This item still owns the inspect option-fidelity SURFACE: Node-default depth (2), colors, showHidden (non-enumerable + symbol keys), the `getters: true` option (the default since 2026-11-22: an accessor reads `[Getter]`/`[Setter]`/`[Getter/Setter]`, never runs; a run of array holes reads `<N empty items>` — PR #421), sorted, breakLength, numericSeparator, maxArrayLength, maxStringLength (rifty truncates in-structure strings at 120 + `…`; Node's default is 10000), inspect.custom, defaultOptions. `formatWithOptions` is shipped for the existing `inspect` contract, including `depth`; it inherits these tracked option gaps and is not a claim that they are complete. When inspect gains `colors`/`compact`, `format('%s')` must force `colors: false`, `compact: 3` (Node's `formatWithOptionsInternal`); `%s` of a number/bigint honours `numericSeparator` (`1_234_567n`).

`inspect.custom` finding, 2026-11-23 (PR #421 external review round 4, isolate host; observed by the review, not reproduced here): `util.inspect.custom === undefined`. Node v24.16.0: `node -e "const u = require('util'); class A { [u.inspect.custom]() { return 'CUSTOM' } } console.log(u.inspect.custom === Symbol.for('nodejs.util.inspect.custom'), new A())"` → `true CUSTOM`. Code reading: every host — `util.ts` sets no `inspect.custom` and `repl/inspect.ts` never reads the symbol (its `customInspect` gates Buffer only), so the class above gets a method named `"undefined"` and prints `A {}` (rifty's layout), silently. Fault class: missing surface without a loud throw (a placeholder `undefined`, AGENTS §Fidelity; no fault-classes.md axis applies). Shares the symbol with `Buffer#inspect` (`runtime-js/builtin-alias-members`). Acceptance target: parity case — `util.inspect.custom` is the registered symbol, an object's/class's `[custom](depth, options, inspect)` result is printed by `util.inspect`, `console.log` and `format('%o')`, on the isolate host (`packages/isolate-host/tests/parity.test.ts`) and in runtime-js conformance. Compat: no row names it (isolate-host.md "`console.log` / `util.inspect` layout" links this item without it) — add ❌ until shipped.
Consumer, 2026-11-29 (unit E, ADR-0580): Node's own `test-event-emitter-errors.js` fails on every host because of it — its third case defines a throwing `[util.inspect.custom]()`; with the symbol undefined the method is a key `undefined` never called, and `ERR_UNHANDLED_ERROR`'s message is `Unhandled error. ({ message: 'Error!', undefined: [Function: undefined] })` (Node: `([object Object])`). Declared row `packages/isolate-host/tests/node-events-suite.ts` `DECLARED`. Also: `emit('error', { [Symbol('a')]: 1 })` → rifty `Unhandled error. ({})`, Node `({ Symbol(a): 1 })` (symbol keys not printed): declared row `DECLARED_ROWS['unhandled-error-symbol-key']`. `console.log(new EventEmitter())` → rifty `EventEmitter { _events: {}, _eventsCount: 0, _maxListeners: undefined }`, Node one key per line, `_events: [Object: null prototype] {}`, `Symbol(shapeMode): false`, `Symbol(kCapture): false` (from the absorbed `runtime-js/events-prototype-shape`). The isolate's Node `EventTarget` (ADR-0579): its MaxListeners warning reads `added to [Object].`, Node `added to EventTarget.` (its `inspect.custom`; pinned in `packages/isolate-host/tests/abort-event-target.test.ts`, ADR-0580 §Declared rows). Counting symbol keys needs `inspect.custom` too: the isolate's Node `EventTarget` prints `EventTarget {}` only because rifty counts none.
Consumer, 2026-12-07 (ADR-0590): the isolate guest's `URL`/`URLSearchParams` are Node's `internal/url`, whose `[inspect.custom]` prints their fields; rifty prints `URL {}` / `URLSearchParams {}` (Node `URL { href: …, … }`, `URLSearchParams { 'a' => '1' }`) — declared row `util.inspect` in `packages/isolate-host/tests/url-cases.test.ts`.
Consumer, 2026-11-25 (ADR-0577): the isolate guest's `TextDecoder`/`TextEncoder` are Node's `encoding.js`, whose `[inspect.custom]` builds `{ __proto__: { constructor } }` and calls `inspect` on it; rifty prints `TextDecoder {}` (Node `TextDecoder { encoding: 'utf-8', fatal: false, ignoreBOM: false }`) — pinned rows `inspect`/`subclass` in `packages/isolate-host/tests/text-decoder.test.ts`. Once the hook is called, rifty's constructor-name rule must skip a `constructor` the value is not an instance of (Node's `getConstructorName` `isInstanceof` check), or it prints `TextDecoder TextDecoder {…}`.

`showHidden` on a class instance, 2026-11-24 (PR #436 external review, isolate host): `util.inspect(navigator, { showHidden: true })` prints `Navigator {}`; Node v24.16.0 prints `Navigator {` + the six prototype accessors as `hardwareConcurrency: [Getter]`, … `platform: [Getter]` + `}`.

## Options or Next

Parity-first, per-feature promotable. Per feature: failing parity test (real Node oracle) → implement → matrix ❌→✅. Order: parseArgs (strict/tokens/multiple/short suites first), then errno trio (byte-exact msgs), getCallSites (subset edges throw NotImplementedError), MIMEType, deprecated tail. `styleText`, `stripVTControlCharacters`, `isDeepStrictEqual`, and `parseEnv` are no longer part of this remaining backlog surface.

## Reversibility

REVERSIBLE — recorded in this backlog item. Each landed method = additive public API on util default export.

2026-11-23 — PR #421 external review round 5 (not reproduced here): an `Array`
subclass prints without Node's `ClassName(n)` prefix, and a typed array prints
as a plain object (Node: `Uint8Array(3) [ 1, 2, 3 ]`).

2026-12-01 — own extra keys of Buffers and typed arrays (isolate `runCode` vs `node -e`, v24.16.0):

| program | rifty | Node |
|---|---|---|
| `Buffer.alloc(0)`, `foo = 1` | `<Buffer , foo: 1>` | `<Buffer foo: 1>` |
| `Buffer.alloc(1)`, key `'01'` | `<Buffer 00>` | `<Buffer 00, '01': 1>` |
| `Buffer.alloc(1)`, key `'a-b'` | `<Buffer 00, a-b: 1>` | `<Buffer 00, 'a-b': 1>` |
| `Buffer.alloc(1)`, `Symbol('s')` | `<Buffer 00>` | `<Buffer 00, Symbol(s): 1>` |
| `Buffer.alloc(1)`, hidden `h`, `showHidden` | `<Buffer 00>` | `<Buffer 00, h: 1>` |
| `new Uint8Array(2)`, `Symbol('s')` | `Uint8Array { 0: 0, 1: 0 }` | `Uint8Array(2) [ 0, 0, Symbol(s): 1 ]` |
| `new Uint8Array(40)`, `foo = 1` | no `foo` (the 30-key cap) | `foo: 1` |
| `new String('abc')` | `String { 0: 'a', 1: 'b', 2: 'c' }` | `[String: 'abc']` |

Symbols cost nothing at any length (`runtime-js/inspect-long-typed-array-extra-keys`). `showHidden` is accepted and
adds nothing on any Buffer or typed array, a long one included.
