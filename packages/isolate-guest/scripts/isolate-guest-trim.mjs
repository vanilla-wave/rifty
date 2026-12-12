/**
 * Guest build trims: modules that are unreachable or unconditionally overwritten in the isolate
 * guest (`child_process`, `worker_threads`, browser no-COI worker, unpreloaded QuickJS engine,
 * `tsconfig-paths`, and the 5.3 MB browser TypeScript compiler). Every path must be reached by the
 * build (or it fails loudly) so a refactor never silently restores dead weight.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CHILD_PROCESS = `${ROOT}packages/runtime-js/src/builtins/child_process.ts`;
const WORKER_THREADS = `${ROOT}packages/runtime-js/src/builtins/worker_threads.ts`;
const NO_COI_WORKER = `${ROOT}packages/runtime-js/src/ipc/no-coi-child-worker.ts`;
const QUICKJS_ENGINE = `${ROOT}packages/runtime-js/src/builtins/vm/quickjs-engine.ts`;
const TSCONFIG_PATHS = `${ROOT}packages/runtime-js/src/module-loader/tsconfig-paths.ts`;
const NODE_EVAL_TS = `${ROOT}packages/runtime-js/src/module-loader/node-eval-typescript.ts`;
const GUEST_EVAL_TS = `${ROOT}packages/isolate-guest/src/guest/node-eval-typescript.ts`;
const CJS_STATIC_EXPORTS = `${ROOT}packages/runtime-js/src/module-loader/cjs-static-exports.ts`;
const CJS_LEXER_PATCH = 'cjs-module-lexer/dist/lexer.mjs';

const QUICKJS_UNPRELOADED = `
function notPreloaded() {
  throw new Error(
    'QuickJS vm engine not preloaded. Call await ensureVmEngineReady() at boot (joined to the worker boot promise) before any synchronous vm.* sandbox call.',
  );
}
export const quickjsEngine = {
  name: 'quickjs',
  initContext: notPreloaded,
  compile: notPreloaded,
  runInContext: notPreloaded,
  runCompiled: notPreloaded,
};
`;

const STUBS = {
  // Overwritten in `entry.ts` by `ceiling-threads.ts` (`createChildProcess` / `createWorkerThreads`).
  [CHILD_PROCESS]: 'export default {};\nexport function ensureExecSyncHandlerInstalled() {}\n',
  [WORKER_THREADS]: 'export default {};\nexport function setSameRealmWorkerModuleImporter() {}\n',
  // Browser-only no-COI worker entry, re-exported through `runtime-js/internal`.
  [NO_COI_WORKER]: 'export function installNoCoiChildWorker() {}\n',
  // QuickJS is never preloaded in isolate-guest (backlog distribution/isolate-host-vm-context-unnamed-gap).
  [QUICKJS_ENGINE]: QUICKJS_UNPRELOADED,
  // `preloadTsconfigPaths` is never called in isolate-guest.
  [TSCONFIG_PATHS]:
    'export function shouldPrependTsconfigBaseUrl() { return false; }\nexport function findNearestTsconfig() { return null; }\nexport function loadTsconfigPathResolution() { return null; }\n',
};

export const isolateGuestTrim = {
  name: 'isolate-guest-trim',
  setup(build) {
    const reached = new Set();
    build.onStart(() => reached.clear());
    build.onResolve({ filter: /^\.\/node-eval-typescript\.ts$/ }, ({ resolveDir }) => {
      if (!resolveDir.endsWith('packages/runtime-js/src/module-loader')) return undefined;
      reached.add(NODE_EVAL_TS);
      return { path: GUEST_EVAL_TS };
    });
    build.onLoad({ filter: /cjs-module-lexer[\\/]dist[\\/]lexer\.mjs$/ }, ({ path }) => {
      const src = readFileSync(path, 'utf8');
      const patched = src
        .replace('new WebAssembly.Module(', 'new (__riftyCjsWasm().Module)(')
        .replace('new WebAssembly.Instance(', 'new (__riftyCjsWasm().Instance)(');
      if (
        patched === src ||
        !patched.includes('__riftyCjsWasm().Module') ||
        !patched.includes('__riftyCjsWasm().Instance')
      ) {
        throw new Error(`guest bundle: cjs-module-lexer patch failed to match ${path}`);
      }
      reached.add(CJS_LEXER_PATCH);
      return {
        contents: `import { getCapturedCjsLexerWebAssembly as __riftyCjsWasm } from ${JSON.stringify(CJS_STATIC_EXPORTS)};\n${patched}`,
        loader: 'js',
      };
    });
    build.onLoad({ filter: /\.ts$/ }, ({ path }) => {
      const contents = STUBS[path];
      if (contents === undefined) return undefined;
      reached.add(path);
      return { contents, loader: 'ts' };
    });
    build.onEnd(({ errors }) => {
      const expected = [NODE_EVAL_TS, CJS_LEXER_PATCH, ...Object.keys(STUBS)];
      const missed = expected.filter((p) => !reached.has(p));
      if (errors.length === 0 && missed.length > 0) {
        throw new Error(`guest bundle: isolate-guest-trim did not meet ${missed}`);
      }
    });
  },
};
