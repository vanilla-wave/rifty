/**
 * Lock-lane route faults (ADR-0586): metadata outside the allowlist, tarball
 * bytes that differ from the lock, a lock outside the upstream, registry
 * 404/5xx at lane start, a registry too slow for the lane-start budget, native
 * binaries no consumer requests, refusals a test swallowed, the native
 * package-manager guard, a request path that would leave the upstream. The registry is a local HTTP server (network egress is the mocked
 * boundary); route, lane start, reporter and real npm are the shipped ones.
 */
import { execFile, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { type Server, createServer, get, request } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNSET_NATIVE_REGISTRY, registryLaneEnv, registryNightlyGrepInvert } from './lane-env.ts';
import RegistryLaneReporter from './lane-reporter.ts';
import { LaneStartError, cacheFile } from './lock-tarballs.ts';
import type { PrepareOverrides } from './prepare-route.ts';
import { readAllowlist, registryMode } from './registry-mode.ts';
import { startRegistryServer } from './registry-server.ts';

const tarball = new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3, 4]);
const sri = (bytes: Uint8Array) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

let dir: string;
let upstream: Server;
let upstreamOrigin: string;
let hits: string[];
/** Per path: bytes, a status, or a queue of statuses answered before the bytes. */
let answers: Map<string, Uint8Array | number | number[]>;
const servers: Server[] = [];
const registries: { close(): Promise<void> }[] = [];

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rifty-registry-route-'));
  hits = [];
  answers = new Map();
  upstream = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    if (req.headers['if-none-match'] === '"v1"') return void res.writeHead(304).end();
    let answer = answers.get(req.url ?? '');
    if (Array.isArray(answer)) {
      const status = answer.shift();
      if (status !== undefined) return void res.writeHead(status).end('transient');
      answer = tarball;
    }
    if (answer === undefined) return void res.writeHead(404).end('{"error":"Not found"}');
    if (typeof answer === 'number') return void res.writeHead(answer).end('upstream says no');
    res.writeHead(200, { 'content-type': 'application/octet-stream', etag: '"v1"' });
    res.end(answer);
  });
  upstreamOrigin = await listen(upstream);
});

afterEach(async () => {
  await Promise.all(registries.splice(0).map((r) => r.close()));
  await Promise.all(
    servers.splice(0).map((s) => {
      s.closeAllConnections();
      return new Promise((r) => s.close(r));
    }),
  );
  rmSync(dir, { recursive: true, force: true });
});

/** A committed-lock stand-in naming `entries` (path → integrity). */
function writeLock(
  name: string,
  entries: Record<
    string,
    { resolved: string; integrity?: string; cpu?: string | string[]; os?: string | string[] }
  >,
) {
  const root = join(dir, 'locks', name);
  mkdirSync(root, { recursive: true });
  const packages: Record<string, unknown> = { '': { name } };
  for (const [key, entry] of Object.entries(entries)) packages[`node_modules/${key}`] = entry;
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }));
}

const lockedPkg = () =>
  writeLock('app', {
    '@scope/pkg': {
      resolved: `${upstreamOrigin}/@scope/pkg/-/pkg-1.0.0.tgz`,
      integrity: sri(tarball),
    },
  });

function allowlist(names: string[]) {
  const path = join(dir, 'allowlist.json');
  writeFileSync(
    path,
    JSON.stringify({
      packuments: Object.fromEntries(names.map((n) => [n, { why: 'test', subjects: [] }])),
    }),
  );
  return path;
}

const refusals = () => join(dir, 'refusals.jsonl');
const lockEnv = () => ({
  RIFTY_REGISTRY: 'lock',
  RIFTY_REGISTRY_UPSTREAM: `${upstreamOrigin}/`,
  RIFTY_REGISTRY_REFUSALS: refusals(),
});
const overrides = (extra: Partial<PrepareOverrides> = {}): PrepareOverrides => ({
  lockRoots: [join(dir, 'locks')],
  cacheDir: join(dir, 'cache'),
  allowlistPath: allowlist(['allowed']),
  fetchPolicy: { retryBaseMs: 1 },
  ...extra,
});

async function lockLane(extra: Partial<PrepareOverrides> = {}) {
  const registry = await startRegistryServer(lockEnv(), overrides(extra));
  registries.push(registry);
  return registry.url;
}

function events() {
  return readFileSync(refusals(), 'utf8')
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => JSON.parse(l) as { kind: string; key: string; message: string });
}

describe('mode', () => {
  it('CI must name the mode; off CI unset means a human dev server reading live', () => {
    expect(() => registryMode({ CI: 'true' })).toThrow('RIFTY_REGISTRY must be lock | live on CI');
    expect(() => registryMode({ RIFTY_REGISTRY: 'replay' })).toThrow('got "replay"');
    expect(registryMode({})).toBe('live');
    expect(registryMode({ CI: 'true', RIFTY_REGISTRY: 'lock' })).toBe('lock');
  });

  it('the committed allowlist is the four measured packuments (3 substitutes + 1 optional dep), nothing wider', () => {
    expect([...readAllowlist()].sort()).toEqual([
      '@napi-rs/lzma-linux-x64-gnu',
      '@rollup/wasm-node',
      'esbuild-wasm',
      'lightningcss-wasm',
    ]);
  });
});

describe('lane start: tarballs of the committed locks', () => {
  it('a lock tarball is fetched once, verified, then served without asking upstream', async () => {
    answers.set('/@scope/pkg/-/pkg-1.0.0.tgz', tarball);
    lockedPkg();
    const url = await lockLane();
    expect(hits).toEqual(['GET /@scope/pkg/-/pkg-1.0.0.tgz']);
    // Percent-escaped scope (npm-client's spelling) names the same tarball.
    for (const path of ['@scope/pkg/-/pkg-1.0.0.tgz', '@scope%2Fpkg/-/pkg-1.0.0.tgz']) {
      const res = await fetch(`${url}${path}`);
      expect([res.status, new Uint8Array(await res.arrayBuffer())]).toEqual([200, tarball]);
    }
    expect(hits).toHaveLength(1);
  });

  it('tarball bytes that differ from the lock integrity stop the lane before any test', async () => {
    answers.set('/@scope/pkg/-/pkg-1.0.0.tgz', new Uint8Array([9, 9, 9]));
    lockedPkg();
    await expect(lockLane()).rejects.toThrow(
      /tarball bytes differ from the lock: .*pkg-1\.0\.0\.tgz, .*package-lock\.json says sha512-/,
    );
  });

  it('a corrupt cached tarball is refetched and replaced, not served', async () => {
    answers.set('/@scope/pkg/-/pkg-1.0.0.tgz', tarball);
    lockedPkg();
    mkdirSync(join(dir, 'cache'), { recursive: true });
    writeFileSync(cacheFile(join(dir, 'cache'), sri(tarball)), 'rot');
    const url = await lockLane();
    expect(hits).toHaveLength(1);
    const res = await fetch(`${url}@scope/pkg/-/pkg-1.0.0.tgz`);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(tarball);
  });

  it('an unpublished version (404) fails lane start naming the lock, not retried', async () => {
    lockedPkg();
    await expect(lockLane()).rejects.toThrow(/no longer published \(404\).*named by .*app/);
    expect(hits).toHaveLength(1);
  });

  it('a registry outage (5xx, 429) fails lane start as itself after retries', async () => {
    answers.set('/@scope/pkg/-/pkg-1.0.0.tgz', [503, 429, 503]);
    lockedPkg();
    await expect(lockLane()).rejects.toThrow(/registry unavailable at lane start: .*: 503/);
    expect(hits).toHaveLength(3);
  });

  it('a transient answer within the retries still starts the lane', async () => {
    answers.set('/@scope/pkg/-/pkg-1.0.0.tgz', [503]);
    lockedPkg();
    await lockLane();
    expect(hits).toHaveLength(2);
  });

  it('a lock entry resolved outside the upstream would leave the route: refused at start', async () => {
    writeLock('elsewhere', {
      pkg: { resolved: 'https://elsewhere.invalid/pkg/-/pkg-1.0.0.tgz', integrity: sri(tarball) },
    });
    await expect(lockLane()).rejects.toThrow(/resolved outside the registry upstream/);
    expect(hits).toEqual([]);
  });

  it('lanes starting at once on one cold cache all start (no shared temp file)', async () => {
    // Real child processes: each lane's server prefetches into the shared cache.
    const entries: Record<string, { resolved: string; integrity: string }> = {};
    for (let i = 0; i < 128; i++) {
      const bytes = new Uint8Array(randomBytes(128 * 1024));
      answers.set(`/p${i}/-/p${i}-1.0.0.tgz`, bytes);
      entries[`p${i}`] = {
        resolved: `${upstreamOrigin}/p${i}/-/p${i}-1.0.0.tgz`,
        integrity: sri(bytes),
      };
    }
    writeLock('app', entries);
    const module = fileURLToPath(new URL('./lock-tarballs.ts', import.meta.url));
    const lane = (cacheDir: string) =>
      promisify(execFile)(process.execPath, [
        '--input-type=module',
        '-e',
        `const m = await import(${JSON.stringify(module)});
         const up = ${JSON.stringify(`${upstreamOrigin}/`)};
         await m.prefetchLockTarballs(m.collectLockTarballs([${JSON.stringify(join(dir, 'locks'))}], up), up, ${JSON.stringify(cacheDir)});`,
      ]).then(
        () => 'started',
        (error: { stderr: string }) => error.stderr.split('\n').find((l) => l.includes('Error')),
      );
    for (let round = 0; round < 3; round++) {
      const cacheDir = join(dir, `cache-${round}`);
      expect(await Promise.all([lane(cacheDir), lane(cacheDir), lane(cacheDir)])).toEqual([
        'started',
        'started',
        'started',
      ]);
    }
  }, 60_000);

  it('two locks naming one tarball with different integrity cannot both hold', async () => {
    lockedPkg();
    writeLock('other', {
      '@scope/pkg': {
        resolved: `${upstreamOrigin}/@scope/pkg/-/pkg-1.0.0.tgz`,
        integrity: sri(new Uint8Array([1])),
      },
    });
    await expect(lockLane()).rejects.toThrow(/name different integrity for one tarball/);
  });

  it("a baked snapshot's committed lockfile (ADR-0135) is a gate lock: its tarball is prefetched and served", async () => {
    answers.set('/@scope/pkg/-/pkg-1.0.0.tgz', tarball);
    const lockfile = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { name: 'snap' },
        'node_modules/@scope/pkg': {
          resolved: `${upstreamOrigin}/@scope/pkg/-/pkg-1.0.0.tgz`,
          integrity: sri(tarball),
        },
      },
    });
    mkdirSync(join(dir, 'locks'), { recursive: true });
    writeFileSync(
      join(dir, 'locks', 'snap-node-modules.json.gz'),
      gzipSync(JSON.stringify({ templateId: 'snap', lockfile })),
    );
    const url = await lockLane();
    expect(hits).toEqual(['GET /@scope/pkg/-/pkg-1.0.0.tgz']);
    expect((await fetch(`${url}@scope/pkg/-/pkg-1.0.0.tgz`)).status).toBe(200);
  });

  it('a baked snapshot without a readable lockfile is a named lane-start error, not a smaller set', async () => {
    mkdirSync(join(dir, 'locks'), { recursive: true });
    const snap = join(dir, 'locks', 'snap-node-modules.json.gz');
    writeFileSync(snap, gzipSync(JSON.stringify({ templateId: 'snap' })));
    await expect(lockLane()).rejects.toThrow(
      /snap-node-modules\.json\.gz: baked snapshot has no lockfile field/,
    );
    writeFileSync(snap, 'not gzip');
    await expect(lockLane()).rejects.toThrow(
      /snap-node-modules\.json\.gz: baked snapshot unreadable/,
    );
  });
});

describe('lane start: only what a lane consumer can request', () => {
  // npm keeps a manifest's `os`/`cpu` as written: an array or one string.
  const entry = (name: string, platform: { cpu?: string | string[]; os?: string | string[] }) => {
    answers.set(`/${name}/-/${name}-1.0.0.tgz`, tarball);
    return {
      resolved: `${upstreamOrigin}/${name}/-/${name}-1.0.0.tgz`,
      integrity: sri(tarball),
      ...platform,
    };
  };

  it('a native binary neither rifty nor npm on this host installs is not fetched; a request for it is a precise refusal', async () => {
    const foreignOs = process.platform === 'darwin' ? 'win32' : 'darwin';
    writeLock('app', {
      native: entry('native', { cpu: ['x64'], os: [foreignOs] }),
      'native-str': entry('native-str', { cpu: ['x64'], os: foreignOs }),
      // fsevents' shape: rifty admits an os-only entry (ADR-0051), so it is fetched.
      osonly: entry('osonly', { os: [foreignOs] }),
      wasm: entry('wasm', { cpu: ['wasm32'] }),
      host: entry('host', { cpu: [process.arch], os: [process.platform] }),
      plain: entry('plain', {}),
    });
    const lines: string[] = [];
    const log = vi.spyOn(console, 'error').mockImplementation((line: string) => {
      lines.push(line);
    });
    const url = await lockLane().finally(() => log.mockRestore());
    expect(lines.join('\n')).toContain(
      'lock lane: 6 lock tarball(s): 4 prefetched, 2 skipped as native',
    );
    expect(hits.sort()).toEqual([
      'GET /host/-/host-1.0.0.tgz',
      'GET /osonly/-/osonly-1.0.0.tgz',
      'GET /plain/-/plain-1.0.0.tgz',
      'GET /wasm/-/wasm-1.0.0.tgz',
    ]);
    for (const name of ['wasm', 'osonly', 'host', 'plain']) {
      expect((await fetch(`${url}${name}/-/${name}-1.0.0.tgz`)).status).toBe(200);
    }
    const res = await fetch(`${url}native/-/native-1.0.0.tgz`);
    expect([res.status, res.headers.get('x-rifty-registry')]).toEqual([410, 'refused-tarball']);
    const message = await res.text();
    expect(message).toContain('native binary this lane does not prefetch');
    expect(message).toContain(`cpu: ["x64"], os: ["${foreignOs}"]`);
    expect(message).not.toMatch(/restart the lane|in no committed gate lock/);
    const str = await fetch(`${url}native-str/-/native-str-1.0.0.tgz`);
    expect([str.status, await str.text()]).toEqual([
      410,
      expect.stringContaining(`os: "${foreignOs}"`),
    ]);
    expect(hits).toHaveLength(4);
  });
});

describe('lane start: a slow registry', () => {
  it('stalling past the lane-start budget fails as a named LaneStartError, not a server timeout', async () => {
    const stall = await listen(createServer(() => {}));
    writeLock('app', {
      pkg: { resolved: `${stall}/pkg/-/pkg-1.0.0.tgz`, integrity: sri(tarball) },
    });
    const start = startRegistryServer(
      { ...lockEnv(), RIFTY_REGISTRY_UPSTREAM: `${stall}/` },
      overrides({ fetchPolicy: { retryBaseMs: 1, budgetMs: 300 } }),
    );
    await expect(start).rejects.toThrow(LaneStartError);
    await expect(start).rejects.toThrow(
      /registry too slow at lane start: 0 of 1 tarball\(s\) verified in 0\.3 s[\s\S]*cut by the lane-start budget: .*pkg-1\.0\.0\.tgz/,
    );
  }, 10_000);
});

describe('lock lane: metadata is red unless allowlisted', () => {
  it('a packument outside the allowlist is a 410 naming the key, logged for the reporter', async () => {
    const url = await lockLane();
    const res = await fetch(`${url}@scope%2fother`);
    expect(res.status).toBe(410);
    expect(res.headers.get('x-rifty-registry')).toBe('refused-metadata');
    expect(await res.text()).toContain('metadata request GET /@scope/other');
    expect(events()).toEqual([
      expect.objectContaining({ kind: 'metadata', key: 'GET /@scope/other' }),
    ]);
    expect(hits).toEqual([]);
  });

  it('an allowlisted packument and its tarballs pass live, byte for byte', async () => {
    answers.set('/allowed', new TextEncoder().encode('{"name":"allowed"}'));
    answers.set('/allowed/-/allowed-1.0.0.tgz', tarball);
    const url = await lockLane();
    expect(await (await fetch(`${url}allowed`)).text()).toBe('{"name":"allowed"}');
    const tgz = await fetch(`${url}allowed/-/allowed-1.0.0.tgz`);
    expect(new Uint8Array(await tgz.arrayBuffer())).toEqual(tarball);
    expect(hits).toEqual(['GET /allowed', 'GET /allowed/-/allowed-1.0.0.tgz']);
  });

  it('a `//` request-target is judged by the path it would fetch: an allowlisted name under another package is refused', async () => {
    const url = await lockLane();
    for (const path of ['/@x/allowed', '/other/allowed', '/@x/allowed/-/allowed-1.0.0.tgz']) {
      const res = await fetch(`${url}${path}`);
      expect
        .soft([res.status, res.headers.get('x-rifty-registry')], path)
        .toEqual([410, path.includes('/-/') ? 'refused-tarball' : 'refused-metadata']);
    }
    expect(events().map((e) => e.key)).toEqual([
      'GET /@x/allowed',
      'GET /other/allowed',
      'GET /@x/allowed/-/allowed-1.0.0.tgz',
    ]);
    expect(hits).toEqual([]);
  });

  it('a tarball named by no committed lock is refused, not fetched', async () => {
    answers.set('/stray/-/stray-1.0.0.tgz', tarball);
    const url = await lockLane();
    const res = await fetch(`${url}stray/-/stray-1.0.0.tgz`);
    expect([res.status, res.headers.get('x-rifty-registry')]).toEqual([410, 'refused-tarball']);
    expect(hits).toEqual([]);
  });

  it('registry API endpoints and writes are refused', async () => {
    const url = await lockLane();
    expect((await fetch(`${url}-/v1/search?text=x`)).status).toBe(410);
    expect((await fetch(`${url}allowed`, { method: 'PUT', body: '{}' })).status).toBe(410);
    expect(events().map((e) => e.kind)).toEqual(['metadata', 'method']);
    expect(hits).toEqual([]);
  });

  it('an upstream failure of the allowlisted residue reaches the client and is logged as an outage', async () => {
    answers.set('/allowed', 503);
    const url = await lockLane();
    expect((await fetch(`${url}allowed`)).status).toBe(503);
    expect(events()).toEqual([
      expect.objectContaining({ kind: 'allowlisted', key: 'GET /allowed', name: 'allowed' }),
      expect.objectContaining({ kind: 'upstream', key: 'GET /allowed' }),
    ]);
  });

  it('a residue answer cut mid-body ends the client response unfinished and is logged as an outage', async () => {
    const cut = await listen(
      createServer((_req, res) => {
        res.writeHead(200, { 'content-length': '100' });
        res.write('ten bytes.', () => res.socket?.destroy());
      }),
    );
    const registry = await startRegistryServer(
      { ...lockEnv(), RIFTY_REGISTRY_UPSTREAM: `${cut}/` },
      overrides(),
    );
    registries.push(registry);
    const complete = await new Promise<boolean>((resolve) => {
      get(`${registry.url}allowed`, (res) => {
        res.resume();
        res.on('close', () => resolve(res.complete));
      }).on('error', () => resolve(false));
    });
    expect(complete).toBe(false);
    expect(events()).toEqual([
      expect.objectContaining({ kind: 'allowlisted', key: 'GET /allowed' }),
      expect.objectContaining({
        kind: 'upstream',
        key: 'GET /allowed',
        message: expect.stringContaining('mid-body'),
      }),
    ]);
  }, 10_000);

  it("a client's own abort of a residue request is not logged as an outage", async () => {
    let upstreamClosed!: () => void;
    const closed = new Promise<void>((resolve) => {
      upstreamClosed = resolve;
    });
    let asked!: () => void;
    const reached = new Promise<void>((resolve) => {
      asked = resolve;
    });
    let requests = 0;
    const upstream = await listen(
      createServer((req, res) => {
        // First request: held until the client aborts. Second: a 503 the route logs.
        if (requests++ > 0) return void res.writeHead(503).end();
        req.socket.on('close', upstreamClosed);
        asked();
      }),
    );
    const registry = await startRegistryServer(
      { ...lockEnv(), RIFTY_REGISTRY_UPSTREAM: `${upstream}/` },
      overrides(),
    );
    registries.push(registry);
    const client = get(`${registry.url}allowed`);
    client.on('error', () => {});
    await reached;
    client.destroy();
    await closed;
    // Barrier: a full route → upstream round trip after the abort; its 503 must be the only outage.
    expect((await fetch(`${registry.url}allowed`)).status).toBe(503);
    expect(events().filter((event) => event.kind !== 'allowlisted')).toEqual([
      expect.objectContaining({
        kind: 'upstream',
        message: 'registry upstream answered 503 for GET /allowed',
      }),
    ]);
  }, 10_000);
});

describe('lane reporter', () => {
  const test = (title: string, project = 'chromium') => ({
    titlePath: () => ['', project, 'a.spec.ts', title],
  });
  /** The reporter as a lane of `mode` constructs it (the vitest lane itself is `live`). */
  const withLog = <T>(run: () => T, mode = 'lock'): T => {
    const previous = {
      RIFTY_REGISTRY_REFUSALS: process.env.RIFTY_REGISTRY_REFUSALS,
      RIFTY_REGISTRY: process.env.RIFTY_REGISTRY,
    };
    process.env.RIFTY_REGISTRY_REFUSALS = refusals();
    process.env.RIFTY_REGISTRY = mode;
    try {
      return run();
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) Reflect.deleteProperty(process.env, key);
        else process.env[key] = value;
      }
    }
  };

  it('names the test a refusal happened in and fails the run, even when the test passed', async () => {
    const url = await lockLane();
    const reporter = withLog(() => new RegistryLaneReporter());
    reporter.onTestBegin(test('first'));
    reporter.onTestEnd(test('first'));
    reporter.onTestBegin(test('swallows a refusal'));
    await fetch(`${url}left-pad`).catch(() => undefined);
    reporter.onTestEnd(test('swallows a refusal'));
    const errors: string[] = [];
    const original = console.error;
    console.error = (message: string) => errors.push(message);
    try {
      expect(reporter.onEnd()).toEqual({ status: 'failed' });
    } finally {
      console.error = original;
    }
    expect(errors.join('\n')).toContain('metadata request GET /left-pad');
    expect(errors.join('\n')).toContain('during: chromium › a.spec.ts › swallows a refusal');
    expect(errors.join('\n')).not.toContain('first');
  });

  describe('an allowlisted live read is held to its subjects', () => {
    const subjectAllowlist = () => {
      const path = join(dir, 'allowlist-subjects.json');
      writeFileSync(
        path,
        JSON.stringify({
          packuments: { allowed: { why: 'test', subjects: ['a.spec.ts › replays the npm lock'] } },
        }),
      );
      return path;
    };
    const run = async (
      title: string,
      read: boolean,
      status = 'passed',
      project = 'chromium',
      mode = 'lock',
    ) => {
      const allowlistPath = subjectAllowlist();
      const url = await lockLane({ allowlistPath });
      const reporter = withLog(() => new RegistryLaneReporter({ allowlistPath }), mode);
      reporter.onTestBegin(test(title, project));
      if (read) await (await fetch(`${url}allowed`)).arrayBuffer();
      reporter.onTestEnd(test(title, project), { status });
      const errors: string[] = [];
      const original = console.error;
      console.error = (message: string) => errors.push(message);
      try {
        return { verdict: reporter.onEnd(), printed: errors.join('\n') };
      } finally {
        console.error = original;
      }
    };

    it('read by its subject: counted, the run stays green', async () => {
      const { verdict, printed } = await run('replays the npm lock', true);
      expect(verdict).toBeUndefined();
      expect(printed).toContain('1 allowlisted live read(s): allowed ×1');
    });

    it('a lane without named projects (browser-unit) matches its subject the same way', async () => {
      const { verdict, printed } = await run('replays the npm lock', true, 'passed', '');
      expect(verdict).toBeUndefined();
      expect(printed).not.toContain('outside');
      expect((await run('replays the npm lock', false, 'passed', '')).printed).toContain(
        'allowed was not read by its subject a.spec.ts › replays the npm lock',
      );
    });

    it('a known key read by a test outside its subjects is red, naming the read and the test', async () => {
      const { verdict, printed } = await run('installs from a rifty lock', true);
      expect(verdict).toEqual({ status: 'failed' });
      expect(printed).toContain("allowlisted read(s) outside the entry's subjects");
      expect(printed).toContain('GET /allowed passed live (allowlisted allowed)');
      expect(printed).toContain('during: chromium › a.spec.ts › installs from a rifty lock');
    });

    it('a subject that passed without reading it: the unused entry is red', async () => {
      const { verdict, printed } = await run('replays the npm lock', false);
      expect(verdict).toEqual({ status: 'failed' });
      expect(printed).toContain(
        'allowed was not read by its subject chromium › a.spec.ts › replays the npm lock',
      );
    });

    it('a subject that failed is not asked to have read it (its own red says why)', async () => {
      expect((await run('replays the npm lock', false, 'failed')).verdict).toBeUndefined();
    });

    it('a read beside a running non-subject has no owner: red, though a subject also runs and passes', async () => {
      const allowlistPath = subjectAllowlist();
      const url = await lockLane({ allowlistPath });
      const reporter = withLog(() => new RegistryLaneReporter({ allowlistPath }));
      reporter.onTestBegin(test('replays the npm lock'));
      reporter.onTestBegin(test('installs from a rifty lock'));
      await (await fetch(`${url}allowed`)).arrayBuffer();
      reporter.onTestEnd(test('installs from a rifty lock'), { status: 'passed' });
      reporter.onTestEnd(test('replays the npm lock'), { status: 'passed' });
      const errors: string[] = [];
      const original = console.error;
      console.error = (message: string) => errors.push(message);
      try {
        expect(reporter.onEnd()).toEqual({ status: 'failed' });
      } finally {
        console.error = original;
      }
      expect(errors.join('\n')).toContain("allowlisted read(s) outside the entry's subjects");
      expect(errors.join('\n')).toContain('run subjects on one worker, --workers=1');
      expect(errors.join('\n')).toContain(
        'during: chromium › a.spec.ts › replays the npm lock | chromium › a.spec.ts › installs from a rifty lock',
      );
    });

    it('a live lane (nightly) logs no allowlisted read: a subject that passed without one stays green', async () => {
      const { verdict, printed } = await run(
        'replays the npm lock',
        false,
        'passed',
        'chromium',
        'live',
      );
      expect(verdict).toBeUndefined();
      expect(printed).toBe('');
    });
  });

  it('an outage of the residue is named as the registry, and alone does not fail the run', async () => {
    answers.set('/allowed', 502);
    const allowlistPath = join(dir, 'allowlist-outage.json');
    writeFileSync(
      allowlistPath,
      JSON.stringify({
        packuments: { allowed: { why: 'test', subjects: ['a.spec.ts › installs'] } },
      }),
    );
    const url = await lockLane({ allowlistPath });
    const reporter = withLog(() => new RegistryLaneReporter({ allowlistPath }));
    reporter.onTestBegin(test('installs'));
    await fetch(`${url}allowed`);
    reporter.onTestEnd(test('installs'));
    const errors: string[] = [];
    const original = console.error;
    console.error = (message: string) => errors.push(message);
    try {
      expect(reporter.onEnd()).toBeUndefined();
    } finally {
      console.error = original;
    }
    // the red names the registry and the key, so an ejection by a live read is classified at a look
    expect(errors.join('\n')).toBe(
      [
        'npm-registry lock lane: 1 allowlisted live read(s): allowed ×1',
        'npm-registry: upstream failed — registry outage, not the test:\n  - registry upstream answered 502 for GET /allowed\n    during: chromium › a.spec.ts › installs',
      ].join('\n'),
    );
  });
});

describe('native package managers in a lock lane', () => {
  const laneEnv = () => {
    const env: NodeJS.ProcessEnv = { ...process.env, RIFTY_REGISTRY: undefined };
    // An inherited registry or slow retry (any spelling) never outranks the guard.
    env.NPM_CONFIG_REGISTRY = `${upstreamOrigin}/`;
    env.PNPM_CONFIG_REGISTRY = `${upstreamOrigin}/`;
    env['npm_config_fetch-retry-mintimeout'] = '60000';
    registryLaneEnv('lock', { tier: 'coi', env });
    return env;
  };
  const project = (lock?: object) => {
    const cwd = mkdtempSync(join(dir, 'native-'));
    const manifest = { name: 'native', version: '1.0.0', dependencies: { '@scope/pkg': '1.0.0' } };
    writeFileSync(join(cwd, 'package.json'), JSON.stringify(manifest));
    if (lock !== undefined) writeFileSync(join(cwd, 'package-lock.json'), JSON.stringify(lock));
    return cwd;
  };

  it.each([
    ['npm', ['install', '--no-audit', '--no-fund', '--cache', '.npm']],
    ['pnpm', ['install', '--store-dir', '.store']],
  ])(
    '%s without --registry fails, naming the fix, and reaches nothing',
    (bin, args) => {
      const run = spawnSync(bin, args, {
        cwd: project(),
        env: laneEnv(),
        encoding: 'utf8',
        timeout: 20_000,
      });
      expect(run.status).not.toBe(0);
      expect(`${run.stdout}${run.stderr}`).toContain('pass-the-lane-registry-explicitly');
      expect(hits).toEqual([]);
    },
    30_000,
  );

  it('npm ci from a committed lock through the lane registry asks no metadata', async () => {
    answers.set('/@scope/pkg/-/pkg-1.0.0.tgz', await packageTarball());
    const integrity = sri(answers.get('/@scope/pkg/-/pkg-1.0.0.tgz') as Uint8Array);
    const entry = {
      version: '1.0.0',
      resolved: `${upstreamOrigin}/@scope/pkg/-/pkg-1.0.0.tgz`,
      integrity,
    };
    const lock = {
      name: 'native',
      version: '1.0.0',
      lockfileVersion: 3,
      requires: true,
      packages: {
        '': { name: 'native', version: '1.0.0', dependencies: { '@scope/pkg': '1.0.0' } },
        'node_modules/@scope/pkg': entry,
      },
    };
    writeLock('native', { '@scope/pkg': entry });
    const url = await lockLane();
    hits = [];
    const cwd = project(lock);
    await promisify(execFile)(
      'npm',
      // A real lock's `resolved` names the upstream; npm swaps that host for --registry
      // (default replace-registry-host=npmjs, here the stand-in upstream's host).
      [
        'ci',
        '--no-audit',
        '--no-fund',
        '--cache',
        '.npm',
        '--registry',
        url,
        '--replace-registry-host',
        new URL(upstreamOrigin).host,
      ],
      { cwd, env: laneEnv() },
    );
    expect(
      JSON.parse(readFileSync(join(cwd, 'node_modules/@scope/pkg/package.json'), 'utf8')),
    ).toMatchObject({ name: '@scope/pkg', version: '1.0.0' });
    expect(hits).toEqual([]);
    expect(() => events()).toThrow(); // no refusal was ever logged
  }, 30_000);

  it.skipIf(process.env.RIFTY_REGISTRY !== 'lock')(
    'vitest lanes in lock mode run under the guard',
    () => {
      expect(process.env.npm_config_registry).toBe(UNSET_NATIVE_REGISTRY);
    },
  );

  it('a lock lane without its runtime tier fails at lane start', () => {
    expect(() => registryLaneEnv('lock', { env: {} })).toThrow(
      'a lock lane names its runtime tier: registryLaneEnv(mode, { tier })',
    );
  });

  it('a live lane keeps the configured registry', () => {
    const env: NodeJS.ProcessEnv = { npm_config_registry: 'x' };
    registryLaneEnv('live', { env });
    expect([env.RIFTY_REGISTRY, env.npm_config_registry]).toEqual(['live', 'x']);
  });
});

describe('nightly selection', () => {
  it('the gate drops `@registry-nightly`; the nightly keeps it', () => {
    expect(registryNightlyGrepInvert({})?.test('t @registry-nightly')).toBe(true);
    const nightly = { GITHUB_WORKFLOW: 'nightly', RIFTY_NIGHTLY: '1', RIFTY_REGISTRY: 'live' };
    registryLaneEnv('lock', { tier: 'coi', env: nightly });
    expect([nightly.RIFTY_REGISTRY, registryNightlyGrepInvert(nightly)]).toEqual([
      'live',
      undefined,
    ]);
  });

  it('a nightly job that lost its switch or its live mode fails at lane start, never runs green', () => {
    for (const env of [
      { RIFTY_NIGHTLY: 'true', RIFTY_REGISTRY: 'live' }, // the tagged tests would drop
      { RIFTY_NIGHTLY: '1' }, // the lane's own `lock` would replay the gate's locks
      { RIFTY_NIGHTLY: 'lock', RIFTY_REGISTRY: 'lock' }, // the deleted lock job: the gate's own replay
    ]) {
      expect(() =>
        registryLaneEnv('lock', { tier: 'coi', env: { GITHUB_WORKFLOW: 'nightly', ...env } }),
      ).toThrow(/nightly workflow needs RIFTY_REGISTRY=live and RIFTY_NIGHTLY=1/);
    }
  });
});

describe('live mode', () => {
  it('passes status, headers and conditional requests through unchanged', async () => {
    answers.set('/pkg', new TextEncoder().encode('{"name":"pkg"}'));
    const lines: string[] = [];
    const log = vi.spyOn(console, 'error').mockImplementation((line: string) => {
      lines.push(line);
    });
    const registry = await startRegistryServer(
      { RIFTY_REGISTRY: 'live', RIFTY_REGISTRY_UPSTREAM: `${upstreamOrigin}/` },
      overrides(),
    ).finally(() => log.mockRestore());
    registries.push(registry);
    // the job log, not the code, shows a live lane seeded nothing
    expect(lines).toEqual([
      '[rifty-registry] live lane: 0 lock tarballs prefetched; every request resolves upstream',
    ]);
    expect(hits).toEqual([]);
    const first = await fetch(`${registry.url}pkg`);
    expect([first.status, first.headers.get('etag'), await first.text()]).toEqual([
      200,
      '"v1"',
      '{"name":"pkg"}',
    ]);
    const again = await fetch(`${registry.url}pkg`, { headers: { 'if-none-match': '"v1"' } });
    expect(again.status).toBe(304);
    expect((await fetch(`${registry.url}nope`)).status).toBe(404);
  });

  it('an outage (5xx, 429) is logged as one; a 404 is an answer, not logged', async () => {
    answers.set('/down', 503);
    answers.set('/busy', 429);
    const registry = await startRegistryServer(
      {
        RIFTY_REGISTRY: 'live',
        RIFTY_REGISTRY_UPSTREAM: `${upstreamOrigin}/`,
        RIFTY_REGISTRY_REFUSALS: refusals(),
      },
      overrides(),
    );
    registries.push(registry);
    for (const [path, status] of [
      ['down', 503],
      ['busy', 429],
      ['nope', 404],
    ] as const) {
      const answer = await fetch(`${registry.url}${path}`);
      await answer.arrayBuffer();
      expect(answer.status).toBe(status);
    }
    expect(events().map((e) => [e.kind, e.key])).toEqual([
      ['upstream', 'GET /down'],
      ['upstream', 'GET /busy'],
    ]);
  });

  it('a client that goes away mid-body takes its upstream request with it', async () => {
    let upstreamClosed!: () => void;
    const closed = new Promise<void>((resolve) => {
      upstreamClosed = resolve;
    });
    const slow = await listen(
      createServer((req, res) => {
        req.socket.on('close', upstreamClosed);
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        res.write('first chunk; the rest never comes');
      }),
    );
    const registry = await startRegistryServer(
      { RIFTY_REGISTRY: 'live', RIFTY_REGISTRY_UPSTREAM: `${slow}/` },
      overrides(),
    );
    registries.push(registry);
    const client = get(`${registry.url}slow/-/slow-1.0.0.tgz`, (res) =>
      res.once('data', () => client.destroy()),
    );
    client.on('error', () => {});
    await closed;
  }, 10_000);
});

/** A real npm package tarball (package/package.json), gzip via the platform. */
async function packageTarball(): Promise<Uint8Array> {
  const pkgDir = mkdtempSync(join(dir, 'pkg-'));
  writeFileSync(
    join(pkgDir, 'package.json'),
    JSON.stringify({ name: '@scope/pkg', version: '1.0.0' }),
  );
  const { stdout } = await promisify(execFile)(
    'npm',
    ['pack', '--json', '--pack-destination', pkgDir, '--cache', join(pkgDir, '.npm')],
    { cwd: pkgDir },
  );
  const [{ filename }] = JSON.parse(stdout) as [{ filename: string }];
  return new Uint8Array(readFileSync(join(pkgDir, filename)));
}

/** Request-target sent verbatim (fetch would normalize it); status and refusal header back. */
function rawGet(base: string, path: string) {
  const { hostname, port } = new URL(base);
  return new Promise<{ status: number; refused: unknown; location: unknown }>((resolve, reject) => {
    const req = request({ host: hostname, port, path }, (res) => {
      res.resume();
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          refused: res.headers['x-rifty-registry'],
          location: res.headers.location,
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

/** A loopback host the route must never reach: counts TCP connections, not just requests (TLS too). */
async function internalHost() {
  const connections: string[] = [];
  const server = createServer((_req, res) => res.end('internal'));
  server.on('connection', () => connections.push('connection'));
  const origin = await listen(server);
  return { host: origin.slice('http://'.length), connections };
}

async function liveLane(upstreamPath = '/') {
  const registry = await startRegistryServer(
    {
      RIFTY_REGISTRY: 'live',
      RIFTY_REGISTRY_UPSTREAM: `${upstreamOrigin}${upstreamPath}`,
      RIFTY_REGISTRY_REFUSALS: refusals(),
    },
    overrides(),
  );
  registries.push(registry);
  return registry.url;
}

describe('the forwarded target never leaves the upstream (any mode)', () => {
  const escapes = (host: string) => [
    `/http://${host}/x.tgz`,
    `/https://${host}/x.tgz`,
    `/http://user:pw@${host}/x.tgz`,
    `/\\\\${host}/x.tgz`,
    `/\\/${host}/x.tgz`,
    `///${host}/x.tgz`,
    `/http://[::1]:${host.split(':')[1]}/x.tgz`,
  ];

  it.each(['/', '/base/registry/'])(
    'live, upstream %s: an absolute, scheme-relative or backslash path is refused, logged, never connected',
    async (upstreamPath) => {
      const internal = await internalHost();
      const url = await liveLane(upstreamPath);
      for (const path of escapes(internal.host)) {
        const answer = await rawGet(url, path);
        expect.soft([path, answer.status, answer.refused]).toEqual([path, 410, 'refused-escape']);
      }
      expect(internal.connections).toEqual([]);
      expect(hits).toEqual([]);
      expect(events().map((e) => e.kind)).toEqual(escapes(internal.host).map(() => 'escape'));
    },
  );

  it('live, upstream with a base path: a path or dot-segment that climbs out of it, or adds userinfo, is refused', async () => {
    const url = await liveLane('/base/registry/');
    const climbs = [
      '//elsewhere/x.tgz',
      '/../x.tgz',
      '/%2e%2e/%2e%2e/x.tgz',
      '/pkg/../../x.tgz',
      // same origin and path, credentials the upstream was not given
      `/http://user:pw@${upstreamOrigin.slice('http://'.length)}/base/registry/x.tgz`,
    ];
    for (const path of climbs) {
      const answer = await rawGet(url, path);
      expect.soft([path, answer.status, answer.refused]).toEqual([path, 410, 'refused-escape']);
    }
    expect(hits).toEqual([]);
  });

  it('lock, upstream with a base path: the verdict, the cache key and the fetched path read one target', async () => {
    answers.set('/npm/@scope/pkg/-/pkg-1.0.0.tgz', tarball);
    answers.set('/npm/allowed', new TextEncoder().encode('{"name":"allowed"}'));
    writeLock('app', {
      '@scope/pkg': {
        resolved: `${upstreamOrigin}/npm/@scope/pkg/-/pkg-1.0.0.tgz`,
        integrity: sri(tarball),
      },
    });
    const registry = await startRegistryServer(
      { ...lockEnv(), RIFTY_REGISTRY_UPSTREAM: `${upstreamOrigin}/npm/` },
      overrides(),
    );
    registries.push(registry);
    for (const path of ['@scope/pkg/-/pkg-1.0.0.tgz', '@scope%2fpkg/-/pkg-1.0.0.tgz']) {
      const res = await fetch(`${registry.url}${path}`);
      expect
        .soft([path, res.status, new Uint8Array(await res.arrayBuffer())])
        .toEqual([path, 200, tarball]);
    }
    expect(await (await fetch(`${registry.url}allowed`)).text()).toBe('{"name":"allowed"}');
    const climbed = await rawGet(registry.url, '//@x/allowed');
    // `/@x/allowed` from the root: outside `/npm/`
    expect([climbed.status, climbed.refused]).toEqual([410, 'refused-escape']);
    expect(hits).toEqual(['GET /npm/@scope/pkg/-/pkg-1.0.0.tgz', 'GET /npm/allowed']);
  });

  it.each(['live', 'lock'])(
    '%s: a malformed percent-escape is refused and the server keeps answering',
    async (mode) => {
      answers.set('/allowed', new TextEncoder().encode('{"name":"allowed"}'));
      const url = mode === 'live' ? await liveLane() : await lockLane();
      const answer = await rawGet(url, '/allowed%zz');
      expect([answer.status, answer.refused]).toEqual([410, 'refused-malformed']);
      expect((await fetch(`${url}allowed`)).status).toBe(200);
      expect(hits).toEqual(['GET /allowed']);
      expect(
        events()
          .filter((e) => e.kind !== 'allowlisted')
          .map((e) => [e.kind, e.key]),
      ).toEqual([['malformed', 'GET /allowed%zz']]);
    },
  );

  it('a tab or newline the URL parser would strip never reaches another host', async () => {
    const internal = await internalHost();
    const url = await liveLane();
    const { hostname, port } = new URL(url);
    for (const path of [`/h\tttp://${internal.host}/x.tgz`, `/http:\t//${internal.host}/x.tgz`]) {
      const status = await new Promise<string>((resolve) => {
        const socket = connect(Number(port), hostname, () =>
          socket.end(`GET ${path} HTTP/1.1\r\nHost: ${hostname}\r\nConnection: close\r\n\r\n`),
        );
        let text = '';
        socket.on('data', (chunk) => {
          text += chunk.toString('latin1');
        });
        socket.on('close', () => resolve(text.split('\r\n')[0] ?? ''));
        socket.on('error', () => resolve('socket error'));
      });
      expect.soft(status, path).not.toMatch(/ 2\d\d /);
    }
    expect(internal.connections).toEqual([]);
    expect(hits).toEqual([]);
  });

  it.each(['/', '/base/registry/'])(
    'live, upstream %s: real names still pass, scoped and %%2f-encoded, byte for byte',
    async (upstreamPath) => {
      const base = upstreamPath.slice(0, -1);
      answers.set(`${base}/@scope/pkg/-/pkg-1.0.0.tgz`, tarball);
      answers.set(`${base}/@scope%2fpkg`, new TextEncoder().encode('{"name":"@scope/pkg"}'));
      answers.set(`${base}/pkg/-/pkg-1.0.0.tgz`, tarball);
      const url = await liveLane(upstreamPath);
      for (const path of ['@scope/pkg/-/pkg-1.0.0.tgz', '@scope%2fpkg', 'pkg/-/pkg-1.0.0.tgz']) {
        expect.soft((await fetch(`${url}${path}`)).status, path).toBe(200);
      }
      expect(hits).toEqual([
        `GET ${base}/@scope/pkg/-/pkg-1.0.0.tgz`,
        `GET ${base}/@scope%2fpkg`,
        `GET ${base}/pkg/-/pkg-1.0.0.tgz`,
      ]);
    },
  );

  it('an upstream 3xx is passed to the client as is; the route itself never follows it', async () => {
    const internal = await internalHost();
    const redirecting = await listen(
      createServer((_req, res) => {
        res.writeHead(302, { location: `http://${internal.host}/x.tgz` }).end();
      }),
    );
    const registry = await startRegistryServer(
      { RIFTY_REGISTRY: 'live', RIFTY_REGISTRY_UPSTREAM: `${redirecting}/` },
      overrides(),
    );
    registries.push(registry);
    const answer = await rawGet(registry.url, '/pkg/-/pkg-1.0.0.tgz');
    expect([answer.status, answer.location]).toEqual([302, `http://${internal.host}/x.tgz`]);
    expect(internal.connections).toEqual([]);
  });

  it('lock: an allowlisted first segment cannot carry the target off the upstream either', async () => {
    const internal = await internalHost();
    const allowHttp = join(dir, 'allowlist-http.json');
    writeFileSync(allowHttp, JSON.stringify({ packuments: { allowed: 'test', 'http:': 'test' } }));
    const url = await lockLane({ allowlistPath: allowHttp });
    const answer = await rawGet(url, `/http://${internal.host}/x.tgz`);
    expect([answer.status, answer.refused]).toEqual([410, 'refused-escape']);
    expect(internal.connections).toEqual([]);
    expect(events()).toEqual([expect.objectContaining({ kind: 'escape' })]);
  });

  it('lane start: a lock entry whose path decodes to another host is refused before any fetch', async () => {
    const internal = await internalHost();
    writeLock('escape', {
      pkg: {
        resolved: `${upstreamOrigin}/http:%2f%2f${internal.host}/x.tgz`,
        integrity: sri(tarball),
      },
    });
    await expect(lockLane()).rejects.toThrow(/resolved outside the registry upstream/);
    expect(internal.connections).toEqual([]);
    expect(hits).toEqual([]);
  });
});
