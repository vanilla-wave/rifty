/**
 * A guest request to the outside holds the loop until its exchange ends, as Node's socket
 * handle does: with no timer of its own (`timeout: 0`, minipass-fetch's default; `agent: false`)
 * the program still prints the response it waits for. In rifty the exchange is the host `fetch`
 * (`createNodeNetworkFetch`, one hold per exchange), installed by the worker bootstrap.
 */
import { type Server, createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const DELAY_MS = 1500;

let server: Server;
let base: string;
beforeAll(async () => {
  const address = Object.values(networkInterfaces())
    .flat()
    .find((info) => info?.family === 'IPv4' && !info.internal)?.address;
  if (address === undefined) throw new Error('no non-loopback IPv4 interface');
  server = createServer((_req, res) => setTimeout(() => res.end('late'), DELAY_MS));
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const listening = server.address();
  if (listening === null || typeof listening === 'string') throw new Error('server has no port');
  base = `http://${address}:${listening.port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function guest(options: string): ParityCase {
  return {
    kind: 'http',
    drainCapMs: 10_000,
    code: `
      const http = require('node:http');
      http.get(${JSON.stringify(base)}, ${options}, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => console.log(res.statusCode, body));
      });
    `,
  };
}

describe('a pending outside exchange holds the loop', () => {
  for (const options of ['{ timeout: 0 }', '{ agent: false }']) {
    it(options, async () => {
      const program = guest(options);
      expect((await runInNode(program)).trim()).toBe('200 late');
      expect((await runInRifty(program)).trim()).toBe('200 late');
    });
  }
});
