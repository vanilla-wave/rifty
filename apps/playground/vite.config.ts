import { readFile } from 'node:fs/promises';
import { join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Connect, type Plugin, createLogger, defineConfig } from 'vite';
import solid from 'vite-plugin-solid';
import { riftyRegistry } from '../../tools/registry/src/vite-plugin.ts';
import { recordDepOptimize } from './build/dep-optimize-log.ts';
import { rifySwPlugin } from './build/sw-plugin.ts';
import { workbenchWorkersPlugin } from './build/workbench-workers-plugin.ts';

/**
 * Static route for e2e fixtures (`tests/e2e/fixtures/` → `/__e2e-fixtures/*`),
 * on the dev server and `vite preview` (prod lane): specs seed multi-KB project
 * files (npm-authored lockfiles) via in-realm `fetch`, which a terminal one-liner
 * cannot carry, and open presets with `?lock=` (ADR-0586). Never part of the
 * production build artifact (`dist`, what Netlify deploys).
 */
function e2eFixturesPlugin(): Plugin {
  const fixturesDir = resolve(
    fileURLToPath(new URL('.', import.meta.url)),
    '../../tests/e2e/fixtures',
  );
  const mount = (server: { middlewares: Connect.Server }): void => {
    server.middlewares.use('/__e2e-fixtures', (req, res, next) => {
      void (async () => {
        const rel = normalize(decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/'));
        const target = join(fixturesDir, rel);
        if (!target.startsWith(fixturesDir)) {
          res.statusCode = 403;
          res.end('forbidden');
          return;
        }
        try {
          const bytes = await readFile(target);
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.end(bytes);
        } catch {
          next();
        }
      })();
    });
  };
  return {
    name: 'rifty-e2e-fixtures',
    apply: 'serve',
    configureServer: mount,
    configurePreviewServer: mount,
  };
}

/**
 * Dev-only snapshot fault seam for restore-visibility e2e
 * (`tests/e2e/restore-progress-visibility.spec.ts`): the baked-snapshot fetch is
 * SW-mediated, so playwright route() never sees it and network throttling would
 * drag the whole module graph — the only faithful slow/fail injection point is
 * the dev server itself. Cookie `rifty-e2e-snapshot-fault` = `delay:<ms>`
 * stalls delivery; any other value is a loud 400. Never part of the
 * production build.
 */
function snapshotFaultPlugin(): Plugin {
  return {
    name: 'rifty-snapshot-fault',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.includes('node-modules.json.gz')) return next();
        const fault = /(?:^|;\s*)rifty-e2e-snapshot-fault=([^;]+)/.exec(
          req.headers.cookie ?? '',
        )?.[1];
        if (fault === undefined) return next();
        const delayMs = /^delay:(\d+)$/.exec(decodeURIComponent(fault))?.[1];
        if (delayMs === undefined) {
          res.statusCode = 400;
          return void res.end(`malformed rifty-e2e-snapshot-fault: ${fault}`);
        }
        setTimeout(next, Number(delayMs));
      });
    },
  };
}

/**
 * monaco-editor 0.52 ships `marked.umd.js` with a dangling
 * `//# sourceMappingURL=marked.umd.js.map`, but never publishes the `.map`.
 * With monaco served as source (optimizeDeps.exclude below) Vite tries to read
 * it on every transform and logs a noisy `Failed to load source map …
 * marked.umd.js.map` warning. It is harmless (dev-only, no runtime effect), so
 * filter just that message instead of letting it drown the dev console.
 */
const quietLogger = recordDepOptimize(createLogger());
const origWarn = quietLogger.warn.bind(quietLogger);
quietLogger.warn = (msg, opts) => {
  if (typeof msg === 'string' && /marked\.umd\.js\.map|Failed to load source map/.test(msg)) return;
  origWarn(msg, opts);
};

/**
 * COOP/COEP headers are mandatory for rifty: cross-origin isolation enables
 * `SharedArrayBuffer` and `Atomics.wait`, which we need in M6 for sync IPC.
 * See D-001.
 */
const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

// Overridable so parallel checkouts (git worktrees) can run dev/e2e side by
// side; playwright.config.ts reads the same env. Default stays 5273.
const port = Number(process.env.RIFTY_PLAYGROUND_PORT ?? 5273);
const aiProxyTarget = process.env.RIFTY_AI_PROXY_TARGET;

export default defineConfig({
  customLogger: quietLogger,
  plugins: [
    solid(),
    workbenchWorkersPlugin(),
    rifySwPlugin(),
    e2eFixturesPlugin(),
    snapshotFaultPlugin(),
    // `/npm-registry` (D-004, ADR-0586): dev + preview; mode from RIFTY_REGISTRY.
    riftyRegistry(),
  ],
  server: {
    port,
    strictPort: true,
    headers: crossOriginIsolationHeaders,
    proxy: aiProxyTarget
      ? {
          '/ai-proxy': {
            target: aiProxyTarget,
            changeOrigin: true,
            rewrite: (path: string) => path.replace(/^\/ai-proxy/, ''),
          },
        }
      : {},
  },
  preview: {
    port,
    strictPort: true,
    headers: crossOriginIsolationHeaders,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  worker: {
    format: 'es',
  },
  resolve: {
    // The ts-language-service worker bundles the `typescript` engine, which does
    // node-builtin work at module-eval (`os.platform()` for case-sensitivity
    // detection, `perf_hooks.performance` for its timer). Vite otherwise
    // externalizes these bare specifiers to an EMPTY browser stub → e.g. `_os.
    // platform is not a function` crashes the LS worker (ADR-0166 P1.9). Resolve
    // them to rifty's REAL Node shims (ADR-0026 — the same modules backing the
    // `require('os')` registry). Scoped in practice to bundled deps: NO first-party
    // source imports these bare specifiers (it uses `node:*` + the module registry).
    alias: {
      os: '@riftydev/runtime-js/builtins/os',
      path: '@riftydev/runtime-js/builtins/path',
      perf_hooks: '@riftydev/runtime-js/builtins/perf_hooks',
      fs: '@riftydev/runtime-js/builtins/fs',
    },
  },
  define: {
    // The `typescript` UMD references CJS module globals (`__filename`/`__dirname`)
    // at eval; Vite's ESM worker output leaves them undefined → `ReferenceError:
    // __filename is not defined` crashes the LS worker. Define harmless POSIX
    // placeholders (TS only uses them for diagnostic path strings, never real fs
    // — the VFS host serves files). Textual replacement, so scoped to where the
    // identifiers actually appear (the bundled compiler).
    __filename: '"/typescript.js"',
    __dirname: '"/"',
  },
  optimizeDeps: {
    // Pre-bundle at the shipped ES2022 floor (ADR-0469), not Vite's es2020 default: esbuild's
    // class-field lowering moves `super()` into Node's `NodeError` `get ["constructor"]()`
    // (generated node:events, ADR-0580) — a SyntaxError in every pre-bundled graph reaching io.
    esbuildOptions: { target: 'es2022' },
    exclude: ['monaco-editor'],
    // Pre-bundle deps first seen from Worker/child graphs. Late discovery makes
    // dev Vite re-optimize and FULL-RELOAD the page mid-session (drops owner state).
    include: [
      // Lazy agent first-open must not reload the live project during dep discovery.
      '@riftydev/agent > @earendil-works/pi-agent-core',
      '@riftydev/agent > @earendil-works/pi-ai',
      '@riftydev/agent > @earendil-works/pi-ai/api/openai-completions',
      '@riftydev/agent > typebox',
      '@riftydev/agent > typebox/format',
      '@riftydev/runtime-js > @jitl/quickjs-wasmfile-release-sync',
      '@riftydev/runtime-js > acorn',
      '@riftydev/runtime-js > cjs-module-lexer',
      '@riftydev/runtime-js > quickjs-emscripten-core',
      '@riftydev/git > isomorphic-git',
      '@riftydev/workbench > semver/functions/valid.js',
      '@riftydev/workbench > semver/ranges/valid.js',
      '@riftydev/workbench > semver/ranges/subset.js',
      '@riftydev/workbench > semver/ranges/intersects.js',
      'sql.js',
      'typescript',
    ],
  },
});
