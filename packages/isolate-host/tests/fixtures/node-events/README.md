# Node v24.16.0's own `node:events` tests (unit E carrier)

`parallel/` — Node v24.16.0's `test/parallel/test-event-emitter-*.js`, `test-events-*.{js,mjs}`
(but `test-events-customevent.js`, an `EventTarget` test), `test-event-capture-rejections.js`,
`test-eventemitter-asyncresource.js`: 36 files, unedited, fetched from
`https://raw.githubusercontent.com/nodejs/node/v24.16.0/test/parallel/<file>` on 2026-11-29;
sha256 in `SHA256SUMS` (checked by `node-events-suite.test.ts`). `common/` — the subset of Node's
`test/common/index.{js,mjs}` they use (header of `common/index.js`). MIT, © Node.js contributors
(Node's `LICENSE`: `tools/publishing/node-events/vendor/LICENSE`).

Runners: `../../node-events-suite.ts` (isolate), `tests/browser-unit/node-events.spec.ts` (COI
Workbench), `tests/no-coi/node-events.spec.ts` (no-COI SDK). Excluded from biome (`biome.json`).
