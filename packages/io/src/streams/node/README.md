# Node v24.16.0 stream core (ADR-0575)

`generated/`: Node's `lib/stream.js`, `lib/stream/promises.js`, `lib/internal/streams/*.js` (17),
`lib/internal/fs/streams.js`, `lib/zlib.js` (ADR-0573), `internal/{assert,events/abort_listener,webstreams/adapters}` whole, and
the statements of `internal/{errors,validators,util,fs/utils,url}` the others read; generator only
(`tools/publishing/generate-node-streams.mjs`, vendored text `tools/publishing/node-streams/vendor/`,
`pnpm check:node-streams-drift`). `bindings.ts`: what that code reads outside itself —
`internalBinding`, the `require` ids it does not carry — each as Node's binding does; its primordials are
its own import of io's one object. A host creates a core per process:
`createNodeStreamCore(b.internalBinding, b.bind, process)`, `b = coreBindings()`.
`zlib-constants.ts`: `internalBinding('constants').zlib`, Node's object (null prototype, read-only keys);
runtime-js's browser `zlib` keeps its own copy until 8c-b or zlib unit 3's browser half takes one.
`internalBinding('zlib')` (the engine) is a host's: io's table names the gap, the isolate guest binds
runtime-js `zlib-engine` (`isolate-guest/src/guest/node-streams.ts`).

Belongs: the generated core and its bindings. Not: wiring into `@riftydev/io`/`node:stream`/`fs`
(the hosts': the isolate guest by 8c-i, the others by 8c-b, `runtime-js/stream-core-node-sources`), fixes
of the rifty modules it binds to (their units). The importers `check:arch`
`node-stream-core-has-no-production-importer` allows: none before 8c-i, then the isolate guest's selection
module.

Proof: `tests/integration/node-streams-differential.test.ts` (the core on Node's bindings = live
Node, and = the core on these bindings but pinned rows; what each row found:
`docs/backlog/runtime-js/reference/stream-core-differential/README.md`), its probe of every binding
(`node-streams-differential/bindings-vs-node.mts`, mutants `bindings-mutants.txt`),
`packages/io/tests/node-stream-bindings.test.ts`, `tools/checks/node-streams-generator.test.ts`.
Differences from Node's bindings: ADR-0575 §2 (note 2026-12-01, declared), the named gaps in `bindings.ts`'s
head.
