// Node v24.16.0's `lib/events.js` (vendored, pinned) → io `events/generated/` (backlog
// runtime-js/events-static-surface; the conveyor of ADR-0574/0575). Whole and unedited: `events`,
// `internal/events/abort_listener`, `internal/fixed_queue`, `internal/events/symbols`,
// `internal/assert`. Selected (the statements read, unedited): `internal/{errors,validators,util,
// util/inspect}`. Every other id is a binding (`packages/io/src/events/bindings.ts`). Printed by the
// pinned esbuild with `keepNames` and no minify (ADR-0580): a consumer's minifier then renames
// identifiers but every function keeps Node's `name` (`__name`), and the output stays an AST-equal
// print of the vendored text (`tools/checks/node-events-generator.test.ts`).
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import { buildModuleSet, loaderSource } from './node-module-set.mjs';
import {
  NODE,
  cliMode,
  emit,
  esbuildVersion,
  nodeLicensePart,
  vendorReader,
} from './node-sources.mjs';

const ADR = 'backlog runtime-js/events-static-surface';
export const VENDOR = fileURLToPath(new URL('./node-events/vendor/', import.meta.url));
const OUT = fileURLToPath(new URL('../../packages/io/src/events/generated/', import.meta.url));
export const PINS = {
  'lib/events.js': '113b0cd4b1c81c909022c572525ae844136a746dd26e2b7e4a3161841e744281',
  'lib/internal/assert.js': '03940c9b646255b631d3a95cf2a9ad156d587db8b0ac223d1a87f3fd5531a807',
  'lib/internal/errors.js': '3aec99056e74bbe3d64e89b05bda6ca49e56c9a5b5b2a5a75f2a5b67f42c1ca1',
  'lib/internal/events/abort_listener.js':
    '349abf5f54373518279092b802faa3ce9687d1e63cf81255290406c4a1c0302e',
  'lib/internal/events/symbols.js':
    'eff49f22c59c0d97da42fe6834dcc8a482b4892b701185baed81050270e441e3',
  'lib/internal/fixed_queue.js': '7835f56dd55679da79eb676af0daa57fd23a87e811a2fce709965a83311bb74c',
  'lib/internal/util.js': 'a6a3fed1d2de1050cb8b119a2d792246e37abdea4099d90d6994d894f506c429',
  'lib/internal/util/inspect.js':
    '4df57a8b8c0a2db3fdd448a3fc8452ec1e93362287ff1cb1f573880b8d4e3b37',
  'lib/internal/validators.js': 'b01b3b0ce9919f157ec0b193bb2cf72ccb1a708cc8c3786acff8afb1287a4f46',
  LICENSE: '4573185d56580da2b890ba34a85a409257640f1c5632eade4300137266194d18',
};
export const WHOLE = new Set([
  'events',
  'internal/assert',
  'internal/events/abort_listener',
  'internal/events/symbols',
  'internal/fixed_queue',
]);
/** Selected modules → names their selection reads from a binding instead of an upstream statement. */
export const PRELUDE = {
  // ADR-0581 §3: the realm's one `kIsNodeError` (`@riftydev/io/errors`) in place of Node's
  // module-local `Symbol('kIsNodeError')`, so the realm stack hook prints Node's `Name [CODE]:`
  // header: the prelude supplies the name, the slicer then takes no upstream declaration of it.
  'internal/errors': "const { kIsNodeError } = require('rifty/io-errors');\n",
  'internal/validators': '',
  'internal/util': '',
  // inspect.js defines Node's `inspect`/`format`; here rifty's (`util`), only `identicalSequenceRange` is Node's text.
  'internal/util/inspect': "const { inspect, format } = require('util');\n",
};
/**
 * rifty lines run after a module's own text, in its scope (`loaderSource` epilogues): a module-local
 * value io needs by identity, onto the module record only (`require(id)` keeps Node's exports).
 * `kShapeMode`: `retireEventEmitterListeners` resets Node's own symbol, never a guest's
 * `Symbol('shapeMode')` (PR #482 review round 2, nit 1).
 */
export const EPILOGUES = {
  events: 'module.internals = { __proto__: null, kShapeMode };',
};
/** Upstream inputs outside the generated set (the bindings' contract). Anything else is drift. */
const EXPECTED = {
  bindings: {
    async_hooks: ['AsyncResource'],
    buffer: ['Buffer'],
    'internal/event_target': ['isEventTarget', 'kEvents', 'kResistStopPropagation'],
    'internal/process/task_queues': ['queueMicrotask'],
    'internal/v8/startup_snapshot': ['namespace'],
    'rifty/io-errors': ['kIsNodeError'],
    util: ['format', 'inspect'],
  },
  internalBindings: [],
  hostGlobals: ['Infinity', 'arguments', 'undefined'],
};

export async function buildNodeEvents(vendor = VENDOR, pins = PINS) {
  const { vendored, sources, digest } = vendorReader(vendor, pins, ADR);
  const set = await buildModuleSet({
    label: 'node-events',
    roots: ['events'],
    read: (id) => vendored(`lib/${id}.js`),
    isWhole: (id) => WHOLE.has(id),
    prelude: PRELUDE,
    expected: EXPECTED,
  });
  const license = await vendored('LICENSE');
  const printed = await transform(loaderSource('node-events', 'createNodeEvents', set, EPILOGUES), {
    format: 'esm',
    target: 'es2022',
    keepNames: true,
    legalComments: 'none',
  });
  // esbuild's `keepNames` helper defines `name` with an `Object.prototype`-inheriting descriptor at
  // call time: a guest's `Object.prototype.get`/`writable`/`enumerable` would reach it (Node's
  // functions get `name` from the engine). The helper's own text gets a null-prototype descriptor
  // over the `Object.defineProperty` captured at io load; any other injected helper is drift.
  const helpers = printed.code.match(/^var __\w+ = .*$/gm) ?? [];
  const HELPERS = [
    'var __defProp = Object.defineProperty;',
    'var __name = (target, value) => __defProp(target, "name", { value, configurable: true });',
  ];
  if (JSON.stringify(helpers) !== JSON.stringify(HELPERS))
    throw new Error(`node-events anchor drift: esbuild helpers ${JSON.stringify(helpers)}`);
  printed.code = printed.code.replace(
    HELPERS[1],
    'var __name = (target, value) => __defProp(target, "name", { __proto__: null, value, configurable: true });',
  );
  // The loader's own `__name` is the module's one top-level statement with a side effect: without
  // it a bundle that never creates the set drops all of it (trap io-treeshake-side-effect).
  const own = '__name(createNodeEvents, "createNodeEvents");\n';
  if (printed.code.split(own).length !== 2)
    throw new Error('node-events anchor drift: loader __name');
  return {
    ...set,
    src: printed.code.replace(own, ''),
    sha: digest(),
    sources,
    license: `${nodeLicensePart(license).trimEnd()}\n`,
  };
}

const DTS = `// Generated by tools/publishing/generate-node-events.mjs; do not edit.
export declare const PRIMORDIALS: readonly string[];
export declare const BINDINGS: readonly string[];
export declare const INTERNAL_BINDINGS: readonly string[];
/** Node's builtin \`require\` over the generated set: a module's exports by Node's id. */
export default function createNodeEvents(
  primordials: Readonly<Record<string, unknown>>,
  internalBinding: (id: string) => unknown,
  bind: (id: string) => unknown,
  process: object,
): ((id: string) => unknown) & {
  /** A loaded module's record; \`internals\` holds what its declared epilogue left (\`EPILOGUES\`). */
  readonly moduleOf: (id: string) => { readonly internals?: Readonly<Record<string, unknown>> };
};
`;

export async function generate(mode, { vendor = VENDOR, out = OUT, pins = PINS } = {}) {
  const built = await buildNodeEvents(vendor, pins);
  const files = {
    'node-events.js': `// Generated by tools/publishing/generate-node-events.mjs; do not edit. ${ADR}.\n// Node ${NODE} lib/events.js, lib/internal/{assert,events/abort_listener,events/symbols,fixed_queue}.js whole; lib/internal/{errors,validators,util,util/inspect}.js statements read; sources sha256 ${built.sha}; esbuild ${esbuildVersion} keepNames. MIT, node.LICENSE.\n${built.src}`,
    'node-events.d.ts': DTS,
    'node.LICENSE': built.license,
    'sources.json': `${JSON.stringify(
      {
        node: NODE,
        esbuild: esbuildVersion,
        sha256: built.sha,
        sources: built.sources,
        modules: Object.fromEntries(built.modules.map((m) => [m.id, m.kind])),
        ...built.found,
        epilogues: EPILOGUES,
        primordials: built.primordials,
      },
      null,
      2,
    )}\n`,
  };
  await emit(mode, out, files, 'node-events', 'pnpm node-events:generate');
  return { built, files };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = cliMode(process.argv, 'generate-node-events.mjs', ADR);
  const { built, files } = await generate(mode);
  console.log(
    `node-events ${mode}: Node ${NODE}, ${built.modules.length} modules, ${Buffer.byteLength(files['node-events.js'])} bytes, ${built.sha}`,
  );
}
