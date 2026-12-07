/** The packed host's `/npm-registry/*` pass-through stays on the playground's route (loopback servers only). */
import { type Server, createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { packedHostHandler } from './packed-host.ts';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => {
      s.closeAllConnections();
      return new Promise((r) => s.close(r));
    }),
  );
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function rawGet(host: string, path: string): Promise<number> {
  const [hostname, port] = host.split(':');
  return new Promise((resolve, reject) => {
    const req = request({ host: hostname, port, path }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end();
  });
}

it('a request-target that names another host never leaves the playground registry; real paths pass', async () => {
  const internal: string[] = [];
  const internalHost = await listen(
    createServer((req, res) => {
      internal.push(req.url ?? '');
      res.end('internal');
    }),
  );
  const playground: string[] = [];
  const playgroundHost = await listen(
    createServer((req, res) => {
      playground.push(req.url ?? '');
      res.end('tarball');
    }),
  );
  const host = await listen(
    createServer(packedHostHandler('/nonexistent-public-root', `http://${playgroundHost}/`)),
  );
  for (const path of [
    `//${internalHost}/npm-registry/x.tgz`,
    `/npm-registry/http://${internalHost}/x.tgz`,
    `/npm-registry/\\\\${internalHost}/x.tgz`,
    '/npm-registry/../x.tgz',
  ]) {
    expect.soft(await rawGet(host, path), path).not.toBe(200);
  }
  expect(internal).toEqual([]);
  expect(playground).toEqual([]);
  expect(await rawGet(host, '/npm-registry/@scope/pkg/-/pkg-1.0.0.tgz')).toBe(200);
  expect(playground).toEqual(['/npm-registry/@scope/pkg/-/pkg-1.0.0.tgz']);
});
