/**
 * An npm-written lock's trigger pin (ADR-0361: at replay the version authority is the PIN).
 * Locks: real npm 11.17.0 / Node v24.16.0 output (`internal/shadow/fixtures/npm-11-trigger-pin/`,
 * 2026-12-08): `npm install --package-lock-only` of root `esbuild` `0.28.0` then `^0.28.0` (pin kept),
 * `^0.28.0`, `0.25.12`, `lightningcss ^1.32.0`, `lightningcss` `1.31.1` then `^1.30.0` (pin kept), and
 * no dependencies.
 * Oracle, same toolchain: `npm ci` of `esbuild-0.28.0-under-caret` installs esbuild 0.28.0 although
 * 0.28.2 is in range; `npm install` of the stale `esbuild-0.25.12-exact` lock under `^0.28.0`
 * re-resolves to the newest in range (`npm ci` refuses it: EUSAGE, out of sync) — output recorded in
 * `esbuild-0.25.12-exact/npm-oracle.json`, which the stale-pin row reads.
 * Registry: esbuild-wasm 0.25.12 / 0.28.0 / 0.28.2 upstream tarballs, latest 0.28.2;
 * lightningcss-wasm 1.32.0 / 1.33.0 upstream tarballs; 1.31.1 manifest-only where named (never fetched).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ShadowRuntimeTier } from '@riftydev/shadow-registry/internal';
import { MemoryVfs } from '@riftydev/vfs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closureHashOf } from './closure-hash.ts';
import { EDDY_BUNDLE_FORMAT, packEddyBundle } from './eddy-bundle.ts';
import { install } from './installer.ts';
import { RegistryClient, type VersionManifest } from './registry.ts';
import { extractTarGz } from './unpacker.ts';

const root = '/project';
const tarballFiles: Record<string, string> = {
  '0.25.12':
    '../../../tests/integration/fixtures/registry/esbuild-upstream/esbuild-wasm-0.25.12.tgz',
  '0.28.0':
    '../../../tests/integration/fixtures/registry/rollup-companions/packages/esbuild-wasm-0.28.0.tgz',
  '0.28.2': '../../../tests/integration/fixtures/registry/esbuild-upstream/esbuild-wasm-0.28.2.tgz',
};

async function upstream(unpublished: readonly string[] = []) {
  const entries = await Promise.all(
    Object.entries(tarballFiles)
      .filter(([version]) => !unpublished.includes(version))
      .map(async ([version, location]) => {
        const bytes = readFileSync(new URL(location, import.meta.url));
        const manifest = JSON.parse(
          new TextDecoder().decode((await extractTarGz(bytes))['package.json']),
        ) as VersionManifest;
        return {
          version,
          bytes,
          manifest: {
            ...manifest,
            dist: {
              tarball: `https://upstream-fixture.test/esbuild-wasm-${version}.tgz`,
              integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
            },
          },
        };
      }),
  );
  const requests: string[] = [];
  const registry = new RegistryClient({
    baseUrl: 'https://upstream-fixture.test',
    fetch: async (input) => {
      const path = new URL(input).pathname;
      requests.push(path);
      const entry = entries.find(({ version }) => path === `/esbuild-wasm-${version}.tgz`);
      if (entry) return new Response(new Uint8Array(entry.bytes));
      if (path !== '/esbuild-wasm') throw new Error(`Unexpected registry request ${path}`);
      return Response.json({
        name: 'esbuild-wasm',
        'dist-tags': { latest: '0.28.2' },
        versions: Object.fromEntries(entries.map((entry) => [entry.version, entry.manifest])),
      });
    },
  });
  return { registry, requests };
}

const npmLock = (fixture: string): string =>
  readFileSync(
    new URL(
      `./internal/shadow/fixtures/npm-11-trigger-pin/${fixture}/package-lock.json`,
      import.meta.url,
    ),
    'utf8',
  );

/** `manifestOnly`: versions in the packument (1.33.0's manifest renumbered) whose tarball is never served. */
async function lightningcssUpstream(manifestOnly: readonly string[] = []) {
  const entries = await Promise.all(
    ['1.32.0', '1.33.0'].map(async (version) => {
      const bytes = readFileSync(
        new URL(
          `../../../tools/shadow-registry/src/fixtures/lightningcss-wasm-${version}.tgz`,
          import.meta.url,
        ),
      );
      const manifest = JSON.parse(
        new TextDecoder().decode((await extractTarGz(bytes))['package.json']),
      ) as VersionManifest;
      return {
        version,
        bytes,
        manifest: {
          ...manifest,
          dist: {
            tarball: `https://upstream-fixture.test/lightningcss-wasm-${version}.tgz`,
            integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
          },
        },
      };
    }),
  );
  return new RegistryClient({
    baseUrl: 'https://upstream-fixture.test',
    fetch: async (input) => {
      const path = new URL(input).pathname;
      const entry = entries.find(({ version }) => path === `/lightningcss-wasm-${version}.tgz`);
      if (entry) return new Response(new Uint8Array(entry.bytes));
      if (path !== '/lightningcss-wasm') throw new Error(`Unexpected registry request ${path}`);
      return Response.json({
        name: 'lightningcss-wasm',
        'dist-tags': { latest: '1.33.0' },
        versions: Object.fromEntries([
          ...manifestOnly.map((version) => [
            version,
            {
              ...entries[1]!.manifest,
              version,
              dist: {
                ...entries[1]!.manifest.dist,
                tarball: `https://upstream-fixture.test/${version}-never-served.tgz`,
              },
            },
          ]),
          ...entries.map((entry) => [entry.version, entry.manifest]),
        ]),
      });
    },
  });
}

async function replay(
  lock: string | null,
  range: string,
  runtimeTier: ShadowRuntimeTier,
  unpublished: readonly string[] = [],
  updateNames?: readonly string[],
  resolverUrl?: string,
) {
  const vfs = new MemoryVfs();
  await vfs.mkdir(root, { recursive: true });
  await vfs.writeFile(
    `${root}/package.json`,
    JSON.stringify({
      name: 'locked-trigger',
      version: '1.0.0',
      private: true,
      dependencies: { esbuild: range },
    }),
  );
  if (lock !== null) await vfs.writeFile(`${root}/package-lock.json`, lock);
  const { registry, requests } = await upstream(unpublished);
  const result = await install({
    vfs,
    cwd: root,
    registry,
    runtimeTier,
    updateNames,
    resolverUrl,
  });
  const version = async (name: string) =>
    (
      JSON.parse(
        new TextDecoder().decode(await vfs.readFile(`${root}/node_modules/${name}/package.json`)),
      ) as { version: string }
    ).version;
  return {
    vfs,
    result,
    requests,
    installed: { esbuild: await version('esbuild'), 'esbuild-wasm': await version('esbuild-wasm') },
    locked: {
      esbuild: result.lockfile.packages['node_modules/esbuild']?.version,
      'esbuild-wasm': result.lockfile.packages['node_modules/esbuild-wasm']?.version,
    },
  };
}

const both = (version: string) => ({ esbuild: version, 'esbuild-wasm': version });

/** A resolver bundle for the fresh `^0.28.0` resolution (0.28.2), as an Eddy resolver answers it. */
async function freshEddyBundle(): Promise<Uint8Array> {
  const { lockfile } = (await replay(null, '^0.28.0', 'coi')).result;
  const members = Object.values(lockfile.packages).flatMap((entry) => {
    const version = Object.keys(tarballFiles).find(
      (v) => entry.resolved === `https://upstream-fixture.test/esbuild-wasm-${v}.tgz`,
    );
    if (version === undefined || !entry.integrity) return [];
    return [
      {
        entry: {
          file: `tarballs/esbuild-wasm-${version}.tgz`,
          name: 'esbuild-wasm',
          version,
          integrity: entry.integrity,
        },
        bytes: new Uint8Array(readFileSync(new URL(tarballFiles[version]!, import.meta.url))),
      },
    ];
  });
  const unique = [...new Map(members.map((t) => [t.entry.file, t])).values()];
  return packEddyBundle({
    manifest: {
      format: EDDY_BUNDLE_FORMAT,
      npmClientVersion: '0.1.0-contract',
      asOf: {
        resolvedAt: '2026-12-08T00:00:00.000Z',
        registry: 'https://upstream-fixture.test',
        closureHash: await closureHashOf(lockfile),
      },
      tarballs: unique.map(({ entry }) => entry),
    },
    lockfileText: JSON.stringify(lockfile),
    tarballs: unique,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('COI: an npm lock replays its esbuild pin through the range twin', () => {
  it('pin below the range maximum (0.28.0 under ^0.28.0, 0.28.2 published) installs 0.28.0, as npm ci does', async () => {
    const run = await replay(npmLock('esbuild-0.28.0-under-caret'), '^0.28.0', 'coi');
    expect(run.installed).toEqual(both('0.28.0'));
    expect(run.locked).toEqual(both('0.28.0'));
    expect(run.requests).toEqual(['/esbuild-wasm', '/esbuild-wasm-0.28.0.tgz']);
  });

  it('a pin whose twin version is not published is refused by name, never moved to another version', async () => {
    await expect(
      replay(npmLock('esbuild-0.28.0-under-caret'), '^0.28.0', 'coi', ['0.28.0']),
    ).rejects.toThrow(
      'Not implemented: esbuild.version (esbuild@0.28.0 is pinned by package-lock.json; its twin esbuild-wasm@0.28.0 is not published)',
    );
  });

  it('pin at the range maximum installs that pin (unchanged)', async () => {
    const run = await replay(npmLock('esbuild-0.28.2-under-caret'), '^0.28.0', 'coi');
    expect(run.installed).toEqual(both('0.28.2'));
    expect(run.locked).toEqual(both('0.28.2'));
  });

  it('a stale pin outside the edge range re-resolves the edge, as npm install does (unchanged)', async () => {
    // rifty `install()` is npm install (lock kept where in sync, re-resolved where stale), not npm ci.
    const oracle = JSON.parse(
      readFileSync(
        new URL(
          './internal/shadow/fixtures/npm-11-trigger-pin/esbuild-0.25.12-exact/npm-oracle.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as {
      'npm ci --ignore-scripts': { stderr: string[] };
      'npm install --ignore-scripts': { installed: string; locked: string };
    };
    expect(oracle['npm ci --ignore-scripts'].stderr[0]).toBe('npm error code EUSAGE');
    const npmInstall = oracle['npm install --ignore-scripts'];
    const run = await replay(npmLock('esbuild-0.25.12-exact'), '^0.28.0', 'coi');
    expect(run.installed).toEqual(both(npmInstall.installed));
    expect(run.locked).toEqual(both(npmInstall.locked));
  });

  it('`npm update esbuild` re-resolves past the pin (unchanged)', async () => {
    const run = await replay(
      npmLock('esbuild-0.28.0-under-caret'),
      '^0.28.0',
      'coi',
      [],
      ['esbuild'],
    );
    expect(run.installed).toEqual(both('0.28.2'));
  });

  it('a lock without the trigger resolves the edge fresh (unchanged)', async () => {
    const run = await replay(npmLock('no-dependencies'), '^0.28.0', 'coi');
    expect(run.installed).toEqual(both('0.28.2'));
  });

  it('with an Eddy resolver configured, the pin still wins: the lock preempts the fresh bundle', async () => {
    const bundle = await freshEddyBundle();
    const resolver = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(bundle as unknown as BodyInit));
    const run = await replay(
      npmLock('esbuild-0.28.0-under-caret'),
      '^0.28.0',
      'coi',
      [],
      undefined,
      'https://eddy.test/resolve',
    );
    expect(run.installed).toEqual(both('0.28.0'));
    expect(run.locked).toEqual(both('0.28.0'));
    expect(run.result.source).toBe('standard');
    expect(resolver).not.toHaveBeenCalled();
  });

  it("rifty's own lock of that replay replays with no packument read (unchanged)", async () => {
    const first = await replay(npmLock('esbuild-0.28.0-under-caret'), '^0.28.0', 'coi');
    const lock = new TextDecoder().decode(await first.vfs.readFile(`${root}/package-lock.json`));
    const again = await replay(lock, '^0.28.0', 'coi');
    expect(again.installed).toEqual(both('0.28.0'));
    expect(again.requests).toEqual(['/esbuild-wasm-0.28.0.tgz']);
    expect(again.result.lockfile).toEqual(first.result.lockfile);
  });
});

describe('no-COI: the fixed recipe replaces an npm lock pin with 0.28.0 (declared ceiling, compat ⚠️)', () => {
  it.each([
    ['esbuild-0.28.0-under-caret', 'pin 0.28.0'],
    ['esbuild-0.28.2-under-caret', 'pin 0.28.2 (declared ceiling: installed as 0.28.0)'],
    ['esbuild-0.25.12-exact', 'stale pin 0.25.12 outside ^0.28.0'],
    ['no-dependencies', 'no trigger entry'],
  ])('%s — %s', async (fixture) => {
    const run = await replay(npmLock(fixture), '^0.28.0', 'no-coi');
    expect(run.installed).toEqual(both('0.28.0'));
    expect(run.locked).toEqual(both('0.28.0'));
  });
});

async function lightningcssProject(fixture: string, range: string) {
  const vfs = new MemoryVfs();
  await vfs.mkdir(root, { recursive: true });
  await vfs.writeFile(
    `${root}/package.json`,
    JSON.stringify({
      name: 'locked-trigger',
      version: '1.0.0',
      private: true,
      dependencies: { lightningcss: range },
    }),
  );
  await vfs.writeFile(`${root}/package-lock.json`, npmLock(fixture));
  return vfs;
}

async function lightningcssReplay(
  fixture: string,
  runtimeTier: ShadowRuntimeTier,
  range = '^1.32.0',
  updateNames?: readonly string[],
) {
  const vfs = await lightningcssProject(fixture, range);
  const result = await install({
    vfs,
    cwd: root,
    registry: await lightningcssUpstream(),
    runtimeTier,
    updateNames,
  });
  expect(await vfs.exists(`${root}/node_modules/lightningcss-wasm/lightningcss_node.wasm`)).toBe(
    true,
  );
  return {
    lightningcss: result.lockfile.packages['node_modules/lightningcss']?.version,
    'lightningcss-wasm': result.lockfile.packages['node_modules/lightningcss-wasm']?.version,
  };
}

describe('COI: an npm lock replays its lightningcss pin through the range twin', () => {
  it.each([
    ['lightningcss-1.32.0-under-caret', '1.32.0'],
    ['lightningcss-1.33.0-under-caret', '1.33.0'],
  ])('%s installs %s', async (fixture, version) => {
    expect(await lightningcssReplay(fixture, 'coi')).toEqual({
      lightningcss: version,
      'lightningcss-wasm': version,
    });
  });
});

// npm 11.17.0 pins 1.31.1 under ^1.30.0. The twins COI runs are the lightningcss-wasm internals
// shim's proven range ^1.32.0; before the range recipe this pin was installed as 1.32.0.
describe('COI: an npm lock pin outside the proven twin range ^1.32.0', () => {
  it('1.31.1 under ^1.30.0 is refused by name, nothing written, never moved to another version', async () => {
    const vfs = await lightningcssProject('lightningcss-1.31.1-under-caret', '^1.30.0');
    const outcome = await install({
      vfs,
      cwd: root,
      registry: await lightningcssUpstream(['1.31.1']),
      runtimeTier: 'coi',
    }).then(
      () => 'installed',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(outcome).toBe(
      'Not implemented: shadow-registry.lightningcss@1.31.1 (internals shim is proven for lightningcss-wasm@^1.32.0 only — see docs/public/compat/incompatible-packages.md)',
    );
    expect(await vfs.exists(`${root}/node_modules`)).toBe(false);
    expect(await vfs.readFile(`${root}/package-lock.json`)).toEqual(
      new TextEncoder().encode(npmLock('lightningcss-1.31.1-under-caret')),
    );
  });

  it('naming the trigger (`npm install lightningcss` passes it as updateNames) re-resolves the range past the pin: 1.33.0', async () => {
    expect(
      await lightningcssReplay('lightningcss-1.31.1-under-caret', 'coi', '^1.30.0', [
        'lightningcss',
      ]),
    ).toEqual({ lightningcss: '1.33.0', 'lightningcss-wasm': '1.33.0' });
  });
});

describe('no-COI: the fixed lightningcss recipe replaces an npm lock pin with 1.32.0 (declared ceiling, compat ⚠️)', () => {
  it('npm pins 1.33.0 under ^1.32.0 (Vite 8.0.16) — installed as 1.32.0', async () => {
    expect(await lightningcssReplay('lightningcss-1.33.0-under-caret', 'no-coi')).toEqual({
      lightningcss: '1.32.0',
      'lightningcss-wasm': '1.32.0',
    });
  });
});
