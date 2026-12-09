/**
 * A refused connection to the outside is the socket's system error, as in Node
 * (`connect ECONNREFUSED <addr>:<port>`, `code`/`syscall`/`address`/`port`):
 * retry logic (axios, got, make-fetch-happen) reads `err.code`. The host fetch
 * reports it as its failure's `cause` (undici); Chromium names none (compat `http.md`).
 */
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { beforeAll, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

let base: string;
beforeAll(async () => {
  const address = Object.values(networkInterfaces())
    .flat()
    .find((info) => info?.family === 'IPv4' && !info.internal)?.address;
  if (address === undefined) throw new Error('no non-loopback IPv4 interface');
  // A port just freed: nothing listens on it.
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '0.0.0.0', resolve));
  const listening = probe.address();
  if (listening === null || typeof listening === 'string') throw new Error('server has no port');
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  base = `http://${address}:${listening.port}/`;
});

it('a refused outside connection is ECONNREFUSED', async () => {
  const program: ParityCase = {
    kind: 'http',
    code: `
      const http = require('node:http');
      const req = http.get(${JSON.stringify(base)});
      req.on('error', (e) => {
        console.log(e.name, e.code, e.syscall, e.message === 'connect ECONNREFUSED ' + e.address + ':' + e.port);
        console.log('destroyed', req.destroyed, 'instance', e instanceof Error);
      });
      req.on('close', () => console.log('close'));
    `,
  };
  const node = await runInNode(program);
  expect(node.trim()).toBe('Error ECONNREFUSED connect true\ndestroyed false instance true\nclose');
  expect(await runInRifty(program)).toBe(node);
});
