import type { FsStat } from './stat-metadata.ts';
import type { VfsDirent } from './types.ts';

/**
 * Sync-side counterpart of {@link Vfs}. Implementations:
 *   - {@link MemoryFsSync} — in-memory, backed by a shared `MemoryBackend`
 *     (ADR-0014).
 *   - {@link OpfsFsSync} — OPFS via `FileSystemSyncAccessHandle`, Worker
 *     realm only (ADR-0013).
 *
 * Own module so backend impls and the swap-in registry (`sync-mirror.ts`)
 * don't import each other.
 *
 * **Path invariant** — every method asserts an absolute POSIX path on entry,
 * then normalises it: trailing slashes stripped, `.`/`..` collapsed. Relative
 * inputs throw (ADR-0199); cwd anchoring belongs to callers above VFS.
 *
 * **Links (ADR-0596)** — a store keeps link nodes and never follows one: a walk that meets a link
 * mid-path, or a following call on a link, throws `VfsError('ELINK', <link path>)`. The FsSync a
 * realm installs ({@link setSyncMirror}) is a {@link LinkResolvingFsSync} over it, which follows in
 * that realm's namespace. "Follows" below = the final link is followed; every call follows the
 * links before the final name.
 */
export interface FsSync {
  existsSync(path: string): boolean;
  readFileBytesSync(path: string): Uint8Array;
  /**
   * Positional read (ADR-0576): exactly bytes `[position, min(size, position +
   * length))` of the current content, empty at/after EOF. Errors as
   * {@link readFileBytesSync}. Read-only, valid until the store's next
   * mutation (may be a view). `TypeError` unless both are non-negative safe
   * integers.
   */
  readFileRangeSync(path: string, position: number, length: number): Uint8Array;
  /**
   * `data` is handed over: a store may keep it as the file's bytes
   * (`MemoryFsSync` does, `OpfsFsSync` copies). A caller passing memory a guest
   * still holds copies first (runtime-js `fs` does). Follows. `mode` (permission bits, the
   * caller's umask applied) only for a file it creates: default 0o644.
   */
  writeFileSync(path: string, data: Uint8Array, mode?: number): void;
  /**
   * Positional write (ADR-0576 §2): `data` (copied) at `position`, `null` = at the store's current end
   * in one store call (`O_APPEND`); a gap past EOF zero-filled; never creates, never truncates
   * (`ENOENT`/`EISDIR`/`ENOTDIR`). Returns the offset after the written bytes. mtime/ctime as
   * {@link writeFileSync}. Costs the bytes written, not the file (`TypeError` on a bad position).
   */
  writeFileRangeSync(path: string, data: Uint8Array, position: number | null): number;
  /**
   * `fsync` of a file (ADR-0576 correction 2026-12-09): `undefined` once its bytes are as durable as the
   * store makes them now — a store nothing persists has nothing more to wait for; a promise when they
   * become durable later (it rejects `EIO` when they cannot), for a caller that can wait. No path
   * check: an fd's file may be gone from its path (Node's fsync still succeeds); the store's
   * pending writes are drained whatever is at `path`.
   */
  syncFile(path: string): Promise<void> | undefined;
  /**
   * Immediate children of `path` as dirent records. Symmetric with
   * `Vfs.readdir` so adapters avoid an N+1 `statSync` per child to recover
   * the kind (ADR-0041).
   */
  readdirSync(path: string): readonly VfsDirent[];
  /** `mode`: of each directory it creates (caller's umask applied), default 0o755. */
  mkdirSync(path: string, options: { recursive?: boolean; mode?: number }): void;
  rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void;
  statSync(path: string): FsStat;
  /**
   * Non-throwing stat: returns `null` on a genuine miss instead of throwing
   * (ADR-0083). `statSync` stays throwing (Node `fs.statSync` parity) — this is
   * the additive companion that collapses the resolver's `existsSync`+`statSync`
   * double-probe to one call. `null` is the contract, not a stub. Precedent:
   * ADR-0029/0041 grew this interface the same way.
   */
  statSyncOrNull(path: string): FsStat | null;
  /**
   * Set access/modification timestamps (ms) on `path`. Mirrors
   * `node:fs.utimesSync` (ADR-0029). `MemoryFsSync` writes through to the
   * shared backend; `OpfsFsSync` keeps an in-memory side-table because
   * `FileSystemSyncAccessHandle` exposes no mtime mutation primitive.
   * @throws `VfsError('ENOENT')` if `path` does not exist.
   */
  utimes(path: string, atimeMs: number, mtimeMs: number): void;
  /**
   * Copy a single regular file `src` → `dst`. Byte copy; `dst` mtime = now (a
   * copy is a new file — matches `node:fs.copyFileSync`, which does NOT
   * preserve mtime). Overwrites an existing file `dst` (no `COPYFILE_EXCL`).
   * @throws `VfsError('ENOENT')` if `src` or `dst`'s parent is absent.
   * @throws `VfsError('EISDIR')` if `src` OR `dst` is a directory (single-file
   *   copy never recurses — use {@link cpSync} with `recursive`).
   */
  copyFileSync(src: string, dst: string): void;
  /**
   * `node:fs.cpSync`-faithful copy. Without `recursive`: a file behaves as
   * {@link copyFileSync}, a directory `src` throws `EISDIR`. With
   * `recursive: true`: a directory is copied depth-first (lexicographic per
   * {@link readdirSync}). Best-effort, NOT transactional — on a child failure
   * the first `VfsError` propagates (fail-fast) and entries copied before the
   * throw remain at `dst` (no rollback; backends keep no journal). Per-file
   * overwrite (Node `force: true` default).
   */
  cpSync(src: string, dst: string, options?: { recursive?: boolean }): void;
  /**
   * Move/rename `src` → `dst`, atomic-where-the-backend-allows, **mtime
   * preserved** (a rename is not a content write). Same-dir and cross-dir.
   * `node:fs.renameSync` parity: `dst` absent → move; `dst` file & `src` file
   * → overwrite; `dst` empty-dir & `src` dir → replace; `dst` non-empty dir →
   * `ENOTEMPTY`; kind mismatch → `EISDIR`/`ENOTDIR`; `src` absent → `ENOENT`;
   * `src === dst` (post-normalize) → no-op; dir into its own subtree → `EINVAL`.
   */
  renameSync(src: string, dst: string): void;
  /** The entry itself, a link not followed (`lstat(2)`): a link reports `isSymbolicLink`. */
  lstatSync(path: string): FsStat;
  /** A link's target, verbatim. @throws `EINVAL` not a link, `ENOENT` missing. */
  readlinkSync(path: string): string;
  /** Create link `path` holding `target` verbatim. @throws `EEXIST` when `path` exists (a link too). */
  symlinkSync(target: string, path: string): void;
  /** Set permission bits (`mode & 0o7777`); follows. */
  chmodSync(path: string, mode: number): void;
  /** {@link utimes} of a link itself. */
  lutimesSync(path: string, atimeMs: number, mtimeMs: number): void;
  /**
   * The canonical path: no link, `.` or `..` in it (`realpath(3)`); follows. A store answers
   * for its link-free paths (a link met is `ELINK`).
   */
  realpathSync(path: string): string;
}

/** ADR-0576 argument check shared by every range-serving store. */
export function assertReadRange(position: number, length: number): void {
  if (!Number.isSafeInteger(position) || position < 0) {
    throw new TypeError(
      `readFileRangeSync position must be a non-negative safe integer; got ${position}`,
    );
  }
  if (!Number.isSafeInteger(length) || length < 0) {
    throw new TypeError(
      `readFileRangeSync length must be a non-negative safe integer; got ${length}`,
    );
  }
}

/** ADR-0576 §2 position check shared by every range-writing store. */
export function assertWriteRange(position: number | null): void {
  if (position !== null && (!Number.isSafeInteger(position) || position < 0)) {
    throw new TypeError(
      `writeFileRangeSync position must be null or a non-negative safe integer; got ${position}`,
    );
  }
}

/** `[position, position + length)` of `bytes`, clamped to EOF; a view. */
export function sliceReadRange(bytes: Uint8Array, position: number, length: number): Uint8Array {
  assertReadRange(position, length);
  const start = Math.min(position, bytes.byteLength);
  return bytes.subarray(start, Math.min(bytes.byteLength, start + length));
}
