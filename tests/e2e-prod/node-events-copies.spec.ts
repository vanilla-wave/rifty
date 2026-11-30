import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';
import {
  bootProjectFiles,
  expectTerminalContains,
  expectViteDevServerReady,
  openShellTerminal,
  runTerminalLine,
  terminalBuffer,
} from '../e2e/helpers/playground.ts';

/**
 * node:events across the io copies of the PRODUCTION Workbench's kernel-worker realm (PR #482): it
 * evaluates the host bundle's and the program's entry bundle's `@riftydev/io`, so `process` (the host
 * bundle's) is no instance of the program's `EventEmitter` — as on main 0e6fe48a7. DECLARED rows,
 * owner `toolchain-build/worker-bundle-shared-runtime-dedup`; every other row is live Node's.
 */
const DECLARED = {
  processIsEE: false,
  processChainCtorIsEE: false,
  viaProcessCtor: 10,
  processMax: 10,
};
const NODE = {
  processIsEE: true,
  watcherIsEE: true,
  readableIsEE: true,
  processChainCtorIsEE: true,
  viaProcessCtor: 27,
  processMax: 27,
  watcherMax: 27,
  asyncResource: true,
  message: 'throws must be of type function. Received [Foo]',
  inspectMax: 'throws ed error. (<Buffer 61 ... 2 more bytes>)',
  emitWarning: 'true MaxListenersExceededWarning',
  nextTick: true,
  captured: 'r',
};
const program = readFileSync(
  new URL('../integration/fixtures/node-events-copies.cjs', import.meta.url),
  'utf8',
);

function echoRe(line: string): RegExp {
  return new RegExp(`> ${line.slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
}
async function runLineConfirmed(page: Page, line: string): Promise<void> {
  const re = echoRe(line);
  const echoed = async (): Promise<boolean> => re.test(await terminalBuffer(page));
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await echoed()) return;
    await runTerminalLine(page, line);
    try {
      await expect.poll(echoed, { timeout: 6_000, intervals: [300, 600, 1_000] }).toBe(true);
      return;
    } catch {
      /* echo dropped in a re-render — retry */
    }
  }
  throw new Error(`command line never echoed after retries: ${line.slice(0, 80)}`);
}

test('production build: node:events across the kernel-worker realm’s io copies', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'workspace owner is COI/SAB-gated — chromium only');
  test.setTimeout(180_000);
  const oracle = execFileSync(process.execPath, ['-e', program], {
    env: {},
    encoding: 'utf8',
  }).trim();
  expect(oracle).toBe(`COPIES ${JSON.stringify(NODE)}`);
  await bootProjectFiles(page);
  expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);
  await expectViteDevServerReady(page, 5173, 120_000);
  await openShellTerminal(page);
  const b64 = Buffer.from(program).toString('base64');
  await runLineConfirmed(page, `node -e "eval(Buffer.from('${b64}','base64').toString())"`);
  await expectTerminalContains(page, `COPIES ${JSON.stringify({ ...NODE, ...DECLARED })}`, 30_000);
});
