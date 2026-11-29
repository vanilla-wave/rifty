import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { withClientServer } from './client-bundle-browser-proof.mjs';

const exec = promisify(execFile);

/**
 * Unit E (backlog runtime-js/events-static-surface, ADR-0580): on the packed consumer's minified
 * production SDK bundle, every function reachable from `require('events')` keeps Node's
 * `name`/`length` (`fixtures/node-events-names.cjs` against live Node). The host lanes run
 * unminified bundles; this is the row where a consumer's minifier runs.
 */
export async function provePackedNodeEventsNames(root, report, repoRoot) {
  const program = await readFile(
    join(repoRoot, 'tests/integration/fixtures/node-events-names.cjs'),
    'utf8',
  );
  const oracleRoot = await mkdtemp(join(tmpdir(), 'rifty-packed-events-oracle-'));
  try {
    await writeFile(join(oracleRoot, 'names.cjs'), program);
    const oracle = await exec(process.execPath, ['names.cjs'], {
      cwd: oracleRoot,
      env: { NO_COLOR: '1', PATH: dirname(process.execPath) },
      timeout: 20_000,
    });
    await withClientServer(root, async (browser, base) => {
      const page = await browser.newPage();
      try {
        await page.goto(base);
        const run = await page.evaluate(
          async ({ sdk, worker, program }) => {
            const { createSandbox } = await import(sdk);
            const sandbox = await createSandbox({
              requireCrossOriginIsolation: false,
              serviceWorkerUrl: '/sw.js',
              storage: { persistence: 'ephemeral' },
              toolchain: { workerUrl: `.${worker}` },
            });
            try {
              await sandbox.fs.writeFile('/events/names.cjs', program);
              return await sandbox.project({ root: '/events' }).run('node names.cjs').completion;
            } finally {
              sandbox.dispose();
            }
          },
          {
            sdk: report.rows.find((row) => row.name === 'main').entry,
            worker: report.rows.find((row) => row.name === 'toolchain').entry,
            program,
          },
        );
        assert.equal(run.exitCode, 0, JSON.stringify(run));
        assert.equal(run.stdout, oracle.stdout);
      } finally {
        await page.close();
      }
    });
  } finally {
    await rm(oracleRoot, { recursive: true, force: true });
  }
}
