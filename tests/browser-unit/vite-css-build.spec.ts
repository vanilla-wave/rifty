/**
 * Vite 8.4.1 (`lightningcss ^1.33.0`) builds real CSS in COI through the lightningcss range twin:
 * the lightningcss transformer (bundleAsync with CSS modules) and lightningcss CSS minify, against
 * `vite build` of the same project on Node 24
 * (`tools/shadow-registry/tools/generate-lightningcss-native-oracle.ts`).
 * - `vite.config.js` (CSS-module pattern without `[hash]`): dist byte-equal.
 * - `vite.hash.config.js` (default `[hash]_[local]`): declared ceiling. lightningcss-wasm ignores
 *   `projectRoot` and hashes the absolute path, so the class prefix is the wasm one for the guest
 *   root (recorded from upstream lightningcss-wasm on Node at the lock's twin version), not native's;
 *   the content-hashed asset names follow. JS and CSS agree on every class name.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';
import { registryLockFile } from '../registry-locks/locks.ts';
import { bootOwner, closeOwner, execLine, gotoHarness, readOwnerFile } from './fixtures.ts';
import nodeOracle from './fixtures/vite-css-build/node-oracle.json' with { type: 'json' };

type Dist = Record<string, string>;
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

const DUMP = `const fs=require('fs'),p=require('path');const [dir,out]=process.argv.slice(1);const w=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?w(p.join(d,e.name)):[p.join(d,e.name)]);fs.writeFileSync(out,JSON.stringify({cwd:process.cwd(),files:Object.fromEntries(w(dir).sort().map(f=>[f,fs.readFileSync(f,'utf8')]))}))`;

async function buildAndDump(page: Page, args: string, outDir: string) {
  const build = await execLine(page, `vite build --outDir ${outDir}${args}`);
  expect(build.exit, build.out).toBe(0);
  const dump = await execLine(page, `node -e "${DUMP}" ${outDir} ${outDir}.json`);
  expect(dump.exit, dump.out).toBe(0);
  const read = await readOwnerFile(page, `/scratch/${outDir}.json`);
  expect(read.ok, read.error).toBe(true);
  return JSON.parse(read.text) as { readonly cwd: string; readonly files: Dist };
}

/** Content-hashed asset names out of paths and contents: they hash what the ceiling changes. */
const withoutAssetHashes = (dist: Dist): Dist =>
  Object.fromEntries(
    Object.entries(dist).map(([path, text]) => [
      path.replace(/index-[\w-]{8}\./, 'index-[hash].'),
      text.replaceAll(/index-[\w-]{8}\./g, 'index-[hash].'),
    ]),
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

    await test.step('CSS-module pattern without [hash]: dist byte-equal to Node', async () => {
      const { files } = await buildAndDump(page, '', 'dist');
      expect(files).toEqual(nodeOracle.dist);
    });

    await test.step('default [hash] pattern: declared ceiling, wasm prefix for the guest root', async () => {
      const { native, wasm } = nodeOracle.hashPrefix;
      expect(wasm).not.toBe(native);
      const { cwd, files } = await buildAndDump(page, ' --config vite.hash.config.js', 'dist-hash');
      expect(cwd).toBe(nodeOracle.guestRoot);
      const expected = Object.fromEntries(
        Object.entries(nodeOracle.hashDist).map(([path, text]) => [
          path,
          text.replaceAll(native, wasm),
        ]),
      );
      expect(withoutAssetHashes(files)).toEqual(withoutAssetHashes(expected));
      // the product guarantee: every class the JS module exports is a selector of the built CSS
      const js = Object.entries(files).find(([path]) => path.endsWith('.js'))?.[1] ?? '';
      const css = Object.entries(files).find(([path]) => path.endsWith('.css'))?.[1] ?? '';
      const classes = [...js.matchAll(/(?:base|card|title):`([^`]+)`/g)].flatMap(([, names]) =>
        (names ?? '').split(' '),
      );
      expect(classes.length).toBeGreaterThan(0);
      for (const name of classes) expect(css).toContain(`.${name}`);
    });
  } finally {
    await closeOwner(page);
  }
});
