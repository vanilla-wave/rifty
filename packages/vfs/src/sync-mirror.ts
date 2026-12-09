import type { ReplicaAdmissionEvent } from './opfs-replica-types.ts';
import type { FsStat } from './stat-metadata.ts';
/**
 * Synchronous mirror of a VFS — needed by `fs.readFileSync` and friends.
 *
 * Per ADR-0014, the sync view ({@link MemoryFsSync}) and async view
 * ({@link MemoryVfs}) bind to a shared {@link MemoryBackend} so writes through
 * one are visible through the other. {@link createMemoryFs} builds a paired
 * set; {@link installMemoryFs} registers both as the runtime mirror at once.
 *
 * OPFS in a Worker gives true sync semantics via `FileSystemSyncAccessHandle`;
 * that backend is `OpfsFsSync` (ADR-0013). This module is the seam for
 * swapping implementations behind one interface.
 *
 * Wrapper classes keep their backend private; pairing flows through
 * `createMemoryFs()` or `setSyncMirror(impl, { async })`, never by reaching
 * into an instance for a backend.
 */

import { type FsSync, assertReadRange, assertWriteRange } from './fs-sync.ts';
import { LinkResolvingFsSync, LinkResolvingVfs, linkStore } from './links.ts';
import { MemoryBackend, type Node } from './memory-backend.ts';
import { MemoryVfs } from './memory.ts';
import type { OpfsLayoutIssue } from './opfs-replica-types.ts';
import { createReplicaPair } from './opfs-replica.ts';
import { OpfsFsSync } from './opfs-sync.ts';
import { OpfsVfs, acquireOpfsRoot } from './opfs.ts';
import { joinPath, normalizeAbsolute } from './path.ts';
import type { Vfs, VfsDirent } from './types.ts';

export type { FsSync };

/** An entry of {@link MemoryFsSync.describe}: `LayeredFsSync.describe`'s explicit nodes, a directory naming its children. */
export type MemoryNode =
  | {
      readonly kind: 'dir';
      readonly path: string;
      readonly times: NodeTimes;
      readonly mode: number;
      readonly names: readonly string[];
    }
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly times: NodeTimes;
      readonly mode: number;
      readonly bytes: Uint8Array;
    }
  | {
      readonly kind: 'link';
      readonly path: string;
      readonly times: NodeTimes;
      readonly target: string;
    };
interface NodeTimes {
  readonly mtimeMs: number;
  readonly atimeMs: number;
  readonly ctimeMs: number;
  readonly birthtimeMs: number;
}

export class MemoryFsSync implements FsSync {
  readonly #backend: MemoryBackend;

  constructor(backend?: MemoryBackend) {
    this.#backend = backend ?? new MemoryBackend();
  }

  existsSync(path: string): boolean {
    return this.#backend.exists(normalizeAbsolute(path));
  }

  readFileBytesSync(path: string): Uint8Array {
    return this.#backend.readFile(normalizeAbsolute(path));
  }

  /** A copy of the range: the file's bytes stay unhanded, so a range write keeps extending them in place. */
  readFileRangeSync(path: string, position: number, length: number): Uint8Array {
    assertReadRange(position, length);
    return this.#backend.readRange(normalizeAbsolute(path), position, length);
  }

  writeFileSync(path: string, data: Uint8Array, mode?: number): void {
    this.#backend.writeFile(normalizeAbsolute(path), data, mode);
  }

  writeFileRangeSync(path: string, data: Uint8Array, position: number | null): number {
    assertWriteRange(position);
    return this.#backend.writeRange(normalizeAbsolute(path), data, position);
  }

  /** Nothing persists a memory store: applied is all the durability there is. */
  syncFile(_path: string): undefined {
    return undefined;
  }

  readdirSync(path: string): readonly VfsDirent[] {
    return this.#backend.readdirEntries(normalizeAbsolute(path));
  }

  mkdirSync(path: string, options: { recursive?: boolean; mode?: number }): void {
    this.#backend.mkdir(normalizeAbsolute(path), options);
  }

  rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void {
    this.#backend.rm(normalizeAbsolute(path), options);
  }

  statSync(path: string): FsStat {
    return this.#backend.stat(normalizeAbsolute(path));
  }

  statSyncOrNull(path: string): FsStat | null {
    // One normalize, no throw: exists() gates stat() so a miss returns null
    // (ADR-0083). The wrapper's statSync normalizes twice (here + via exists);
    // this path normalizes once.
    const np = normalizeAbsolute(path);
    return this.#backend.exists(np) ? this.#backend.stat(np) : null;
  }

  lstatSync(path: string): FsStat {
    return this.#backend.lstat(normalizeAbsolute(path));
  }

  readlinkSync(path: string): string {
    return this.#backend.readlink(normalizeAbsolute(path));
  }

  symlinkSync(target: string, path: string): void {
    this.#backend.symlink(target, normalizeAbsolute(path));
  }

  chmodSync(path: string, mode: number): void {
    this.#backend.chmod(normalizeAbsolute(path), mode);
  }

  lutimesSync(path: string, atimeMs: number, mtimeMs: number): void {
    this.#backend.utimes(normalizeAbsolute(path), atimeMs, mtimeMs, false);
  }

  realpathSync(path: string): string {
    return this.#backend.realpath(normalizeAbsolute(path));
  }

  utimes(path: string, atimeMs: number, mtimeMs: number): void {
    this.#backend.utimes(normalizeAbsolute(path), atimeMs, mtimeMs);
  }

  /** Set all four times of an existing entry verbatim — a snapshot restore (ADR-0567 §6). */
  restoreStatSync(
    path: string,
    stat: {
      readonly mtimeMs: number;
      readonly atimeMs: number;
      readonly ctimeMs: number;
      readonly birthtimeMs: number;
    },
  ): void {
    this.#backend.restoreStat(normalizeAbsolute(path), stat);
  }

  copyFileSync(src: string, dst: string): void {
    this.#backend.copyFile(normalizeAbsolute(src), normalizeAbsolute(dst));
  }

  cpSync(src: string, dst: string, options: { recursive?: boolean } = {}): void {
    this.#backend.cpRecursive(
      normalizeAbsolute(src),
      normalizeAbsolute(dst),
      options.recursive ?? false,
    );
  }

  renameSync(src: string, dst: string): void {
    this.#backend.rename(normalizeAbsolute(src), normalizeAbsolute(dst));
  }

  /**
   * Every entry, `/` first, a directory before its children, siblings in code-unit order. Each is
   * reached from its parent, no path resolved: a deep tree costs its entries, not their depths.
   * `visit` must not change the tree.
   */
  describe(visit: (node: MemoryNode, depth: number) => void): void {
    const stack: (readonly [string, Node, number])[] = [['/', this.#backend.root, 0]];
    for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
      const [path, n, depth] = next;
      const times = {
        mtimeMs: n.mtime,
        atimeMs: n.atime,
        ctimeMs: n.metadata.ctime,
        birthtimeMs: n.metadata.birthtime,
      };
      if (n.kind === 'file') {
        visit({ kind: 'file', path, times, mode: n.mode, bytes: n.data }, depth);
        continue;
      }
      if (n.kind === 'link') {
        visit({ kind: 'link', path, times, target: n.target }, depth);
        continue;
      }
      const names = [...n.children.keys()].sort();
      visit({ kind: 'dir', path, times, mode: n.mode, names }, depth);
      const prefix = path === '/' ? '/' : `${path}/`;
      for (let i = names.length - 1; i >= 0; i--) {
        const name = names[i] as string;
        stack.push([prefix + name, n.children.get(name) as Node, depth + 1]);
      }
    }
  }

  loadFixture(files: Readonly<Record<string, string>>): void {
    const enc = new TextEncoder();
    for (const [path, content] of Object.entries(files)) {
      const dir = path.slice(0, path.lastIndexOf('/')) || '/';
      this.#backend.mkdir(dir, { recursive: true });
      this.#backend.writeFile(path, enc.encode(content));
    }
  }
}

/** Construct a paired async + sync VFS sharing one in-memory backend. */
export function createMemoryFs(): { vfs: MemoryVfs; fsSync: MemoryFsSync; backend: MemoryBackend } {
  const backend = new MemoryBackend();
  return { vfs: new MemoryVfs(backend), fsSync: new MemoryFsSync(backend), backend };
}

let activeSync: FsSync & { loadFixture?(files: Readonly<Record<string, string>>): void } =
  new LinkResolvingFsSync(new MemoryFsSync());
let activeAsync: Vfs | null = null;

export function syncMirror(): FsSync & {
  loadFixture?(files: Readonly<Record<string, string>>): void;
} {
  return activeSync;
}

/**
 * Async view paired with {@link syncMirror}, used by modules needing true
 * streaming (e.g. `fs.createReadStream` over `Vfs.openReadable`). Null when no
 * paired async is installed — callers then build a one-shot adapter; normally
 * {@link installMemoryFs}/{@link setAsyncVfs} wires both surfaces at boot.
 */
export function asyncVfs(): Vfs | null {
  return activeAsync;
}

/** Install a paired set in one call (ADR-0014). */
export function installMemoryFs(): MemoryBackend {
  const { vfs, fsSync, backend } = createMemoryFs();
  setSyncMirror(fsSync, { async: vfs });
  return backend;
}

/**
 * Install OPFS as both the async {@link Vfs} surface and the sync
 * {@link FsSync} surface (ADR-0013). Must be called from a Worker realm
 * where `FileSystemSyncAccessHandle` is available. After this call,
 * `syncStore()` returns the `OpfsFsSync`; `syncMirror()`/`asyncVfs()` are the link views
 * over it and the paired `OpfsVfs` (ADR-0596).
 */
export function installOpfsFs(
  root?: FileSystemDirectoryHandle,
  options?: { readonly ioReportTimeoutMs?: number; readonly layout?: 'files' },
): Promise<{ vfs: OpfsVfs; fsSync: OpfsFsSync }>;
export function installOpfsFs(
  root: FileSystemDirectoryHandle | undefined,
  options: {
    readonly ioReportTimeoutMs?: number;
    readonly layout: 'replica';
    readonly onAdmission?: (event: ReplicaAdmissionEvent) => void;
  },
): Promise<{ vfs: Vfs; fsSync: OpfsFsSync; layoutIssue?: OpfsLayoutIssue }>;
export async function installOpfsFs(
  root?: FileSystemDirectoryHandle,
  options: {
    readonly ioReportTimeoutMs?: number;
    readonly layout?: 'files' | 'replica';
    readonly onAdmission?: (event: ReplicaAdmissionEvent) => void;
  } = {},
): Promise<{ vfs: Vfs; fsSync: OpfsFsSync; layoutIssue?: OpfsLayoutIssue }> {
  const ioReportTimeoutMs = options.ioReportTimeoutMs;
  const layout = options.layout ?? 'files';
  if (layout !== 'files' && layout !== 'replica') throw new TypeError('Unknown OPFS layout');
  const mount = root ?? (await acquireOpfsRoot());
  if (layout === 'replica') {
    const pair = await createReplicaPair(mount, {
      ioReportTimeoutMs,
      onAdmission: options.onAdmission,
    });
    setSyncMirror(pair.fsSync, { async: pair.vfs });
    return pair;
  }
  const vfs = new OpfsVfs(mount);
  // Pair the async surface into the sync mirror (ADR-0072) so write-through
  // and boot preload route through OPFS. Passing the structural
  // `PairedAsyncSurface` (which `OpfsVfs` satisfies) avoids a reverse import of
  // `OpfsVfs` into `opfs-sync.ts`.
  const fsSync = await OpfsFsSync.init(vfs, mount, { ioReportTimeoutMs });
  setSyncMirror(fsSync, { async: vfs });
  return { vfs, fsSync };
}

export function resetSyncMirror(): void {
  const { vfs, fsSync } = createMemoryFs();
  setSyncMirror(fsSync, { async: vfs });
}

/**
 * Install `impl` as the active sync mirror. The paired async surface is
 * explicit — callers wire both at the same call site rather than letting the
 * registry sniff at the implementation. Omitting `options.async` clears the
 * async surface; pass `{ async }` to install the matching async view.
 *
 * Explicit pairing is why wrappers need no public `.backend` back-channel.
 */
export function setSyncMirror(impl: FsSync, options: { async?: Vfs } = {}): void {
  const links = impl instanceof LinkResolvingFsSync ? impl : new LinkResolvingFsSync(impl);
  activeSync = links;
  activeAsync = options.async ? asyncOver(options.async, links) : null;
}

const asyncOver = (vfs: Vfs, links: LinkResolvingFsSync): Vfs =>
  vfs instanceof LinkResolvingVfs ? vfs : new LinkResolvingVfs(vfs, links);

export function setAsyncVfs(vfs: Vfs): void {
  activeAsync = asyncOver(vfs, activeSync as LinkResolvingFsSync);
}

/**
 * The store under the active mirror (ADR-0596): its own members (`flush`, `describe`, …) and an
 * RPC server that must hand a link back to the caller's namespace unresolved.
 */
export function syncStore(): FsSync {
  return linkStore(activeSync);
}

export { joinPath };
