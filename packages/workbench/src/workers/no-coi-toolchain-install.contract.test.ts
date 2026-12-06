import { readFile } from 'node:fs/promises';
import { serializePackageJson } from '@riftydev/npm-client';
import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterEach, expect, it, vi } from 'vitest';
import { SyncMirrorVfs } from '../glue/sync-mirror-vfs.ts';
import { installToolchainPackages } from './no-coi-toolchain-install.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  resetSyncMirror();
});

/**
 * The registry answers `dist.tarball` with its own absolute URL. A no-COI install
 * must still fetch every byte through the configured registry route (ADR-0586:
 * a lock lane serves that route; a direct fetch bypasses it, and real npm routes `resolved` through its registry too).
 */
it('no-COI install fetches packuments and tarballs only through the configured registry', async () => {
  const registryUrl = 'https://host.test/npm-registry';
  const upstreamTarball = 'https://registry.npmjs.org/ms/-/ms-2.0.0.tgz';
  const fixtures = new URL('../../../../tests/integration/fixtures/registry/', import.meta.url);
  const ms = JSON.parse(await readFile(new URL('ms-2.0.0.json', fixtures), 'utf8')) as {
    readonly dist: { readonly upstreamIntegrity: string };
  };
  const msTarball = new Uint8Array(await readFile(new URL('ms-2.0.0.tgz', fixtures)));
  const requests: string[] = [];
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requests.push(url);
    if (url === `${registryUrl}/ms`)
      return Response.json({
        name: 'ms',
        'dist-tags': { latest: '2.0.0' },
        versions: {
          '2.0.0': {
            name: 'ms',
            version: '2.0.0',
            dist: { tarball: upstreamTarball, integrity: ms.dist.upstreamIntegrity },
          },
        },
      });
    if (url === `${registryUrl}/ms/-/ms-2.0.0.tgz`) return new Response(msTarball.slice());
    return new Response('not served', { status: 599 });
  });
  const fs = new MemoryFsSync();
  fs.mkdirSync('/project', { recursive: true });
  const manifest = { name: 'consumer', version: '1.0.0', dependencies: { ms: '2.0.0' } };
  fs.writeFileSync(
    '/project/package.json',
    new TextEncoder().encode(serializePackageJson(manifest)),
  );
  const vfs = new SyncMirrorVfs();
  setSyncMirror(fs, { async: vfs });

  const result = await installToolchainPackages({ cwd: '/project', registryUrl }, vfs);

  expect(result.packages).toBe(1);
  expect(requests.filter((url) => !url.startsWith(`${registryUrl}/`))).toEqual([]);
}, 30_000);
