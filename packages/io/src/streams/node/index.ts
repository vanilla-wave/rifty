/**
 * `@riftydev/io/streams/node`: the generated core and its bindings for the host that wires them — the
 * isolate guest (`isolate-guest/src/guest/node-streams.ts`). A workspace subpath, not published
 * (`dropExports`, `tools/publishing/sync-publish-config.mjs`).
 */
export { coreBindings } from './bindings.ts';
export { default as createNodeStreamCore } from './generated/node-streams.js';
