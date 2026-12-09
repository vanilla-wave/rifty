/**
 * A guest `http.request` to the outside goes through the host `fetch`, which
 * decodes `gzip`/`br` bodies before rifty sees them. The guest is shown such a
 * body without `content-encoding` and the coded `content-length` (compat
 * `http.md`), so a client that honours the headers decodes once. Real egress: a
 * real HTTP server on this host, reached at a non-loopback address (loopback
 * stays in the port registry), from the same guest program in Node and in rifty
 * on the Node host. A declared difference, not parity: Node gets the coded bytes.
 * The npm-shaped guests: npm's own fetcher (original minipass-fetch 4.0.1
 * tarballs) and got 11.8.6, whose `@szmarczak/http-timer` reads the request's
 * `'socket'` (`util.types.isProxy(socket)`) and times every phase.
 */
import { type Server, createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { npmTreeFiles } from '../../src/npm-tree-files.ts';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const JSON_BODY = Buffer.from(JSON.stringify({ hello: 'x'.repeat(400) }));
const BR_HEAD = brotliCompressSync(JSON_BODY).subarray(0, 2).toString('hex');

function hostAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const info of list ?? []) {
      if (info.family === 'IPv4' && !info.internal) return info.address;
    }
  }
  throw new Error(
    'no non-loopback IPv4 interface: the fetch egress route needs a non-loopback host',
  );
}

let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    const coded = (encoding: string, body: Buffer): void => {
      res.writeHead(200, {
        'content-type': 'application/json',
        'content-encoding': encoding,
        'content-length': body.length,
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (req.url === '/gzip') coded('gzip', gzipSync(JSON_BODY));
    else if (req.url === '/plain') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON_BODY);
    } else if (req.url === '/br') coded('br', brotliCompressSync(JSON_BODY));
    // A coding no fetch host decodes: the bytes and both headers arrive as sent.
    else if (req.url === '/passthrough') coded('x-custom', JSON_BODY);
    else if (req.url === '/no-content') {
      res.writeHead(204, { 'content-encoding': 'gzip' });
      res.end();
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  const address = hostAddress();
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const listening = server.address();
  if (listening === null || typeof listening === 'string') throw new Error('server has no port');
  base = `http://${address}:${listening.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function guest(url: string): ParityCase {
  return {
    kind: 'http',
    code: `
      const http = require('node:http');
      const zlib = require('node:zlib');
      const hold = setInterval(() => {}, 1000);
      const get = (path, method) => new Promise((resolve) => {
        const req = http.request(${JSON.stringify(url)} + path, { method, headers: { 'accept-encoding': 'gzip, br' } });
        // minipass-fetch's shape: wait for 'socket', read the trailers on 'end'.
        let socket = false;
        req.once('socket', () => (socket = true));
        req.on('response', (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const raw = Buffer.concat(chunks);
            const ce = res.headers['content-encoding'];
            const cl = res.headers['content-length'];
            // A plain client: decode what the headers announce, nothing else.
            const body = raw.length === 0 ? raw : ce === 'gzip' ? zlib.gunzipSync(raw) : ce === 'br' ? zlib.brotliDecompressSync(raw) : raw;
            resolve(method + ' ' + path + ': ' + res.statusCode + ' ce=' + ce +
              ' cl=' + (cl === undefined ? 'none' : cl === String(raw.length) ? 'body length' : 'other') +
              ' wire=' + raw.subarray(0, 2).toString('hex') + ' text=' + body.toString().slice(0, 12) +
              ' trailers=' + JSON.stringify(res.trailers) + ' socket=' + socket);
          });
        });
        req.on('error', (e) => resolve(method + ' ' + path + ': error ' + e.code + ' ' + e.message));
        req.end();
      });
      (async () => {
        for (const [path, method] of [['/gzip', 'GET'], ['/br', 'GET'], ['/passthrough', 'GET'], ['/gzip', 'HEAD'], ['/no-content', 'GET']]) {
          console.log(await get(path, method));
        }
        clearInterval(hold);
      })();
    `,
  };
}

const MINIPASS_FETCH = new URL('../../fixtures/npm/minipass-fetch/', import.meta.url);

function minipassFetchGuest(url: string): ParityCase {
  return {
    kind: 'http',
    setup: { files: npmTreeFiles(MINIPASS_FETCH, 'tree') },
    code: `
      const fetch = require('minipass-fetch');
      (async () => {
        for (const path of ['/gzip', '/plain']) {
          try {
            const res = await fetch(${JSON.stringify(url)} + path);
            const json = await res.json();
            console.log(path, res.status, 'hello.length=' + json.hello.length);
          } catch (e) {
            console.log(path, 'error', e.code, e.message);
          }
        }
      })();
    `,
  };
}

const GOT = new URL('../../fixtures/npm/got/', import.meta.url);

function gotGuest(url: string): ParityCase {
  return {
    kind: 'http',
    setup: { files: npmTreeFiles(GOT, 'tree') },
    code: `
      const got = require('got');
      (async () => {
        for (const path of ['/gzip', '/plain']) {
          try {
            const res = await got(${JSON.stringify(url)} + path, { retry: 0 });
            const json = JSON.parse(res.body);
            console.log(path, res.statusCode, 'hello.length=' + json.hello.length, 'total=' + typeof res.timings.phases.total);
          } catch (e) {
            console.log(path, 'error', e.code, e.message);
          }
        }
      })();
    `,
  };
}

describe('guest http.request over the host fetch: a decoded body is not announced as coded', () => {
  it('Node gets the coded bytes; rifty gets the decoded body without content-encoding/content-length', async () => {
    const program = guest(base);
    const node = await runInNode(program);
    const rifty = await runInRifty(program);
    expect(node.trim().split('\n')).toEqual([
      'GET /gzip: 200 ce=gzip cl=body length wire=1f8b text={"hello":"xx trailers={} socket=true',
      `GET /br: 200 ce=br cl=body length wire=${BR_HEAD} text={"hello":"xx trailers={} socket=true`,
      'GET /passthrough: 200 ce=x-custom cl=body length wire=7b22 text={"hello":"xx trailers={} socket=true',
      'HEAD /gzip: 200 ce=gzip cl=other wire= text= trailers={} socket=true',
      'GET /no-content: 204 ce=gzip cl=none wire= text= trailers={} socket=true',
    ]);
    expect(rifty.trim().split('\n')).toEqual([
      'GET /gzip: 200 ce=undefined cl=none wire=7b22 text={"hello":"xx trailers={} socket=true',
      'GET /br: 200 ce=undefined cl=none wire=7b22 text={"hello":"xx trailers={} socket=true',
      'GET /passthrough: 200 ce=x-custom cl=body length wire=7b22 text={"hello":"xx trailers={} socket=true',
      'HEAD /gzip: 200 ce=gzip cl=other wire= text= trailers={} socket=true',
      'GET /no-content: 204 ce=gzip cl=none wire= text= trailers={} socket=true',
    ]);
  });
});

describe('npm-shaped guest over the host fetch: minipass-fetch decodes once', () => {
  it('reads a gzip and a plain JSON body as Node does', async () => {
    const program = minipassFetchGuest(base);
    const expected = ['/gzip 200 hello.length=400', '/plain 200 hello.length=400'];
    expect((await runInNode(program)).trim().split('\n')).toEqual(expected);
    expect((await runInRifty(program)).trim().split('\n')).toEqual(expected);
  });
});

describe('npm-shaped guest over the host fetch: got 11 decodes once', () => {
  it('reads a gzip and a plain JSON body as Node does, with its phase timings', async () => {
    const program = gotGuest(base);
    const expected = [
      '/gzip 200 hello.length=400 total=number',
      '/plain 200 hello.length=400 total=number',
    ];
    expect((await runInNode(program)).trim().split('\n')).toEqual(expected);
    expect((await runInRifty(program)).trim().split('\n')).toEqual(expected);
  });
});
