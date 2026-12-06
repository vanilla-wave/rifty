/**
 * Rifty's npm client through the lock-lane route (ADR-0586): a committed lock
 * installs with zero metadata requests; a lock that no longer satisfies
 * package.json asks for metadata and goes red naming the key. The registry is
 * a local HTTP server (egress is the mocked boundary); route, lane start and
 * installer are the shipped ones. Tarball bytes vs the lock's integrity:
 * lane start (tools/registry fault test) and EINTEGRITY in the client
 * (packages/npm-client installer-pipeline.test.ts, lockfile fast path).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RegistryClient, install } from '@riftydev/npm-client';
import { MemoryVfs } from '@riftydev/vfs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { makePackageTarball } from '../../packages/npm-client/src/_test-fixtures/tar-builder.ts';
import {
  type LocalRegistry,
  startRegistryServer,
} from '../../tools/registry/src/registry-server.ts';

let dir: string;
let upstream: Server;
let upstreamOrigin: string;
let registry: LocalRegistry | undefined;
const hits: string[] = [];
const files = new Map<string, Uint8Array>();

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rifty-lock-route-'));
  hits.length = 0;
  files.clear();
  upstream = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    const body = files.get(req.url ?? '');
    if (body === undefined) return void res.writeHead(404).end('{"error":"Not found"}');
    res.writeHead(200).end(body);
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamOrigin = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await registry?.close();
  registry = undefined;
  upstream.closeAllConnections();
  await new Promise((resolve) => upstream.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

/** An npm-shaped lock for `express-lite@1.0.0`, committed under the lane's lock roots. */
async function committedLock() {
  const bytes = await makePackageTarball('express-lite', '1.0.0');
  files.set('/express-lite/-/express-lite-1.0.0.tgz', bytes);
  const lock = {
    name: 'app',
    version: '1.0.0',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': { name: 'app', version: '1.0.0', dependencies: { 'express-lite': '^1.0.0' } },
      'node_modules/express-lite': {
        version: '1.0.0',
        resolved: `${upstreamOrigin}/express-lite/-/express-lite-1.0.0.tgz`,
        integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
      },
    },
  };
  const root = join(dir, 'locks', 'app');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify(lock));
  return lock;
}

async function lockLane() {
  writeFileSync(join(dir, 'allowlist.json'), '{"packuments":{}}');
  registry = await startRegistryServer(
    {
      RIFTY_REGISTRY: 'lock',
      RIFTY_REGISTRY_UPSTREAM: `${upstreamOrigin}/`,
      RIFTY_REGISTRY_REFUSALS: join(dir, 'refusals.jsonl'),
    },
    {
      lockRoots: [join(dir, 'locks')],
      cacheDir: join(dir, 'cache'),
      allowlistPath: join(dir, 'allowlist.json'),
    },
  );
  hits.length = 0;
  const base = registry.url.replace(/\/$/, '');
  // The product glue (workbench registry-fetch) routes a lock's upstream `resolved` through the proxy.
  return new RegistryClient({
    baseUrl: base,
    maxRetries: 0,
    fetch: (url, init) => fetch(url.replace(upstreamOrigin, base), init),
  });
}

async function project(dependencies: Record<string, string>, lock: object) {
  const vfs = new MemoryVfs();
  await vfs.mkdir('/app', { recursive: true });
  await vfs.writeFile(
    '/app/package.json',
    JSON.stringify({ name: 'app', version: '1.0.0', dependencies }),
  );
  await vfs.writeFile('/app/package-lock.json', JSON.stringify(lock));
  return vfs;
}

it('a committed lock installs through the lock route with zero metadata requests', async () => {
  const lock = await committedLock();
  const client = await lockLane();
  const vfs = await project({ 'express-lite': '^1.0.0' }, lock);
  const result = await install({ vfs, cwd: '/app', registry: client });
  expect(result.packages.map((p) => `${p.name}@${p.version}`)).toEqual(['express-lite@1.0.0']);
  expect(await vfs.exists('/app/node_modules/express-lite/package.json')).toBe(true);
  expect(hits).toEqual([]); // served from the verified lane-start cache
});

it('a lock that no longer satisfies package.json asks for metadata and is red naming the key', async () => {
  const lock = await committedLock();
  const client = await lockLane();
  const vfs = await project({ 'express-lite': '^2.0.0' }, lock);
  await expect(install({ vfs, cwd: '/app', registry: client })).rejects.toThrow(
    /express-lite.*410/,
  );
  expect(hits).toEqual([]);
  expect(readFileSync(join(dir, 'refusals.jsonl'), 'utf8')).toContain(
    '"kind":"metadata","key":"GET /express-lite"',
  );
});
