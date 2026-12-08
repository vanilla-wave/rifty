import { stripVTControlCharacters } from 'node:util';
import { type Worker, expect, test } from '@playwright/test';
import { registryLockFile } from '../registry-locks/locks.ts';
import { bootOwner, closeOwner, execLine, gotoHarness, writeOwnerFile } from './fixtures.ts';
import { runOwnerCommand } from './fixtures/message-port-ref-cases.ts';

const ROUNDS = 20;

// Chromium drops a nested Worker's termination notice when its parent realm
// begins shutdown with that notice still queued; the parent thread then never
// shuts down. A killed `mid` settles its nested `leaf` before `top` terminates
// `mid`, so every round exercises that window.
const TOP = `import { spawn } from 'node:child_process';
for (let round = 0; round < ${ROUNDS}; round += 1) {
  const mid = spawn(process.execPath, ['mid.mjs'], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => mid.stdout.once('data', resolve));
  const exited = new Promise((resolve) => mid.once('exit', (code, signal) => resolve(signal)));
  mid.kill('SIGTERM');
  console.log('round ' + round + ' ' + (await exited));
}
// Idle before exiting: top's own end right after a kill is a separate residual
// (backlog/kernel/nested-worker-notice-drop-residuals).
await new Promise((resolve) => setTimeout(resolve, 500));
`;
const MID = `import { spawn } from 'node:child_process';
const leaf = spawn(process.execPath, ['leaf.mjs'], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
leaf.stdout.once('data', () => process.stdout.write('ready\\n'));
// Guest work continues in the task that settles the killed leaf.
leaf.once('close', () => {
  let chain = Promise.resolve();
  for (let step = 0; step < 10; step += 1) chain = chain.then(() => {});
  void chain.then(() => {
    const end = Date.now() + 50;
    while (Date.now() < end) {}
  });
});
setInterval(() => {}, 1e6);
`;
const LEAF = `process.stdout.write('up');
setInterval(() => {}, 1e6);
`;

function added(page: { workers(): Worker[] }, baseline: readonly Worker[]): number {
  return page.workers().filter((worker) => !baseline.includes(worker)).length;
}

test('killed process tree retires every nested Worker thread', async ({ page }) => {
  test.setTimeout(300_000);
  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId: 'bu-nested-worker-retirement',
    template: 'hidden-empty',
    persistence: 'ephemeral',
  });
  try {
    const install = await execLine(page, 'npm install');
    expect(install.exit, install.out).toBe(0);
    await writeOwnerFile(page, '/scratch/top.mjs', TOP);
    await writeOwnerFile(page, '/scratch/mid.mjs', MID);
    await writeOwnerFile(page, '/scratch/leaf.mjs', LEAF);
    const baseline = page.workers();

    const run = await runOwnerCommand(page, 'node top.mjs', 120_000);
    const out = stripVTControlCharacters(run.out);
    expect(run.timedOut, out).toBe(false);
    expect(run.exit, out).toBe(0);
    for (let round = 0; round < ROUNDS; round += 1) {
      expect(out).toContain(`round ${round} SIGTERM`);
    }
    // Chromium forcibly terminates a busy Worker 2 s after terminate(); a
    // retired tree is gone well inside 10 s.
    await expect.poll(() => added(page, baseline), { timeout: 10_000 }).toBe(0);
  } finally {
    await closeOwner(page);
  }
});

const LIVE_ROUNDS = 3;

test('Workbench close over a live Vite run retires every kernel Worker', async ({ page }) => {
  test.setTimeout(300_000);
  for (let round = 0; round < LIVE_ROUNDS; round += 1) {
    await gotoHarness(page);
    const kernelUrl = await page.evaluate(async () => {
      const assets = (await import('/src/browser-unit/workbench-vite-host-assets.ts')) as {
        readonly workbenchViteHostAssets: { readonly workers: { readonly kernel: string } };
      };
      return new URL(assets.workbenchViteHostAssets.workers.kernel, location.href).href;
    });
    const input = {
      id: `browser-unit-nested-worker-live-close-${round}`,
      lockFile: registryLockFile('/package-lock.json', 'bu-vite-7.3.6-dev'),
    };
    const preview = await page.evaluate(async ({ id, lockFile }) => {
      type Run = { readonly ready: Promise<{ readonly url: string }> };
      type Project = { run(): Run };
      type Workbench = {
        openProject(definition: unknown): Promise<Project>;
        close(): Promise<void>;
      };
      type Entry = {
        openWorkbench(options: unknown): Promise<Workbench>;
        readonly projects: { vite(options: unknown): unknown };
      };
      type Assets = {
        readonly workbenchViteHostAssets: {
          readonly workers: Readonly<Record<string, string>>;
          readonly wasm: Readonly<Record<string, string>>;
        };
      };
      const entryUrl = '/src/browser-unit/workbench-public-entry.ts';
      const [entryModule, assetsModule] = await Promise.all([
        import(/* @vite-ignore */ entryUrl),
        import('/src/browser-unit/workbench-vite-host-assets.ts'),
      ]);
      const entry = entryModule as unknown as Entry;
      const assets = (assetsModule as unknown as Assets).workbenchViteHostAssets;
      const ownerUrl = new URL(String(assets.workers.owner), location.href);
      const ownerBase = new URL('.', ownerUrl);
      const base = document.createElement('base');
      base.href = ownerBase.href;
      document.head.prepend(base);
      try {
        const workbench = await entry.openWorkbench({
          deployment: {
            workers: { ...assets.workers, owner: ownerUrl.href.slice(ownerBase.href.length) },
            serviceWorker: { url: '/sw.js', scope: '/' },
            wasm: assets.wasm,
            previewProbeTimeoutMs: 30_000,
          },
          packageAcquisition: { registryUrl: '/npm-registry' },
          storage: { persistence: 'ephemeral' },
        });
        const project = await workbench.openProject(
          entry.projects.vite({
            id,
            viteVersion: '7.3.6',
            files: {
              '/index.html': '<!doctype html><h1>live-close</h1>',
              ...lockFile,
            },
          }),
        );
        const ready = await project.run().ready;
        const response = await fetch(new URL(ready.url, location.href).href, { cache: 'no-store' });
        const html = await response.text();
        await workbench.close();
        return { status: response.status, html };
      } finally {
        base.remove();
      }
    }, input);
    expect(preview.status).toBe(200);
    expect(preview.html).toContain('live-close');
    await expect
      .poll(() => page.workers().filter((worker) => worker.url() === kernelUrl).length, {
        timeout: 10_000,
      })
      .toBe(0);
  }
});

// #614: `exit()` in a kernel child blocks until the kernel ends it, unless the realm has ever created
// a Worker (a termination notice from it could be queued: blocking would drop it, ADR-0548); such a
// realm unwinds as main, so work queued before `exit()` may print (declared, compat process.md «Work
// already queued when `process.exit()` runs»). Node v24.16.0, 5/5 each: the exit code and stdout
// below; nothing queued before `exit()` prints.
const LATE = "Promise.resolve().then(() => process.stdout.write('late\\n'));";
const THREAD = `import { parentPort } from 'node:worker_threads';
parentPort.postMessage('up');
setInterval(() => {}, 1e6);
`;
const THREAD_EXIT = `import { parentPort } from 'node:worker_threads';
parentPort.postMessage('up');
${LATE}
process.exit(3);
`;
const spawnThread = (file: string) => `import { Worker } from 'node:worker_threads';
const w = new Worker(new URL('./${file}', import.meta.url));
`;
const EXIT_ROWS: readonly {
  readonly name: string;
  readonly source: string;
  readonly node: { readonly exit: number; readonly stdout: string };
  /** Latched realm (it created a Worker): main's unwind, queued work may print. */
  readonly latched?: string;
  /**
   * ADR-0548 residual, on main too (dev: spawn-then-exit 5 of 10 runs left a Worker, #614 4 of 10;
   * prod: terminate-then-exit 20 of 20 both): no Worker count asserted —
   * backlog kernel/nested-worker-notice-drop-residuals.
   */
  readonly residual?: true;
}[] = [
  {
    name: 'terminate-then-exit',
    source: `${spawnThread('thread.mjs')}w.once('message', () => { ${LATE} void w.terminate(); process.exit(4); });\n`,
    node: { exit: 4, stdout: '' },
    latched: 'late\n',
    residual: true,
  },
  {
    name: 'exit-beside-live-thread',
    source: `${spawnThread('thread.mjs')}w.once('message', () => { ${LATE} process.exit(5); });\n`,
    node: { exit: 5, stdout: '' },
    latched: 'late\n',
  },
  {
    name: 'exit-while-thread-starts',
    source: `${spawnThread('thread.mjs')}w.once('online', () => { ${LATE} process.exit(6); });\n`,
    node: { exit: 6, stdout: '' },
    latched: 'late\n',
  },
  {
    name: 'exit-inside-thread',
    source: `${spawnThread('thread-exit.mjs')}w.once('exit', (code) => process.stdout.write('thread exit ' + code + '\\n'));\n`,
    // The thread's own realm created no Worker: it blocks, its queued `w-late` never prints.
    node: { exit: 0, stdout: 'thread exit 3\n' },
  },
  {
    name: 'execsync-then-exit',
    source: `import { execSync } from 'node:child_process';
process.stdout.write(execSync('node child.cjs').toString() + '\\n');
${LATE}
process.exit(7);
`,
    // `execSync` does not count: the parent's dispatcher creates the grandchild, this realm waits.
    node: { exit: 7, stdout: 'child\n' },
  },
  {
    name: 'spawn-then-exit',
    source: `import { spawn } from 'node:child_process';
const c = spawn('node', ['child.cjs'], { stdio: ['ignore', 'pipe', 'inherit'] });
let out = '';
c.stdout.on('data', (d) => { out += d; });
c.once('close', () => { process.stdout.write(out + '\\n'); ${LATE} process.exit(8); });
`,
    // An async child is a Worker this realm created: latched, it unwinds as main.
    node: { exit: 8, stdout: 'child\n' },
    latched: 'late\n',
    residual: true,
  },
];
const EXIT_ROUNDS = 3;

test('process.exit() beside nested Workers: Node exit code and output, no Worker left outside the residual shapes', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId: 'bu-nested-worker-exit',
    template: 'hidden-empty',
    persistence: 'ephemeral',
  });
  try {
    const install = await execLine(page, 'npm install');
    expect(install.exit, install.out).toBe(0);
    await writeOwnerFile(page, '/scratch/thread.mjs', THREAD);
    await writeOwnerFile(page, '/scratch/thread-exit.mjs', THREAD_EXIT);
    await writeOwnerFile(page, '/scratch/child.cjs', "process.stdout.write('child');\n");
    for (const row of EXIT_ROWS) {
      await writeOwnerFile(page, `/scratch/${row.name}.mjs`, row.source);
      const baseline = page.workers();
      for (let round = 0; round < EXIT_ROUNDS; round += 1) {
        const label = `${row.name} round ${round}`;
        const run = await runOwnerCommand(page, `node ${row.name}.mjs`, 20_000);
        const out = stripVTControlCharacters(run.out).replaceAll('\r\n', '\n');
        expect(run.timedOut, label).toBe(false);
        expect(run.exit, `${label}: ${out}`).toBe(row.node.exit);
        // Declared (compat process.md «Work already queued when `process.exit()` runs»).
        const accepted =
          row.latched === undefined
            ? [row.node.stdout]
            : [row.node.stdout, row.node.stdout + row.latched];
        expect(accepted, label).toContain(out);
        if (row.residual) continue;
        await expect.poll(() => added(page, baseline), { timeout: 10_000 }).toBe(0);
      }
    }
  } finally {
    await closeOwner(page);
  }
});
