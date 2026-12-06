import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  fetchPresetLock,
  parsePresetDeepLink,
  presetLockUrl,
  withoutPresetDeepLink,
} from './preset-deep-link.ts';

describe('parsePresetDeepLink', () => {
  it('reads preset id + autorun from ?preset=real-vite&autorun=1', () => {
    expect(parsePresetDeepLink('?preset=real-vite&autorun=1')).toEqual({
      presetId: 'real-vite',
      autorun: true,
    });
  });

  it('autorun defaults OFF without an explicit truthy flag', () => {
    expect(parsePresetDeepLink('?preset=real-vite')).toEqual({
      presetId: 'real-vite',
      autorun: false,
    });
  });

  it('accepts autorun=true as well as =1', () => {
    expect(parsePresetDeepLink('?preset=real-vite&autorun=true').autorun).toBe(true);
  });

  it('autorun=0 / other values stay OFF', () => {
    expect(parsePresetDeepLink('?preset=real-vite&autorun=0').autorun).toBe(false);
    expect(parsePresetDeepLink('?preset=real-vite&autorun=yes').autorun).toBe(false);
  });

  it('autorun is meaningless without a preset', () => {
    expect(parsePresetDeepLink('?autorun=1')).toEqual({ presetId: undefined, autorun: false });
  });

  it('empty / missing preset → undefined', () => {
    expect(parsePresetDeepLink('')).toEqual({ presetId: undefined, autorun: false });
    expect(parsePresetDeepLink('?preset=')).toEqual({ presetId: undefined, autorun: false });
  });

  it('tolerates a leading "?" being absent', () => {
    expect(parsePresetDeepLink('preset=real-vite&autorun=1')).toEqual({
      presetId: 'real-vite',
      autorun: true,
    });
  });
});

describe('?lock= (ADR-0586)', () => {
  const ORIGIN = 'https://play.test';

  it('is read only next to a preset', () => {
    expect(parsePresetDeepLink('?preset=hono-api&lock=/a.json').lock).toBe('/a.json');
    expect(parsePresetDeepLink('?preset=hono-api&lock=').lock).toBe('');
    expect(parsePresetDeepLink('?preset=hono-api')).not.toHaveProperty('lock');
    expect(parsePresetDeepLink('?lock=/a.json')).not.toHaveProperty('lock');
  });

  it('resolves a single-slash path on the page origin', () => {
    expect(presetLockUrl('/a', ORIGIN)).toBe('https://play.test/a');
    expect(presetLockUrl('/__e2e-fixtures/p/package-lock.json?x=1', ORIGIN)).toBe(
      'https://play.test/__e2e-fixtures/p/package-lock.json?x=1',
    );
  });

  it.each([
    ['protocol-relative', '//evil.test/a'],
    ['backslash host', '/\\evil.test/a'],
    ['tab-stripped to //', '/\t/evil.test/a'],
    ['absolute URL', 'https://x.test/a'],
    ['same-origin absolute URL', 'https://play.test/a'],
    ['javascript:', 'javascript:alert(1)'],
    ['relative path', 'a.json'],
    ['empty', ''],
  ])('refuses a %s value', (_name, lock) => {
    expect(() => presetLockUrl(lock, ORIGIN)).toThrow(
      `lock= must be a same-origin path starting with one "/": ${JSON.stringify(lock)}`,
    );
  });
});

describe('fetchPresetLock over real HTTP', () => {
  let server: Server;
  let origin: string;
  let other: string;
  const otherRequests: (string | undefined)[] = [];
  let otherServer: Server;
  const requests: { url: string | undefined; cacheControl: string | undefined }[] = [];

  beforeAll(async () => {
    otherServer = createServer((req, res) => {
      otherRequests.push(req.url);
      res.writeHead(200, { 'access-control-allow-origin': '*' }).end('{"lockfileVersion":3}');
    });
    await new Promise<void>((resolve) => otherServer.listen(0, '127.0.0.1', resolve));
    other = `http://127.0.0.1:${String((otherServer.address() as AddressInfo).port)}`;
    server = createServer((req, res) => {
      requests.push({ url: req.url, cacheControl: req.headers['cache-control'] });
      if (req.url === '/lock.json') res.end('{"lockfileVersion":3}');
      else if (req.url === '/spa') res.end('<!doctype html><html></html>');
      else if (req.url === '/away') res.writeHead(302, { location: `${other}/lock.json` }).end();
      else res.writeHead(404).end('not found');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => otherServer.close(() => resolve()));
  });

  it('returns the body of a same-origin 200, fetched no-store', async () => {
    requests.length = 0;
    await expect(fetchPresetLock('/lock.json', { origin }, fetch)).resolves.toBe(
      '{"lockfileVersion":3}',
    );
    expect(requests).toEqual([{ url: '/lock.json', cacheControl: 'no-cache' }]);
  });

  it('rejects a non-200 answer', async () => {
    await expect(
      fetchPresetLock('/__e2e-fixtures/preset-locks/hono-api/package-lock.json', { origin }, fetch),
    ).rejects.toThrow(
      `lock=/__e2e-fixtures/preset-locks/hono-api/package-lock.json (${origin}/__e2e-fixtures/preset-locks/hono-api/package-lock.json) answered HTTP 404`,
    );
  });

  it('names lock= and the URL when the body is not JSON (deploy SPA fallback)', async () => {
    await expect(fetchPresetLock('/spa', { origin }, fetch)).rejects.toThrow(
      `lock=/spa (${origin}/spa) is not an npm package-lock: not JSON`,
    );
  });

  it('refuses a redirect, so a same-origin path cannot land on another origin', async () => {
    otherRequests.length = 0;
    await expect(fetchPresetLock('/away', { origin }, fetch)).rejects.toThrow(
      `lock=/away (${origin}/away) could not be fetched: TypeError: fetch failed`,
    );
    expect(otherRequests).toEqual([]);
  });

  it('rejects a network error', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const gone = `http://127.0.0.1:${String((closed.address() as AddressInfo).port)}`;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    await expect(fetchPresetLock('/lock.json', { origin: gone }, fetch)).rejects.toThrow(
      `lock=/lock.json (${gone}/lock.json) could not be fetched: TypeError: fetch failed`,
    );
  });

  it('refuses a cross-origin value before any request', async () => {
    requests.length = 0;
    await expect(fetchPresetLock(`${origin}/lock.json`, { origin }, fetch)).rejects.toThrow(
      'same-origin path',
    );
    expect(requests).toEqual([]);
  });
});

describe('withoutPresetDeepLink', () => {
  it('drops preset, autorun and lock; keeps the rest', () => {
    expect(
      withoutPresetDeepLink('https://play.test/app/?preset=hono-api&lock=/l.json&autorun=1&x=1#h'),
    ).toBe('https://play.test/app/?x=1#h');
    expect(withoutPresetDeepLink('https://play.test/?preset=hono-api&lock=/l.json')).toBe(
      'https://play.test/',
    );
  });
});
