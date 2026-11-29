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
 * One node:events per realm on the PRODUCTION Workbench (PR #482 review round 2, S5): its
 * kernel-worker realm evaluates the host bundle's and the program's entry bundle's `@riftydev/io`
 * (`toolchain-build/worker-bundle-shared-runtime-dedup`); the realm-wide authority makes both read
 * one `EventEmitter`. RED without it (`process instanceof require('events')` false,
 * `defaultMaxListeners` not reaching `process`). Live Node's line is the oracle.
 */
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

test('production build: one node:events per kernel-worker realm', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'workspace owner is COI/SAB-gated — chromium only');
  test.setTimeout(180_000);
  const oracle = execFileSync(process.execPath, ['-e', program], {
    env: {},
    encoding: 'utf8',
  }).trim();
  expect(oracle).toBe(
    'COPIES {"processIsEE":true,"watcherIsEE":true,"readableIsEE":true,"processChainCtorIsEE":true,"viaProcessCtor":27,"processMax":27,"watcherMax":27,"message":"on. Received [Object: null prototype] {}"}',
  );
  await bootProjectFiles(page);
  expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);
  await expectViteDevServerReady(page, 5173, 120_000);
  await openShellTerminal(page);
  const b64 = Buffer.from(program).toString('base64');
  await runLineConfirmed(page, `node -e "eval(Buffer.from('${b64}','base64').toString())"`);
  await expectTerminalContains(page, oracle, 30_000);
});
