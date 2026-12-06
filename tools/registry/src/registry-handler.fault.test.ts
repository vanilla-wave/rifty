/**
 * Store + handler faults (ADR-0584): miss, partial record, stale manifest,
 * integrity mismatch, transient upstream, store bundles, publication,
 * record→replay identity. The registry and the bundle store are local HTTP
 * servers (network egress is the mocked boundary); handler, store, journal,
 * bundles and checks are the real ones.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { snapshotViolations } from './check-snapshot.ts';
import { registryMisses } from './playwright-teardown.ts';
import { publishViolations } from './publish-check.ts';
import { registryMode } from './registry-config.ts';
import { type RegistryHandlerOptions, createRegistryHandler } from './registry-handler.ts';
import { ensureBlobs, packPending } from './snapshot-bundles.ts';
import {
  type SnapshotManifest,
  mergeJournal,
  readManifest,
  requestKey,
  writeManifest,
} from './snapshot-store.ts';

const tarball = new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3, 4]);
const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
let upstreamStatus = 200;
let upstreamHits: string[] = [];
let tarballServed: Uint8Array | number | 'stall' = tarball;
/** Transient answers the tarball path gives before its bytes. */
let tarballTransient: { status: number; retryAfter?: string }[] = [];
let upstreamHeaders: Record<string, unknown> = {};

function packument(origin: string, tarballIntegrity = integrity) {
  return {
    name: '@scope/pkg',
    'dist-tags': { latest: '1.0.0' },
    versions: {
      '1.0.0': {
        name: '@scope/pkg',
        version: '1.0.0',
        dist: { tarball: `${origin}/@scope/pkg/-/pkg-1.0.0.tgz`, integrity: tarballIntegrity },
      },
    },
  };
}

let dir: string;
let upstream: Server;
let upstreamOrigin: string;
let packumentIntegrity = integrity;
const servers: Server[] = [];

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function serve(
  options: Partial<RegistryHandlerOptions> & Pick<RegistryHandlerOptions, 'mode'>,
) {
  const handler = createRegistryHandler({
    blobDir: join(dir, 'blobs'),
    upstream: `${upstreamOrigin}/`,
    journalDir: join(dir, 'journal'),
    ...options,
  });
  return listen(createServer((req, res) => void handler(req, res)));
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rifty-registry-test-'));
  upstreamStatus = 200;
  upstreamHits = [];
  packumentIntegrity = integrity;
  tarballServed = tarball;
  tarballTransient = [];
  upstream = createServer((req, res) => {
    upstreamHits.push(`${req.url} ${req.headers.accept ?? ''}`);
    upstreamHeaders = req.headers;
    if (upstreamStatus !== 200) {
      res.statusCode = upstreamStatus;
      if (upstreamStatus === 429) res.setHeader('retry-after', '120');
      return res.end('upstream says no');
    }
    if (req.url === '/@scope%2fpkg') {
      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=300');
      res.setHeader('etag', '"transport-only"');
      res.setHeader('set-cookie', 'session=upstream-secret');
      return res.end(JSON.stringify(packument(upstreamOrigin, packumentIntegrity)));
    }
    if (req.url === '/@scope/pkg/-/pkg-1.0.0.tgz') {
      const transient = tarballTransient.shift();
      if (transient !== undefined) {
        const headers = transient.retryAfter ? { 'retry-after': transient.retryAfter } : {};
        return void res.writeHead(transient.status, headers).end();
      }
      if (tarballServed === 'stall') return void res.writeHead(200).write(tarball.slice(0, 2));
      if (typeof tarballServed === 'number') return void res.writeHead(tarballServed).end();
      res.setHeader('content-type', 'application/octet-stream');
      return res.end(tarballServed);
    }
    res.statusCode = 404;
    res.setHeader('content-type', 'application/json');
    res.end('{"error":"Not found"}');
  });
  upstreamOrigin = await listen(upstream);
});

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => {
      s.closeAllConnections();
      return new Promise((r) => s.close(r));
    }),
  );
  rmSync(dir, { recursive: true, force: true });
});

const empty: SnapshotManifest = { version: 1, upstream: 'https://upstream.invalid/', entries: {} };

async function recordAll(paths: string[]): Promise<SnapshotManifest> {
  const origin = await serve({ mode: 'record' });
  for (const path of paths) await (await fetch(`${origin}${path}`)).arrayBuffer();
  const base = { ...empty, upstream: `${upstreamOrigin}/` };
  return mergeJournal(base, join(dir, 'journal'), join(dir, 'blobs')).manifest;
}

const CHECK_SNAPSHOT = new URL('./check-snapshot.ts', import.meta.url).pathname;

/** A recorded, packed manifest whose store is named (no store server). */
async function packedManifest() {
  const manifest = await recordAll(['/@scope%2fpkg', '/@scope/pkg/-/pkg-1.0.0.tgz']);
  const result = packPending(manifest, join(dir, 'blobs'), join(dir, 'outbox'));
  return { manifest: { ...result.manifest, store: 'https://store.invalid/' } };
}

describe('record → replay', () => {
  it('replays the recorded status, bytes and kept headers without reaching upstream', async () => {
    const manifest = await recordAll(['/@scope%2fpkg', '/@scope/pkg/-/pkg-1.0.0.tgz', '/absent']);
    expect(manifest.entries['GET /@scope/pkg/-/pkg-1.0.0.tgz']?.integrity).toBe(integrity);
    const live = await fetch(`${upstreamOrigin}/@scope%2fpkg`);
    const liveBody = await live.text();
    upstreamHits = [];

    const origin = await serve({ mode: 'replay', manifest, upstream: undefined });
    const replayed = await fetch(`${origin}/@scope%2fpkg`);
    expect(replayed.status).toBe(200);
    expect(await replayed.text()).toBe(liveBody);
    expect(replayed.headers.get('content-type')).toBe('application/json');
    expect(replayed.headers.get('cache-control')).toBe('public, max-age=300');
    expect(replayed.headers.get('etag')).toBeNull();
    const tgz = new Uint8Array(
      await (await fetch(`${origin}/@scope/pkg/-/pkg-1.0.0.tgz`)).arrayBuffer(),
    );
    expect(tgz).toEqual(tarball);
    const absent = await fetch(`${origin}/absent`);
    expect([absent.status, await absent.text()]).toEqual([404, '{"error":"Not found"}']);
    expect(upstreamHits).toEqual([]);
  });

  it('keys the abbreviated packument apart from the full one', async () => {
    const corgi = 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*';
    expect(requestKey('GET', '/a', corgi)).toBe('GET /a corgi');
    expect(requestKey('HEAD', '/a', undefined)).toBe('GET /a');
    const manifest = await recordAll(['/@scope%2fpkg']);
    const origin = await serve({ mode: 'replay', manifest, missLog: join(dir, 'misses') });
    const miss = await fetch(`${origin}/@scope%2fpkg`, { headers: { accept: corgi } });
    expect(miss.status).toBe(410);
  });
});

describe('replay faults are loud, never live', () => {
  it('a miss is 410 naming the request and the record command, logged for teardown', async () => {
    const missLog = join(dir, 'misses');
    const origin = await serve({ mode: 'replay', manifest: empty, missLog });
    const response = await fetch(`${origin}/left-pad`);
    expect(response.status).toBe(410);
    expect(await response.text()).toContain(
      'GET /left-pad is not in the snapshot. Record it: pnpm registry:record',
    );
    expect(upstreamHits).toEqual([]);
    expect(registryMisses(missLog)).toEqual([expect.stringContaining('GET /left-pad')]);
  });

  it('a manifest entry whose blob is gone (stale manifest) is a miss, not a 404', async () => {
    const manifest = await recordAll(['/@scope%2fpkg']);
    rmSync(join(dir, 'blobs'), { recursive: true });
    const missLog = join(dir, 'misses');
    const origin = await serve({ mode: 'replay', manifest, missLog });
    const response = await fetch(`${origin}/@scope%2fpkg`);
    expect(response.status).toBe(410);
    expect(await response.text()).toContain('blob missing for GET /@scope%2Fpkg');
    await expect(ensureBlobs(manifest, join(dir, 'blobs'))).rejects.toThrow(
      'recorded but never packed: GET /@scope%2Fpkg',
    );
  });

  it('a blob whose bytes changed under its address fails integrity', async () => {
    const manifest = await recordAll(['/@scope/pkg/-/pkg-1.0.0.tgz']);
    const sha = manifest.entries['GET /@scope/pkg/-/pkg-1.0.0.tgz']?.sha256 ?? '';
    writeFileSync(join(dir, 'blobs', sha.slice(0, 2), sha), new Uint8Array([1, 2, 3]));
    const origin = await serve({ mode: 'replay', manifest, missLog: join(dir, 'misses') });
    const response = await fetch(`${origin}/@scope/pkg/-/pkg-1.0.0.tgz`);
    expect(response.status).toBe(410);
    expect(await response.text()).toContain('integrity mismatch');
  });

  it('non-read methods are refused in every mode', async () => {
    const origin = await serve({ mode: 'record' });
    const response = await fetch(`${origin}/-/npm/v1/security/advisories/bulk`, { method: 'POST' });
    expect(response.status).toBe(405);
    expect(upstreamHits).toEqual([]);
  });

  it('a refused non-read in replay is a miss the teardown fails on, even if the client survives it', async () => {
    const missLog = join(dir, 'misses');
    const origin = await serve({ mode: 'replay', manifest: empty, missLog });
    const response = await fetch(`${origin}/-/npm/v1/security/advisories/bulk`, { method: 'POST' });
    expect(response.status).toBe(405);
    expect(registryMisses(missLog)).toEqual([expect.stringContaining('is not a read')]);
  });
});

describe('record faults keep nothing false', () => {
  it('a tarball that does not match its packument integrity is refused and not journaled', async () => {
    packumentIntegrity = `sha512-${createHash('sha512').update('other').digest('base64')}`;
    const manifest = await recordAll(['/@scope/pkg/-/pkg-1.0.0.tgz']);
    expect(manifest.entries).toEqual({});
  });

  it('transient upstream answers reach the client but are never recorded', async () => {
    upstreamStatus = 503;
    const origin = await serve({ mode: 'record' });
    expect((await fetch(`${origin}/@scope%2fpkg`)).status).toBe(503);
    upstreamStatus = 429;
    const limited = await fetch(`${origin}/@scope%2fpkg`);
    expect([limited.status, limited.headers.get('retry-after')]).toEqual([429, '120']);
    expect(mergeJournal(empty, join(dir, 'journal'), join(dir, 'blobs')).manifest.entries).toEqual(
      {},
    );
  });

  it('a redirect is refused: its Location would lead replay to the live registry', async () => {
    upstreamStatus = 302;
    const origin = await serve({ mode: 'record' });
    expect((await fetch(`${origin}/moved`, { redirect: 'manual' })).status).toBe(502);
  });

  it('a partial record (torn journal tail, blob never landed) merges only whole answers', async () => {
    await recordAll(['/@scope%2fpkg']);
    const journal = join(dir, 'journal', `record-${process.pid}.jsonl`);
    const ghost = {
      key: 'GET /ghost',
      entry: {
        status: 200,
        headers: {},
        sha256: 'ab'.repeat(32),
        size: 1,
        recordedAt: new Date().toISOString(),
      },
    };
    appendFileSync(journal, `${JSON.stringify(ghost)}\n{"key":"GET /torn","ent`);
    const result = mergeJournal(empty, join(dir, 'journal'), join(dir, 'blobs'));
    expect(Object.keys(result.manifest.entries)).toEqual(['GET /@scope%2Fpkg']);
    expect(result.refused).toEqual([
      expect.stringContaining('torn line'),
      expect.stringContaining('blob missing for GET /ghost'),
    ]);
  });

  it('the manifest file is byte-stable for an unchanged snapshot', async () => {
    const manifest = await recordAll(['/@scope%2fpkg', '/absent']);
    const path = join(dir, 'manifest.json');
    writeManifest(path, manifest);
    const first = readFileSync(path, 'utf8');
    writeManifest(path, readManifest(path));
    expect(readFileSync(path, 'utf8')).toBe(first);
  });
});

describe('freshness and mode', () => {
  it('a snapshot is as old as its oldest answer', async () => {
    const manifest = await recordAll(['/@scope%2fpkg']);
    const later = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const age = (now: Date) => snapshotViolations(manifest, now).filter((v) => v.includes('old'));
    expect(age(later(6.9))).toEqual([]);
    expect(age(later(7.1))).toEqual([expect.stringContaining('days old (max 7)')]);
  });

  it('the gate reads the checked commit time, never the wall clock: one commit, one verdict', async () => {
    const { manifest } = await packedManifest();
    const path = join(dir, 'manifest.json');
    writeManifest(path, manifest);
    const check = (daysAfterRecord: number) => {
      const repo = mkdtempSync(join(dir, 'repo-'));
      const at = new Date(Date.now() + daysAfterRecord * 24 * 60 * 60 * 1000).toISOString();
      const git = (...args: string[]) =>
        execFileSync('git', args, {
          cwd: repo,
          env: { ...process.env, GIT_COMMITTER_DATE: at, GIT_AUTHOR_DATE: at },
        });
      git('init', '-q');
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
      return spawnSync(process.execPath, [CHECK_SNAPSHOT], {
        cwd: repo,
        env: { ...process.env, RIFTY_REGISTRY_MANIFEST: path },
        encoding: 'utf8',
      });
    };
    expect(check(1).status).toBe(0);
    const late = check(8);
    expect(late.status).toBe(1);
    expect(late.stderr).toContain('days old (max 7)');
  });

  it('tarballs do not age: only mutable answers can drift', async () => {
    const manifest = await recordAll(['/@scope%2fpkg', '/@scope/pkg/-/pkg-1.0.0.tgz']);
    const old = '2020-01-01T00:00:00.000Z';
    const key = 'GET /@scope/pkg/-/pkg-1.0.0.tgz';
    const aged = {
      ...manifest,
      entries: { ...manifest.entries, [key]: { ...manifest.entries[key]!, recordedAt: old } },
    };
    expect(snapshotViolations(aged, new Date()).filter((v) => v.includes('old'))).toEqual([]);
  });

  it('CI must name the mode; off CI unset means a human dev server reading live', () => {
    expect(() => registryMode({ CI: 'true' })).toThrow(
      'RIFTY_REGISTRY must be replay | record | live on CI',
    );
    expect(() => registryMode({ RIFTY_REGISTRY: 'cache' })).toThrow('got "cache"');
    expect(registryMode({})).toBe('live');
    expect(registryMode({ CI: 'true', RIFTY_REGISTRY: 'replay' })).toBe('replay');
  });
});

describe('store bundles', () => {
  async function packed() {
    const manifest = await recordAll(['/@scope%2fpkg', '/@scope/pkg/-/pkg-1.0.0.tgz', '/absent']);
    const outbox = join(dir, 'outbox');
    const result = packPending(manifest, join(dir, 'blobs'), outbox);
    const bundleFile = join(outbox, `${result.bundle}.tar.gz`);
    let served = readFileSync(bundleFile);
    let storeHits = 0;
    const store = await listen(
      createServer((req, res) => {
        storeHits++;
        if (req.url !== `/assets/${result.bundle}.tar.gz`) return void res.writeHead(404).end();
        res.end(served);
      }),
    );
    return {
      manifest: { ...result.manifest, store: `${store}/assets/` },
      result,
      tamper: (bytes: Buffer) => {
        served = bytes;
      },
      hits: () => storeHits,
    };
  }
  const tgzKey = 'GET /@scope/pkg/-/pkg-1.0.0.tgz';
  const tgzHits = () => upstreamHits.filter((h) => h.startsWith('/@scope/pkg/-/')).length;

  it('the store holds mutable answers only; tarballs come from the registry, verified', async () => {
    const { manifest, result, hits } = await packed();
    expect(result.blobs).toBe(2);
    expect(manifest.entries[tgzKey]?.bundle).toBeUndefined();
    expect(manifest.entries['GET /absent']?.bundle).toBe(result.bundle);
    expect(snapshotViolations(manifest, new Date())).toEqual([]);
    const fresh = join(dir, 'fresh-blobs');
    upstreamHits = [];
    expect((await ensureBlobs(manifest, fresh)).fetched).toEqual([result.bundle, '1 tarball(s)']);
    expect(tgzHits()).toBe(1);
    // Cache hit: verified locally, neither store nor registry touched.
    expect((await ensureBlobs(manifest, fresh)).fetched).toEqual([]);
    expect([hits(), tgzHits()]).toEqual([1, 1]);
    const origin = await serve({ mode: 'replay', manifest, blobDir: fresh, upstream: undefined });
    const body = await (await fetch(`${origin}/@scope/pkg/-/pkg-1.0.0.tgz`)).arrayBuffer();
    expect(new Uint8Array(body)).toEqual(tarball);
  });

  it('registry tarball bytes that differ from the record fail as such, never retried', async () => {
    const { manifest } = await packed();
    tarballServed = new Uint8Array([0x1f, 0x8b, 9, 9]);
    upstreamHits = [];
    await expect(ensureBlobs(manifest, join(dir, 'fresh-blobs'))).rejects.toThrow(
      `tarball bytes differ from the record: ${tgzKey}`,
    );
    expect(tgzHits()).toBe(1);
  });

  it('an unpublished or taken-down version is named, not retried', async () => {
    const { manifest } = await packed();
    tarballServed = 404;
    upstreamHits = [];
    await expect(ensureBlobs(manifest, join(dir, 'fresh-blobs'))).rejects.toThrow(
      `registry tarball no longer published (404: unpublished or taken down): ${tgzKey}`,
    );
    expect(tgzHits()).toBe(1);
  });

  it('a registry outage at lane start fails as itself after retries', async () => {
    const { manifest } = await packed();
    tarballServed = 503;
    upstreamHits = [];
    await expect(
      ensureBlobs(manifest, join(dir, 'fresh-blobs'), { retryBaseMs: 1 }),
    ).rejects.toThrow('registry unavailable at lane start');
    expect(tgzHits()).toBe(3);
  });

  it('a corrupt cached blob is replaced by verified bytes, not a red on every run', async () => {
    const { manifest } = await packed();
    const fresh = join(dir, 'fresh-blobs');
    await ensureBlobs(manifest, fresh);
    const sha = manifest.entries[tgzKey]?.sha256 ?? '';
    writeFileSync(join(fresh, sha.slice(0, 2), sha), new Uint8Array([1, 2, 3]));
    upstreamHits = [];
    expect((await ensureBlobs(manifest, fresh)).fetched).toEqual(['1 tarball(s)']);
    expect(tgzHits()).toBe(1);
    expect(readFileSync(join(fresh, sha.slice(0, 2), sha))).toEqual(Buffer.from(tarball));
  });

  it('a stalled lane-start download fails as itself within its deadline', async () => {
    const { manifest } = await packed();
    tarballServed = 'stall';
    upstreamHits = [];
    await expect(
      ensureBlobs(manifest, join(dir, 'fresh-blobs'), { deadlineMs: 100, retryBaseMs: 1 }),
    ).rejects.toThrow('registry unavailable at lane start');
    expect(tgzHits()).toBe(3);
  });

  it('a transient lane-start answer is retried after its Retry-After', async () => {
    const { manifest } = await packed();
    tarballTransient = [{ status: 429, retryAfter: '1' }];
    upstreamHits = [];
    const started = Date.now();
    await ensureBlobs(manifest, join(dir, 'fresh-blobs'), { retryBaseMs: 1 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(tgzHits()).toBe(2);
  });

  it('a transient answer without Retry-After backs off exponentially', async () => {
    const { manifest } = await packed();
    tarballTransient = [{ status: 503 }];
    upstreamHits = [];
    const started = Date.now();
    await ensureBlobs(manifest, join(dir, 'fresh-blobs'), { retryBaseMs: 300 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(280);
    expect(tgzHits()).toBe(2);
  });

  it('a store asset whose bytes differ from its hash name is refused', async () => {
    const { manifest, tamper } = await packed();
    tamper(Buffer.from('not the bundle'));
    await expect(ensureBlobs(manifest, join(dir, 'fresh-blobs'))).rejects.toThrow(
      /has sha256 [0-9a-f]{64}/,
    );
  });

  it('a bundle missing from the store is a loud throw, not an empty snapshot', async () => {
    const { manifest } = await packed();
    const gone = { ...manifest, store: `${manifest.store}gone/` };
    await expect(ensureBlobs(gone, join(dir, 'fresh-blobs'))).rejects.toThrow(
      'bundle missing from the store',
    );
  });

  it('the static gate refuses unpacked mutable answers and tarballs in the store', async () => {
    const manifest = await recordAll(['/@scope%2fpkg', '/@scope/pkg/-/pkg-1.0.0.tgz']);
    const withStore = { ...manifest, store: 'https://store.invalid/' };
    expect(snapshotViolations(withStore, new Date())).toEqual([
      expect.stringContaining('GET /@scope%2Fpkg: not in a store bundle'),
    ]);
    const stored = {
      ...withStore,
      entries: { [tgzKey]: { ...manifest.entries[tgzKey]!, bundle: 'f'.repeat(64) } },
    };
    expect(snapshotViolations(stored, new Date())).toContainEqual(
      expect.stringContaining('tarball in the store'),
    );
  });

  it('re-observing the same bytes keeps the entry in its bundle', async () => {
    const { manifest, result } = await packed();
    const again = mergeJournal(manifest, join(dir, 'journal'), join(dir, 'blobs')).manifest;
    expect(again.entries['GET /@scope%2Fpkg']?.bundle).toBe(result.bundle);
  });

  it('percent-escape case is URI identity, not a different request', () => {
    expect(requestKey('GET', '/@napi-rs%2fcanvas', undefined)).toBe('GET /@napi-rs%2Fcanvas');
  });
});

describe('publication', () => {
  it('request credentials never reach upstream or the store; response cookies are not kept', async () => {
    const origin = await serve({ mode: 'record' });
    await fetch(`${origin}/@scope%2fpkg`, {
      headers: { authorization: 'Bearer npm_secret', cookie: 'sid=1', 'npm-session': 'abc' },
    });
    expect(Object.keys(upstreamHeaders)).not.toContain('authorization');
    expect(Object.keys(upstreamHeaders)).not.toContain('cookie');
    expect(Object.keys(upstreamHeaders)).not.toContain('npm-session');
    const { manifest } = mergeJournal(empty, join(dir, 'journal'), join(dir, 'blobs'));
    expect(manifest.entries['GET /@scope%2Fpkg']?.headers).toEqual({
      'content-type': 'application/json',
      'cache-control': 'public, max-age=300',
    });
    const stored = JSON.stringify(manifest);
    expect(stored).not.toMatch(/secret|sid=|abc/);
    expect(publishViolations(manifest, join(dir, 'blobs'))).toEqual([]);
  });

  it('a body naming a denied internal host is not packable', async () => {
    const manifest = await recordAll(['/@scope%2fpkg']);
    // The upstream's own host label stands in for an internal one (ADR-0583 lists only digests).
    const label = '127';
    const denied = [{ length: 3, sha256: createHash('sha256').update(label).digest('hex') }];
    expect(publishViolations(manifest, join(dir, 'blobs'), undefined, denied)).toEqual([
      expect.stringMatching(/^GET \/@scope%2Fpkg: .*denied internal-host label/),
    ]);
  });

  it('a header outside the kept set is not publishable', async () => {
    const manifest = await recordAll(['/@scope%2fpkg']);
    const key = 'GET /@scope%2Fpkg';
    const leaky = {
      ...manifest,
      entries: { [key]: { ...manifest.entries[key]!, headers: { 'set-cookie': 'x' } } },
    };
    expect(publishViolations(leaky, join(dir, 'blobs'))).toEqual([
      expect.stringContaining('header set-cookie is not publishable'),
    ]);
  });
});
