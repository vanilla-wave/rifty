/**
 * Store bundles (ADR-0584 §Store): mutable answers travel as `<sha256>.tar.gz`
 * assets of one fixed release; the manifest names each entry's bundle by hash.
 * Version tarballs never enter the store: they come from the registry at their
 * recorded path, immutable there. A fetched bundle is checked against its name,
 * every blob against its address.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import {
  type SnapshotEntry,
  SnapshotError,
  type SnapshotManifest,
  getBlob,
  isImmutableEntry,
  putBlob,
  sha256Hex,
} from './snapshot-store.ts';

export const BUNDLE_SUFFIX = '.tar.gz';

function blobIntact(blobDir: string, key: string, entry: SnapshotEntry): boolean {
  try {
    getBlob(blobDir, key, entry);
    return true;
  } catch (error) {
    if (error instanceof SnapshotError) return false;
    throw error;
  }
}

/** Packs every not-yet-bundled mutable entry's blob into one bundle in `outbox`. */
export function packPending(
  manifest: SnapshotManifest,
  blobDir: string,
  outbox: string,
): { manifest: SnapshotManifest; bundle?: string; blobs: number } {
  const pending = Object.entries(manifest.entries).filter(
    ([k, e]) => e.bundle === undefined && !isImmutableEntry(k, e),
  );
  if (pending.length === 0) return { manifest, blobs: 0 };
  for (const [key, entry] of pending) getBlob(blobDir, key, entry);
  const shas = [...new Set(pending.map(([, entry]) => entry.sha256))];
  const work = mkdtempSync(join(tmpdir(), 'rifty-registry-pack-'));
  try {
    const list = join(work, 'members');
    writeFileSync(list, `${shas.map((sha) => `${sha.slice(0, 2)}/${sha}`).join('\n')}\n`);
    const archive = join(work, 'bundle');
    execFileSync('tar', ['-czf', archive, '-C', blobDir, '-T', list]);
    const bytes = readFileSync(archive);
    const bundle = sha256Hex(bytes);
    mkdirSync(outbox, { recursive: true });
    renameSync(archive, join(outbox, `${bundle}${BUNDLE_SUFFIX}`));
    const entries = Object.fromEntries(
      Object.entries(manifest.entries).map(([key, e]) => [
        key,
        e.bundle || isImmutableEntry(key, e) ? e : { ...e, bundle },
      ]),
    );
    return { manifest: { ...manifest, entries }, bundle, blobs: shas.length };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)],
  );
}

/** Lane-start network policy; tests shrink the clocks. */
export interface FetchPolicy {
  readonly fetch?: typeof fetch;
  /** Per attempt, body included: a stalled or trickling answer is a transport failure. */
  readonly deadlineMs?: number;
  /** Backoff `base × 2^attempt` when the answer names no `Retry-After`. */
  readonly retryBaseMs?: number;
}

const ATTEMPTS = 3;
const MAX_RETRY_AFTER_MS = 60_000;

function backoffMs(response: Response | undefined, attempt: number, baseMs: number): number {
  const header = response?.headers.get('retry-after') ?? null;
  const seconds = header === null ? Number.NaN : Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  return baseMs * 2 ** attempt;
}

/**
 * GET with backed-off retries for transport failures, 5xx and 429 only. A
 * definitive answer (404, 410, other 4xx) is returned as is: the caller names
 * what it means.
 */
async function download(
  url: string,
  policy: FetchPolicy,
): Promise<{ bytes: Uint8Array } | { status: number }> {
  const { fetch: doFetch = fetch, deadlineMs = 300_000, retryBaseMs = 1_000 } = policy;
  let last: unknown;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    let response: Response | undefined;
    try {
      response = await doFetch(url, { signal: AbortSignal.timeout(deadlineMs) });
      if (response.ok) return { bytes: new Uint8Array(await response.arrayBuffer()) };
      if (response.status < 500 && response.status !== 429) return { status: response.status };
      last = new Error(`${response.status} ${response.statusText}`);
    } catch (error) {
      last = error;
    }
    if (attempt + 1 < ATTEMPTS) {
      await new Promise((resolve) =>
        setTimeout(resolve, backoffMs(response, attempt, retryBaseMs)),
      );
    }
  }
  throw new SnapshotError(`registry unavailable at lane start: ${url}: ${(last as Error).message}`);
}

/**
 * Makes every manifest entry's blob present and intact in `blobDir`, fetching
 * the bundles that hold missing ones. Anything it cannot prove is a throw.
 */
export async function ensureBlobs(
  manifest: SnapshotManifest,
  blobDir: string,
  policy: FetchPolicy = {},
): Promise<{ fetched: readonly string[] }> {
  const missing = Object.entries(manifest.entries).filter(([k, e]) => !blobIntact(blobDir, k, e));
  const tarballs = missing.filter(([k, e]) => isImmutableEntry(k, e));
  const stored = missing.filter(([k, e]) => !isImmutableEntry(k, e));
  const unpacked = stored.filter(([, e]) => e.bundle === undefined).map(([k]) => k);
  if (unpacked.length > 0) {
    throw new SnapshotError(
      `registry snapshot entries recorded but never packed: ${unpacked.slice(0, 5).join(', ')}${unpacked.length > 5 ? ` (+${unpacked.length - 5})` : ''}. Run pnpm registry:pack && pnpm registry:upload`,
    );
  }
  const bundles = [...new Set(stored.map(([, e]) => e.bundle as string))].sort();
  if (bundles.length > 0 && manifest.store === undefined) {
    throw new SnapshotError('registry snapshot manifest names bundles but no store');
  }
  for (const bundle of bundles) {
    const url = `${manifest.store}${bundle}${BUNDLE_SUFFIX}`;
    const got = await download(url, policy);
    if (!('bytes' in got)) {
      throw new SnapshotError(
        `registry snapshot bundle missing from the store: ${url}: ${got.status}`,
      );
    }
    const bytes = got.bytes;
    const actual = sha256Hex(bytes);
    if (actual !== bundle) {
      throw new SnapshotError(`registry snapshot bundle ${url} has sha256 ${actual}`);
    }
    const work = mkdtempSync(join(tmpdir(), 'rifty-registry-unpack-'));
    try {
      writeFileSync(join(work, 'bundle'), bytes);
      mkdirSync(join(work, 'out'));
      execFileSync('tar', ['-xzf', join(work, 'bundle'), '-C', join(work, 'out')]);
      // putBlob re-addresses each member by its own bytes: a mislabelled member lands nowhere useful.
      for (const file of walk(join(work, 'out'))) {
        if (relative(join(work, 'out'), file).includes('..')) continue;
        putBlob(blobDir, new Uint8Array(readFileSync(file)));
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
  // Tarballs: the registry's immutable bytes at the recorded path, held to the recorded sha256.
  // A mismatch is a verdict, never retried.
  const queue = [...tarballs];
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        const [key, entry] = next;
        const url = new URL(key.slice('GET /'.length), manifest.upstream).href;
        const got = await download(url, policy);
        if (!('bytes' in got)) {
          throw new SnapshotError(
            `registry tarball no longer published (${got.status}: unpublished or taken down): ${key}. Re-record the lane that reads it: pnpm registry:record -- <lane>`,
          );
        }
        const actual = sha256Hex(got.bytes);
        const [algorithm = '', sri = ''] = (entry.integrity ?? '').split('-', 2);
        if (
          actual !== entry.sha256 ||
          sri === '' ||
          createHash(algorithm).update(got.bytes).digest('base64') !== sri
        ) {
          throw new SnapshotError(
            `tarball bytes differ from the record: ${key}: want sha256 ${entry.sha256} and ${entry.integrity}, got sha256 ${actual}`,
          );
        }
        putBlob(blobDir, got.bytes);
      }
    }),
  );
  for (const [key, entry] of missing) getBlob(blobDir, key, entry);
  return {
    fetched: [...bundles, ...(tarballs.length > 0 ? [`${tarballs.length} tarball(s)`] : [])],
  };
}

export function outboxBundles(outbox: string): string[] {
  return existsSync(outbox) ? readdirSync(outbox).filter((f) => f.endsWith(BUNDLE_SUFFIX)) : [];
}
