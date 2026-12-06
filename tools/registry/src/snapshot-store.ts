/**
 * Recorded npm-registry snapshot (ADR-0584): a committed manifest maps each
 * request key to a content-addressed blob of the bytes the registry served.
 * Blobs are verified by sha256 on every read; a record journal is merged into
 * the manifest only after its blob is durable.
 */
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

export interface SnapshotEntry {
  readonly status: number;
  /** Response headers replay serves; only those the recorder keeps (`KEPT_HEADERS`). */
  readonly headers: Readonly<Record<string, string>>;
  readonly sha256: string;
  readonly size: number;
  /** ISO time the registry answered. Snapshot date = the oldest mutable entry. */
  readonly recordedAt: string;
  /** Tarballs: the packument's `dist.integrity` the bytes were checked against. */
  readonly integrity?: string;
  /** sha256 of the store bundle holding the blob; absent = recorded here, not packed yet. */
  readonly bundle?: string;
}

export interface SnapshotManifest {
  readonly version: 1;
  /** Registry origin the entries were recorded from (data, not a fetch target). */
  readonly upstream: string;
  /** Base URL of the bundle store; a bundle is `<store><sha256>.tar.gz` (ADR-0584 §Store). */
  readonly store?: string;
  readonly entries: Readonly<Record<string, SnapshotEntry>>;
}

/** Headers that can change what a fetch client observes; everything else is transport. */
export const KEPT_HEADERS = ['content-type', 'cache-control'] as const;

/**
 * Request identity, up to URI equivalence. A packument has two representations (full JSON vs
 * `application/vnd.npm.install-v1+json`), so the accept class is part of the key.
 */
export function requestKey(method: string, path: string, accept: string | undefined): string {
  const corgi = accept?.includes('application/vnd.npm.install-v1+json') === true;
  return `${method === 'HEAD' ? 'GET' : method} ${normalizePath(path)}${corgi ? ' corgi' : ''}`;
}

/** Percent-escape hex case is not part of a URI's identity (RFC 3986 §6.2.2.1): npm sends `%2f`, npm-client `%2F`. */
export function normalizePath(path: string): string {
  return path.replace(/%[0-9a-f]{2}/gi, (escape) => escape.toUpperCase());
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export class SnapshotError extends Error {
  override name = 'SnapshotError';
}

export function readManifest(path: string): SnapshotManifest {
  if (!existsSync(path)) {
    throw new SnapshotError(`registry snapshot manifest missing: ${path}`);
  }
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as SnapshotManifest;
  if (parsed.version !== 1) {
    throw new SnapshotError(
      `registry snapshot manifest ${path}: unknown version ${parsed.version}`,
    );
  }
  return parsed;
}

/** Stable bytes: sorted keys, so an unchanged snapshot is an unchanged file. */
export function writeManifest(path: string, manifest: SnapshotManifest): void {
  const entries = Object.fromEntries(
    Object.keys(manifest.entries)
      .sort()
      .map((key) => [key, manifest.entries[key]]),
  );
  const tmp = `${path}.tmp-${process.pid}`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(tmp, `${JSON.stringify({ ...manifest, entries }, null, 1)}\n`);
  renameSync(tmp, path);
}

const LOCK_WAIT_MS = 120_000;

/**
 * Runs one read–modify–write of the manifest at `path` alone: concurrent
 * record/refresh/pack commands each land instead of the last write dropping the
 * others' entries. A lock left by a killed command is a loud timeout naming it.
 */
export function withManifestLock<T>(path: string, update: () => T): T {
  const lock = `${path}.lock`;
  mkdirSync(dirname(path), { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (Date.now() > deadline) {
        throw new Error(
          `registry manifest locked: ${lock} (remove it if no registry command runs)`,
        );
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    return update();
  } finally {
    rmSync(lock, { force: true });
  }
}

function blobPath(blobDir: string, sha256: string): string {
  return join(blobDir, sha256.slice(0, 2), sha256);
}

/**
 * Idempotent, atomic: a reader never sees a partial blob under its final name.
 * A file already there whose bytes are not its address (a corrupt cache) is replaced.
 */
export function putBlob(blobDir: string, bytes: Uint8Array): string {
  const sha256 = sha256Hex(bytes);
  const path = blobPath(blobDir, sha256);
  if (existsSync(path) && sha256Hex(new Uint8Array(readFileSync(path))) === sha256) return sha256;
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, path);
  return sha256;
}

/** The blob's bytes, proven equal to the manifest's address; anything else throws. */
export function getBlob(blobDir: string, key: string, entry: SnapshotEntry): Uint8Array {
  const path = blobPath(blobDir, entry.sha256);
  if (!existsSync(path)) {
    throw new SnapshotError(
      `registry snapshot blob missing for ${key}: ${entry.sha256} not in ${blobDir}`,
    );
  }
  const bytes = new Uint8Array(readFileSync(path));
  const actual = sha256Hex(bytes);
  if (actual !== entry.sha256 || bytes.byteLength !== entry.size) {
    throw new SnapshotError(
      `registry snapshot blob integrity mismatch for ${key}: want sha256 ${entry.sha256} (${entry.size} B), got ${actual} (${bytes.byteLength} B)`,
    );
  }
  return bytes;
}

/** One line per recorded response; appended only after `putBlob` returned. */
export function appendJournal(journalDir: string, key: string, entry: SnapshotEntry): void {
  mkdirSync(journalDir, { recursive: true });
  appendFileSync(
    join(journalDir, `record-${process.pid}.jsonl`),
    `${JSON.stringify({ key, entry })}\n`,
  );
}

export interface MergeResult {
  readonly manifest: SnapshotManifest;
  readonly added: number;
  readonly replaced: number;
  /** Journal lines refused: torn tail of a killed recorder, or a blob that never landed. */
  readonly refused: readonly string[];
}

/** Upsert every journal line whose blob is present and intact; later lines win. */
export function mergeJournal(
  base: SnapshotManifest,
  journalDir: string,
  blobDir: string,
): MergeResult {
  const entries: Record<string, SnapshotEntry> = { ...base.entries };
  const refused: string[] = [];
  let added = 0;
  let replaced = 0;
  const files = existsSync(journalDir)
    ? readdirSync(journalDir)
        .filter((f) => f.endsWith('.jsonl'))
        .sort()
    : [];
  const lines: { key: string; entry: SnapshotEntry }[] = [];
  for (const file of files) {
    for (const line of readFileSync(join(journalDir, file), 'utf8').split('\n')) {
      if (line === '') continue;
      try {
        lines.push(JSON.parse(line) as { key: string; entry: SnapshotEntry });
      } catch {
        refused.push(`${file}: torn line ${JSON.stringify(line.slice(0, 80))}`);
      }
    }
  }
  lines.sort((a, b) => a.entry.recordedAt.localeCompare(b.entry.recordedAt));
  for (const { key, entry } of lines) {
    try {
      getBlob(blobDir, key, entry);
    } catch (error) {
      refused.push((error as Error).message);
      continue;
    }
    const previous = entries[key];
    if (previous === undefined) added++;
    else if (previous.sha256 !== entry.sha256) replaced++;
    // Same bytes re-observed: still packed where they were.
    entries[key] =
      previous?.sha256 === entry.sha256 && previous.bundle !== undefined
        ? { ...entry, bundle: previous.bundle }
        : entry;
  }
  return { manifest: { ...base, entries }, added, replaced, refused };
}

/** A version tarball: immutable once published (npm refuses republish), integrity-pinned. */
export function isTarballKey(key: string): boolean {
  return /^GET \S+\/-\/[^/\s]+\.tgz(?:\?\S*)?$/.test(key);
}

/** A 200 tarball: never in the store; fetched from the registry by its recorded address. */
export function isImmutableEntry(key: string, entry: SnapshotEntry): boolean {
  return isTarballKey(key) && entry.status === 200;
}

/**
 * Oldest `recordedAt` among mutable answers (packuments, 404s): the snapshot
 * is as stale as its stalest one. Tarballs cannot drift, so they do not age.
 * Reported, never gated (ADR-0584 §Freshness: age is the canary's).
 */
export function snapshotRecordedAt(manifest: SnapshotManifest): string | undefined {
  let oldest: string | undefined;
  for (const [key, entry] of Object.entries(manifest.entries)) {
    if (isImmutableEntry(key, entry)) continue;
    if (oldest === undefined || entry.recordedAt < oldest) oldest = entry.recordedAt;
  }
  return oldest;
}
