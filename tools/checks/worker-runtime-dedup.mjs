#!/usr/bin/env node
/**
 * Deterministic check & inventory of shared runtime module copies per realm across every
 * production artifact that ships guest-running realms:
 *   1. Playground production build (`apps/playground/dist`)
 *   2. Published Workbench worker asset closure (`packages/workbench/dist/assets`)
 *   3. Published SDK / package ESM library graph (`packages/*\/dist`)
 *   4. Isolate guest bundle (`packages/isolate-guest/dist/guest.js`)
 *
 * Uses acorn AST import-graph walking + bundler provenance (sourcemaps / `.bundle-inputs.json`,
 * plus code markers) so every realm's exact evaluated chunks (static imports, runtime
 * `import()`, and lazy `import()`) and per-module copy counts are measured mechanically.
 *
 * Usage:
 *   node tools/checks/worker-runtime-dedup.mjs            # check mode (exit 1 on any duplicate)
 *   node tools/checks/worker-runtime-dedup.mjs --table    # print full markdown table + check
 *   node tools/checks/worker-runtime-dedup.mjs --table --report-only  # print table, exit 0
 *   node tools/checks/worker-runtime-dedup.mjs --json     # JSON output
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXCLUDED_ARTIFACTS,
  SHARED_RUNTIME_MODULES,
  createFileCache,
  detectChunkModules,
  evaluateRealmGraph,
  loadBundleInputsMap,
  parseJsEdges,
  referencedSourceIndices,
  splitSpecifier,
} from './worker-runtime-dedup-graph.mjs';

export {
  EXCLUDED_ARTIFACTS,
  SHARED_RUNTIME_MODULES,
  detectChunkModules,
  evaluateRealmGraph,
  parseJsEdges,
  referencedSourceIndices,
};

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export const EXPECTED_GUEST_REALMS = 18;
export const EXPECTED_ARTIFACTS = 4;

/** Compute per-module instance counts + uncategorized sweep duplicates + unaccounted loader vectors for one realm. */
function summarizeRealm(
  root,
  artifact,
  { name: realmName, guestRunning, phases },
  fileInfo,
  resolveEdge,
  externals,
) {
  const unaccountedImports = [];
  const order = evaluateRealmGraph(
    root,
    phases,
    resolveEdge,
    fileInfo,
    unaccountedImports,
    externals,
  );
  /** @type {Record<string, string[]>} */
  const moduleChunks = Object.fromEntries(SHARED_RUNTIME_MODULES.map((m) => [m.id, []]));
  /** @type {Map<string, string[]>} */
  const sweptMap = new Map();

  for (const step of order) {
    const abs = resolve(root, step.chunk);
    const info = fileInfo(abs);
    if (!info) continue;
    for (const [id, count] of info.modules) {
      for (let k = 0; k < count; k++) moduleChunks[id].push(step.chunk);
    }
    for (const [src, count] of info.sweptSources) {
      let list = sweptMap.get(src);
      if (!list) {
        list = [];
        sweptMap.set(src, list);
      }
      for (let k = 0; k < count; k++) list.push(step.chunk);
    }
  }

  const counts = Object.fromEntries(
    Object.entries(moduleChunks).map(([id, chunks]) => [id, chunks.length]),
  );
  const trackedDuplicates = Object.entries(moduleChunks)
    .filter(([, chunks]) => chunks.length > 1)
    .map(([id, chunks]) => ({ id, count: chunks.length, chunks }));

  const trackedSourceSet = new Set(SHARED_RUNTIME_MODULES.map((m) => m.source));
  const sweptDuplicates = [...sweptMap.entries()]
    .filter(([src, chunks]) => chunks.length > 1 && !trackedSourceSet.has(src))
    .map(([source, chunks]) => ({ source, count: chunks.length, chunks }))
    .sort((a, b) => a.source.localeCompare(b.source));

  return {
    artifact,
    realm: realmName,
    guestRunning,
    chunks: order,
    counts,
    moduleChunks,
    trackedDuplicates,
    sweptDuplicates,
    unaccountedImports,
  };
}

function resolveRelativeFile(fromAbs, spec) {
  if (!spec.startsWith('./') && !spec.startsWith('../')) return null;
  const candidate = resolve(dirname(fromAbs), spec);
  return existsSync(candidate) ? candidate : null;
}

// All three distributions load these entries into the already-running kernel.
const CHILDREN = [
  ['owner-worker', 'owner', 'workbench-owner-bootstrap'],
  ['node-worker', 'node', 'node-entry-bootstrap'],
  ['dev-server-worker', 'dev-server', 'dev-server-child-bootstrap'],
  ['typescript-worker', 'ts-lsp', 'ts-lsp-worker-entry'],
];

function kernelRealms(kernel, resolveChild) {
  return CHILDREN.map(([entry, label, legacy]) => ({
    name: label === 'owner' ? entry : `kernel-worker (${label})`,
    guestRunning: true,
    phases: [
      { label: 'worker start (kernel)', entries: [kernel] },
      { label: `runEntry import() (${label})`, entries: [resolveChild(entry, legacy)] },
    ],
  }));
}

/** Inspect `apps/playground/dist` (Vite production build). */
export function inspectPlayground(root = ROOT) {
  const distDir = resolve(root, 'apps/playground/dist');
  if (!existsSync(distDir)) {
    throw new Error(
      `Missing playground build output: ${relative(root, distDir)} (run pnpm build:playground)`,
    );
  }
  const fileInfo = createFileCache(root, null);
  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
  const scriptMatch = /<script[^>]+type="module"[^>]+src="([^"]+)"/u.exec(indexHtml);
  if (!scriptMatch) throw new Error('apps/playground/dist/index.html missing module script entry');
  const pageEntry = resolve(distDir, scriptMatch[1].replace(/^\//u, ''));

  const resolveInDist = (fromAbs, spec) => {
    if (spec.startsWith('//') || spec.includes('\\')) return null;
    if (spec.startsWith('/')) {
      const p = resolve(distDir, spec.slice(1));
      return existsSync(p) ? p : null;
    }
    return resolveRelativeFile(fromAbs, spec);
  };

  // Discover all worker entry URLs referenced by the page + execsync harness chunks.
  const pageOrder = evaluateRealmGraph(
    root,
    [{ label: 'page entry', entries: [pageEntry] }],
    resolveInDist,
    fileInfo,
  );
  const allStrings = new Set();
  for (const step of pageOrder) {
    const info = fileInfo(resolve(root, step.chunk));
    if (info) for (const s of info.strings) allStrings.add(s);
  }
  const assetsDir = join(distDir, 'assets');
  // Only URLs reachable from the page count. An unused output of the shared
  // build may coexist with a separately bundled worker of the same role.
  const findWorker = (...stems) => {
    const refs = [...allStrings].filter((s) => {
      const { path } = splitSpecifier(s);
      return path.endsWith('.js') && stems.some((stem) => path.includes(`/assets/${stem}-`));
    });
    const { path, suffix } = splitSpecifier(refs[0] ?? '');
    const entry = join(assetsDir, basename(path));
    if (
      refs.length !== 1 ||
      !/^\/(?!\/)(?:[^/?#]+\/)*assets\/[^/]+\.js$/u.test(path) ||
      !existsSync(entry)
    ) {
      throw new Error(
        `Playground dist: expected one referenced ${stems.join(' or ')} URL, found ${JSON.stringify(refs)}`,
      );
    }
    return entry + suffix;
  };
  const kernel = findWorker('kernel-worker', 'quickjs-kernel-worker-host');
  const execSyncGuest = findWorker('execsync-harness-guest');
  const sw = join(distDir, 'sw.js');

  const specs = [
    { name: 'page', guestRunning: false, phases: [{ label: 'static', entries: [pageEntry] }] },
    { name: 'service-worker', guestRunning: false, phases: [{ label: 'classic', entries: [sw] }] },
    ...kernelRealms(kernel, findWorker),
    {
      name: 'kernel-worker (execsync-harness)',
      guestRunning: true,
      phases: [
        { label: 'worker start (kernel)', entries: [kernel] },
        { label: 'runEntry import() (execsync-guest)', entries: [execSyncGuest] },
      ],
    },
    {
      name: 'kernel-worker (source/WASI)',
      guestRunning: true,
      phases: [{ label: 'worker start (kernel)', entries: [kernel] }],
    },
  ];

  return specs.map((spec) =>
    summarizeRealm(root, 'playground (apps/playground/dist)', spec, fileInfo, resolveInDist),
  );
}

/** Inspect `packages/workbench/dist/assets` (esbuild multi-entry published Workbench assets). */
export function inspectWorkbenchAssets(root = ROOT) {
  const assetsDir = resolve(root, 'packages/workbench/dist/assets');
  if (!existsSync(assetsDir)) {
    throw new Error(`Missing Workbench assets: ${relative(root, assetsDir)} (run pnpm build:libs)`);
  }
  const bundleInputs = loadBundleInputsMap(root, 'packages/workbench');
  const fileInfo = createFileCache(root, bundleInputs);
  const at = (name) => {
    const p = join(assetsDir, name);
    if (!existsSync(p)) throw new Error(`Missing Workbench asset: ${relative(root, p)}`);
    return p;
  };

  const kernel = at('kernel-worker.js');
  const toolchain = at('no-coi-toolchain-worker.js');
  const sw = at('sw.js');

  const specs = [
    { name: 'service-worker', guestRunning: false, phases: [{ label: 'classic', entries: [sw] }] },
    ...kernelRealms(kernel, (entry) => at(`${entry}.js`)),
    {
      name: 'no-coi-toolchain-worker (owner+child)',
      guestRunning: true,
      phases: [{ label: 'worker start (toolchain)', entries: [toolchain] }],
    },
  ];

  return specs.map((spec) =>
    summarizeRealm(
      root,
      'workbench-assets (packages/workbench/dist/assets)',
      spec,
      fileInfo,
      resolveRelativeFile,
    ),
  );
}

/** Build a resolver for published `@riftydev/*` ESM dist exports (from `publishConfig.exports`). */
function createWorkspaceDistResolver(root) {
  /** @type {Map<string, { dir: string, exports: Record<string, string> }>} */
  const packages = new Map();
  for (const parent of ['packages', 'tools']) {
    const absParent = resolve(root, parent);
    if (!existsSync(absParent)) continue;
    for (const entry of readdirSync(absParent, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = join(absParent, entry.name);
      const pkgPath = join(dir, 'package.json');
      if (!existsSync(pkgPath)) continue;
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      const pubExports = pkg.publishConfig?.exports;
      if (typeof pkg.name !== 'string' || !pubExports) continue;
      const map = {};
      for (const [subpath, target] of Object.entries(pubExports)) {
        if (
          pkg.name === '@riftydev/workbench' &&
          subpath.endsWith('-worker') &&
          subpath !== './kernel-worker' &&
          subpath !== './no-coi-toolchain-worker' &&
          !CHILDREN.some(([entry]) => subpath === `./${entry}`)
        ) {
          throw new Error(`Unaccounted Workbench worker export: ${subpath}`);
        }
        const imp = typeof target === 'string' ? target : target?.import;
        if (typeof imp === 'string') map[subpath] = resolve(dir, imp);
      }
      packages.set(pkg.name, { dir, exports: map });
    }
  }
  return (fromAbs, spec) => {
    if (spec.startsWith('./') || spec.startsWith('../')) return resolveRelativeFile(fromAbs, spec);
    if (!spec.startsWith('@riftydev/')) return null;
    const parts = spec.split('/');
    const pkgName = `${parts[0]}/${parts[1]}`;
    const subpath = parts.length > 2 ? `./${parts.slice(2).join('/')}` : '.';
    const entry = packages.get(pkgName)?.exports[subpath];
    return entry && existsSync(entry) ? entry : null;
  };
}

// Only these exact package exports are supplied by the SDK consumer's bundler.
// Workspace exports always resolve to the published graph.
const SDK_EXTERNALS = new Set([
  'acorn',
  'quickjs-emscripten-core',
  '@jitl/quickjs-wasmfile-release-sync',
  'cjs-module-lexer',
  'isomorphic-git',
  'semver/functions/satisfies.js',
  'semver/functions/valid.js',
  'semver/ranges/subset.js',
  'semver/ranges/valid.js',
  'semver/ranges/intersects.js',
  'sql.js',
  'typescript',
]);

/** Inspect published SDK / package ESM `dist/` graph (`build:libs`). */
export function inspectSdkDist(root = ROOT) {
  const resolvePkg = createWorkspaceDistResolver(root);
  const fileInfo = createFileCache(root, null);
  const resolveEntry = (spec) => {
    const target = resolvePkg(root, spec);
    if (!target) throw new Error(`Missing built package export for ${spec} (run pnpm build:libs)`);
    return target;
  };

  const specs = [
    {
      name: 'sdk page (@riftydev/sdk)',
      guestRunning: false,
      phases: [{ label: 'static', entries: [resolveEntry('@riftydev/sdk')] }],
    },
    {
      name: 'sdk generic worker (@riftydev/runtime-js/worker)',
      guestRunning: true,
      phases: [{ label: 'worker start', entries: [resolveEntry('@riftydev/runtime-js/worker')] }],
    },
    {
      name: 'sdk no-coi toolchain worker (@riftydev/workbench/no-coi-toolchain-worker)',
      guestRunning: true,
      phases: [
        {
          label: 'worker start',
          entries: [resolveEntry('@riftydev/workbench/no-coi-toolchain-worker')],
        },
      ],
    },
    ...kernelRealms(resolveEntry('@riftydev/workbench/kernel-worker'), (entry) =>
      resolveEntry(`@riftydev/workbench/${entry}`),
    ),
  ];

  return specs.map((spec) =>
    summarizeRealm(root, 'sdk-esm (packages/*/dist)', spec, fileInfo, resolvePkg, SDK_EXTERNALS),
  );
}

/** Inspect V8 isolate guest bundle (`packages/isolate-guest/dist/guest.js`). */
export function inspectIsolateGuest(root = ROOT) {
  const guest = resolve(root, 'packages/isolate-guest/dist/guest.js');
  if (!existsSync(guest)) {
    throw new Error(`Missing isolate guest bundle: ${relative(root, guest)} (run pnpm build:libs)`);
  }
  const bundleInputs = loadBundleInputsMap(root, 'packages/isolate-guest');
  const fileInfo = createFileCache(root, bundleInputs);
  return [
    summarizeRealm(
      root,
      'isolate-guest (packages/isolate-guest/dist/guest.js)',
      {
        name: 'v8-isolate-guest',
        guestRunning: true,
        phases: [{ label: 'isolate classic IIFE', entries: [guest] }],
      },
      fileInfo,
      resolveRelativeFile,
    ),
  ];
}

/** Run inspection over all shipped production artifacts. */
export function inspectAllArtifacts(root = ROOT) {
  return [
    ...inspectPlayground(root),
    ...inspectWorkbenchAssets(root),
    ...inspectSdkDist(root),
    ...inspectIsolateGuest(root),
  ];
}

/** Assert every guest-running realm has at most 1 instance of every shared runtime module and no unaccounted dynamic loaders. */
export function assertOneRuntimePerRealm(results) {
  const violations = [];
  for (const row of results) {
    if (!row.guestRunning) continue;
    for (const dup of row.trackedDuplicates) {
      violations.push(
        `${row.artifact} :: ${row.realm} -> ${dup.id} has ${dup.count} copies (${dup.chunks.map((c) => basename(c)).join(', ')})`,
      );
    }
    for (const dup of row.sweptDuplicates) {
      violations.push(
        `${row.artifact} :: ${row.realm} -> [sweep] ${dup.source} has ${dup.count} copies (${dup.chunks.map((c) => basename(c)).join(', ')})`,
      );
    }
    for (const msg of row.unaccountedImports ?? []) {
      violations.push(`${row.artifact} :: ${row.realm} -> ${msg}`);
    }
  }
  return violations;
}

/** Render a concise Markdown table of artifacts, chunk orders, and copy counts per realm. */
export function formatMarkdownReport(results) {
  const lines = [];
  const byArtifact = new Map();
  for (const r of results) {
    if (!byArtifact.has(r.artifact)) byArtifact.set(r.artifact, []);
    byArtifact.get(r.artifact).push(r);
  }

  lines.push('### Artifacts inspected & excluded');
  lines.push('');
  lines.push('**Inspected:**');
  for (const art of byArtifact.keys()) lines.push(`- \`${art}\``);
  lines.push('');
  lines.push('**Excluded:**');
  for (const ex of EXCLUDED_ARTIFACTS) lines.push(`- \`${ex.path}\` — ${ex.reason}`);
  lines.push('');

  for (const [artifact, rows] of byArtifact) {
    lines.push(`### ${artifact}`);
    lines.push('');
    lines.push('#### Chunks evaluated per realm (in evaluation order)');
    lines.push('');
    lines.push('| Realm | Guest? | Chunks (phase: files) |');
    lines.push('| --- | --- | --- |');
    for (const r of rows) {
      const byPhase = new Map();
      for (const step of r.chunks) {
        if (!byPhase.has(step.phase)) byPhase.set(step.phase, []);
        byPhase.get(step.phase).push(basename(step.chunk));
      }
      const summary = [...byPhase.entries()]
        .map(([p, files]) => `**${p}**: ${files.map((f) => `\`${f}\``).join(' → ')}`)
        .join('; ');
      lines.push(`| ${r.realm} | ${r.guestRunning ? 'yes' : 'no'} | ${summary} |`);
    }
    lines.push('');

    // Only show modules that appear in >= 1 realm of this artifact.
    const activeMods = SHARED_RUNTIME_MODULES.filter((m) => rows.some((r) => r.counts[m.id] > 0));
    lines.push('#### Shared runtime module copy counts per realm');
    lines.push('');
    lines.push(`| Module | ${rows.map((r) => r.realm).join(' | ')} |`);
    lines.push(`| --- | ${rows.map(() => '---:').join(' | ')} |`);
    for (const mod of activeMods) {
      const cells = rows.map((r) => {
        const n = r.counts[mod.id];
        return n > 1 ? `**${n}**` : String(n);
      });
      lines.push(`| \`${mod.id}\` | ${cells.join(' | ')} |`);
    }
    lines.push('');

    const sweptSummary = rows
      .filter((r) => r.guestRunning && r.sweptDuplicates.length > 0)
      .map(
        (r) =>
          `- **${r.realm}**: ${r.sweptDuplicates.length} additional core-package source file(s) duplicated across chunks (e.g. ${r.sweptDuplicates
            .slice(0, 6)
            .map((d) => `\`${d.source}\` (${d.count})`)
            .join(', ')}${r.sweptDuplicates.length > 6 ? ', …' : ''})`,
      );
    if (sweptSummary.length > 0) {
      lines.push('**Uncategorized core-package duplicates (sweep):**');
      lines.push(...sweptSummary);
      lines.push('');
    }
  }

  return lines.join('\n');
}

function main() {
  const args = new Set(process.argv.slice(2));
  const results = inspectAllArtifacts(ROOT);
  const violations = assertOneRuntimePerRealm(results);
  const guestRealms = results.filter((r) => r.guestRunning).length;
  const artifacts = new Set(results.map((r) => r.artifact)).size;
  if (guestRealms !== EXPECTED_GUEST_REALMS || artifacts !== EXPECTED_ARTIFACTS) {
    violations.push(
      `inventory drift: expected ${EXPECTED_GUEST_REALMS} guest-running realms across ${EXPECTED_ARTIFACTS} artifacts, observed ${guestRealms} across ${artifacts}`,
    );
  }
  if (args.has('--json')) {
    console.log(JSON.stringify({ results, violations }, null, 2));
  } else if (args.has('--table')) {
    console.log(formatMarkdownReport(results));
    if (violations.length > 0) {
      console.error(`\nworker-runtime-dedup: ${violations.length} violation(s)`);
    } else {
      console.log(
        `worker-runtime-dedup: OK (0 duplicates across ${guestRealms} guest-running realms / ${artifacts} artifacts)`,
      );
    }
  } else if (violations.length > 0) {
    console.error(`worker-runtime-dedup: ${violations.length} worker graph violation(s):`);
    for (const v of violations) console.error(`  ✗ ${v}`);
  } else {
    console.log(
      `worker-runtime-dedup: OK (${guestRealms} guest-running realms across ${artifacts} production artifacts; max 1 copy of every shared runtime module)`,
    );
  }
  if (violations.length > 0 && !args.has('--report-only')) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main();
}
