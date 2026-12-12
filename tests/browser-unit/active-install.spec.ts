import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { gotoHarness } from './fixtures.ts';
import type * as Fixture from './fixtures/active-install.ts';

const fixtureUrl = `/@fs${process.cwd()}/tests/browser-unit/fixtures/active-install.ts`;
for (const launcher of ['node', '.bin', 'execSync'] as const) {
  test(`${launcher} queues behind a real install and runs over its published files`, async ({
    page,
  }) => {
    const file = 'tests/integration/fixtures/registry/local-npx/acorn-8.15.0.tgz';
    const archive = await readFile(file);
    const manifest = JSON.parse(
      execFileSync('tar', ['-xOzf', file, 'package/package.json'], { encoding: 'utf8' }),
    );
    await page.route('**/test-registry/**', (route) => {
      const url = route.request().url();
      if (url.endsWith('.tgz')) return route.fulfill({ body: archive });
      const dist = {
        tarball: new URL('./acorn.tgz', url).href,
        integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}`,
      };
      return route.fulfill({
        json: {
          name: 'acorn',
          'dist-tags': { latest: manifest.version },
          versions: { [manifest.version]: { ...manifest, dist } },
        },
      });
    });
    await gotoHarness(page);
    const result = await page.evaluate(
      async ({ fixtureUrl, launcher }) => {
        const fixture = (await import(/* @vite-ignore */ fixtureUrl)) as typeof Fixture;
        return fixture.launchDuringInstall(launcher);
      },
      { fixtureUrl, launcher },
    );
    expect(result.earlyChildren).toBe(0);
    expect(result.childrenBeforeExtraction).toBe(0);
    expect(result.committedAtGrant).toBe(true);
    expect(result.queued).toEqual([
      launcher === '.bin' ? '/project/node_modules/.bin/acorn' : '/project/main.cjs',
    ]);
    expect(result.exit, result.out).toBe(0);
    if (launcher === '.bin')
      expect(JSON.parse(result.out)).toMatchObject({
        type: 'Program',
        body: [{ type: 'ExpressionStatement' }],
      });
    else expect(result.out.trim()).toBe(manifest.version);
  });
}
