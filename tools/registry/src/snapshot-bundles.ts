/**
 * Store bundles (ADR-0584 §Store): blobs travel as `<sha256>.tar.gz` assets of
 * one fixed release; the manifest names each entry's bundle by hash. A fetched
 * bundle is checked against its name, every blob against its address.
 */
import { execFileSync } from 'node:child_process';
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

/** Packs every not-yet-bundled entry's blob into one bundle in `outbox`. */
export function packPending(
  manifest: SnapshotManifest,
  blobDir: string,
  outbox: string,
): { manifest: SnapshotManifest; bundle?: string; blobs: number } {
  const pending = Object.entries(manifest.entries).filter(([, e]) => e.bundle === undefined);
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
      Object.entries(manifest.entries).map(([key, e]) => [key, e.bundle ? e : { ...e, bundle }]),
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

async function download(url: string, doFetch: typeof fetch): Promise<Uint8Array> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await doFetch(url);
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      last = new Error(`${response.status} ${response.statusText}`);
      if (response.status < 500 && response.status !== 429) break;
    } catch (error) {
      last = error;
    }
  }
  throw new SnapshotError(`registry snapshot bundle ${url}: ${(last as Error).message}`);
}

/**
 * Makes every manifest entry's blob present and intact in `blobDir`, fetching
 * the bundles that hold missing ones. Anything it cannot prove is a throw.
 */
export async function ensureBlobs(
  manifest: SnapshotManifest,
  blobDir: string,
  doFetch: typeof fetch = fetch,
): Promise<{ fetched: readonly string[] }> {
  const missing = Object.entries(manifest.entries).filter(([k, e]) => !blobIntact(blobDir, k, e));
  const unpacked = missing.filter(([, e]) => e.bundle === undefined).map(([k]) => k);
  if (unpacked.length > 0) {
    throw new SnapshotError(
      `registry snapshot entries recorded but never packed: ${unpacked.slice(0, 5).join(', ')}${unpacked.length > 5 ? ` (+${unpacked.length - 5})` : ''}. Run pnpm registry:pack && pnpm registry:upload`,
    );
  }
  const bundles = [...new Set(missing.map(([, e]) => e.bundle as string))].sort();
  if (bundles.length > 0 && manifest.store === undefined) {
    throw new SnapshotError('registry snapshot manifest names bundles but no store');
  }
  for (const bundle of bundles) {
    const url = `${manifest.store}${bundle}${BUNDLE_SUFFIX}`;
    const bytes = await download(url, doFetch);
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
  for (const [key, entry] of missing) getBlob(blobDir, key, entry);
  return { fetched: bundles };
}

export function outboxBundles(outbox: string): string[] {
  return existsSync(outbox) ? readdirSync(outbox).filter((f) => f.endsWith(BUNDLE_SUFFIX)) : [];
}
