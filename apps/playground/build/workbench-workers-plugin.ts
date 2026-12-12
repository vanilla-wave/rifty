/**
 * Production Vite plugin: builds every playground `?worker&url` entry through the
 * single Workbench esbuild splitting graph (`tools/publishing/build-workbench-assets.mjs`)
 * instead of Vite's per-worker single-entry Rollup sub-builds.
 *
 * Why: Vite spawns an independent Rollup build for each `?worker&url` import, duplicating
 * `@riftydev/{io,vfs,kernel,runtime-js,net}` in every child worker bundle loaded into a
 * kernel-worker realm. Sharing `buildWorkbenchWorkerGraph()` gives the playground the exact
 * same multi-entry ESM splitting graph as `packages/workbench/dist/assets` (one copy per
 * realm by construction, zero runtime coordination, zero Vite private internals).
 *
 * Dev mode is untouched (`apply: 'build'`): Vite serves unbundled ESM modules directly,
 * where one module URL already evaluates once per realm.
 */
import { readFile } from 'node:fs/promises';
import { dirname, posix, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Plugin, ResolvedConfig } from 'vite';
import type {
  WorkbenchWorkerGraphOptions,
  WorkbenchWorkerGraphResult,
} from '../../../tools/publishing/build-workbench-assets.mjs';

interface WorkbenchWorkerBuilderModule {
  buildWorkbenchWorkerGraph(
    options?: WorkbenchWorkerGraphOptions,
  ): Promise<WorkbenchWorkerGraphResult>;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..', '..');
const PLAYGROUND_ROOT = resolve(HERE, '..');
const WORKER_BUILDER_URL = pathToFileURL(
  resolve(REPO_ROOT, 'tools/publishing/build-workbench-assets.mjs'),
).href;
const VIRTUAL_PREFIX = '\0rifty-workbench-worker:';
const WORKER_QUERY_RE = /[?&]worker(?:&|$)/u;
const URL_QUERY_RE = /[?&]url(?:&|$)/u;
const INLINE_QUERY_RE = /[?&]inline(?:&|$)/u;

/** Resolved source paths (repo-relative) mapped to their entry name in the shared graph. */
const WORKER_SOURCE_TO_ENTRY: Readonly<Record<string, string>> = Object.freeze({
  'packages/workbench/src/workers/workbench-owner-bootstrap.ts': 'owner-worker',
  'apps/playground/src/workers/quickjs-kernel-worker-host.ts': 'kernel-worker',
  'packages/workbench/src/workers/node-entry-bootstrap.ts': 'node-worker',
  'packages/workbench/src/workers/dev-server-child-bootstrap.ts': 'dev-server-worker',
  'packages/workbench/src/workers/ts-lsp-worker-entry.ts': 'typescript-worker',
  'apps/playground/src/workers/execsync-harness-guest.ts': 'execsync-harness-guest',
});

export function workbenchWorkersPlugin(): Plugin {
  let config!: ResolvedConfig;
  let built: WorkbenchWorkerGraphResult | null = null;
  let workerOutDir = '';

  return {
    name: 'rifty:workbench-workers',
    apply: 'build',
    enforce: 'pre',
    configResolved(resolved) {
      config = resolved;
      workerOutDir = resolve(PLAYGROUND_ROOT, resolved.build.outDir, resolved.build.assetsDir);
    },
    async buildStart() {
      if (built !== null) return;
      const { buildWorkbenchWorkerGraph } = (await import(
        WORKER_BUILDER_URL
      )) as WorkbenchWorkerBuilderModule;
      built = await buildWorkbenchWorkerGraph({
        outdir: workerOutDir,
        includeNoCoiToolchain: false,
        extraEntries: {
          'execsync-harness-guest': resolve(
            PLAYGROUND_ROOT,
            'src/workers/execsync-harness-guest.ts',
          ),
        },
        entryNames: '[name]-[hash]',
        chunkNames: 'chunk-[hash]',
        minify: true,
        sourcemap: Boolean(config.build.sourcemap),
        footer: '',
      });
    },
    async resolveId(source, importer, options) {
      if (!WORKER_QUERY_RE.test(source)) return null;
      const isUrl = URL_QUERY_RE.test(source);
      const isInline = INLINE_QUERY_RE.test(source);
      if (!isUrl && !isInline) return null;
      const clean = source.split('?')[0];
      if (!clean) return null;
      const resolved = await this.resolve(clean, importer, { ...options, skipSelf: true });
      if (!resolved) return null;
      const rel = relative(REPO_ROOT, resolved.id).replaceAll('\\', '/');
      const entryName = WORKER_SOURCE_TO_ENTRY[rel];
      if (isInline) {
        if (entryName !== undefined || isUrl) {
          throw new Error(
            `rifty:workbench-workers: ?worker&inline is forbidden for ${source} (${rel}) — inline worker bundles duplicate runtime modules outside the shared graph`,
          );
        }
        return null;
      }
      if (entryName === undefined) {
        throw new Error(
          `rifty:workbench-workers: unmapped ?worker&url import ${source} (${rel}) — add it to the shared worker graph so it cannot duplicate runtime modules`,
        );
      }
      return `${VIRTUAL_PREFIX}${entryName}`;
    },
    load(id) {
      if (!id.startsWith(VIRTUAL_PREFIX)) return null;
      if (built === null) {
        throw new Error('rifty:workbench-workers: worker graph was not built before load()');
      }
      const entryName = id.slice(VIRTUAL_PREFIX.length);
      const relOutput = built.entryOutputs[entryName];
      if (relOutput === undefined) {
        throw new Error(`rifty:workbench-workers: missing emitted entry for ${entryName}`);
      }
      const assetPath = posix.join(config.build.assetsDir, relOutput);
      const url = `${config.base}${assetPath}`;
      return `export default ${JSON.stringify(url)};\n`;
    },
    async generateBundle(_options, bundle) {
      if (built === null) return;
      for (const file of built.workerResult.outputFiles) {
        const rel = relative(workerOutDir, file.path).replaceAll('\\', '/');
        this.emitFile({
          type: 'asset',
          fileName: posix.join(config.build.assetsDir, rel),
          source: file.contents,
        });
      }
      // `tools/publishing/workbench-kernel-asset.ts` resolves `./quickjs.wasm` next to `kernel-worker-*.js`.
      const quickjsWasm = await readFile(built.wasmSources['quickjs.wasm']);
      this.emitFile({
        type: 'asset',
        fileName: posix.join(config.build.assetsDir, 'quickjs.wasm'),
        source: quickjsWasm,
      });
      // Drop Vite's orphan `emscripten-module-*.wasm` emitted before Rollup tree-shakes
      // the unused page-side QuickJS loader import, only when nothing in the bundle references it.
      const wasmPrefix = posix.join(config.build.assetsDir, 'emscripten-module-');
      for (const [key, item] of Object.entries(bundle)) {
        if (item.type !== 'asset' || !key.startsWith(wasmPrefix) || !key.endsWith('.wasm')) {
          continue;
        }
        const base = posix.basename(key);
        const referenced = Object.entries(bundle).some(([otherKey, other]) => {
          if (otherKey === key) return false;
          if (other.type === 'chunk') return other.code.includes(base);
          return typeof other.source === 'string' && other.source.includes(base);
        });
        if (!referenced) delete bundle[key];
      }
    },
  };
}
