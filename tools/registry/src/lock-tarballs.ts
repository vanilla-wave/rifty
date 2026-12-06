/**
 * Lane start in lock mode (ADR-0586): every tarball a committed gate lock names
 * is fetched once from the registry, checked against the lock's integrity and
 * kept in a local cache the route serves from. A registry outage, an
 * unpublished version or bytes that differ from the lock fail here, as
 * themselves, before any test runs.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

export interface LockTarball {
  /** Decoded request path under the registry root, e.g. `/@scope/pkg/-/pkg-1.0.0.tgz`. */
  readonly path: string;
  readonly integrity: string;
  /** The lock that names it (first one, for messages). */
  readonly lock: string;
}

export class LaneStartError extends Error {}

function locksUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  if (statSync(dir).isFile()) return [dir];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules') return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return locksUnder(path);
    return entry.name === 'package-lock.json' || entry.name.endsWith('.json.gz') ? [path] : [];
  });
}

/** A lock's text; a baked snapshot (`*.json.gz`, ADR-0135) carries its committed lock in `lockfile`. */
function lockText(file: string): string {
  if (!file.endsWith('.json.gz')) return readFileSync(file, 'utf8');
  let lockfile: unknown;
  try {
    lockfile = (
      JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as { lockfile?: unknown }
    ).lockfile;
  } catch (error) {
    throw new LaneStartError(`${file}: baked snapshot unreadable: ${(error as Error).message}`);
  }
  if (typeof lockfile !== 'string' || lockfile.length === 0) {
    throw new LaneStartError(`${file}: baked snapshot has no lockfile field`);
  }
  return lockfile;
}

/** Request path for a registry URL: decoded, so `%2f` and `/` name one tarball. */
export function registryPath(url: string, upstream: string): string | undefined {
  if (!url.startsWith(upstream)) return undefined;
  return decodeURIComponent(new URL(url).pathname.slice(new URL(upstream).pathname.length - 1));
}

/**
 * Tarballs of every lock under `roots`. Fail-closed: an entry fetched from
 * anywhere but the upstream would leave the route; one path with two
 * integrities cannot both be true.
 */
export function collectLockTarballs(
  roots: readonly string[],
  upstream: string,
): Map<string, LockTarball> {
  const tarballs = new Map<string, LockTarball>();
  for (const lock of roots.flatMap(locksUnder)) {
    const parsed = JSON.parse(lockText(lock)) as {
      packages?: Record<string, { resolved?: string; integrity?: string; link?: boolean }>;
    };
    for (const [key, entry] of Object.entries(parsed.packages ?? {})) {
      if (key === '' || entry.link === true || entry.resolved === undefined) continue;
      if (entry.resolved.startsWith('file:')) continue;
      const path = registryPath(entry.resolved, upstream);
      if (path === undefined || entry.integrity === undefined) {
        throw new LaneStartError(
          `${lock}: ${key} is ${entry.integrity === undefined ? 'missing integrity' : `resolved outside the registry upstream ${upstream}`} (${entry.resolved})`,
        );
      }
      const known = tarballs.get(path);
      if (known !== undefined && known.integrity !== entry.integrity) {
        throw new LaneStartError(
          `${path}: ${known.lock} and ${lock} name different integrity for one tarball`,
        );
      }
      tarballs.set(path, { path, integrity: entry.integrity, lock });
    }
  }
  return tarballs;
}

/** True when `bytes` match one of the SRI hashes npm supports (sha512, sha1). */
export function integrityMatches(integrity: string, bytes: Uint8Array): boolean {
  return integrity.split(/\s+/).some((sri) => {
    const match = /^(sha512|sha1)-(.+)$/.exec(sri);
    if (match === null) return false;
    return createHash(match[1]!).update(bytes).digest('base64') === match[2];
  });
}

export function cacheFile(cacheDir: string, integrity: string): string {
  return join(cacheDir, createHash('sha256').update(integrity).digest('hex'));
}

/** Verified bytes from the cache, or undefined (absent or not matching: refetched). */
export function readCached(cacheDir: string, tarball: LockTarball): Uint8Array | undefined {
  const file = cacheFile(cacheDir, tarball.integrity);
  if (!existsSync(file)) return undefined;
  const bytes = readFileSync(file);
  return integrityMatches(tarball.integrity, bytes) ? bytes : undefined;
}

export interface FetchPolicy {
  readonly fetch?: typeof fetch;
  /** Per attempt, body included. */
  readonly deadlineMs?: number;
  /** Backoff `base × 2^attempt` between transient failures. */
  readonly retryBaseMs?: number;
}

const ATTEMPTS = 3;
const PARALLEL = 16;

/** One tarball into the cache. Transport, 5xx and 429 are retried; any other answer is final. */
async function fetchOne(
  tarball: LockTarball,
  upstream: string,
  cacheDir: string,
  policy: FetchPolicy,
): Promise<string | undefined> {
  const { fetch: doFetch = fetch, deadlineMs = 120_000, retryBaseMs = 1_000 } = policy;
  const url = new URL(tarball.path.slice(1), upstream).href;
  let last = '';
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, retryBaseMs * 2 ** (attempt - 1)));
    let response: Response;
    let bytes: Uint8Array;
    try {
      response = await doFetch(url, { signal: AbortSignal.timeout(deadlineMs) });
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      last = `registry unavailable at lane start: ${url}: ${(error as Error).message}`;
      continue;
    }
    if (response.status >= 500 || response.status === 429) {
      last = `registry unavailable at lane start: ${url}: ${response.status}`;
      continue;
    }
    if (response.status !== 200) {
      return `registry tarball no longer published (${response.status}): ${url}, named by ${tarball.lock}`;
    }
    if (!integrityMatches(tarball.integrity, bytes)) {
      return `tarball bytes differ from the lock: ${url}, ${tarball.lock} says ${tarball.integrity}`;
    }
    // Lanes on one machine share the cache: a temp name per writer, then an atomic rename.
    const file = cacheFile(cacheDir, tarball.integrity);
    const temp = `${file}.${process.pid}-${randomUUID()}.tmp`;
    writeFileSync(temp, bytes);
    renameSync(temp, file);
    return undefined;
  }
  return last;
}

/** Makes every lock tarball present and verified in `cacheDir`; throws naming each failure. */
export async function prefetchLockTarballs(
  tarballs: ReadonlyMap<string, LockTarball>,
  upstream: string,
  cacheDir: string,
  policy: FetchPolicy = {},
): Promise<{ fetched: number }> {
  mkdirSync(cacheDir, { recursive: true });
  const missing = [...tarballs.values()].filter((t) => readCached(cacheDir, t) === undefined);
  const failures: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < missing.length) {
      const failure = await fetchOne(missing[next++]!, upstream, cacheDir, policy);
      if (failure !== undefined) failures.push(failure);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, missing.length) }, worker));
  if (failures.length > 0) {
    throw new LaneStartError(
      `npm-registry lock lane cannot start (${failures.length} tarball(s)):\n${failures.map((f) => `  - ${f}`).join('\n')}`,
    );
  }
  return { fetched: missing.length };
}
