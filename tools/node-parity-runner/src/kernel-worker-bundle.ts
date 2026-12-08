/**
 * The kernel Worker's entry as one ESM file, built from source once per runner process (#665).
 *
 * A kernel Worker can be ended at any moment, mid-load included: by its own `terminate()` (a guest
 * that ends a Worker before 'online') or by the end of the case Worker that owns it (a guest that
 * exits beside unref'd Workers). Node 24.14.0–24.18.x aborts the whole process when a thread is
 * ended while its ESM loader parses CommonJS (`cjs_lexer::Parse`, `ToLocalChecked Empty
 * MaybeLocal`; nodejs/node#63323, fixed in 24.19.0). Under `--import tsx` that parse happens at
 * every boot (tsx's preload imports esbuild's CommonJS). The bundle runs without tsx, every
 * dependency inlined: no CommonJS is imported from ESM in the thread, and its first statement
 * refuses one should a change bring one back. Claimed Node ≥ 24.19.0 removes the reason
 * (`docs/backlog/toolchain-build/parity-native-cjs-lexer-crash.md`).
 *
 * Same transform as tsx 4.22 gives each file (target, keepNames, minifyWhitespace, inline source
 * maps + `process.setSourceMapsEnabled`); tsconfig: tsx reads the cwd's, the bundle each file's
 * nearest (same transform options today: all extend `tsconfig.base.json`). Bundling adds what
 * `LOCATION_BOUND` restores and `checkBundleInputs` refuses, and runs node_modules JS through
 * that transform too (tsx leaves it as is: `Function#toString` of such code differs).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import hostProcess from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { type BuildOptions, type Metafile, type Plugin, build } from 'esbuild';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const ENTRY = fileURLToPath(new URL('./worker-env-kernel-worker.ts', import.meta.url));

/** The message a kernel thread throws instead of importing CommonJS from ESM. */
export const CJS_FROM_ESM_REFUSED = 'kernel worker: CommonJS imported from ESM';

/**
 * First statement of the bundle (before any inlined module body runs). `require` serves the
 * builtins inlined CommonJS asks for (`__require('node:fs')`); the hook refuses the parse #665 is.
 */
const BUNDLE_BANNER = [
  "import { createRequire as __riftyCreateRequire, registerHooks as __riftyRegisterHooks } from 'node:module';",
  'const require = __riftyCreateRequire(import.meta.url);',
  'process.setSourceMapsEnabled(true);',
  '__riftyRegisterHooks({ load(url, context, nextLoad) {',
  '  const loaded = nextLoad(url, context);',
  "  if (String(loaded.format).startsWith('commonjs') && context.conditions.includes('import'))",
  `    throw new Error(${JSON.stringify(CJS_FROM_ESM_REFUSED)} + ' (' + url + '): a kernel thread can be ended mid-load, and Node 24.14-24.18 then aborts in cjs_lexer::Parse (#665)');`,
  '  return loaded;',
  '} });',
].join('\n');

/**
 * Inlined files that read where they are. Inlined, `import.meta.url` would name the bundle and a
 * CommonJS file would lose `__dirname`/`__filename`: each is given back its own location, as
 * unbundled. Keyed by repo-relative path, or `pkg:<package>/<path>` for a dependency.
 */
const LOCATION_BOUND: Readonly<Record<string, string>> = {
  // emscripten glue: `new URL('emscripten-module.wasm', import.meta.url)` — the wasm beside it.
  'pkg:@jitl/quickjs-wasmfile-release-sync/dist/emscripten-module.mjs': 'import.meta.url',
  // `createRequire(import.meta.url).resolve('sql.js/dist/…')` from packages/net (Node branch).
  'packages/net/src/sqlite/engine.ts': 'import.meta.url',
  // CommonJS glue: `typeof __filename`, `__dirname + '/'` locate sql-wasm.wasm.
  'pkg:sql.js/dist/sql-wasm.js': '__dirname/__filename',
};

/** Inlined files whose location tokens are not location reads (same text bundled or not). */
const LOCATION_INERT: Readonly<Record<string, string>> = {
  'packages/runtime-js/src/internal/node-startup-options.ts': 'import.meta.resolve: in a comment',
  'packages/runtime-js/src/ipc/install-process.ts': 'import.meta.resolve: in a comment',
  'packages/runtime-js/src/module-loader/import-meta-resolve-parent.ts':
    'import.meta.resolve: in a comment and a string',
};

/** Non-builtin externals the bundle may load at runtime, each with why it is no CJS-from-ESM. */
const ALLOWED_EXTERNALS: Readonly<Record<string, string>> = {};

const LOCATION_TOKEN =
  /\bimport\.meta\.(?:url|resolve|dirname|filename)\b|\b__dirname\b|\b__filename\b/;
const IMPORT_META_TOKEN = /\bimport\.meta\.(?:url|resolve|dirname|filename)\b/;

function inputKey(path: string): string {
  const pkg = /(?:^|\/)node_modules\/\.pnpm\/[^/]+\/node_modules\/((?:@[^/]+\/)?[^/]+\/.*)$/.exec(
    path,
  );
  return pkg ? `pkg:${pkg[1]}` : path;
}

/**
 * Refuses a bundle whose inputs could load or locate differently from the source: an external that
 * is neither a builtin nor in `ALLOWED_EXTERNALS`, an `import()`/`require()` esbuild could not read
 * (`unresolved`), a location token in a file on neither location list. Returns the reasons.
 */
export function checkBundleInputs(
  metafile: Metafile,
  readSource: (path: string) => string,
  unresolved: readonly string[],
): string[] {
  const problems = unresolved.map((site) => `not a string literal, so not inlined: ${site}`);
  const keys = new Set(Object.keys(metafile.inputs).map(inputKey));
  for (const listed of [...Object.keys(LOCATION_BOUND), ...Object.keys(LOCATION_INERT)]) {
    if (!keys.has(listed))
      problems.push(`location list names a file the bundle no longer has: ${listed}`);
  }
  for (const [path, input] of Object.entries(metafile.inputs)) {
    for (const edge of input.imports) {
      if (!edge.external || edge.path === '<runtime>') continue;
      if (isBuiltin(edge.path) || ALLOWED_EXTERNALS[edge.path] !== undefined) continue;
      problems.push(`external ${edge.kind} '${edge.path}' from ${path}: not a builtin`);
    }
    if (path.startsWith('<')) continue;
    const key = inputKey(path);
    if (LOCATION_BOUND[key] !== undefined || LOCATION_INERT[key] !== undefined) continue;
    const source = readSource(path);
    // An ESM file's `__dirname`/`__filename` are free names bundled or not; CommonJS has them.
    const token = input.format === 'cjs' ? LOCATION_TOKEN : IMPORT_META_TOKEN;
    if (token.test(source)) problems.push(`location token, on neither list: ${key}`);
  }
  return problems;
}

const locationBound: Plugin = {
  name: 'rifty-location-bound',
  setup(b) {
    b.onLoad({ filter: /\.(?:[cm]?[jt]s)$/ }, (args) => {
      const key = inputKey(relative(repo, args.path));
      const bound = LOCATION_BOUND[key];
      if (bound === undefined) return undefined;
      const source = readFileSync(args.path, 'utf8');
      const loader = /\.[cm]?ts$/.test(args.path) ? 'ts' : 'js';
      if (bound === 'import.meta.url') {
        const count = source.split('import.meta.url').length - 1;
        if (count === 0) throw new Error(`${key}: no import.meta.url left to bind`);
        const contents = source.replaceAll(
          'import.meta.url',
          JSON.stringify(pathToFileURL(args.path).href),
        );
        return { contents, loader };
      }
      const own = `var __filename = ${JSON.stringify(args.path)}, __dirname = ${JSON.stringify(dirname(args.path))};\n`;
      return { contents: own + source, loader };
    });
  },
};

/** tsx 4.22's per-file transform (`node_modules/tsx/dist/index-*.mjs`), as bundle options. */
const TSX_TRANSFORM: Readonly<BuildOptions> = {
  target: `node${process.versions.node}`,
  keepNames: true,
  minifyWhitespace: true,
  sourcemap: 'inline',
  sourcesContent: false,
};

/** Every build option of the kernel bundle but its entry and output dir. */
export const KERNEL_BUNDLE_OPTIONS: Readonly<BuildOptions> = {
  ...TSX_TRANSFORM,
  absWorkingDir: repo,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  // Node 24's resolution, not esbuild's default (`module` condition and main field).
  conditions: ['module-sync', 'node-addons'],
  mainFields: ['main'],
  // Node reads neither `sideEffects` (ours name `dist/`, the bundle takes `src/`) nor PURE
  // comments: every module and call the source evaluates, the bundle evaluates.
  ignoreAnnotations: true,
  banner: { js: BUNDLE_BANNER },
  plugins: [locationBound],
  logLevel: 'silent',
  logOverride: { 'unsupported-dynamic-import': 'warning', 'unsupported-require-call': 'warning' },
};

export async function buildKernelWorkerBundle(outdir: string, entry: string = ENTRY): Promise<URL> {
  const result = await build({
    ...KERNEL_BUNDLE_OPTIONS,
    entryPoints: { 'worker-env-kernel-worker': entry },
    outdir,
    metafile: true,
  });
  const unresolved = result.warnings
    .filter((w) => w.id === 'unsupported-dynamic-import' || w.id === 'unsupported-require-call')
    .map((w) => `${w.location?.file}:${w.location?.line}`);
  const problems = checkBundleInputs(
    result.metafile,
    (path) => readFileSync(join(repo, path), 'utf8'),
    unresolved,
  );
  if (problems.length > 0) {
    throw new Error(`kernel worker bundle refused:\n  ${problems.join('\n  ')}`);
  }
  return pathToFileURL(join(outdir, 'worker-env-kernel-worker.mjs'));
}

/**
 * The kernel Worker's env: the host's minus `NODE_OPTIONS`, every other variable unchanged. With
 * `execArgv: []` no preload reaches a kernel thread by any channel: a thread runs `NODE_OPTIONS`'
 * preloads and loaders (quoted or not, loader threads included) whatever its execArgv (#665).
 */
export function kernelWorkerEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...hostProcess.env };
  Reflect.deleteProperty(env, 'NODE_OPTIONS');
  return env;
}

let bundle: Promise<URL> | undefined;

/** This process's kernel Worker bundle: built on first use into its own temp dir, removed at exit. */
export function kernelWorkerBundle(): Promise<URL> {
  if (bundle === undefined) {
    const outdir = mkdtempSync(join(tmpdir(), 'rifty-parity-kernel-'));
    process.once('exit', () => rmSync(outdir, { recursive: true, force: true }));
    bundle = buildKernelWorkerBundle(outdir);
  }
  return bundle;
}
