/**
 * The exit the refusal of an npm lock pin outside the twins COI runs (`lightningcss-wasm` internals
 * shim range `^1.32.0`) names, run as a user types it: `npm install lightningcss` in the Workbench
 * shell re-resolves the requested range past the pin and saves `^1.33.0` (the workbench save rule:
 * `^<installed>` when inside the declared range).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { RegistryClient, type VersionManifest, extractTarGz } from '@riftydev/npm-client';
import { Shell } from '@riftydev/shell';
import { createMemoryFs } from '@riftydev/vfs/internal';
import { expect, it } from 'vitest';
import { createTestNpmPackageAcquisitionAuthority } from './npm-shell-command.test-fixture.ts';
import { createNpmShellCommand } from './npm-shell-command.ts';

const ROOT = '/project';
const UPSTREAM = 'https://upstream-fixture.test';
// npm 11.17.0 lock: lightningcss 1.31.1 under ^1.30.0.
const LOCK = readFileSync(
  new URL(
    '../../../npm-client/src/internal/shadow/fixtures/npm-11-trigger-pin/lightningcss-1.31.1-under-caret/package-lock.json',
    import.meta.url,
  ),
  'utf8',
);

/** Real 1.32.0/1.33.0 tarballs; 1.31.1 in the packument only (its tarball is never served). */
async function upstream() {
  const entries = await Promise.all(
    ['1.32.0', '1.33.0'].map(async (version) => {
      const bytes = readFileSync(
        new URL(
          `../../../../tools/shadow-registry/src/fixtures/lightningcss-wasm-${version}.tgz`,
          import.meta.url,
        ),
      );
      const manifest = JSON.parse(
        new TextDecoder().decode((await extractTarGz(bytes))['package.json']),
      ) as VersionManifest;
      const dist = {
        tarball: `${UPSTREAM}/lightningcss-wasm-${version}.tgz`,
        integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
      };
      return { version, bytes, manifest: { ...manifest, dist } };
    }),
  );
  const latest = entries[1]!.manifest;
  const requests: string[] = [];
  const registry = new RegistryClient({
    baseUrl: UPSTREAM,
    maxRetries: 0,
    fetch: async (input) => {
      const path = new URL(input).pathname;
      requests.push(path);
      const entry = entries.find(({ version }) => path === `/lightningcss-wasm-${version}.tgz`);
      if (entry) return new Response(new Uint8Array(entry.bytes));
      if (path !== '/lightningcss-wasm') throw new Error(`Unexpected registry request ${path}`);
      return Response.json({
        name: 'lightningcss-wasm',
        'dist-tags': { latest: '1.33.0' },
        versions: {
          '1.31.1': {
            ...latest,
            version: '1.31.1',
            dist: { ...latest.dist, tarball: `${UPSTREAM}/1.31.1-never-served.tgz` },
          },
          ...Object.fromEntries(entries.map((entry) => [entry.version, entry.manifest])),
        },
      });
    },
  });
  return { registry, requests };
}

it('COI: `npm install` refuses the 1.31.1 lock pin by name; the named exit `npm install lightningcss` installs 1.33.0', async () => {
  const pair = createMemoryFs();
  await pair.vfs.mkdir(ROOT, { recursive: true });
  const manifest =
    '{"name":"locked-trigger","version":"1.0.0","private":true,"dependencies":{"lightningcss":"^1.30.0"}}\n';
  await pair.vfs.writeFile(`${ROOT}/package.json`, manifest);
  await pair.vfs.writeFile(`${ROOT}/package-lock.json`, LOCK);
  const { registry, requests } = await upstream();
  const base = { vfs: pair.vfs, registry, runtimeTier: 'coi' as const };
  const packages = createTestNpmPackageAcquisitionAuthority(base);
  const shell = new Shell({ cwd: ROOT, fileSystem: pair.fsSync });
  shell.registerCommand(
    'npm',
    createNpmShellCommand({ ...base, packageAcquisitionAuthority: packages }),
  );
  try {
    const refused = await shell.run('npm install');
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain(
      'Not implemented: shadow-registry.lightningcss@1.31.1 (internals shim is proven for lightningcss-wasm@^1.32.0 only — see docs/public/compat/incompatible-packages.md)',
    );
    expect(await pair.vfs.exists(`${ROOT}/node_modules`)).toBe(false);
    expect(await pair.vfs.readFileText(`${ROOT}/package-lock.json`)).toBe(LOCK);
    expect(requests).toEqual(['/lightningcss-wasm']);

    const exit = await shell.run('npm install lightningcss');
    expect(exit.exitCode).toBe(0);
    const version = async (name: string) =>
      (
        JSON.parse(await pair.vfs.readFileText(`${ROOT}/node_modules/${name}/package.json`)) as {
          version: string;
        }
      ).version;
    expect(await version('lightningcss')).toBe('1.33.0');
    expect(await version('lightningcss-wasm')).toBe('1.33.0');
    expect(
      (
        JSON.parse(await pair.vfs.readFileText(`${ROOT}/package.json`)) as {
          dependencies: Record<string, string>;
        }
      ).dependencies,
    ).toEqual({ lightningcss: '^1.33.0' });
    expect(requests).not.toContain('/1.31.1-never-served.tgz');
  } finally {
    await packages.quiesce();
  }
}, 60_000);
