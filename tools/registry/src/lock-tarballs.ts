/**
 * Lane start in lock mode (ADR-0586): every tarball a committed gate lock names
 * and a lane consumer can request is fetched once from the registry, checked
 * against the lock's integrity and kept in a local cache the route serves from.
 * A registry outage, a registry too slow for the budget, an unpublished version
 * or bytes that differ from the lock fail here, as themselves, before any test.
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
import { setTimeout as sleep } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { nativeSupported } from '../../../packages/npm-client/src/native-gate.ts';
import { LANE_START_BUDGET_MS } from './registry-mode.ts';
import { upstreamTarget } from './upstream-target.ts';

export interface LockTarball {
  /** Decoded request path under the registry root, e.g. `/@scope/pkg/-/pkg-1.0.0.tgz`. */
  readonly path: string;
  readonly integrity: string;
  /** The lock that names it (first one, for messages). */
  readonly lock: string;
  /** Set when not prefetched: a native binary no lane consumer installs. */
  readonly native?: Platform;
}

/** As npm writes it: the manifest's array or one string. */
interface Platform {
  readonly cpu?: string | readonly string[];
  readonly os?: string | readonly string[];
}

export class LaneStartError extends Error {}

/** npm-install-checks `checkList`: a string is one entry; `any`; a `!x` excludes x; non-negated entries must name `value`. */
function npmChecks(field: Platform['os'], value: string): boolean {
  if (field === undefined) return true;
  const list = typeof field === 'string' ? [field] : field;
  if (list.length === 1 && list[0] === 'any') return true;
  const allowed = list.filter((entry) => !entry.startsWith('!'));
  if (list.some((entry) => entry === `!${value}`)) return false;
  return allowed.length === 0 || allowed.includes(value);
}

/**
 * A lane consumer requests the tarball: rifty's installer admits it, or npm on
 * this host would install it (npm-install-checks `checkPlatform`; `libc`
 * ignored — over-fetching a musl variant is harmless).
 */
function laneRequests(platform: Platform): boolean {
  return (
    // A string `cpu` reads as absent: over-fetched (rifty's replay rejects it as malformed).
    nativeSupported({ cpu: Array.isArray(platform.cpu) ? [...platform.cpu] : undefined }) ||
    (npmChecks(platform.os, process.platform) && npmChecks(platform.cpu, process.arch))
  );
}

/** Every lock file under `dir` (or `dir` itself when it is one). */
export function locksUnder(dir: string): string[] {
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
export function lockText(file: string): string {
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

/** Request path for a registry URL: decoded, so `%2f` and `/` name one tarball; none when it would leave the upstream. */
export function registryPath(url: string, upstream: string): string | undefined {
  if (!url.startsWith(upstream)) return undefined;
  const path = decodeURIComponent(
    new URL(url).pathname.slice(new URL(upstream).pathname.length - 1),
  );
  return upstreamTarget(path, new URL(upstream)) === undefined ? undefined : path;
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
      packages?: Record<
        string,
        { resolved?: string; integrity?: string; link?: boolean } & Platform
      >;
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
      const platform = { cpu: entry.cpu, os: entry.os };
      tarballs.set(path, {
        path,
        integrity: entry.integrity,
        lock,
        ...(laneRequests(platform) ? {} : { native: platform }),
      });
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
  /** Whole prefetch; default LANE_START_BUDGET_MS. */
  readonly budgetMs?: number;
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
  budget: AbortSignal,
): Promise<string | undefined> {
  // 20 s: two stalled attempts still leave a third inside the 60 s budget.
  const { fetch: doFetch = fetch, deadlineMs = 20_000, retryBaseMs = 1_000 } = policy;
  const target = upstreamTarget(tarball.path, new URL(upstream));
  if (target === undefined) return `${tarball.path} would leave the upstream ${upstream}`;
  const url = target.href;
  let last = '';
  const cut = () => `cut by the lane-start budget: ${url}${last && ` (before: ${last})`}`;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await sleep(retryBaseMs * 2 ** (attempt - 1), undefined, { signal: budget }).catch(() => {});
    }
    if (budget.aborted) return cut();
    let response: Response;
    let bytes: Uint8Array;
    try {
      const signal = AbortSignal.any([AbortSignal.timeout(deadlineMs), budget]);
      response = await doFetch(url, { signal });
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (budget.aborted) return cut();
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

/**
 * Makes every lock tarball but the skipped natives present and verified in
 * `cacheDir` within the budget; throws naming each failure.
 */
export async function prefetchLockTarballs(
  tarballs: ReadonlyMap<string, LockTarball>,
  upstream: string,
  cacheDir: string,
  policy: FetchPolicy = {},
): Promise<{ prefetched: number; fetched: number; skipped: number }> {
  const budgetMs = policy.budgetMs ?? LANE_START_BUDGET_MS;
  const budget = AbortSignal.timeout(budgetMs);
  mkdirSync(cacheDir, { recursive: true });
  const wanted = [...tarballs.values()].filter((t) => t.native === undefined);
  const missing = wanted.filter((t) => readCached(cacheDir, t) === undefined);
  const failures: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < missing.length && !budget.aborted) {
      const failure = await fetchOne(missing[next++]!, upstream, cacheDir, policy, budget);
      if (failure !== undefined) failures.push(failure);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, missing.length) }, worker));
  const unverified = missing.length - next + failures.length;
  if (budget.aborted && unverified > 0) {
    const verified = wanted.length - unverified;
    throw new LaneStartError(
      `registry too slow at lane start: ${verified} of ${wanted.length} tarball(s) verified in ${budgetMs / 1000} s:\n${failures.map((f) => `  - ${f}`).join('\n')}`,
    );
  }
  if (failures.length > 0) {
    throw new LaneStartError(
      `npm-registry lock lane cannot start (${failures.length} tarball(s)):\n${failures.map((f) => `  - ${f}`).join('\n')}`,
    );
  }
  return {
    prefetched: wanted.length,
    fetched: missing.length,
    skipped: tarballs.size - wanted.length,
  };
}
