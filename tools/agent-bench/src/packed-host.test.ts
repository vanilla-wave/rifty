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

function rawAnswer(host: string, path: string): Promise<{ status: number; location?: string }> {
  const [hostname, port] = host.split(':');
  return new Promise((resolve, reject) => {
    const req = request({ host: hostname, port, path }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode ?? 0, location: res.headers.location }));
    });
    req.on('error', reject);
    req.end();
  });
}

const rawGet = async (host: string, path: string) => (await rawAnswer(host, path)).status;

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
  ]) {
    expect.soft(await rawGet(host, path), path).not.toBe(200);
  }
  expect(internal).toEqual([]);
  expect(playground).toEqual([]);
  expect(await rawGet(host, '/npm-registry/@scope/pkg/-/pkg-1.0.0.tgz')).toBe(200);
  expect(playground).toEqual(['/npm-registry/@scope/pkg/-/pkg-1.0.0.tgz']);
});

it('an upstream 3xx reaches the client with its Location and is never followed', async () => {
  const internal: string[] = [];
  const internalHost = await listen(
    createServer((req, res) => {
      internal.push(req.url ?? '');
      res.end('internal');
    }),
  );
  const playgroundHost = await listen(
    createServer((_req, res) => {
      res.writeHead(302, { location: `http://${internalHost}/secret` });
      res.end();
    }),
  );
  const host = await listen(
    createServer(packedHostHandler('/nonexistent-public-root', `http://${playgroundHost}/`)),
  );
  expect(await rawAnswer(host, '/npm-registry/pkg/-/pkg-1.0.0.tgz')).toEqual({
    status: 302,
    location: `http://${internalHost}/secret`,
  });
  expect(internal).toEqual([]);
});
