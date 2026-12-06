/**
 * Opt-in (needs the live registry): npm-client cannot tell replay from live
 * (ADR-0584). One lock-less install of a scoped + transitive graph runs three
 * ways — straight at the registry, through `record`, through `replay` of what
 * was just recorded — and must produce byte-identical trees and lockfiles.
 *
 *     RIFTY_LIVE_REGISTRY=1 pnpm vitest run --project integration registry-replay-identity
 *
 * The upstream comes from `RIFTY_REGISTRY_UPSTREAM` or the repo `.npmrc` (D-004).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RegistryClient, install } from '@riftydev/npm-client';
import { MemoryVfs } from '@riftydev/vfs';
import { afterAll, describe, expect, it } from 'vitest';
import { registryUpstream } from '../../tools/registry/src/registry-config.ts';
import {
  type RegistryHandlerOptions,
  createRegistryHandler,
} from '../../tools/registry/src/registry-handler.ts';
import { mergeJournal } from '../../tools/registry/src/snapshot-store.ts';

const live = process.env.RIFTY_LIVE_REGISTRY !== undefined;
const dependencies = { '@babel/runtime': '^7.26.0', debug: '^4.3.0', 'strip-ansi': '^6.0.0' };
const dir = mkdtempSync(join(tmpdir(), 'rifty-replay-identity-'));
const servers: Server[] = [];

afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
  rmSync(dir, { recursive: true, force: true });
});

async function serve(options: RegistryHandlerOptions): Promise<string> {
  const handler = createRegistryHandler(options);
  const server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Product routing (workbench `proxiedRegistryFetch`): upstream tarball URLs go through the route. */
async function installVia(base: string, upstream: string) {
  const requests: string[] = [];
  const origin = upstream.replace(/\/$/, '');
  const fetch = (url: string, init?: RequestInit) => {
    const routed = url.startsWith(origin) ? base + url.slice(origin.length) : url;
    requests.push(routed.slice(base.length));
    return globalThis.fetch(routed, init);
  };
  const vfs = new MemoryVfs();
  await install('identity', '0.0.0', dependencies, {
    vfs,
    cwd: '/app',
    registry: new RegistryClient({ baseUrl: base, fetch }),
  });
  const files: Record<string, string> = {};
  const walk = async (path: string): Promise<void> => {
    for (const entry of await vfs.readdir(path)) {
      const child = `${path}/${entry.name}`;
      if (entry.isDirectory) await walk(child);
      else files[child] = Buffer.from(await vfs.readFile(child)).toString('base64');
    }
  };
  await walk('/app');
  return { files, requests: [...new Set(requests)].sort() };
}

describe.skipIf(!live)('registry replay identity (opt-in, live registry)', () => {
  it('direct, record and replay installs are byte-identical', async () => {
    const upstream = registryUpstream(process.env);
    const blobDir = join(dir, 'blobs');
    const journalDir = join(dir, 'journal');
    const direct = await installVia(upstream.replace(/\/$/, ''), upstream);
    const recorded = await installVia(
      await serve({ mode: 'record', blobDir, journalDir, upstream }),
      upstream,
    );
    const { manifest, refused } = mergeJournal(
      { version: 1, upstream, entries: {} },
      journalDir,
      blobDir,
    );
    expect(refused).toEqual([]);
    const replayed = await installVia(await serve({ mode: 'replay', blobDir, manifest }), upstream);

    expect(Object.keys(direct.files).length).toBeGreaterThan(10);
    expect(recorded.files).toEqual(direct.files);
    expect(replayed.files).toEqual(direct.files);
    expect(replayed.requests).toEqual(recorded.requests);
    expect(recorded.requests.filter((r) => r.endsWith('.tgz')).length).toBeGreaterThan(3);
  }, 120_000);
});
