/**
 * Vite 8.4.1 (`lightningcss ^1.33.0`) builds real CSS in COI through the lightningcss range twin:
 * the lightningcss transformer (bundleAsync with CSS modules) and lightningcss CSS minify. The dist
 * equals `vite build` of the same project and pins on Node 24
 * (`tools/shadow-registry/tools/generate-lightningcss-native-oracle.ts`).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { registryLockFile } from '../registry-locks/locks.ts';
import { bootOwner, closeOwner, execLine, gotoHarness, readOwnerFile } from './fixtures.ts';
import nodeOracle from './fixtures/vite-css-build/node-oracle.json' with { type: 'json' };

const fixtureRoot = new URL('./fixtures/vite-css-build/', import.meta.url);
const projectFiles = (dir: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(new URL(dir, fixtureRoot), { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}${entry.name}`;
      if (entry.isDirectory()) return Object.entries(projectFiles(`${path}/`));
      if (path === 'node-oracle.json') return [];
      return [[`/${path}`, readFileSync(new URL(path, fixtureRoot), 'utf8')]];
    }),
  );

test('Vite 8.4.1 builds real CSS and CSS modules through the lightningcss twin, equal to Node', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId: 'bu-vite-8.4.1-css-build',
    persistence: 'ephemeral',
    plan: {
      kind: 'vite',
      id: 'scratch',
      starterId: 'vite-css-build',
      templateId: 'browser-unit:vite-css-build',
      files: {
        '/package.json': readFileSync(
          new URL('../registry-locks/bu-vite-8.4.1/package.json', import.meta.url),
          'utf8',
        ),
        ...registryLockFile('/package-lock.json', 'bu-vite-8.4.1'),
        ...projectFiles(''),
      },
      viteVersion: nodeOracle.environment.vite,
      firstMaterialization: { kind: 'install' },
      port: 5174,
    },
  });
  try {
    const install = await execLine(page, 'npm install');
    expect(install.exit, install.out).toBe(0);
    const twin = await readOwnerFile(page, '/scratch/node_modules/lightningcss-wasm/package.json');
    expect(twin.ok, twin.error).toBe(true);
    expect(JSON.parse(twin.text).version).toBe(nodeOracle.environment.lightningcss);
    const build = await execLine(page, 'vite build');
    expect(build.exit, build.out).toBe(0);
    const dump = await execLine(
      page,
      `node -e "const fs=require('fs'),p=require('path');const w=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?w(p.join(d,e.name)):[p.join(d,e.name)]);fs.writeFileSync('dist.json',JSON.stringify(Object.fromEntries(w('dist').sort().map(f=>[f,fs.readFileSync(f,'utf8')]))))"`,
    );
    expect(dump.exit, dump.out).toBe(0);
    const dist = await readOwnerFile(page, '/scratch/dist.json');
    expect(dist.ok, dist.error).toBe(true);
    expect(JSON.parse(dist.text)).toEqual(nodeOracle.dist);
  } finally {
    await closeOwner(page);
  }
});
