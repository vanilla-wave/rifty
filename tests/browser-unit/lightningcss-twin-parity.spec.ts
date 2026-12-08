/**
 * COI lightningcss range twin vs native lightningcss on Node 24 (ADR-0543 recipe
 * `rifty.shadow-substitution.lightningcss.wasm.v1`). The probe (`transform` with minify + targets,
 * `bundleAsync` with CSS modules) runs unchanged in rifty after `npm install lightningcss@V`; the
 * oracle is its native run (`tools/shadow-registry/tools/generate-lightningcss-native-oracle.ts`).
 * `exports` is a map (native key order is a Rust HashMap's, not part of the contract).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { bootOwner, closeOwner, execLine, gotoHarness, readOwnerFile } from './fixtures.ts';

const VERIFIED_VERSIONS: readonly string[] = JSON.parse(
  readFileSync(
    new URL('../../tools/shadow-registry/lightningcss-verified.json', import.meta.url),
    'utf8',
  ),
);
const ORACLE = JSON.parse(
  readFileSync(
    new URL('./fixtures/lightningcss-parity/native-oracle.json', import.meta.url),
    'utf8',
  ),
) as Record<string, { readonly result: unknown }>;
const probeRoot = new URL('./fixtures/lightningcss-parity/', import.meta.url);
const PROJECT_FILES: Record<string, string> = {
  '/probe.cjs': readFileSync(new URL('probe.cjs', probeRoot), 'utf8'),
  ...Object.fromEntries(
    readdirSync(new URL('src/', probeRoot)).map((name) => [
      `/src/${name}`,
      readFileSync(new URL(`src/${name}`, probeRoot), 'utf8'),
    ]),
  ),
};

for (const version of VERIFIED_VERSIONS) {
  test(`lightningcss@${version} COI twin: transform + bundleAsync(cssModules) equal native Node 24`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const archivePath = fileURLToPath(
      new URL(
        `../../tools/shadow-registry/src/fixtures/lightningcss-wasm-${version}.tgz`,
        import.meta.url,
      ),
    );
    const archive = readFileSync(archivePath);
    const manifest = JSON.parse(
      execFileSync('tar', ['-xzOf', archivePath, 'package/package.json'], { encoding: 'utf8' }),
    ) as Record<string, unknown>;
    const reads: string[] = [];
    await page.route('**/npm-registry/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      reads.push(path.split('/npm-registry/')[1] ?? path);
      if (path.endsWith('.tgz')) {
        await route.fulfill({ body: archive, contentType: 'application/octet-stream' });
        return;
      }
      expect(decodeURIComponent(path.split('/npm-registry/')[1] ?? '')).toBe('lightningcss-wasm');
      await route.fulfill({
        json: {
          name: 'lightningcss-wasm',
          'dist-tags': { latest: version },
          versions: {
            [version]: {
              ...manifest,
              dist: {
                tarball: new URL(`./lightningcss-wasm-${version}.tgz`, route.request().url()).href,
                integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}`,
              },
            },
          },
        },
      });
    });
    await gotoHarness(page);
    await bootOwner(page, {
      workspaceId: `bu-lightningcss-twin-${version}`,
      persistence: 'ephemeral',
      plan: {
        kind: 'node-cli',
        id: 'scratch',
        starterId: 'lightningcss-twin',
        templateId: 'browser-unit:lightningcss-twin',
        files: {
          '/package.json': JSON.stringify({ name: 'lightningcss-twin', private: true }),
          ...PROJECT_FILES,
        },
        firstMaterialization: { kind: 'install' },
        entryPath: '/probe.cjs',
      },
    });
    try {
      const install = await execLine(page, `npm install lightningcss@${version}`);
      expect(install.exit, install.out).toBe(0);
      expect(install.out).toContain(
        `lightningcss@${version} materialized from shadow registry (rifty.shadow-substitution.lightningcss.wasm.v1)`,
      );
      for (const name of ['lightningcss', 'lightningcss-wasm']) {
        const installed = await readOwnerFile(page, `/scratch/node_modules/${name}/package.json`);
        expect(installed.ok, installed.error).toBe(true);
        expect(JSON.parse(installed.text).version).toBe(version);
      }
      const probe = await execLine(page, 'node probe.cjs');
      expect(probe.exit, probe.out).toBe(0);
      const result = await readOwnerFile(page, '/scratch/lightningcss-result.json');
      expect(result.ok, result.error).toBe(true);
      expect(JSON.parse(result.text)).toEqual(ORACLE[version]?.result);
      expect(reads).toEqual(['lightningcss-wasm', `lightningcss-wasm-${version}.tgz`]);
    } finally {
      await closeOwner(page);
    }
  });
}
