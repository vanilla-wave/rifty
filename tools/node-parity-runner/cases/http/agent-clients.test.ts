/**
 * Acceptance (ADR-0600): npm clients passing a plain `http.Agent`/`https.Agent`
 * — got 11.8.6 `agent: {http, https}`, axios 1.13.2 `httpAgent`/`httpsAgent`,
 * node-fetch 2.7.0 `agent` — from original tarballs, over the fetch egress to a
 * real server on this host's non-loopback address, in Node and in rifty.
 * Shapes: GET with a body, conditional GET (304), POST with a body, a
 * keep-alive sequence, 15 at once under `maxSockets: 4` (the agent's queue: the
 * server sees at most 4 in flight), and an https request through the
 * `https.Agent` to a closed port (no https server reachable from both runtimes
 * without a TLS option rifty refuses). Equal to Node but the declared: the pool
 * (rifty keeps none, ADR-0600 §3) and node-fetch's bodies (its response body
 * is not `instanceof Stream` in rifty, so node-fetch stringifies it; agent or
 * not — backlog `runtime-js/stream-classes-skip-legacy-stream`).
 */
import { type Server, createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { npmTreeFiles } from '../../src/npm-tree-files.ts';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

function hostAddress(): string {
  for (const list of Object.values(networkInterfaces()))
    for (const info of list ?? [])
      if (info.family === 'IPv4' && !info.internal) return info.address;
  throw new Error('no non-loopback IPv4 interface: the egress route needs one');
}

let server: Server;
let base: string;
let dead: string;
let active = 0;
let most = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      if (req.url === '/text') res.end(`text conn=${req.headers.connection}`);
      else if (req.url === '/etag') {
        const fresh = req.headers['if-none-match'] === '"v1"';
        res.writeHead(fresh ? 304 : 200, { etag: '"v1"' });
        res.end(fresh ? undefined : 'tagged');
      } else if (req.url === '/echo')
        res.end(`${req.method} ${req.headers['content-length']} ${body}`);
      else if (req.url === '/slow') {
        active++;
        most = Math.max(most, active);
        setTimeout(() => {
          active--;
          res.end('slow');
        }, 40);
      } else {
        res.writeHead(404);
        res.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('server has no port');
  base = `http://${hostAddress()}:${address.port}`;
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '0.0.0.0', resolve));
  dead = `https://${hostAddress()}:${(probe.address() as { port: number }).port}`;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Per client: `call(url, {method, headers, body})` → `{status, body}`; a failure → its `code`. */
const CLIENTS = {
  got: {
    fixture: 'got',
    call: `const got = require('got');
      const call = async (url, o) => {
        const res = await got(url, { ...o, agent: { http: httpAgent, https: httpsAgent }, retry: 0, throwHttpErrors: false });
        return { status: res.statusCode, body: res.body };
      };`,
  },
  axios: {
    fixture: 'agent-clients',
    call: `const axios = require('axios');
      const call = async (url, o) => {
        const res = await axios({ url, method: o.method, headers: o.headers, data: o.body, httpAgent, httpsAgent,
          proxy: false, responseType: 'text', transformResponse: (x) => x, validateStatus: () => true });
        return { status: res.status, body: res.data };
      };`,
  },
  'node-fetch': {
    fixture: 'agent-clients',
    call: `const fetch = require('node-fetch');
      const call = async (url, o) => {
        const res = await fetch(url, { ...o, agent: (u) => (u.protocol === 'https:' ? httpsAgent : httpAgent) });
        return { status: res.status, body: await res.text() };
      };`,
  },
} as const;

function guest(client: keyof typeof CLIENTS): ParityCase {
  const { fixture, call } = CLIENTS[client];
  return {
    kind: 'http',
    setup: {
      files: npmTreeFiles(new URL(`../../fixtures/npm/${fixture}/`, import.meta.url), 'tree'),
    },
    // A hang guard, not a threshold: 15 requests through got outlast the 1 s default on a loaded host.
    drainCapMs: 60_000,
    code: `
      const http = require('node:http');
      const https = require('node:https');
      const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 4 });
      const httpsAgent = new https.Agent({ keepAlive: true });
      ${call}
      const B = ${JSON.stringify(base)};
      const show = (r) => r.status + ' ' + JSON.stringify(r.body);
      const step = async (name, run) => {
        try { console.log(name + ': ' + (await run())); }
        catch (e) { console.log(name + ': error ' + e.code); }
      };
      (async () => {
        await step('get', async () => show(await call(B + '/text', { method: 'GET' })));
        await step('304', async () => show(await call(B + '/etag', { method: 'GET', headers: { 'if-none-match': '"v1"' } })));
        await step('post', async () => show(await call(B + '/echo', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'hello agent' })));
        await step('sequence', async () => {
          const out = [];
          for (let i = 0; i < 3; i++) out.push(show(await call(B + '/text', { method: 'GET' })));
          return out.join(' | ');
        });
        console.log('pool: free=' + Object.values(httpAgent.freeSockets).flat().length);
        await step('fifteen', async () => {
          const all = await Promise.all(Array.from({ length: 15 }, () => call(B + '/slow', { method: 'GET' })));
          return all.map(show).join(' ');
        });
        await step('https', async () => show(await call(${JSON.stringify(dead)} + '/', { method: 'GET' })));
        httpAgent.destroy();
        httpsAgent.destroy();
      })();
    `,
  };
}

describe('npm clients with a plain agent: rifty against Node 24', () => {
  for (const client of Object.keys(CLIENTS) as (keyof typeof CLIENTS)[]) {
    it(`${client}: equal to Node but the declared`, async () => {
      const program = guest(client);
      const node = await runInNode(program, { timeoutMs: 60_000 });
      const nodeMost = most;
      most = 0;
      const rifty = await runInRifty(program);
      console.log(
        `${client}\n--- node\n${node}--- rifty\n${rifty}most in flight: node ${nodeMost}, rifty ${most}`,
      );
      expect([nodeMost, most]).toEqual([4, 4]);
      // Declared: no pool (ADR-0600 §3), a finished exchange is not kept free.
      let expected = node.replace('pool: free=1\n', 'pool: free=0\n');
      if (client === 'node-fetch')
        expected = expected.replace(/(\d{3}) "[^"]*"/g, '$1 "[object Object]"');
      expect(node).toContain('pool: free=1\n');
      expect(rifty).toBe(expected);
      most = 0;
    });
  }
});
