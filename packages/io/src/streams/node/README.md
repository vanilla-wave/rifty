# Node v24.16.0 stream core (ADR-0575)

`generated/`: Node's `lib/stream.js`, `lib/stream/promises.js`, `lib/internal/streams/*.js` (17),
`lib/internal/fs/streams.js`, `internal/{assert,events/abort_listener,webstreams/adapters}` whole, and
the statements of `internal/{errors,validators,util,fs/utils,url}` the others read; generator only
(`tools/publishing/generate-node-streams.mjs`, vendored text `tools/publishing/node-streams/vendor/`,
`pnpm check:node-streams-drift`). `bindings.ts`: what that code reads outside itself —
`internalBinding`, the `require` ids it does not carry — each as Node's binding does; its primordials are
its own import of io's one object. A host creates a core per process:
`createNodeStreamCore(b.internalBinding, b.bind, process)`, `b = coreBindings()`.
`zlib-constants.ts`: `internalBinding('constants').zlib`'s data.

Belongs: the generated core and its bindings. Not: wiring into `@riftydev/io`/`node:stream`/`fs`
(the hosts': the isolate guest by 8c-i, the others by 8c-b, `runtime-js/stream-core-node-sources`), fixes
of the rifty modules it binds to (their units). The importers `check:arch`
`node-stream-core-has-no-production-importer` allows: none before 8c-i, then the isolate guest's selection
module.

Proof: `tests/integration/node-streams-differential.test.ts` (the core on Node's bindings = live
Node, and = the core on these bindings but pinned rows), `packages/io/tests/node-stream-bindings.test.ts`,
`tools/checks/node-streams-generator.test.ts`.
