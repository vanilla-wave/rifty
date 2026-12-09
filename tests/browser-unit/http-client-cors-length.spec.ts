import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { bootOwner, closeOwner, execLine, gotoHarness, writeOwnerFile } from './fixtures.ts';
import { runNodeOracle, runOwnerCommand } from './fixtures/message-port-ref-cases.ts';

// A guest `http.get` to a cross-origin server goes through Chromium's fetch:
// CORS hides `content-encoding` unless exposed, `content-length` stays visible
// and the body arrives decoded. The guest is never shown a length the transport
// cannot vouch for (compat http.md «Response body the host fetch decoded»).
// Declared difference: Node gets the coded bytes and both headers.
const TEXT = 'hello world hello world';
const CODED = gzipSync(TEXT);

function hostAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const info of list ?? []) {
      if (info.family === 'IPv4' && !info.internal) return info.address;
    }
  }
  throw new Error('no non-loopback IPv4 interface: loopback stays in the port registry');
}

function rows(output: string): string[] {
  return output
    .replaceAll('\r', '')
    .split('\n')
    .filter((line) => line.startsWith('CL|'));
}

test('cross-origin response: no coded length beside a decoded body', async ({ page }) => {
  test.setTimeout(180_000);
  const server = createServer((req, res) => {
    res.setHeader('access-control-allow-origin', '*');
    if (req.url === '/gzip') {
      res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': CODED.length });
      res.end(CODED);
    } else if (req.url === '/gzip-exposed') {
      res.writeHead(200, {
        'content-encoding': 'gzip',
        'content-length': CODED.length,
        'access-control-expose-headers': 'content-encoding',
      });
      res.end(CODED);
    } else {
      res.writeHead(200, { 'content-length': TEXT.length });
      res.end(TEXT);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('server has no port');
  const base = `http://${hostAddress()}:${address.port}`;
  const source = `const http = require('node:http');
const get = (path) => new Promise((resolve, reject) => {
  http.get(${JSON.stringify(base)} + path, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => {
      const body = Buffer.concat(chunks);
      resolve(path + ' ce=' + res.headers['content-encoding'] + ' cl=' + res.headers['content-length'] + ' len=' + body.length + ' head=' + body.subarray(0, 2).toString('hex'));
    });
  }).on('error', reject);
});
(async () => {
  for (const path of ['/gzip', '/gzip-exposed', '/plain']) console.log('CL|' + await get(path));
})().catch((e) => { console.error(e); process.exitCode = 1; });
`;
  try {
    const coded = `len=${CODED.length} head=1f8b`;
    const oracle = await runNodeOracle(source);
    expect(oracle.code, oracle.stderr).toBe(0);
    expect(rows(oracle.stdout)).toEqual([
      `CL|/gzip ce=gzip cl=${CODED.length} ${coded}`,
      `CL|/gzip-exposed ce=gzip cl=${CODED.length} ${coded}`,
      `CL|/plain ce=undefined cl=${TEXT.length} len=${TEXT.length} head=6865`,
    ]);
    await gotoHarness(page);
    await bootOwner(page, {
      workspaceId: 'bu-http-client-cors-length',
      template: 'hidden-empty',
      persistence: 'ephemeral',
    });
    try {
      // `node` needs the package-tree readiness stamp that an install publishes.
      const install = await execLine(page, 'npm install');
      expect(install.exit, install.out).toBe(0);
      await writeOwnerFile(page, '/scratch/cors-length.cjs', source);
      const run = await runOwnerCommand(page, 'node cors-length.cjs', 40_000);
      expect(run.timedOut, run.out).toBe(false);
      expect(run.exit, run.out).toBe(0);
      const decoded = `ce=undefined cl=undefined len=${TEXT.length} head=6865`;
      expect(rows(run.out), run.out).toEqual([
        // Coding hidden by CORS: the visible length is the coded one; not shown.
        `CL|/gzip ${decoded}`,
        // Coding exposed: decoded by the transport, both headers dropped.
        `CL|/gzip-exposed ${decoded}`,
        // No coding visible: hidden or absent cannot be told apart; not shown.
        `CL|/plain ${decoded}`,
      ]);
    } finally {
      await closeOwner(page);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
