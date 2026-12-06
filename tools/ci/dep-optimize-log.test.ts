import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { recordDepOptimize } from '../../apps/playground/build/dep-optimize-log.ts';

// The playground's own Vite (the root has none): the lines run-shard.mjs reads are Vite's.
const playgroundRequire = createRequire(
  new URL('../../apps/playground/package.json', import.meta.url),
);
const viteEntry = join(
  dirname(playgroundRequire.resolve('vite/package.json')),
  'dist/node/index.js',
);

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  Reflect.deleteProperty(process.env, 'RIFTY_DEP_OPTIMIZE_LOG');
});

describe('recordDepOptimize over a real Vite dev server', { timeout: 60_000 }, () => {
  it('logs a dependency discovered after the initial scan with a wall-clock stamp', async () => {
    const vite: typeof import('vite') = await import(pathToFileURL(viteEntry).href);
    const root = mkdtempSync(join(tmpdir(), 'dep-optimize-'));
    dirs.push(root);
    writeFileSync(join(root, 'index.html'), '<script type="module" src="/main.js"></script>');
    writeFileSync(join(root, 'main.js'), 'export const main = 1;\n');
    writeFileSync(join(root, 'late.js'), "import late from 'late-dep';\nexport default late;\n");
    mkdirSync(join(root, 'node_modules/late-dep'), { recursive: true });
    writeFileSync(
      join(root, 'node_modules/late-dep/package.json'),
      '{"name":"late-dep","version":"1.0.0","main":"index.js"}',
    );
    writeFileSync(join(root, 'node_modules/late-dep/index.js'), 'module.exports = 42;\n');
    const log = join(root, 'dep-optimize.log');
    process.env.RIFTY_DEP_OPTIMIZE_LOG = log;

    // Resolves once Vite logs the line — after the recorder (outer wrap) appended it.
    const logger = vite.createLogger('info');
    const info = logger.info.bind(logger);
    const logged = new Promise<void>((resolve) => {
      logger.info = (msg, options) => {
        info(msg, options);
        if (/dependencies optimized|dependencies changed/.test(msg)) resolve();
      };
    });
    const before = Date.now();
    const server = await vite.createServer({
      root,
      configFile: false,
      logLevel: 'info',
      customLogger: recordDepOptimize(logger),
      server: { middlewareMode: true },
      // Optimize each late discovery at once, as after a finished crawl mid-spec.
      optimizeDeps: { entries: ['main.js'], force: true, holdUntilCrawlEnd: false },
    });
    try {
      await server.transformRequest('/main.js');
      await server.transformRequest('/late.js'); // a dep the scan never saw
      await logged;
    } finally {
      await server.close();
    }
    const [stamp, text] = readFileSync(log, 'utf8').split('\n')[0].split('\t');
    expect(Number(stamp)).toBeGreaterThanOrEqual(before);
    expect(text).toMatch(/new dependencies optimized: late-dep|optimized dependencies changed/);
    expect(text).not.toContain('\u001b['); // colors stripped
  });

  it('leaves the logger untouched without the env', async () => {
    const vite: typeof import('vite') = await import(pathToFileURL(viteEntry).href);
    const logger = vite.createLogger('silent');
    const info = logger.info;
    expect(recordDepOptimize(logger).info).toBe(info);
  });
});
