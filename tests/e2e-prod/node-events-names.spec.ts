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
 * Unit E (backlog runtime-js/events-static-surface, ADR-0580), the PRODUCTION Workbench build —
 * minified, unlike every dev lane: every function reachable from `require('events')` keeps Node's
 * `name`/`length` (`tests/integration/fixtures/node-events-names.cjs`). The program prints its rows'
 * sha256; live Node's digest is the oracle. RED when the generated `node:events` is not printed
 * with `keepNames` (the minifier renames Node's functions).
 */
const program = readFileSync(
  new URL('../integration/fixtures/node-events-names.cjs', import.meta.url),
  'utf8',
);
// The rows to a digest line: one line both sides print, whatever the rows' count.
const digested = `${program.replace('for (const r of rows) console.log(r);', '')}
console.log('EVENTS-NAMES ' + rows.length + ' ' + require('crypto').createHash('sha256').update(rows.join('\\n')).digest('hex'));
`;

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

test('production build: node:events functions keep Node’s names and lengths', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'workspace owner is COI/SAB-gated — chromium only');
  test.setTimeout(180_000);
  const oracle = execFileSync(process.execPath, ['-e', digested], {
    env: {},
    encoding: 'utf8',
  }).trim();
  expect(oracle).toMatch(/^EVENTS-NAMES \d+ [0-9a-f]{64}$/);
  await bootProjectFiles(page);
  expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);
  await expectViteDevServerReady(page, 5173, 120_000);
  await openShellTerminal(page);
  const b64 = Buffer.from(digested).toString('base64');
  await runLineConfirmed(page, `node -e "eval(Buffer.from('${b64}','base64').toString())"`);
  await expectTerminalContains(page, oracle, 30_000);
});
