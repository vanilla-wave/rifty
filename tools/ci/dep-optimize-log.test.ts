import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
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

/** ESM package in `root`'s node_modules. */
function pkg(root: string, name: string, source: string) {
  mkdirSync(join(root, 'node_modules', name), { recursive: true });
  writeFileSync(
    join(root, 'node_modules', name, 'package.json'),
    `{"name":"${name}","version":"1.0.0","type":"module","main":"index.js"}`,
  );
  writeFileSync(join(root, 'node_modules', name, 'index.js'), source);
}

/**
 * Real Vite: main.js imports early-dep (scanned), late.js imports late-dep (discovered after
 * the scan). Resolves once Vite printed the optimizer line that `printed` matches; returns the
 * recorded log text and the time before the server started.
 */
async function lateDiscovery(lateSource: string, printed: RegExp) {
  const vite: typeof import('vite') = await import(pathToFileURL(viteEntry).href);
  const root = mkdtempSync(join(tmpdir(), 'dep-optimize-'));
  dirs.push(root);
  writeFileSync(join(root, 'index.html'), '<script type="module" src="/main.js"></script>');
  writeFileSync(join(root, 'main.js'), "export { early } from 'early-dep';\n");
  writeFileSync(join(root, 'late.js'), "export { late } from 'late-dep';\n");
  pkg(root, 'shared-dep', 'export const shared = { n: 1 };\n');
  pkg(root, 'early-dep', "import { shared } from 'shared-dep';\nexport const early = shared;\n");
  pkg(root, 'late-dep', lateSource);
  const log = join(root, 'dep-optimize.log');
  process.env.RIFTY_DEP_OPTIMIZE_LOG = log;

  // Resolves once Vite logs the line — after the recorder (outer wrap) saw it.
  const logger = vite.createLogger('info');
  const info = logger.info.bind(logger);
  const logged = new Promise<void>((resolve) => {
    logger.info = (msg, options) => {
      info(msg, options);
      if (printed.test(stripVTControlCharacters(msg))) resolve(); // colored under CI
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
    // As the browser does: load main.js's optimized early-dep, which waits for the first
    // optimizer run. late-dep then lands in a re-run, never in the scan (slow under load).
    const main = await server.transformRequest('/main.js');
    const early = /["']([^"']*\/deps\/early-dep\.js\?v=\w+)["']/.exec(main?.code ?? '');
    if (!early) throw new Error(`main.js imports no optimized early-dep: ${main?.code}`);
    await server.transformRequest(early[1]);
    await server.transformRequest('/late.js'); // a dep the scan never saw
    await logged;
  } finally {
    await server.close();
  }
  return { text: existsSync(log) ? readFileSync(log, 'utf8') : '', before };
}

describe('recordDepOptimize over a real Vite dev server', { timeout: 60_000 }, () => {
  it('records the reload a late dependency forces, with a wall-clock stamp', async () => {
    // late-dep shares shared-dep with early-dep: re-bundling splits it into a chunk, early-dep's
    // output changes, and Vite reloads the page.
    const { text, before } = await lateDiscovery(
      "import { shared } from 'shared-dep';\nexport const late = shared;\n",
      /optimized dependencies changed/,
    );
    const [stamp, line] = text.split('\n')[0].split('\t');
    expect(Number(stamp)).toBeGreaterThanOrEqual(before);
    expect(line).toMatch(/optimized dependencies changed\. reloading/);
    expect(line).not.toContain('\u001b['); // colors stripped
  });

  it('records nothing for a late dependency that needs no reload', async () => {
    const { text } = await lateDiscovery(
      'export const late = 42;\n',
      /new dependencies optimized: late-dep/,
    );
    expect(text).toBe('');
  });

  it('leaves the logger untouched without the env', async () => {
    const vite: typeof import('vite') = await import(pathToFileURL(viteEntry).href);
    const logger = vite.createLogger('silent');
    const info = logger.info;
    expect(recordDepOptimize(logger).info).toBe(info);
  });
});
