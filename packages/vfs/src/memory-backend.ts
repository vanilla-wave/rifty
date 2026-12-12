/**
 * Shared in-memory backend for both the async {@link Vfs} surface and the
 * sync {@link FsSync} surface (ADR-0014).
 *
 * The async {@link MemoryVfs} and the sync {@link MemoryFsSync} are thin
 * views over a single `MemoryBackend`; writes through either surface are
 * visible through the other. `createMemoryFs()` is the canonical factory.
 *
 * All methods on the backend are synchronous — in-memory trees have no I/O
 * to await. The async view just wraps them in `Promise.resolve()`.
 *
 * A link is a node; the backend never follows one (ADR-0596): a walk that meets a link mid-path,
 * or a following call on one, throws `ELINK` naming it — {@link LinkResolvingFsSync} follows.
 */
import { VfsError, linkAt } from './errors.ts';
import { assertReadRange } from './fs-sync.ts';
import { dirnameNormalized, normalizeAbsolute, segments } from './path.ts';
import {
  DEFAULT_DIR_MODE,
  DEFAULT_FILE_MODE,
  LINK_MODE,
  PERMISSION_BITS,
  type StatMetadata,
  createStatMetadata,
} from './stat-metadata.ts';

// As at load: a guest in this realm that patches `Uint8Array` or `%TypedArray%.prototype` reaches no store byte.
const { Uint8Array } = globalThis;
const { apply } = Reflect;
const typedArray = Object.getPrototypeOf(Uint8Array.prototype) as object;
const uncurry =
  <A extends unknown[], R>(f: (this: Uint8Array, ...a: A) => R) =>
  (self: Uint8Array, ...a: A): R =>
    apply(f, self, a);
const byteLength = uncurry(
  Object.getOwnPropertyDescriptor(typedArray, 'byteLength')?.get as (this: Uint8Array) => number,
);
const setBytes = uncurry(
  Uint8Array.prototype.set as (this: Uint8Array, a: Uint8Array, at?: number) => void,
);
const subarray = uncurry(Uint8Array.prototype.subarray);

const EMPTY_BYTES = new Uint8Array(0);

/** On-demand byte loader for an immutable backing (e.g. a host-backed template file). */
export interface LazyFileSource {
  readonly size: number;
  read(): Uint8Array;
  readRange?(position: number, length: number): Uint8Array;
}

/**
 * A file. A range write (ADR-0576 §2) extends its bytes in place, in a backing with room, while nothing
 * outside the store holds them: reading {@link data} hands them out, and the next range write copies once.
 * May start lazy (holding only `size` and a loader) until its bytes are actually read or written.
 */
export class FileNode {
  readonly kind = 'file';
  #data: Uint8Array | undefined;
  #lazy: LazyFileSource | undefined;
  #size: number;
  /** `#data`'s backing (`#data` its prefix, zeros past it) while `#data` was never handed out. */
  #room: Uint8Array | undefined;
  constructor(
    data: Uint8Array,
    public mtime: number,
    public atime: number,
    public metadata: StatMetadata,
    public mode: number,
  ) {
    this.#data = data;
    this.#size = byteLength(data);
  }
  /** Create a lazy file backed by `source` without `instanceof` checks (safe across realms & poisoned `Symbol.hasInstance`). */
  static lazy(
    source: LazyFileSource,
    mtime: number,
    atime: number,
    metadata: StatMetadata,
    mode: number,
  ): FileNode {
    const node = new FileNode(EMPTY_BYTES, mtime, atime, metadata, mode);
    node.#data = undefined;
    node.#lazy = source;
    node.#size = source.size;
    return node;
  }
  #materialize(): Uint8Array {
    if (this.#data === undefined) {
      const bytes = (this.#lazy as LazyFileSource).read();
      this.#data = bytes;
      this.#size = byteLength(bytes);
      this.#lazy = undefined;
    }
    return this.#data;
  }
  /** The file's bytes, exactly; the caller may keep them. */
  get data(): Uint8Array {
    this.#room = undefined;
    return this.#materialize();
  }
  get size(): number {
    return this.#data !== undefined ? byteLength(this.#data) : this.#size;
  }
  /** Bytes `[position, position + length)` clamped to EOF, a copy (nothing handed out). */
  range(position: number, length: number): Uint8Array {
    assertReadRange(position, length);
    if (this.#data === undefined && this.#lazy?.readRange !== undefined) {
      const start = Math.min(position, this.#size);
      const count = Math.min(this.#size, start + length) - start;
      if (count === 0) return new Uint8Array(0);
      const slice = this.#lazy.readRange(start, count);
      const out = new Uint8Array(byteLength(slice));
      setBytes(out, slice);
      return out;
    }
    const bytes = this.#materialize();
    const size = byteLength(bytes);
    const start = Math.min(position, size);
    const out = new Uint8Array(Math.min(size, start + length) - start);
    setBytes(out, subarray(bytes, start, start + byteLength(out)));
    return out;
  }
  /** `pwrite`: `bytes` copied at `position` (`null`: the end), a gap zero-filled; the offset after them. */
  write(bytes: Uint8Array, position: number | null): number {
    // Linux: a write of no bytes changes nothing, not the size, not a time — avoid materializing lazy files.
    if (byteLength(bytes) === 0) return position ?? this.size;
    const current = this.#materialize();
    const size = byteLength(current);
    const start = position ?? size;
    const end = start + byteLength(bytes);
    const next = Math.max(size, end);
    let room = this.#room;
    if (room === undefined || byteLength(room) < next) {
      // Doubling: n appends copy O(n) bytes in all.
      room = new Uint8Array(Math.max(next, size * 2));
      setBytes(room, current);
    }
    setBytes(room, bytes, start);
    this.#data = subarray(room, 0, next);
    this.#size = next;
    this.#room = room;
    const now = Date.now();
    this.mtime = now <= this.mtime ? this.mtime + 1 : now;
    this.metadata.ctime = now;
    return end;
  }
}
type Dirent = { name: string; isFile: boolean; isDirectory: boolean; isSymbolicLink: boolean };
export type DirNode = {
  kind: 'dir';
  metadata: StatMetadata;
  children: Map<string, Node>;
  mtime: number;
  atime: number;
  mode: number;
  /**
   * Memoised sorted dirent list (perf audit 2026-06-05). Invalidated to `null`
   * on ANY mutation of `children` (set/delete/clear) — incl. a child node being
   * replaced (writeFile over an existing name), since each dirent's
   * `isFile`/`isDirectory` is derived from the child node's kind. `null` = stale,
   * rebuild on next read. The cached array is frozen (callers get `readonly[]`).
   */
  sortedDirents: readonly Dirent[] | null;
};
/** A symbolic link: its target text, verbatim; mode is always {@link LINK_MODE}. */
export type LinkNode = {
  kind: 'link';
  target: string;
  mtime: number;
  atime: number;
  metadata: StatMetadata;
};
export type Node = FileNode | DirNode | LinkNode;

const encoder = new TextEncoder();

function makeDir(mode = DEFAULT_DIR_MODE): DirNode {
  const now = Date.now();
  return {
    kind: 'dir',
    children: new Map(),
    mtime: now,
    atime: now,
    mode: mode & PERMISSION_BITS,
    sortedDirents: null,
    metadata: createStatMetadata(now),
  };
}

function makeFile(data: Uint8Array, mode = DEFAULT_FILE_MODE): FileNode {
  const now = Date.now();
  return new FileNode(data, now, now, createStatMetadata(now), mode & PERMISSION_BITS);
}

export interface MemoryStat {
  isFile: boolean;
  isDirectory: boolean;
  isSymbolicLink: boolean;
  size: number;
  mtime: number;
  atime: number;
  mode: number;
  metadata: StatMetadata;
  nlink: number;
}

const join = (dir: string, name: string): string => (dir === '/' ? `/${name}` : `${dir}/${name}`);

export class MemoryBackend {
  readonly root: DirNode = makeDir();

  /** Lenient walk: `null` for a miss or a walk through a file; a link mid-path is `ELINK`. */
  resolve(path: string): Node | null {
    const parts = segments(path);
    let node: Node = this.root;
    let at = '/';
    for (const part of parts) {
      if (node.kind === 'link') throw linkAt(at);
      if (node.kind !== 'dir') return null;
      const next = node.children.get(part);
      if (!next) return null;
      node = next;
      at = join(at, part);
    }
    return node;
  }

  /**
   * Strict walk (Node parity): a non-final component that exists as a FILE is
   * `ENOTDIR`, never a silent `null`→ENOENT — open/stat/scandir/unlink through
   * a file must report ENOTDIR (parity case fs/error-shape-errno-syscall).
   * Missing components still return `null` (caller picks ENOENT vs `force`).
   * `reportPath` is the path the error names — callers resolving a PARENT pass
   * the full target so the error points at what the user asked for. A link
   * mid-path is `ELINK`; a final link is returned (the caller follows or not).
   */
  resolveStrict(path: string, reportPath: string = path): Node | null {
    const parts = segments(path);
    let node: Node = this.root;
    let at = '/';
    for (const part of parts) {
      if (node.kind === 'link') throw linkAt(at);
      if (node.kind !== 'dir') throw new VfsError('ENOTDIR', reportPath);
      const next = node.children.get(part);
      if (!next) return null;
      node = next;
      at = join(at, part);
    }
    return node;
  }

  /** {@link resolveStrict} of a call that follows: a final link is `ELINK` too. */
  private followed(path: string, reportPath: string = path): FileNode | DirNode | null {
    const node = this.resolveStrict(path, reportPath);
    if (node?.kind === 'link') throw linkAt(normalizeAbsolute(path));
    return node;
  }

  /** The parent directory of a normalized non-root path and its final name. */
  private parentOf(normalized: string, reportPath: string): { dir: DirNode; name: string } {
    const parent = dirnameNormalized(normalized);
    const parentNode = this.resolveStrict(parent, reportPath);
    if (parentNode?.kind === 'link') throw linkAt(parent);
    if (!parentNode) throw new VfsError('ENOENT', reportPath);
    if (parentNode.kind !== 'dir') throw new VfsError('ENOTDIR', reportPath);
    const name = normalized.slice(parent === '/' ? 1 : parent.length + 1);
    if (name === '') throw new VfsError('EINVAL', reportPath);
    return { dir: parentNode, name };
  }

  exists(path: string): boolean {
    const node = this.resolve(path);
    if (node?.kind === 'link') throw linkAt(normalizeAbsolute(path));
    return node !== null;
  }

  readFile(path: string): Uint8Array {
    const node = this.followed(path);
    if (!node) throw new VfsError('ENOENT', path);
    if (node.kind !== 'file') throw new VfsError('EISDIR', path);
    return node.data;
  }

  writeFile(path: string, data: Uint8Array | string, mode?: number): void {
    const normalized = normalizeAbsolute(path);
    // Errors name the TARGET path, not the parent (Node parity: `open 'a/b/c'`).
    const { dir: parentNode, name } = this.parentOf(normalized, path);
    const bytes = typeof data === 'string' ? encoder.encode(data) : data;
    const existing = parentNode.children.get(name);
    if (existing?.kind === 'link') throw linkAt(normalized);
    if (existing && existing.kind === 'dir') throw new VfsError('EISDIR', path);
    const file = makeFile(bytes, mode);
    if (existing?.kind === 'file') {
      file.metadata = { ...existing.metadata, ctime: file.mtime };
      file.atime = existing.atime;
      // An existing file keeps its mode (open(2) applies `mode` only on create).
      file.mode = existing.mode;
    }
    // Strictly-monotonic mtime on overwrite: two writes within one clock tick
    // must still bump mtime, else a same-size content edit is invisible to an
    // mtime-trusting stat cache — e.g. isomorphic-git's racy-clean index
    // shortcut, which would silently report `git status`/`diff` as unchanged
    // (silent data loss). See packages/git fs-adapter + ADR-0167.
    if (existing && existing.kind === 'file' && file.mtime <= existing.mtime) {
      file.mtime = existing.mtime + 1;
    }
    parentNode.children.set(name, file);
    // Replacing a child node (even same name) can flip its dirent kind, so
    // invalidate the dirent cache on every set (perf audit 2026-06-05).
    parentNode.sortedDirents = null;
    parentNode.mtime = Date.now();
  }

  /** ADR-0576 §2: an existing file only (`ENOENT`/`EISDIR`/`ENOTDIR`), never truncated. */
  writeRange(path: string, data: Uint8Array, position: number | null): number {
    const node = this.followed(path);
    if (!node) throw new VfsError('ENOENT', path);
    if (node.kind !== 'file') throw new VfsError('EISDIR', path);
    return node.write(data, position);
  }

  /** {@link FileNode.range} of an existing file. */
  readRange(path: string, position: number, length: number): Uint8Array {
    const node = this.followed(path);
    if (!node) throw new VfsError('ENOENT', path);
    if (node.kind !== 'file') throw new VfsError('EISDIR', path);
    return node.range(position, length);
  }

  readdir(path: string): readonly string[] {
    // Names from the same memoised sorted dirent list (perf audit 2026-06-05) —
    // identical order to the prior `[...keys()].sort()`.
    return this.readdirEntries(path).map((d) => d.name);
  }

  readdirEntries(path: string): readonly Dirent[] {
    const node = this.followed(path);
    if (!node) throw new VfsError('ENOENT', path);
    if (node.kind !== 'dir') throw new VfsError('ENOTDIR', path);
    if (node.sortedDirents !== null) return node.sortedDirents;
    const out: Dirent[] = [];
    for (const [name, child] of node.children) {
      out.push({
        name,
        isFile: child.kind === 'file',
        isDirectory: child.kind === 'dir',
        isSymbolicLink: child.kind === 'link',
      });
    }
    out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const frozen = Object.freeze(out);
    node.sortedDirents = frozen;
    return frozen;
  }

  mkdir(path: string, options: { recursive?: boolean; mode?: number } = {}): void {
    const recursive = options.recursive ?? false;
    const parts = segments(path);
    if (parts.length === 0) {
      if (!recursive) throw new VfsError('EEXIST', path);
      return;
    }
    let node: Node = this.root;
    let at = '/';
    for (let i = 0; i < parts.length; i++) {
      if (node.kind === 'link') throw linkAt(at);
      // Full target path in the error (Node parity: `mkdir 'plain.txt/sub'`).
      if (node.kind !== 'dir') throw new VfsError('ENOTDIR', path);
      const part = parts[i];
      if (part === undefined) continue;
      const next = node.children.get(part);
      const last = i === parts.length - 1;
      if (!next) {
        if (!recursive && !last) {
          // Missing parent still names the TARGET (same rule as ENOTDIR above).
          throw new VfsError('ENOENT', path);
        }
        const newDir = makeDir(options.mode);
        node.children.set(part, newDir);
        node.sortedDirents = null; // new child — invalidate dirent cache
        node.mtime = Date.now();
        node = newDir;
        at = join(at, part);
        continue;
      }
      if (last) {
        // mkdir(2) on an existing name is EEXIST, a link included; `-p` follows a final link.
        if (next.kind === 'link' && recursive) throw linkAt(join(at, part));
        if (next.kind !== 'dir') throw new VfsError('EEXIST', path);
        if (!recursive) throw new VfsError('EEXIST', path);
      } else if (next.kind === 'file') {
        throw new VfsError('ENOTDIR', path);
      }
      node = next;
      at = join(at, part);
    }
  }

  rm(path: string, options: { recursive?: boolean; force?: boolean } = {}): void {
    const recursive = options.recursive ?? false;
    const force = options.force ?? false;
    const normalized = normalizeAbsolute(path);
    if (normalized === '/') {
      if (recursive) {
        this.root.children.clear();
        this.root.sortedDirents = null; // children cleared — invalidate
        return;
      }
      throw new VfsError('EPERM', '/');
    }
    // `normalized` is already normalized (#10) — see writeFile above.
    const parent = dirnameNormalized(normalized);
    // ENOTDIR (path through a file) throws even under `force` — Node's force
    // suppresses only ENOENT (verified against real Node, 2026-07-05).
    const parentNode = this.resolveStrict(parent, path);
    if (parentNode?.kind === 'link') throw linkAt(parent);
    if (!parentNode) {
      if (force) return;
      throw new VfsError('ENOENT', path);
    }
    if (parentNode.kind !== 'dir') throw new VfsError('ENOTDIR', path);
    const name = normalized.slice(parent === '/' ? 1 : parent.length + 1);
    const target = parentNode.children.get(name);
    if (!target) {
      if (force) return;
      throw new VfsError('ENOENT', path);
    }
    if (target.kind === 'dir' && target.children.size > 0 && !recursive) {
      // Node's fs.rmSync throws `ENOTEMPTY: directory not empty, rmdir '...'`
      // here. Match that code so callers (WASI path_remove_directory, fs.rm
      // error-handling, npm-client install rollback) can branch on it
      // instead of hand-rolling backend-specific workarounds.
      throw new VfsError('ENOTEMPTY', path, `ENOTEMPTY: directory not empty, rmdir '${path}'`);
    }
    // A link is removed itself, never what it names; a removed directory's links go with it.
    parentNode.children.delete(name);
    parentNode.sortedDirents = null; // child removed — invalidate dirent cache
    parentNode.mtime = Date.now();
  }

  private statOf(node: Node): MemoryStat {
    const common = { mtime: node.mtime, atime: node.atime, metadata: { ...node.metadata } };
    if (node.kind === 'file') {
      return {
        isFile: true,
        isDirectory: false,
        isSymbolicLink: false,
        size: node.size,
        mode: node.mode,
        nlink: 1,
        ...common,
      };
    }
    if (node.kind === 'link') {
      return {
        isFile: false,
        isDirectory: false,
        isSymbolicLink: true,
        size: encoder.encode(node.target).byteLength,
        mode: LINK_MODE,
        nlink: 1,
        ...common,
      };
    }
    let dirs = 0;
    for (const child of node.children.values()) if (child.kind === 'dir') dirs++;
    return {
      isFile: false,
      isDirectory: true,
      isSymbolicLink: false,
      size: 0,
      mode: node.mode,
      nlink: 2 + dirs,
      ...common,
    };
  }

  stat(path: string): MemoryStat {
    const node = this.followed(path);
    if (!node) throw new VfsError('ENOENT', path);
    return this.statOf(node);
  }

  lstat(path: string): MemoryStat {
    const node = this.resolveStrict(path);
    if (!node) throw new VfsError('ENOENT', path);
    return this.statOf(node);
  }

  readlink(path: string): string {
    const node = this.resolveStrict(path);
    if (!node) throw new VfsError('ENOENT', path);
    if (node.kind !== 'link') throw new VfsError('EINVAL', path);
    return node.target;
  }

  symlink(target: string, path: string): void {
    const normalized = normalizeAbsolute(path);
    if (normalized === '/') throw new VfsError('EEXIST', path);
    const { dir, name } = this.parentOf(normalized, path);
    if (dir.children.has(name)) throw new VfsError('EEXIST', path);
    const now = Date.now();
    dir.children.set(name, {
      kind: 'link',
      target,
      mtime: now,
      atime: now,
      metadata: createStatMetadata(now),
    });
    dir.sortedDirents = null;
    dir.mtime = now;
  }

  chmod(path: string, mode: number): void {
    const node = this.followed(path);
    if (!node) throw new VfsError('ENOENT', path);
    node.mode = mode & PERMISSION_BITS;
    node.metadata.ctime = Date.now();
  }

  utimes(path: string, atimeMs: number, mtimeMs: number, follow = true): void {
    const node = follow ? this.followed(path) : this.resolveStrict(path);
    if (!node) throw new VfsError('ENOENT', path);
    node.atime = atimeMs;
    node.mtime = mtimeMs;
    node.metadata.ctime = Date.now();
  }

  /** A snapshot restore (ADR-0567 §6): the four times verbatim; `ino` stays. Not followed. */
  restoreStat(
    path: string,
    stat: { mtimeMs: number; atimeMs: number; ctimeMs: number; birthtimeMs: number },
  ): void {
    const node = this.resolveStrict(path);
    if (!node) throw new VfsError('ENOENT', path);
    node.mtime = stat.mtimeMs;
    node.atime = stat.atimeMs;
    node.metadata = { ino: node.metadata.ino, birthtime: stat.birthtimeMs, ctime: stat.ctimeMs };
  }

  /** The canonical path of a link-free walk (a link met is `ELINK`). */
  realpath(path: string): string {
    if (!this.followed(path)) throw new VfsError('ENOENT', path);
    return normalizeAbsolute(path);
  }

  /** `copy_file_range`-style single file copy: bytes and mode (Node's `copyFile` keeps the mode). */
  copyFile(src: string, dst: string): void {
    const s = normalizeAbsolute(src);
    const d = normalizeAbsolute(dst);
    const node = this.followed(s, src);
    if (!node) throw new VfsError('ENOENT', src);
    if (node.kind !== 'file') throw new VfsError('EISDIR', src);
    const dstNode = this.resolve(d);
    if (dstNode?.kind === 'link') throw linkAt(d);
    if (dstNode && dstNode.kind === 'dir') throw new VfsError('EISDIR', dst);
    // writeFile validates dst's parent (ENOENT/ENOTDIR) and stamps mtime=now.
    // A copy so src and dst are independent buffers (never `.slice()`: a Buffer's is a view).
    this.writeFile(d, new Uint8Array(node.data), node.mode);
    (this.resolve(d) as FileNode).mode = node.mode;
  }

  /** A tree copy: a link is copied as a link, its target verbatim (`cp -R`, links not followed). */
  cpRecursive(src: string, dst: string, recursive: boolean): void {
    const s = normalizeAbsolute(src);
    const d = normalizeAbsolute(dst);
    const node = this.resolveStrict(s, src);
    if (!node) throw new VfsError('ENOENT', src);
    if (node.kind === 'link') {
      const existing = this.resolveStrict(d, dst);
      if (existing?.kind === 'dir') throw new VfsError('EISDIR', dst);
      if (existing) this.rm(d);
      this.symlink(node.target, d);
      return;
    }
    if (node.kind === 'file') {
      this.copyFile(s, d);
      return;
    }
    if (!recursive) throw new VfsError('EISDIR', src);
    // Guard against copying a dir into its own subtree (`cp -r a a`, `cp -r a
    // a/b`) — without it the recursion never terminates → stack overflow.
    // Matches `rename`'s into-subtree EINVAL.
    if (d === s || d.startsWith(`${s}/`)) throw new VfsError('EINVAL', src);
    this.mkdir(d, { recursive: true, mode: node.mode });
    // Fail-fast: a child failure propagates; entries copied before remain.
    for (const name of [...node.children.keys()].sort()) {
      this.cpRecursive(`${s}/${name}`, `${d}/${name}`, true);
    }
  }

  rename(src: string, dst: string): void {
    const s = normalizeAbsolute(src);
    const d = normalizeAbsolute(dst);
    if (s === '/') throw new VfsError('EINVAL', src);
    // rename(2) acts on the names: neither a final link of `src` nor of `dst` is followed.
    const srcNode = this.resolveStrict(s, src);
    if (!srcNode) throw new VfsError('ENOENT', src);
    if (s === d) return;
    if (srcNode.kind === 'dir' && d.startsWith(`${s}/`)) throw new VfsError('EINVAL', src);
    // The target an ancestor of the source (Linux's rename trap).
    if (s.startsWith(`${d}/`)) throw new VfsError('ENOTEMPTY', dst);

    const srcParentPath = dirnameNormalized(s);
    const srcParent = this.resolveStrict(srcParentPath, src);
    if (!srcParent || srcParent.kind !== 'dir') throw new VfsError('ENOENT', src);
    const srcName = s.slice(srcParentPath === '/' ? 1 : srcParentPath.length + 1);

    const { dir: dstParent, name: dstName } = this.parentOf(d, dst);

    const dstNode = dstParent.children.get(dstName);
    if (dstNode) {
      if (srcNode.kind !== 'dir' && dstNode.kind === 'dir') throw new VfsError('EISDIR', dst);
      if (srcNode.kind === 'dir' && dstNode.kind !== 'dir') throw new VfsError('ENOTDIR', dst);
      if (dstNode.kind === 'dir' && dstNode.children.size > 0) throw new VfsError('ENOTEMPTY', dst);
      dstParent.children.delete(dstName);
      dstParent.sortedDirents = null;
    }
    // Move the live node reference — O(1) on the memory backend, mtime untouched.
    srcParent.children.delete(srcName);
    srcParent.sortedDirents = null;
    dstParent.children.set(dstName, srcNode);
    dstParent.sortedDirents = null;
    const now = Date.now();
    srcParent.mtime = now;
    dstParent.mtime = now;
  }
}
