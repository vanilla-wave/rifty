/**
 * Shared runtime module registry, VLQ sourcemap / `.bundle-inputs.json` provenance reader,
 * acorn AST import-edge extractor, and per-realm ES module graph evaluator for
 * `tools/checks/worker-runtime-dedup.mjs`.
 *
 * Entry-vector closure for a second copy of a runtime module entering one realm:
 * | Vector | Handling |
 * | --- | --- |
 * | Missing provenance | Reject. Empty build records only for forwarding modules and byte-pinned linker helpers. |
 * | Static `import` / `export ... from` | Same resolver and explicit SDK externals as dynamic imports; unresolved → red. ESM URL key preserves lexical path + `?query` + `#hash`; disk lookup strips `?query#hash`. |
 * | Literal `import()` (string, 0-expr template, `new URL('<lit>', import.meta.url)` / `.href` / `.toString()` / `String(...)`) | Modelled; unresolved targets (missing file, `blob:`, `data:`, external URL) fail closed. |
 * | Non-literal `import(expr)` (e.g. `const p = ...; import(p)`) | Fails closed unconditionally in guest-running realms (0 in shipped artifacts). |
 * | `(0, eval)('u => import(u)')` in `packages/kernel/src/worker-entry.ts` | At most once per realm with mapped kernel provenance. Modelled as Phase 2 (`runEntry import()`) of every kernel-worker realm. |
 * | Any other `eval(...)` / `new Function(...)` static text containing `import(` | Fails closed unconditionally in guest-running realms (0 in shipped artifacts). |
 * | `importScripts(...)` | Fails closed unconditionally in guest-running realms (0 in shipped artifacts). |
 * | Nested `new Worker(...)` | Starts a fresh realm (separate JS heap & module map); first-party worker entries are inspected as their own realms. |
 * | Same-chunk compilation duplication (2 copies/versions in one file) | Counted per compilation instance (`Map<canonicalSource, Set<rawSource>>` + single-occurrence marker multiplicity). |
 * | Same file under two specifiers (symlink, `?v=2`, `#x`, path alias) | Distinct lexical URL keys evaluate twice; `realpathSync` canonicalizes provenance to the same module (count 2 → red). |
 */
import { createHash } from 'node:crypto';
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
    markers: ['StringFromCodePoint', 'TypedArrayOf'],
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
    markers: ['stream.push() after EOF'],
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
    markers: ['rifty.runtime-js.process-undispatched-rethrow.v1'],
  },
  {
    id: 'runtime-js/timers',
    source: 'packages/runtime-js/src/builtins/timers.ts',
    kind: 'class+singleton',
    why: 'Timeout/Immediate classes, handlesById/immediates/ioCompletions maps',
    markers: ['_onImmediate', 'unenroll'],
    presenceOnly: true,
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
    markers: ['ProcessManager.routeRemoteListening'],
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

/** Split a module specifier into its path part and optional `?query#hash` suffix. */
export function splitSpecifier(spec) {
  const q = spec.indexOf('?');
  const h = spec.indexOf('#');
  const cut = q >= 0 && h >= 0 ? Math.min(q, h) : q >= 0 ? q : h;
  return cut < 0
    ? { path: spec, suffix: '' }
    : { path: spec.slice(0, cut), suffix: spec.slice(cut) };
}

/** Resolve a raw sourcemap/bundle-input source to a distinct raw path key (preserving separate physical copies). */
function resolveRawSourceKey(root, baseDir, raw) {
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
  return cleaned.replaceAll('\\', '/');
}

/** Canonicalize a raw source key to its logical runtime module path. */
function canonicalizeSourceKey(rawKey) {
  if (!rawKey) return '';
  const pkgSrc = /(?:^|\/)packages\/(io|vfs|kernel|runtime-js|net)\/src\/(.+)$/u.exec(rawKey);
  if (pkgSrc) return `packages/${pkgSrc[1]}/src/${pkgSrc[2]}`;
  const nmCore =
    /(?:^|\/)node_modules\/(?:.*\/)?@riftydev\/(io|vfs|kernel|runtime-js|net)\/(src|dist)\/(.+)$/u.exec(
      rawKey,
    );
  if (nmCore) {
    return nmCore[2] === 'src'
      ? `packages/${nmCore[1]}/src/${nmCore[3]}`
      : `@riftydev/${nmCore[1]}/${nmCore[3]}`;
  }
  return rawKey;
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
function extractDynamicImportSpecifier(expr) {
  let node = expr;
  const direct = staticStringExpr(node);
  if (direct !== null) return direct;
  // A URL constructor resolves even a bare name relative to its base. Never
  // reinterpret it as a package import through the SDK resolver.
  if (node.type === 'CallExpression') {
    if (
      node.callee.type === 'Identifier' &&
      node.callee.name === 'String' &&
      node.arguments.length === 1
    ) {
      return extractDynamicImportSpecifier(node.arguments[0]);
    }
    if (node.arguments.length !== 0 || !isMember(node.callee, 'toString')) return null;
    node = node.callee.object;
  }
  if (isMember(node, 'href')) node = node.object;
  if (
    node.type !== 'NewExpression' ||
    node.callee.type !== 'Identifier' ||
    node.callee.name !== 'URL' ||
    node.arguments.length !== 2
  )
    return null;
  const [arg, base] = node.arguments;
  if (
    !isMember(base, 'url') ||
    base.object.type !== 'MetaProperty' ||
    base.object.meta.name !== 'import' ||
    base.object.property.name !== 'meta'
  )
    return null;
  const spec = staticStringExpr(arg);
  return spec && /^(?:\.\.?\/|\/(?!\/))/u.test(spec) ? spec : null;
}

function isMember(node, name) {
  return (
    node.type === 'MemberExpression' &&
    !node.computed &&
    !node.optional &&
    node.property.name === name
  );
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

/** Exact modeled kernel indirect-import runner (`packages/kernel/src/worker-entry.ts`). */
const KERNEL_INDIRECT_IMPORT_RE = /^\s*u\s*=>\s*import\(\s*u\s*\)\s*$/u;
const IMPORT_CALL_IN_TEXT_RE = /\bimport\s*\(/u;

/** Parse one JS file and extract static/dynamic import edges, unaccounted dynamic imports, importScripts, and eval/Function imports. */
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
  const unaccountedDynamicImports = [];
  const importScriptsCalls = [];
  const evalImportCalls = [];
  let kernelImporters = 0;
  const forwardingOnly = ast.body.every(
    (node) =>
      node.type === 'ImportDeclaration' ||
      node.type === 'ExportAllDeclaration' ||
      (node.type === 'ExportNamedDeclaration' && !node.declaration),
  );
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
      else
        unaccountedDynamicImports.push(code.slice(node.start, Math.min(node.end, node.start + 80)));
    } else if (node.type === 'CallExpression' || node.type === 'NewExpression') {
      const { callee } = node;
      const fn = callee.type === 'SequenceExpression' ? callee.expressions.at(-1) : callee;
      const name =
        fn.type === 'Identifier'
          ? fn.name
          : fn.type === 'MemberExpression'
            ? fn.computed
              ? staticStringExpr(fn.property)
              : fn.property.name
            : null;
      const snippet = () => code.slice(node.start, Math.min(node.end, node.start + 80));
      if (name === 'importScripts') importScriptsCalls.push(snippet());
      if (name !== 'eval' && name !== 'Function') return;
      const text = staticStringExpr(name === 'eval' ? node.arguments[0] : node.arguments.at(-1));
      if (text === null || !IMPORT_CALL_IN_TEXT_RE.test(text)) return;
      if (
        name === 'eval' &&
        node.type === 'CallExpression' &&
        !node.optional &&
        callee.type === 'SequenceExpression' &&
        callee.expressions.length === 2 &&
        callee.expressions[0].value === 0 &&
        fn.type === 'Identifier' &&
        node.arguments.length === 1 &&
        KERNEL_INDIRECT_IMPORT_RE.test(text)
      ) {
        kernelImporters++;
      } else {
        evalImportCalls.push(snippet());
      }
    } else if (node.type === 'Literal' && typeof node.value === 'string') {
      strings.push(node.value);
    }
  });
  return {
    isModule,
    forwardingOnly,
    kernelImporters,
    staticImports,
    dynamicImports,
    unaccountedDynamicImports,
    importScriptsCalls,
    evalImportCalls,
    strings,
  };
}

/** Add a (canonical, raw) provenance entry into a `Map<string, Set<string>>`. */
function recordSource(map, canonical, rawKey) {
  if (!canonical) return;
  let set = map.get(canonical);
  if (!set) {
    set = new Set();
    map.set(canonical, set);
  }
  set.add(rawKey || canonical);
}

/** Read compiled original sources for a JS chunk as `Map<canonicalSource, Set<rawSourceKey>>`. */
function chunkSources(root, absFile, bundleInputsMap, seen = new Set()) {
  if (seen.has(absFile)) return new Map();
  seen.add(absFile);
  /** @type {Map<string, Set<string>>} */
  const out = new Map();
  const relFromRoot = relative(root, absFile).replaceAll('\\', '/');

  // 1. Direct sourcemap next to the chunk (Vite & tsup outputs).
  const mapPath = `${absFile}.map`;
  if (existsSync(mapPath)) {
    const map = JSON.parse(readFileSync(mapPath, 'utf8'));
    const sources = Array.isArray(map.sources) ? map.sources : [];
    const used = referencedSourceIndices(map.mappings);
    const mapDir = dirname(mapPath);
    for (const idx of used) {
      const rawKey = resolveRawSourceKey(root, mapDir, sources[idx]);
      recordSource(out, canonicalizeSourceKey(rawKey), rawKey);
    }
    return out;
  }

  // 2. Recorded esbuild metafile inputs (`.bundle-inputs.json`).
  const directInputs = bundleInputsMap?.get(relFromRoot);
  if (directInputs) {
    for (const input of directInputs) {
      const rawKey = resolveRawSourceKey(root, root, input);
      recordSource(out, canonicalizeSourceKey(rawKey), rawKey);
      // If an input is a built package dist JS with its own sourcemap, expand to src/*.ts.
      const rawPosix = input.replaceAll('\\', '/');
      if (
        /^packages\/[^/]+\/dist\/.*\.js$/u.test(rawPosix) ||
        /(?:^|\/)node_modules\/(?:.*\/)?@riftydev\/[^/]+\/dist\/.*\.js$/u.test(rawPosix)
      ) {
        const depAbs = resolve(root, rawPosix);
        for (const [canon, raws] of chunkSources(root, depAbs, bundleInputsMap, seen)) {
          for (const r of raws) recordSource(out, canon, r);
        }
      }
    }
    return out;
  }

  return out;
}

function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  let n = 0;
  let pos = haystack.indexOf(needle, 0);
  while (pos !== -1) {
    n += 1;
    pos = haystack.indexOf(needle, pos + needle.length);
  }
  return n;
}

/**
 * Count compiled instances of each `SHARED_RUNTIME_MODULES` entry inside one chunk via BOTH
 * provenance instance multiplicity AND unique unmangleable code markers.
 * Returns `Map<moduleId, instanceCount>`.
 */
export function detectChunkModules(code, sources) {
  /** @type {Map<string, number>} */
  const matched = new Map();
  for (const mod of SHARED_RUNTIME_MODULES) {
    const provCount =
      sources instanceof Map
        ? (sources.get(mod.source)?.size ?? 0)
        : sources.has(mod.source)
          ? 1
          : 0;
    let markerCount = 0;
    if (mod.markers.length > 0 && mod.markers.every((m) => code.includes(m))) {
      markerCount = mod.presenceOnly
        ? 1
        : Math.min(...mod.markers.map((m) => countOccurrences(code, m)));
    }
    const count = Math.max(provCount, markerCount);
    if (count > 0) matched.set(mod.id, count);
  }
  return matched;
}

/** Resolve both edge kinds once, retaining query, fragment and symlink URL identity.
 * Static postorder within each phase, then the growing queue of reachable lazy imports. */
export function evaluateRealmGraph(
  root,
  phases,
  resolveEdge,
  fileInfo,
  issues = [],
  externals = new Set(),
) {
  const evaluated = new Set();
  const order = [];
  const lazy = [];
  let kernelImporters = 0;

  function visit(absPath, suffix, phase, via) {
    const norm = resolve(absPath);
    const urlKey = `${norm}${suffix}`;
    if (evaluated.has(urlKey)) return;
    evaluated.add(urlKey);
    const info = fileInfo(norm);
    const name = basename(norm);
    if (!info) {
      issues.push(`missing chunk ${name}`);
      return;
    }
    if (!info.hasProvenance) issues.push(`missing provenance in ${name}`);
    for (const snippet of info.unaccountedDynamicImports)
      issues.push(`unaccounted dynamic import in ${name}: ${snippet}`);
    for (const snippet of info.importScriptsCalls)
      issues.push(`forbidden importScripts in ${name}: ${snippet}`);
    for (const snippet of info.evalImportCalls)
      issues.push(`forbidden dynamic eval/Function import in ${name}: ${snippet}`);
    if (info.kernelImporters) {
      if (!info.sources.has('packages/kernel/src/worker-entry.ts')) {
        issues.push(
          `forbidden dynamic eval/Function import in ${name}: missing kernel worker-entry provenance`,
        );
      }
      kernelImporters += info.kernelImporters;
      if (kernelImporters > 1) issues.push(`multiple kernel importers in realm at ${name}`);
    }

    for (const [kind, imports] of [
      ['static', info.staticImports],
      ['dynamic', info.dynamicImports],
    ]) {
      for (const spec of imports) {
        if (externals.has(spec)) continue;
        const { path, suffix: childSuffix } = splitSpecifier(spec);
        const target = resolveEdge(norm, path);
        if (!target) {
          issues.push(`unresolved ${kind} import in ${name}: ${spec}`);
        } else if (kind === 'static') {
          visit(target, childSuffix, phase, `static from ${name}`);
        } else {
          lazy.push({ target, suffix: childSuffix, via: `import() from ${name}` });
        }
      }
    }
    order.push({ chunk: relative(root, norm).replaceAll('\\', '/'), urlKey, phase, via });
  }

  for (const phase of phases) {
    for (const entry of phase.entries) {
      const { path, suffix } = splitSpecifier(entry);
      visit(path, suffix, phase.label, 'entry');
    }
  }
  for (const { target, suffix, via } of lazy) visit(target, suffix, 'lazy import()', via);
  return order;
}

// esbuild's two helper-only chunks have no input module. Pin exact bytes so an
// empty map/metafile cannot vouch for any other executable code.
const LINKER_HELPERS = new Set([
  '030aafe64354fc23d5c5b8e30393ff041a1c821ded7b5c0922f4be6af301bb44', // playground (minified)
  '913456627f0eaa4a3375c383bcebec8c6d8a45473b99575df5cdbb6ed87a9505', // Workbench
]);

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
    /** @type {Map<string, number>} */
    const sweptSources = new Map();
    for (const [canon, raws] of sources) {
      if (SWEEP_PREFIXES.some((p) => canon.startsWith(p))) {
        sweptSources.set(canon, raws.size);
      }
    }
    const hasProvenance =
      sources.size > 0 ||
      ((existsSync(`${norm}.map`) ||
        bundleInputsMap?.has(relative(root, norm).replaceAll('\\', '/'))) &&
        (edges.forwardingOnly ||
          LINKER_HELPERS.has(createHash('sha256').update(code).digest('hex'))));
    const info = { ...edges, sources, modules, sweptSources, hasProvenance };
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
