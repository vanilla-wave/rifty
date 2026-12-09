import { expect, test } from '@playwright/test';
import {
  bootProjectFiles,
  expectViteDevServerReady,
  openShellTerminal,
  runTerminalLineSettled,
  terminalBuffer,
  terminalHistoryExitCode,
} from '../e2e/helpers/playground.ts';

/**
 * PROD-build acceptance for #614: `process.exit()` beside nested Workers leaves none behind. A kernel
 * child blocks in `exit()` unless it has ever created a Worker (ADR-0548 notice drop). In a production
 * build the node-entry bundle spawns through its own kernel copy while `process` comes from the kernel
 * bundle (traps: prod-dual-copy-buffer), so the latch is realm-wide (the split itself: kernel
 * `spawn-worker-latch.fault.test.ts`). This row proves the shipped build: exit codes, output and no
 * Worker left. Shapes here leave 0 Workers on main too; `terminate(); exit()` and an
 * async child then `exit()` leak on main in prod (backlog kernel/nested-worker-notice-drop-residuals).
 * Node v24.16.0 (5/5 each): the exit codes and `TX|` rows below; `TX|late` never prints. A realm
 * that created a Worker may print it (declared: compat process.md «Work already queued when
 * `process.exit()` runs»).
 */

const LATE = 'Promise.resolve().then(() => console.log("TX|late"));';
const SPAWN =
  'const { Worker } = require("node:worker_threads"); const w = new Worker("./t.cjs"); ';
const FILES: readonly (readonly [string, string])[] = [
  [
    't.cjs',
    'const { parentPort } = require("node:worker_threads"); parentPort.postMessage("up"); ' +
      'setInterval(() => {}, 1e6);',
  ],
  [
    'te.cjs',
    `const { parentPort } = require("node:worker_threads"); parentPort.postMessage("up"); ${LATE} process.exit(3);`,
  ],
  ['c.cjs', 'process.stdout.write("child");'],
  ['live.cjs', `${SPAWN}w.once("message", () => { ${LATE} process.exit(5); });`],
  ['start.cjs', `${SPAWN}w.once("online", () => { ${LATE} process.exit(6); });`],
  // Its 'exit' listener ends the Worker (rolldown WASI ≥ 1.3.4): kept the realm on main (ADR-0548
  // Correction 2026-12-09, a realm-wide mark for the same dual copy).
  [
    'exl.cjs',
    `${SPAWN}w.once("message", () => { process.once("exit", () => { void w.terminate(); }); process.exit(4); });`,
  ],
  [
    'inth.cjs',
    'const { Worker } = require("node:worker_threads"); const w = new Worker("./te.cjs"); ' +
      'w.once("exit", (c) => console.log("TX|thread" + c));',
  ],
  [
    'exs.cjs',
    `const { execSync } = require("node:child_process"); console.log("TX|" + execSync("node c.cjs")); ${LATE} process.exit(7);`,
  ],
];
const SHAPES: readonly {
  readonly file: string;
  readonly exit: number;
  readonly rows: readonly string[];
  /** The realm created a Worker: it unwinds, `TX|late` may print (declared). */
  readonly latched: boolean;
}[] = [
  { file: 'live.cjs', exit: 5, rows: [], latched: true },
  { file: 'start.cjs', exit: 6, rows: [], latched: true },
  { file: 'exl.cjs', exit: 4, rows: [], latched: true },
  // The thread's own realm created no Worker: it blocks, its queued `TX|late` never prints.
  { file: 'inth.cjs', exit: 0, rows: ['TX|thread3'], latched: false },
  { file: 'exs.cjs', exit: 7, rows: ['TX|child'], latched: false },
];
const ROUNDS = 3;

test.describe('production build — process.exit() beside nested Workers (#614)', () => {
  test('exit codes and output as Node, no Worker left', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'workspace owner is COI/SAB-gated — chromium only');
    test.setTimeout(420_000);
    await bootProjectFiles(page);
    expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);
    await expectViteDevServerReady(page, 5173, 120_000);
    await openShellTerminal(page);
    for (const [name, source] of FILES) {
      await runTerminalLineSettled(page, `echo '${source}' > ${name}`);
    }

    const baseline = page.workers();
    const added = () => page.workers().filter((worker) => !baseline.includes(worker)).length;
    for (const shape of SHAPES) {
      for (let round = 1; round <= ROUNDS; round += 1) {
        const line = `node ${shape.file} ${round}`;
        const before = (await terminalBuffer(page)).length;
        await runTerminalLineSettled(page, line);
        expect(await terminalHistoryExitCode(page, line), line).toBe(shape.exit);
        const rows = (await terminalBuffer(page))
          .slice(before)
          .replaceAll('\r', '')
          .split('\n')
          .filter((row) => row.startsWith('TX|'));
        const node = [...shape.rows];
        const accepted = shape.latched ? [node, [...node, 'TX|late']] : [node];
        expect(accepted, line).toContainEqual(rows);
        // Chromium force-ends a busy Worker 2 s after terminate(); a retired one is gone well inside 10 s.
        await expect.poll(added, { timeout: 10_000, message: `${line}: Workers left` }).toBe(0);
      }
    }
  });
});
