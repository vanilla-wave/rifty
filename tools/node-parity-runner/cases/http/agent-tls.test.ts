import { lookup } from 'node:dns/promises';
/**
 * https over a real TLS handshake, offline: a test-time CA (`test-tls-ca.ts`) signs
 * the host's https server certificate. Node trusts it through `NODE_EXTRA_CA_CERTS`
 * (its process starts with it); rifty's egress is the host fetch (undici) in this
 * thread, already started, so the same CA joins this thread's default store
 * (`tls.setDefaultCACertificates`: per thread, what `NODE_EXTRA_CA_CERTS` adds at start).
 * The target is `os.hostname()`: it resolves on the host, and is no loopback name,
 * so rifty routes it to the fetch egress (`node:https.loopback` refuses loopback).
 * Lowercased: rows other than the case row stay independent of the machine's name.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:https';
import { hostname, networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';
import { makeCa } from './test-tls-ca.ts';

const host = hostname().toLowerCase();
let trusted: Server;
let untrusted: Server;
let ip: string;
let dir: string;
const restore = { env: process.env.NODE_EXTRA_CA_CERTS, ca: getCACertificates('default') };

async function serve(key: string, cert: string): Promise<Server> {
  const server = createServer({ key, cert }, (req, res) =>
    res.end(
      `${req.method} ${req.url} sni=${String((req.socket as { servername?: unknown }).servername)}`,
    ),
  );
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  return server;
}
const port = (server: Server): number => (server.address() as { port: number }).port;

beforeAll(async () => {
  await lookup(host); // throws when the host's own name does not resolve: the rows need it
  const found = Object.values(networkInterfaces())
    .flat()
    .find((info) => info?.family === 'IPv4' && !info.internal)?.address;
  if (found === undefined) throw new Error('no non-loopback IPv4 interface');
  ip = found;
  const ca = makeCa('rifty parity test CA');
  const leaf = ca.leaf([host]);
  const stranger = makeCa('rifty parity untrusted CA').leaf([host]);
  trusted = await serve(leaf.keyPem, leaf.certPem);
  untrusted = await serve(stranger.keyPem, stranger.certPem);
  dir = mkdtempSync(join(tmpdir(), 'rifty-tls-'));
  writeFileSync(join(dir, 'ca.pem'), ca.certPem);
  process.env.NODE_EXTRA_CA_CERTS = join(dir, 'ca.pem');
  setDefaultCACertificates([...restore.ca, ca.certPem]);
});

afterAll(async () => {
  setDefaultCACertificates(restore.ca);
  if (restore.env === undefined) Reflect.deleteProperty(process.env, 'NODE_EXTRA_CA_CERTS');
  else process.env.NODE_EXTRA_CA_CERTS = restore.env;
  for (const server of [trusted, untrusted]) {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  }
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** One request; prints the response or the error, then frees the agent's sockets. */
function cell(options: string, agent = 'https.globalAgent'): ParityCase {
  return {
    kind: 'http',
    code: `
      const https = require('node:https');
      const agent = ${agent};
      const req = https.get(${options}, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (body += d));
        res.on('end', () => {
          console.log(res.statusCode, body, 'globalAgent', req.agent === https.globalAgent);
          agent.destroy();
        });
      });
      req.on('error', (e) => {
        console.log('error', e.name, e.code, e.message);
        agent.destroy();
      });
    `,
  };
}
const at = (server: Server, path: string, extra = '', name = host) =>
  `{ host: ${JSON.stringify(name)}, port: ${port(server)}, path: '${path}', agent${extra} }`;

it('completes over TLS through new https.Agent()', async () => {
  const program = cell(at(trusted, '/agent'), 'new https.Agent()');
  const node = await runInNode(program);
  expect(node.trim()).toBe(`200 GET /agent sni=${host} globalAgent false`);
  expect(await runInRifty(program)).toBe(node);
});

it('completes over TLS through https.globalAgent (no agent option)', async () => {
  const program = cell(`'https://${host}:${port(trusted)}/global'`);
  const node = await runInNode(program);
  expect(node.trim()).toBe(`200 GET /global sni=${host} globalAgent true`);
  expect(await runInRifty(program)).toBe(node);
});

it('sends SNI = host by default: the server observes the name', async () => {
  const program = cell(at(trusted, '/sni'), 'new https.Agent({ keepAlive: true })');
  const node = await runInNode(program);
  expect(node.trim()).toBe(`200 GET /sni sni=${host} globalAgent false`);
  expect(await runInRifty(program)).toBe(node);
});

it("SNI keeps an options host's case in Node; the fetch URL lowercases it (declared)", async () => {
  const program = cell(at(trusted, '/case', '', host.toUpperCase()), 'new https.Agent()');
  const node = await runInNode(program);
  expect(node.trim()).toBe(`200 GET /case sni=${host.toUpperCase()} globalAgent false`);
  // WHATWG URL host is lowercase; the page fetch names the server by it. DNS names are case-blind.
  expect((await runInRifty(program)).trim()).toBe(`200 GET /case sni=${host} globalAgent false`);
});

it("servername '' on a request suppresses SNI in Node; rifty refuses it by name", async () => {
  const program = cell(at(trusted, '/nosni', ", servername: ''"), 'new https.Agent()');
  const node = await runInNode(program);
  expect(node.trim()).toBe('200 GET /nosni sni=false globalAgent false');
  expect(await runInRifty(program)).toMatch(
    /^error NotImplementedError undefined Not implemented: node:https\.servername /,
  );
});

it("servername '' on an Agent suppresses SNI in Node; rifty refuses it by name", async () => {
  const program = cell(at(trusted, '/nosni-agent'), "new https.Agent({ servername: '' })");
  const node = await runInNode(program);
  expect(node.trim()).toBe('200 GET /nosni-agent sni=false globalAgent false');
  expect(await runInRifty(program)).toMatch(
    /^error NotImplementedError undefined Not implemented: node:https\.Agent\.servername /,
  );
});

it('rejects a certificate from an untrusted CA', async () => {
  const program = cell(at(untrusted, '/untrusted'), 'new https.Agent()');
  const node = await runInNode(program);
  expect(node.trim()).toBe(
    'error Error UNABLE_TO_VERIFY_LEAF_SIGNATURE unable to verify the first certificate; if the root CA is installed locally, try running Node.js with --use-system-ca',
  );
  expect(await runInRifty(program)).toBe(node);
});

it('rejects a certificate whose names miss the host', async () => {
  const program = cell(at(trusted, '/mismatch', '', ip), 'new https.Agent()');
  const node = await runInNode(program);
  expect(node.trim()).toBe(
    `error Error ERR_TLS_CERT_ALTNAME_INVALID Hostname/IP does not match certificate's altnames: IP: ${ip} is not in the cert's list:`,
  );
  expect(await runInRifty(program)).toBe(node);
});
