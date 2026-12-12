/** Node's startup flag is fixed before user code. Each agent parses once, at module load. */
import { execFileSync } from 'node:child_process';
import '@riftydev/net/register-builtins';
import { createNetBuiltinOverrides } from '@riftydev/net/register-builtins';
import { isPortRegisteredBy } from '@riftydev/net/registry';
import riftyProcess from '@riftydev/runtime-js/builtins/process';
import { createModuleLoaderWithBuiltinOverrides } from '@riftydev/runtime-js/internal';
import { createModuleLoader } from '@riftydev/runtime-js/loader';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, expect, it } from 'vitest';

const original = riftyProcess.env;
afterEach(() => {
  riftyProcess.env = original;
});

const proxy = 'http://127.0.0.1:2';
const late = 'http://127.0.0.1:3';
const after = 'http://127.0.0.1:4';
type Env = Record<string, string>;
type Http = typeof import('../../../../packages/net/src/http.ts').default;
const envs: Env[] = [
  { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: proxy },
  { NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: proxy },
  { NODE_USE_ENV_PROXY: '1', http_proxy: proxy },
  { NODE_USE_ENV_PROXY: '1', https_proxy: proxy },
  { NODE_USE_ENV_PROXY: '1' },
  { NODE_USE_ENV_PROXY: 'true', HTTP_PROXY: proxy },
  { HTTP_PROXY: proxy },
  { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: proxy, NO_PROXY: '*' },
];

function start(env: Env) {
  riftyProcess.env = { ...env };
  return createModuleLoader(new MemoryFsSync(), { cwd: '/work' });
}

function outcome(http: Http, scheme: string) {
  return new Promise<string>((resolve) => {
    http.get(`${scheme}://127.0.0.1:1/`).on('error', (error) => {
      const e = error as { feature?: string; code?: string };
      resolve(e.feature ?? String(e.code));
    });
  });
}

for (const env of envs) {
  it(`startup ${JSON.stringify(env)}`, async () => {
    const before = { NODE_USE_ENV_PROXY: '1', http_proxy: late, https_proxy: late };
    const changed = { http_proxy: after, https_proxy: after, no_proxy: '*' };
    const node = execFileSync(
      process.execPath,
      [
        '-e',
        `
      Object.assign(process.env,${JSON.stringify(before)});
      const http = require('http'), https = require('https');
      Object.assign(process.env,${JSON.stringify(changed)});
      const at = (mod,scheme) => new Promise(r=>mod.get(scheme+'://127.0.0.1:1/').on('error',e=>r(e.port)));
      Promise.all([at(http,'http'),at(https,'https')]).then(ports=>console.log(JSON.stringify(ports)));
    `,
      ],
      { env, encoding: 'utf8' },
    );
    const [plain, secure] = JSON.parse(node) as [number, number];
    const loader = start(env);
    Object.assign(riftyProcess.env, before);
    const http = loader.require('http') as Http;
    const https = loader.require('https') as Http;
    Object.assign(riftyProcess.env, changed);
    expect(await outcome(http, 'http')).toBe(plain === 1 ? 'ECONNREFUSED' : 'http.Agent.proxyEnv');
    expect(await outcome(https, 'https')).toBe(
      secure === 1 ? 'node:https.loopback' : 'http.Agent.proxyEnv',
    );
  });
}

it('a later entry cannot replace a retained module, get or createRequire', async () => {
  const first = start({ NODE_USE_ENV_PROXY: '1', HTTP_PROXY: proxy, HTTPS_PROXY: proxy });
  const http = first.require('node:http') as Http;
  const https = first.require('node:https') as Http;
  const { createRequire } = (await first.import('node:module')) as Pick<
    typeof import('node:module'),
    'createRequire'
  >;
  const cjs = first.require('module') as typeof import('node:module');
  const second = start({});
  const other = second.require('http') as Http;
  expect(other).not.toBe(http);
  expect(other.Agent).toBe(http.Agent);
  expect(second.require('https')).not.toBe(https);
  expect((await first.import('http')).default).toBe(http);
  expect(createRequire('/work/late.cjs')('http')).toBe(http);
  expect(cjs.createRequire('/work/late.cjs')('node:http')).toBe(http);
  expect((await first.import('https')).default).toBe(https);
  expect(createRequire('/work/late.cjs')('https')).toBe(https);
  expect(await outcome(http, 'http')).toBe('http.Agent.proxyEnv');
  expect(await outcome(https, 'https')).toBe('http.Agent.proxyEnv');
  expect(await outcome(other, 'http')).toBe('ECONNREFUSED');
  http.globalAgent = new http.Agent();
  expect(await outcome(http, 'http')).toBe('ECONNREFUSED');
  expect(other.globalAgent).not.toBe(http.globalAgent);
});

it('resident server ownership survives guest-local client defaults', async () => {
  const owner = Symbol('resident');
  riftyProcess.env = { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: proxy };
  const loader = createModuleLoaderWithBuiltinOverrides(
    new MemoryFsSync(),
    { cwd: '/work' },
    createNetBuiltinOverrides(owner),
  );
  const http = loader.require('http') as Http;
  const server = http.createServer();
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  try {
    expect(isPortRegisteredBy(server.address()!.port, owner)).toBe(true);
    expect(await outcome(http, 'http')).toBe('http.Agent.proxyEnv');
  } finally {
    server.close();
  }
});

it('TLS reads the guest default at connection time, after module load', async () => {
  const loader = start({});
  const https = loader.require('https') as Http;
  riftyProcess.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  expect(await outcome(https, 'https')).toBe('node:https.rejectUnauthorized');
  const second = start({}).require('https') as Http;
  expect(await outcome(second, 'https')).toBe('node:https.loopback');
  expect(await outcome(https, 'https')).toBe('node:https.rejectUnauthorized');
  for (const rejectUnauthorized of [true, undefined]) {
    const error = await new Promise<{ feature: string }>((resolve) => {
      https
        .get('https://127.0.0.1:1/', { rejectUnauthorized } as object)
        .on('error', (e) => resolve(e as { feature: string }));
    });
    expect(error.feature).toBe('node:https.loopback');
  }
});

it('module load and TLS connect see a replacement guest environment', async () => {
  const env = { NODE_USE_ENV_PROXY: '1' };
  const node = execFileSync(
    process.execPath,
    [
      '-e',
      `
    process.env = { HTTP_PROXY:'${proxy}', HTTPS_PROXY:'${proxy}' };
    const http = require('http'), https = require('https');
    process.env = { NODE_TLS_REJECT_UNAUTHORIZED:'0' };
    const check = (mod,url) => new Promise(resolve => mod.get(url).on('error',e=>resolve(e.port)));
    Promise.all([check(http,'http://127.0.0.1:1'),check(https,'https://127.0.0.1:1')])
      .then(ports=>console.log(JSON.stringify(ports)));
  `,
    ],
    { env, encoding: 'utf8' },
  );
  expect(JSON.parse(node)).toEqual([2, 2]);
  const loader = start(env);
  riftyProcess.env = { HTTP_PROXY: proxy, HTTPS_PROXY: proxy };
  const http = loader.require('http') as Http;
  const https = loader.require('https') as Http;
  riftyProcess.env = { NODE_TLS_REJECT_UNAUTHORIZED: '0' };
  expect(await outcome(http, 'http')).toBe('http.Agent.proxyEnv');
  expect(await outcome(https, 'https')).toBe('http.Agent.proxyEnv');
  https.globalAgent = new https.Agent();
  expect(await outcome(https, 'https')).toBe('node:https.rejectUnauthorized');
});
