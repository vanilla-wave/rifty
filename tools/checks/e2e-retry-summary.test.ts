import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { summarize } from './e2e-retry-summary.mjs';

const require = createRequire(import.meta.url);

/** A real Playwright JSON report: one test passes first try, one only on retry,
 *  one fails every attempt, one is skipped. No browser launched. */
function realReport(): { report: unknown; file: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'rifty-e2e-retry-'));
  const pw = require.resolve('@playwright/test');
  const file = join(dir, 'results.json');
  writeFileSync(
    join(dir, 'playwright.config.mjs'),
    `export default { testDir: '.', retries: 2, reporter: [['json', { outputFile: ${JSON.stringify(file)} }]] };\n`,
  );
  writeFileSync(
    join(dir, 'retry.spec.cjs'),
    `const { test, expect } = require(${JSON.stringify(pw)});
test.describe('lane', () => {
  test('steady', () => {});
  test('passes on second attempt', ({}, info) => { expect(info.retry).toBe(1); });
  test('always fails', () => { expect(1).toBe(2); });
  test.skip('skipped', () => {});
});
`,
  );
  const run = spawnSync(
    process.execPath,
    [
      require.resolve('@playwright/test/cli'),
      'test',
      '--config',
      join(dir, 'playwright.config.mjs'),
    ],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, CI: '' } },
  );
  expect(run.status, run.stdout + run.stderr).toBe(1);
  return { report: JSON.parse(readFileSync(file, 'utf8')), file, dir };
}

describe('e2e retry summary', () => {
  it('counts the tests that passed only on retry in a real Playwright report', () => {
    const { report, file, dir } = realReport();
    try {
      const summary = summarize(report, 'e2e light 1/8');
      expect(summary).toContain('### e2e light 1/8: 1 passed only on retry');
      expect(summary).toContain(
        'passed first try 1 · passed only on retry 1 · failed 1 · skipped 1',
      );
      expect(summary).toContain('- retry.spec.cjs › lane › passes on second attempt (2 attempts)');
      expect(summary).not.toContain('always fails (');

      const cli = execFileSync(
        process.execPath,
        ['tools/checks/e2e-retry-summary.mjs', file, 'e2e light 1/8'],
        { encoding: 'utf8' },
      );
      expect(cli).toBe(summary);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('fails loudly when the report is missing', () => {
    const run = spawnSync(
      process.execPath,
      ['tools/checks/e2e-retry-summary.mjs', '/nonexistent/results.json', 'x'],
      { encoding: 'utf8' },
    );
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('ENOENT');
  });
});
