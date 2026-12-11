/**
 * Shared runtime module registry, VLQ sourcemap / `.bundle-inputs.json` provenance reader,
 * acorn AST import-edge extractor, and per-realm ES module graph evaluator for
 * `tools/checks/worker-runtime-dedup.mjs`.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve } from 'node:path';

const { parse } = createRequire(
  realpathSync(new URL('../../node_modules/dependency-cruiser/package.json', import.meta.url)),
)('acorn');

/**
 * Shared runtime classes and stateful module singletons whose duplication within one realm
 * breaks identity (`instanceof`, `===`) or splits module-level state.
 */
export const SHARED_RUNTIME_MODULES = Object.freeze([
  {
    id: 'io/Buffer',
    source: 'packages/io/src/buffer.ts',
    kind: 'class+singleton',
    why: 'Buffer/FastBuffer class identity, inspectMaxBytes, slab allocPool',
    markers: ['of type string or an instance of Buffer or ArrayBuffer'],
  },
  {
    id: 'io/node-events',
    source: 'packages/io/src/events/generated/node-events.js',
    kind: 'class+singleton',
    why: 'EventEmitter class identity, defaultMaxListeners, kShapeMode, NodeError classes',
    markers: ['Possible EventEmitter memory leak detected'],
  },
  {
    id: 'io/events-bindings',
    source: 'packages/io/src/events/bindings.ts',
    kind: 'singleton',
    why: 'node:events realm singleton, bindNodeEventsUtil, bindNodeEventTarget',
    markers: ['node-events: no binding '],
  },
  {
    id: 'io/primordials',
    source: 'packages/io/src/primordials/generated/primordials.js',
    kind: 'singleton',
    why: 'Node v24.16.0 primordials object (frozen intrinsics)',
    markers: ['SafeWeakMap', 'ArrayPrototypePush', 'FunctionPrototypeCall'],
  },
  {
    id: 'io/builtin-registry',
    source: 'packages/io/src/builtin-registry.ts',
    kind: 'singleton',
    why: 'node:* builtin factory & cache tables (activeProcess(), async_hooks, buffer)',
    markers: [],
  },
  {
    id: 'io/streams-readable',
    source: 'packages/io/src/streams/readable.ts',
    kind: 'class',
    why: 'Readable stream class identity',
    markers: ['ERR_STREAM_PUSH_AFTER_EOF'],
  },
  {
    id: 'io/streams-hwm',
    source: 'packages/io/src/streams/default-highwatermark.ts',
    kind: 'singleton',
    why: 'stream getDefaultHighWaterMark / setDefaultHighWaterMark cells',
    markers: ['It must be a non-negative integer. Received '],
  },
  {
    id: 'io/deferral',
    source: 'packages/io/src/deferral.ts',
    kind: 'singleton',
    why: 'process-ending probe (setProcessEndingProbe)',
    markers: [],
  },
  {
    id: 'io/errors',
    source: 'packages/io/src/errors.ts',
    kind: 'class',
    why: 'NotImplementedError class identity',
    markers: ['rifty.io.kIsNodeError.v1'],
  },
  {
    id: 'vfs/sync-mirror',
    source: 'packages/vfs/src/sync-mirror.ts',
    kind: 'singleton',
    why: 'activeSync / activeAsync VFS mirror (read by process.chdir & node:fs)',
    markers: ['Unknown OPFS layout'],
  },
  {
    id: 'vfs/VfsError',
    source: 'packages/vfs/src/errors.ts',
    kind: 'class',
    why: 'VfsError class identity (instanceof in process-chdir / fs-errors)',
    markers: ['is a symbolic link to follow'],
  },
  {
    id: 'runtime-js/process',
    source: 'packages/runtime-js/src/builtins/process.ts',
    kind: 'class+singleton',
    why: 'NodeProcess class, currentCwd (chdir/cwd), nextTickQueue, promisePatched, riftyProcess',
    markers: ['chdir: path must be a string'],
  },
  {
    id: 'runtime-js/process-bootstrap',
    source: 'packages/runtime-js/src/builtins/process-bootstrap-identity.ts',
    kind: 'singleton',
    why: 'activeProcess & identities SafeWeakMap',
    markers: [],
  },
  {
    id: 'runtime-js/process-umask',
    source: 'packages/runtime-js/src/builtins/process-umask.ts',
    kind: 'singleton',
    why: 'currentMask cell (process.umask -> node:fs create modes)',
    markers: ['must be a 32-bit unsigned integer or an octal string'],
  },
  {
    id: 'runtime-js/process-lifecycle',
    source: 'packages/runtime-js/src/builtins/process-lifecycle-events.ts',
    kind: 'class+singleton',
    why: 'NodeProcessExit class, nodeFatalReport switch',
    markers: ['process exit state target is not a runtime-owned NodeProcess'],
  },
  {
    id: 'runtime-js/timers',
    source: 'packages/runtime-js/src/builtins/timers.ts',
    kind: 'class+singleton',
    why: 'Timeout/Immediate classes, handlesById/immediates/ioCompletions maps',
    markers: ['_onImmediate', 'unenroll'],
  },
  {
    id: 'runtime-js/async_hooks',
    source: 'packages/runtime-js/src/builtins/misc-stubs.ts',
    kind: 'class',
    why: 'AsyncResource & AsyncLocalStorage class identities',
    markers: ['async_hooks.AsyncResource.asyncId'],
  },
  {
    id: 'runtime-js/quickjs-loader',
    source: 'packages/runtime-js/src/builtins/vm/quickjs-loader.ts',
    kind: 'singleton',
    why: 'QuickJS WASM module preload cache & vm engine override',
    markers: ['runtime-js/quickjs-loader: fetch('],
  },
  {
    id: 'kernel/process-manager',
    source: 'packages/kernel/src/process-manager.ts',
    kind: 'class+singleton',
    why: 'ProcessManager class & globalProcessManager PID table',
    markers: ['process.reserve', 'process.commit', 'process.abort'],
  },
  {
    id: 'kernel/dispatcher',
    source: 'packages/kernel/src/ipc/kernel-dispatcher.ts',
    kind: 'singleton',
    why: 'realm SyncRpcDispatcher singleton',
    markers: [],
  },
  {
    id: 'kernel/spawn-worker',
    source: 'packages/kernel/src/spawn-worker.ts',
    kind: 'singleton',
    why: 'kernelWorkerUrl singleton',
    markers: ['spawnKernelWorker transaction completed without all resources'],
  },
  {
    id: 'net/registry',
    source: 'packages/net/src/registry.ts',
    kind: 'singleton',
    why: 'port registrations Map, boundOwners WeakMap, registry EventTarget',
    markers: ['listen EADDRINUSE: no free virtual ephemeral port available'],
  },
]);

export const EXCLUDED_ARTIFACTS = Object.freeze([
  {
    path: 'apps/landing',
    reason: 'Static marketing site + explorer; ships no rifty runtime, workers, or guest code.',
  },
  {
    path: 'apps/playground/vite.no-coi.config.ts',
    reason:
      'Dev/test-only Vite server config (`dev:no-coi`, Playwright no-coi lane); no dist build.',
  },
  {
    path: 'services/eddy',
    reason: 'Node HTTP npm-resolution service; runs no guest code.',
  },
  {
    path: 'packages/isolate-host/dist/{child,codec}.js',
    reason:
      'Host-side Node supervisor and snapshot codec; guest code runs only in `dist/guest.js`.',
  },
  {
    path: 'apps/playground Monaco workers (`editor/css/html/json/ts.worker`)',
    reason: 'Third-party editor language workers; import no `@riftydev/*` runtime modules.',
  },
  {
    path: 'tools/* & examples/*',
    reason:
      'Build, test, parity, and unbuilt example tooling; not shipped guest-running artifacts.',
  },
]);

/** Core runtime package roots swept for any uncategorized duplicate source modules. */
const SWEEP_PREFIXES = [
  'packages/io/src/',
  'packages/vfs/src/',
  'packages/kernel/src/',
  'packages/runtime-js/src/',
  'packages/net/src/',
  '@riftydev/io/',
  '@riftydev/vfs/',
  '@riftydev/kernel/',
  '@riftydev/runtime-js/',
  '@riftydev/net/',
];

const VLQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const VLQ_LOOKUP = new Int8Array(128).fill(-1);
for (let i = 0; i < VLQ_CHARS.length; i++) VLQ_LOOKUP[VLQ_CHARS.charCodeAt(i)] = i;

/** Source indices actually referenced by at least one mapping segment in a v3 sourcemap. */
export function referencedSourceIndices(mappings) {
  const used = new Set();
  if (typeof mappings !== 'string' || mappings.length === 0) return used;
  let sourceIndex = 0;
  let i = 0;
  const n = mappings.length;
  const readVlq = () => {
    let result = 0;
    let shift = 0;
    while (i < n) {
      const digit = VLQ_LOOKUP[mappings.charCodeAt(i++)];
      if (digit < 0) return 0;
      result |= (digit & 31) << shift;
      if ((digit & 32) === 0) break;
      shift += 5;
    }
    return (result & 1) === 1 ? -(result >> 1) : result >> 1;
  };
  while (i < n) {
    const ch = mappings.charCodeAt(i);
    if (ch === 59 || ch === 44) {
      i++;
      continue;
    }
    readVlq(); // generated column
    if (i >= n || mappings.charCodeAt(i) === 59 || mappings.charCodeAt(i) === 44) continue;
    sourceIndex += readVlq();
    used.add(sourceIndex);
    // consume original line, original column, optional name delta
    for (let k = 0; k < 3; k++) {
      if (i >= n || mappings.charCodeAt(i) === 59 || mappings.charCodeAt(i) === 44) break;
      readVlq();
    }
  }
  return used;
}

/** Normalize a sourcemap or bundle-input source path to a canonical runtime-relative posix path. */
function normalizeSource(root, baseDir, raw) {
  if (typeof raw !== 'string') return '';
  let cleaned = raw
    .replace(/^file:\/\//u, '')
    .replace(/^\0/u, '')
    .split('?')[0];
  const resolveExisting = (abs) => {
    try {
      return realpathSync(abs);
    } catch {
      return abs;
    }
  };
  const realRoot = resolveExisting(root);
  if (cleaned.startsWith('..') || cleaned.startsWith('.')) {
    const direct = resolve(baseDir, cleaned);
    if (existsSync(direct)) {
      cleaned = relative(realRoot, resolveExisting(direct));
    } else {
      // Vite's worker `bundle.generate` resolves `sources` relative to `dist/` (one dir above `dist/assets/`).
      const parent = resolve(dirname(baseDir), cleaned);
      cleaned = existsSync(parent)
        ? relative(realRoot, resolveExisting(parent))
        : relative(root, direct);
    }
  } else if (cleaned.startsWith('/')) {
    cleaned = existsSync(cleaned)
      ? relative(realRoot, resolveExisting(cleaned))
      : cleaned.startsWith(root)
        ? relative(root, cleaned)
        : cleaned;
  }
  cleaned = cleaned.replaceAll('\\', '/');
  // Canonicalize symlinked, copied, or nested `node_modules/@riftydev/*` core runtime sources.
  const pkgSrc = /(?:^|\/)packages\/(io|vfs|kernel|runtime-js|net)\/src\/(.+)$/u.exec(cleaned);
  if (pkgSrc) return `packages/${pkgSrc[1]}/src/${pkgSrc[2]}`;
  const nmCore =
    /(?:^|\/)node_modules\/(?:.*\/)?@riftydev\/(io|vfs|kernel|runtime-js|net)\/(src|dist)\/(.+)$/u.exec(
      cleaned,
    );
  if (nmCore) {
    return nmCore[2] === 'src'
      ? `packages/${nmCore[1]}/src/${nmCore[3]}`
      : `@riftydev/${nmCore[1]}/${nmCore[3]}`;
  }
  return cleaned;
}

/** Extract a statically known string literal from a simple JS expression. */
function staticStringExpr(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0]?.value?.cooked ?? null;
  }
  return null;
}

/** Extract a statically resolvable specifier from an `import(...)` argument expression. */
function extractDynamicImportSpecifier(node) {
  if (!node) return null;
  const direct = staticStringExpr(node);
  if (direct !== null) return direct;
  // `new URL('./chunk.js', import.meta.url)`
  if (
    node.type === 'NewExpression' &&
    node.callee?.type === 'Identifier' &&
    node.callee.name === 'URL' &&
    node.arguments.length >= 1
  ) {
    return staticStringExpr(node.arguments[0]);
  }
  // `new URL('./chunk.js', import.meta.url).href`
  if (
    node.type === 'MemberExpression' &&
    !node.computed &&
    node.property?.type === 'Identifier' &&
    node.property.name === 'href'
  ) {
    return extractDynamicImportSpecifier(node.object);
  }
  // `new URL(...).toString()` or `String(new URL(...))`
  if (node.type === 'CallExpression') {
    if (
      node.callee?.type === 'MemberExpression' &&
      !node.callee.computed &&
      node.callee.property?.type === 'Identifier' &&
      node.callee.property.name === 'toString' &&
      node.arguments.length === 0
    ) {
      return extractDynamicImportSpecifier(node.callee.object);
    }
    if (
      node.callee?.type === 'Identifier' &&
      node.callee.name === 'String' &&
      node.arguments.length === 1
    ) {
      return extractDynamicImportSpecifier(node.arguments[0]);
    }
  }
  return null;
}

/** Walk an acorn AST calling `visit(node)` on every node. */
function walkAst(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'range' || key === 'start' || key === 'end') continue;
    const child = node[key];
    if (Array.isArray(child)) {
      for (const item of child) walkAst(item, visit);
    } else if (child && typeof child === 'object' && typeof child.type === 'string') {
      walkAst(child, visit);
    }
  }
}

/** Parse one JS file and extract static import specifiers, dynamic import specifiers, and string literals. */
export function parseJsEdges(code) {
  let ast;
  let isModule = true;
  try {
    ast = parse(code, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });
  } catch {
    isModule = false;
    ast = parse(code, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true });
  }
  const staticImports = [];
  const dynamicImports = [];
  const strings = [];
  walkAst(ast, (node) => {
    if (
      (node.type === 'ImportDeclaration' ||
        node.type === 'ExportNamedDeclaration' ||
        node.type === 'ExportAllDeclaration') &&
      node.source?.type === 'Literal' &&
      typeof node.source.value === 'string'
    ) {
      staticImports.push(node.source.value);
    } else if (node.type === 'ImportExpression') {
      const spec = extractDynamicImportSpecifier(node.source);
      if (spec !== null) dynamicImports.push(spec);
    } else if (node.type === 'Literal' && typeof node.value === 'string') {
      strings.push(node.value);
    }
  });
  return { isModule, staticImports, dynamicImports, strings };
}

/** Read the repo-relative original source files compiled into a JS chunk (sourcemap or bundleInputs). */
function chunkSources(root, absFile, bundleInputsMap, seen = new Set()) {
  if (seen.has(absFile)) return new Set();
  seen.add(absFile);
  const out = new Set();
  const relFromRoot = relative(root, absFile).replaceAll('\\', '/');

  // 1. Direct sourcemap next to the chunk (Vite & tsup outputs).
  const mapPath = `${absFile}.map`;
  if (existsSync(mapPath)) {
    const map = JSON.parse(readFileSync(mapPath, 'utf8'));
    const sources = Array.isArray(map.sources) ? map.sources : [];
    const used = referencedSourceIndices(map.mappings);
    const indices = used.size > 0 ? used : new Set(sources.keys());
    const mapDir = dirname(mapPath);
    for (const idx of indices) {
      const s = normalizeSource(root, mapDir, sources[idx]);
      if (s) out.add(s);
    }
    return out;
  }

  // 2. Recorded esbuild metafile inputs (`.bundle-inputs.json`).
  const directInputs = bundleInputsMap?.get(relFromRoot);
  if (directInputs) {
    for (const input of directInputs) {
      const norm = normalizeSource(root, root, input);
      out.add(norm);
      // If an input is a built package dist JS with its own sourcemap, expand to src/*.ts.
      const rawPosix = input.replaceAll('\\', '/');
      if (
        /^packages\/[^/]+\/dist\/.*\.js$/u.test(rawPosix) ||
        /(?:^|\/)node_modules\/(?:.*\/)?@riftydev\/[^/]+\/dist\/.*\.js$/u.test(rawPosix)
      ) {
        const depAbs = resolve(root, rawPosix);
        for (const s of chunkSources(root, depAbs, bundleInputsMap, seen)) out.add(s);
      }
    }
    return out;
  }

  return out;
}

/**
 * Match a chunk against `SHARED_RUNTIME_MODULES` via BOTH provenance sources AND unique
 * unmangleable code markers (so a duplicate compiled from an alien path, another realpath,
 * or a second `node_modules/@riftydev/*` copy is still caught even when provenance exists).
 */
export function detectChunkModules(code, sources) {
  const matched = new Set();
  for (const mod of SHARED_RUNTIME_MODULES) {
    if (
      sources.has(mod.source) ||
      (mod.markers.length > 0 && mod.markers.every((m) => code.includes(m)))
    ) {
      matched.add(mod.id);
    }
  }
  return matched;
}

/**
 * Evaluate a realm's chunk graph across ordered phases.
 * Each phase is `{ label: string, entries: string[] }` (repo-relative paths).
 * Respects ES module map semantics: a canonical chunk URL evaluates at most once per realm.
 */
export function evaluateRealmGraph(root, phases, resolveEdge, fileInfo) {
  /** @type {Set<string>} */
  const evaluated = new Set();
  /** @type {{ chunk: string, phase: string, via: string }[]} */
  const order = [];

  const evalStatic = (absPath, phaseLabel, via) => {
    const norm = resolve(absPath);
    if (evaluated.has(norm)) return;
    // Mark in-progress to break ESM cycles cleanly, then record post-order (dependencies first).
    evaluated.add(norm);
    const info = fileInfo(norm);
    if (!info) return;
    for (const spec of info.staticImports) {
      const target = resolveEdge(norm, spec);
      if (target) evalStatic(target, phaseLabel, `static from ${basename(norm)}`);
    }
    order.push({
      chunk: relative(root, norm).replaceAll('\\', '/'),
      phase: phaseLabel,
      via,
    });
  };

  // Phase 1..k: eager / runtime entry phases in order.
  for (const phase of phases) {
    for (const entry of phase.entries) {
      evalStatic(entry, phase.label, 'entry');
    }
  }

  // Transitive dynamic `import()` chunks reachable from everything evaluated in this realm.
  const dynQueue = order.map((item) => resolve(root, item.chunk));
  const dynVisited = new Set(dynQueue);
  while (dynQueue.length > 0) {
    const cur = dynQueue.shift();
    const info = fileInfo(cur);
    if (!info) continue;
    for (const spec of info.dynamicImports) {
      const target = resolveEdge(cur, spec);
      if (!target) continue;
      const beforeLen = order.length;
      evalStatic(target, 'lazy import()', `import() from ${basename(cur)}`);
      for (let i = beforeLen; i < order.length; i++) {
        const added = resolve(root, order[i].chunk);
        if (!dynVisited.has(added)) {
          dynVisited.add(added);
          dynQueue.push(added);
        }
      }
    }
  }

  return order;
}

/** Build a file-info cache for a set of built files + optional `.bundle-inputs.json` map. */
export function createFileCache(root, bundleInputsMap) {
  const cache = new Map();
  return (absPath) => {
    const norm = resolve(absPath);
    if (cache.has(norm)) return cache.get(norm);
    if (!existsSync(norm)) {
      cache.set(norm, null);
      return null;
    }
    const code = readFileSync(norm, 'utf8');
    const edges = parseJsEdges(code);
    const sources = chunkSources(root, norm, bundleInputsMap);
    const modules = detectChunkModules(code, sources);
    const sweptSources = new Set(
      [...sources].filter((s) => SWEEP_PREFIXES.some((p) => s.startsWith(p))),
    );
    const info = { absPath: norm, code, ...edges, sources, modules, sweptSources };
    cache.set(norm, info);
    return info;
  };
}

/** Load `.bundle-inputs.json` for a package dir into a root-relative path -> inputs[] Map. */
export function loadBundleInputsMap(root, pkgRelDir) {
  const map = new Map();
  const absPkg = resolve(root, pkgRelDir);
  const file = join(absPkg, '.bundle-inputs.json');
  if (!existsSync(file)) return map;
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  for (const [pkgRelOut, inputs] of Object.entries(raw)) {
    const rootRelOut = relative(root, resolve(absPkg, pkgRelOut)).replaceAll('\\', '/');
    map.set(rootRelOut, inputs);
  }
  return map;
}
