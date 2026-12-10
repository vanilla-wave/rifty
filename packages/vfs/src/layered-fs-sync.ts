/**
 * rifty's in-memory FS over an immutable template (ADR-0572 §2): a sandbox's files whose
 * template stays outside its state. Every call runs on an upper {@link MemoryFsSync} after the
 * touch it needs, so its semantics and errors are `MemoryFsSync`'s by construction.
 *
 * What a node is of the template is a property of the NODE (a `MemoryBackend` node, or a file's
 * bytes by reference), never of its path: it moves, goes and is replaced with the node, so no call
 * has bookkeeping to keep in step. A template directory enters the upper as a directory node with
 * an origin (the template directory it is) and, until a path through it is first touched, lazy (its
 * children not materialized); a template file as a file whose bytes ARE the template's.
 *
 * The state ({@link LayeredFsSync.describe}), from `/` down: an untouched node is one row, `lazy`
 * for a directory (its subtree not descended into) or `ref` for a file; `/` and any other directory
 * are explicit and opaque (their children exactly those described under them); any other file
 * carries its bytes. Untouched is judged on what is there: a file holding a template file's bytes
 * with its times; a directory with its origin's times whose children are the origin's, each
 * untouched. `#dirty` only says where to look: a directory no mutating call has passed through
 * since it was materialized is untouched without a look. So a call that fails, or is undone,
 * leaves nothing behind, and reading never changes the state.
 */
import type { FsSync } from './fs-sync.ts';
import { type DirNode, FileNode, MemoryBackend, type Node } from './memory-backend.ts';
import { MemoryVfs } from './memory.ts';
import { normalizeAbsolute } from './path.ts';
import { type FsStat, createStatMetadata } from './stat-metadata.ts';
import { MemoryFsSync } from './sync-mirror.ts';
import type { VfsDirent } from './types.ts';

export interface EntryTimes {
  readonly mtimeMs: number;
  readonly atimeMs: number;
  readonly ctimeMs: number;
  readonly birthtimeMs: number;
}
/** One template entry: a directory, a file and its bytes (never written; may load lazily), or a link (`link`: its target). */
export interface TemplateEntry extends EntryTimes {
  readonly dir: boolean;
  readonly bytes: Uint8Array;
  /** Permission bits (a link's are 0o777). */
  readonly mode: number;
  readonly link?: string;
  readonly size?: number;
  readonly readBytes?: () => Uint8Array;
  readonly readRange?: (position: number, length: number) => Uint8Array;
}
/** An immutable template, by absolute path; `children` sorted by code unit. */
export interface TemplateIndex {
  get(path: string): TemplateEntry | undefined;
  children(path: string): readonly string[];
  /** Optional batch listing: immediate `[name, entry]` pairs in code-unit order. */
  entries?(path: string): readonly (readonly [string, TemplateEntry])[];
}
/** One item of the state: an explicit node, or a row naming the template entry it is. */
export type DescribedNode =
  | {
      readonly kind: 'dir';
      readonly path: string;
      readonly times: EntryTimes;
      readonly mode: number;
    }
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly times: EntryTimes;
      readonly mode: number;
      readonly bytes: Uint8Array;
    }
  | {
      readonly kind: 'link';
      readonly path: string;
      readonly times: EntryTimes;
      readonly target: string;
    }
  | LayerRow;
/** A node untouched from its origin: `lazy` a template directory, `ref` a template file. */
export interface LayerRow {
  readonly kind: 'lazy' | 'ref';
  readonly path: string;
  readonly origin: string;
  readonly times: EntryTimes;
}

const join = (d: string, n: string): string => (d === '/' ? `/${n}` : `${d}/${n}`);
const parentOf = (p: string): string => p.slice(0, p.lastIndexOf('/')) || '/';
const under = (p: string, root: string): boolean =>
  p === root || p.startsWith(root === '/' ? '/' : `${root}/`);
const timesOf = (e: EntryTimes): EntryTimes => ({
  mtimeMs: e.mtimeMs,
  atimeMs: e.atimeMs,
  ctimeMs: e.ctimeMs,
  birthtimeMs: e.birthtimeMs,
});
const nodeTimes = (n: Node): EntryTimes => ({
  mtimeMs: n.mtime,
  atimeMs: n.atime,
  ctimeMs: n.metadata.ctime,
  birthtimeMs: n.metadata.birthtime,
});
const hasTimes = (n: Node, e: TemplateEntry): boolean =>
  n.mtime === e.mtimeMs &&
  n.atime === e.atimeMs &&
  n.metadata.ctime === e.ctimeMs &&
  n.metadata.birthtime === e.birthtimeMs &&
  (n.kind === 'link' ? n.target === e.link : n.mode === e.mode);

export class LayeredFsSync implements FsSync {
  readonly #backend = new MemoryBackend();
  readonly #upper = new MemoryFsSync(this.#backend);
  readonly #lower: TemplateIndex;
  /** Directory node → the template directory it is. */
  readonly #origin = new WeakMap<DirNode, string>();
  /** Of these, the ones whose children are not materialized. */
  readonly #lazy = new WeakSet<DirNode>();
  /** Directories a mutating call passed through since they were materialized. */
  readonly #dirty = new WeakSet<DirNode>();
  /** A template file node → its template origin path (cleared on in-place range write). */
  readonly #fileOrigin = new WeakMap<FileNode, string>();
  /** A template file's bytes, by reference → that file (eager templates). */
  readonly #bytes = new WeakMap<Uint8Array, string>();

  /** A sandbox holding exactly the template (`/` its root); `fresh` false: an empty upper. */
  constructor(lower: TemplateIndex, fresh = true) {
    this.#lower = lower;
    const root = lower.get('/');
    if (!fresh || root === undefined) return;
    this.#origin.set(this.#backend.root, '/');
    this.#lazy.add(this.#backend.root);
    this.#upper.restoreStatSync('/', timesOf(root));
  }

  /** The node a template entry enters the upper as. */
  #nodeOf(lowerPath: string, e: TemplateEntry): Node {
    const own = {
      mtime: e.mtimeMs,
      atime: e.atimeMs,
      metadata: {
        ino: createStatMetadata(0).ino,
        birthtime: e.birthtimeMs,
        ctime: e.ctimeMs,
      },
    };
    if (e.link !== undefined) return { kind: 'link', target: e.link, ...own };
    if (!e.dir) {
      let file: FileNode;
      if (e.readBytes !== undefined) {
        file = FileNode.lazy(
          { size: e.size ?? 0, read: e.readBytes, readRange: e.readRange },
          own.mtime,
          own.atime,
          own.metadata,
          e.mode,
        );
      } else {
        this.#bytes.set(e.bytes, lowerPath);
        file = new FileNode(e.bytes, own.mtime, own.atime, own.metadata, e.mode);
      }
      this.#fileOrigin.set(file, lowerPath);
      return file;
    }
    const dir: DirNode = {
      kind: 'dir',
      children: new Map(),
      sortedDirents: null,
      mode: e.mode,
      ...own,
    };
    this.#origin.set(dir, lowerPath);
    this.#lazy.add(dir);
    return dir;
  }
  /** Its children are there; the directory itself, its times included, is as it was. */
  #materialize(dir: DirNode): void {
    if (!this.#lazy.delete(dir)) return;
    const low = this.#origin.get(dir) as string;
    if (this.#lower.entries !== undefined) {
      for (const [name, entry] of this.#lower.entries(low)) {
        dir.children.set(name, this.#nodeOf(join(low, name), entry));
      }
    } else {
      for (const name of this.#lower.children(low)) {
        const path = join(low, name);
        dir.children.set(name, this.#nodeOf(path, this.#lower.get(path) as TemplateEntry));
      }
    }
    dir.sortedDirents = null;
  }
  /** Every existing directory above `p` materialized, `/` always; each handed to `visit`. */
  #touch(p: string, visit?: (dir: DirNode) => void): void {
    let dir: DirNode = this.#backend.root;
    for (let from = 1; ; ) {
      this.#materialize(dir);
      visit?.(dir);
      const to = p.indexOf('/', from);
      if (to === -1) return;
      const next = dir.children.get(p.slice(from, to));
      if (next?.kind !== 'dir') return;
      dir = next;
      from = to + 1;
    }
  }
  /** A mutating call at `p`: the directories above it, and `p` if it is one, are to be looked at. */
  #mark(p: string): void {
    this.#touch(p, (dir) => this.#dirty.add(dir));
    const node = this.#backend.resolve(p);
    if (node?.kind === 'dir') this.#dirty.add(node);
  }
  /** Every directory at and below `node` materialized. */
  #tree(node: Node | null, mark: boolean): void {
    const stack = node?.kind === 'dir' ? [node] : [];
    for (let n = stack.pop(); n !== undefined; n = stack.pop()) {
      this.#materialize(n);
      if (mark) this.#dirty.add(n);
      for (const c of n.children.values()) if (c.kind === 'dir') stack.push(c);
    }
  }
  #at(path: string): string {
    const n = normalizeAbsolute(path);
    this.#touch(n);
    return n;
  }
  /** `p`'s ancestors and `p` itself materialized: a directory's own stat counts its children. */
  #self(path: string): string {
    const n = this.#at(path);
    const node = this.#backend.resolve(n);
    if (node?.kind === 'dir') this.#materialize(node);
    return n;
  }
  #marked(path: string): string {
    const n = normalizeAbsolute(path);
    this.#mark(n);
    return n;
  }

  // ---- FsSync: reads change nothing; a mutating call marks before it reaches the upper ----
  existsSync(path: string): boolean {
    return this.#upper.existsSync(this.#at(path));
  }
  readFileBytesSync(path: string): Uint8Array {
    return this.#upper.readFileBytesSync(this.#at(path));
  }
  readFileRangeSync(path: string, position: number, length: number): Uint8Array {
    return this.#upper.readFileRangeSync(this.#at(path), position, length);
  }
  statSync(path: string): FsStat {
    return this.#upper.statSync(this.#self(path));
  }
  statSyncOrNull(path: string): FsStat | null {
    return this.#upper.statSyncOrNull(this.#self(path));
  }
  readdirSync(path: string): readonly VfsDirent[] {
    return this.#upper.readdirSync(this.#self(path));
  }
  /** The async read stream of a file, as `MemoryVfs` gives it without a template. */
  openReadable(
    ...args: Parameters<MemoryVfs['openReadable']>
  ): ReturnType<MemoryVfs['openReadable']> {
    this.#touch(normalizeAbsolute(args[0]));
    return new MemoryVfs(this.#backend).openReadable(...args);
  }
  writeFileSync(path: string, data: Uint8Array, mode?: number): void {
    this.#upper.writeFileSync(this.#marked(path), data, mode);
  }
  /** A template file's bytes are never written: the upper's first range write copies them. */
  writeFileRangeSync(path: string, data: Uint8Array, position: number | null): number {
    const n = this.#marked(path);
    const written = this.#upper.writeFileRangeSync(n, data, position);
    if (data.byteLength > 0) {
      const node = this.#backend.resolve(n);
      if (node?.kind === 'file') this.#fileOrigin.delete(node);
    }
    return written;
  }
  /** Template origin path if `path` is still an unmodified template file (bytes unchanged). */
  untouchedTemplateOrigin(path: string): string | undefined {
    const n = this.#at(path);
    const node = this.#backend.resolve(n);
    return node?.kind === 'file' ? this.#fileOrigin.get(node) : undefined;
  }
  syncFile(path: string): undefined {
    return this.#upper.syncFile(normalizeAbsolute(path));
  }
  mkdirSync(path: string, options: { recursive?: boolean; mode?: number }): void {
    this.#upper.mkdirSync(this.#marked(path), options);
  }
  rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void {
    const n = this.#marked(path);
    // A non-recursive rm of a template directory must see its children (ENOTEMPTY).
    if (!options.recursive) this.#self(n);
    this.#upper.rmSync(n, options);
  }
  utimes(path: string, atimeMs: number, mtimeMs: number): void {
    this.#upper.utimes(this.#marked(path), atimeMs, mtimeMs);
  }
  lstatSync(path: string): FsStat {
    return this.#upper.lstatSync(this.#self(path));
  }
  readlinkSync(path: string): string {
    return this.#upper.readlinkSync(this.#at(path));
  }
  realpathSync(path: string): string {
    return this.#upper.realpathSync(this.#at(path));
  }
  symlinkSync(target: string, path: string): void {
    this.#upper.symlinkSync(target, this.#marked(path));
  }
  chmodSync(path: string, mode: number): void {
    this.#upper.chmodSync(this.#marked(path), mode);
  }
  lutimesSync(path: string, atimeMs: number, mtimeMs: number): void {
    this.#upper.lutimesSync(this.#marked(path), atimeMs, mtimeMs);
  }
  /** Not an `FsSync` method (a snapshot restore, a host write's rollback). */
  restoreStatSync(path: string, stat: EntryTimes): void {
    this.#upper.restoreStatSync(this.#marked(path), stat);
  }
  copyFileSync(src: string, dst: string): void {
    this.#upper.copyFileSync(this.#at(src), this.#marked(dst));
  }
  cpSync(src: string, dst: string, options: { recursive?: boolean } = {}): void {
    const s = this.#at(src);
    const d = this.#marked(dst);
    const from = this.#backend.resolve(s);
    this.#tree(from, false);
    const to = this.#backend.resolve(d);
    // The source inside the destination: it grows while it is copied.
    if (under(s, d)) this.#tree(to, true);
    // A copy merges: the directories it writes into, found by its source, hold their real children.
    const stack: (readonly [Node | null | undefined, Node | null | undefined])[] = [[from, to]];
    for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
      const [a, b] = next;
      if (b?.kind !== 'dir') continue;
      this.#materialize(b);
      this.#dirty.add(b);
      if (a?.kind === 'dir')
        for (const [name, child] of a.children) stack.push([child, b.children.get(name)]);
    }
    this.#upper.cpSync(s, d, options);
  }
  renameSync(src: string, dst: string): void {
    const s = this.#marked(src);
    const d = this.#marked(dst);
    // Replacing a directory needs its real children (ENOTEMPTY).
    this.#self(d);
    this.#upper.renameSync(s, d);
  }

  // ---- the state ----
  #untouchedFile(n: Node): string | undefined {
    if (n.kind !== 'file') return undefined;
    const o = this.#fileOrigin.get(n) ?? this.#bytes.get(n.data);
    return o !== undefined && hasTimes(n, this.#lower.get(o) as TemplateEntry) ? o : undefined;
  }
  /** The template directory `n` still is, whole: clean, or judged so (`judged`, {@link #judge}). */
  #untouchedDir(n: DirNode, judged: ReadonlyMap<DirNode, string>): string | undefined {
    const o = this.#origin.get(n);
    return o === undefined || o === '/' || this.#dirty.has(n) ? judged.get(n) : o;
  }
  /** Of the dirty directories the ones still their origin, children before parents (no recursion on depth). */
  #judge(): ReadonlyMap<DirNode, string> {
    const judged = new Map<DirNode, string>();
    const dirs: DirNode[] = [this.#backend.root];
    // Grows as it is walked: parents first; a clean template directory is not entered.
    for (const n of dirs)
      for (const c of n.children.values())
        if (c.kind === 'dir' && (this.#dirty.has(c) || !this.#origin.has(c))) dirs.push(c);
    for (let i = dirs.length - 1; i > 0; i--) {
      const n = dirs[i] as DirNode;
      const o = this.#origin.get(n);
      if (o !== undefined && this.#isOrigin(n, o, judged)) judged.set(n, o);
    }
    return judged;
  }
  #isOrigin(n: DirNode, o: string, judged: ReadonlyMap<DirNode, string>): boolean {
    if (!hasTimes(n, this.#lower.get(o) as TemplateEntry)) return false;
    if (this.#lazy.has(n)) return true;
    const names = this.#lower.children(o);
    if (names.length !== n.children.size) return false;
    return names.every((name) => {
      const c = n.children.get(name);
      if (c === undefined) return false;
      const path = join(o, name);
      if (c.kind === 'link') {
        const e = this.#lower.get(path);
        return e?.link !== undefined && hasTimes(c, e);
      }
      const own = c.kind === 'dir' ? this.#untouchedDir(c, judged) : this.#untouchedFile(c);
      return own === path;
    });
  }
  /**
   * The state, pre-order, siblings by code unit (the rule above); `visit` gets each item. Enters
   * explicit directories, and looks into the dirty ones. A template file has one row: its bytes
   * held at a second place too (a guest's own `slice`) are that file's bytes there.
   */
  describe(visit: (node: DescribedNode, depth: number) => void): void {
    const judged = this.#judge();
    const named = new Set<string>();
    const stack: (readonly [string, Node, number])[] = [['/', this.#backend.root, 0]];
    for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
      const [path, n, depth] = next;
      if (n.kind === 'file') {
        const times = nodeTimes(n);
        const o = this.#untouchedFile(n);
        if (o !== undefined && !named.has(o)) {
          named.add(o);
          visit({ kind: 'ref', path, origin: o, times }, depth);
        } else visit({ kind: 'file', path, times, mode: n.mode, bytes: n.data }, depth);
        continue;
      }
      if (n.kind === 'link') {
        visit({ kind: 'link', path, times: nodeTimes(n), target: n.target }, depth);
        continue;
      }
      const o = this.#untouchedDir(n, judged);
      if (o !== undefined) {
        visit({ kind: 'lazy', path, origin: o, times: nodeTimes(n) }, depth);
        continue;
      }
      this.#materialize(n);
      visit({ kind: 'dir', path, times: nodeTimes(n), mode: n.mode }, depth);
      const names = [...n.children.keys()].sort();
      for (let i = names.length - 1; i >= 0; i--) {
        const name = names[i] as string;
        stack.push([join(path, name), n.children.get(name) as Node, depth + 1]);
      }
    }
  }
  /** A run boundary: an untouched directory is lazy again, so what was only read is not held. */
  forgetReads(): void {
    const judged = this.#judge();
    const stack: DirNode[] = [this.#backend.root];
    for (let n = stack.pop(); n !== undefined; n = stack.pop()) {
      if (n !== this.#backend.root && this.#untouchedDir(n, judged) !== undefined) {
        n.children.clear();
        n.sortedDirents = null;
        this.#dirty.delete(n);
        this.#lazy.add(n);
      } else for (const c of n.children.values()) if (c.kind === 'dir') stack.push(c);
    }
  }

  /**
   * Rebuild a state: `explicit` holds its explicit nodes (`/` and every explicit directory and
   * file, with their times), `rows` the rest, each naming a template entry of its kind with that
   * entry's times (the caller's check). Null when a row has no place: its path is there already, or
   * its parent is not an explicit directory. Places are found by name, a node at a time.
   */
  static fromWire(
    lower: TemplateIndex,
    explicit: Pick<FsSync, 'readdirSync' | 'lstatSync' | 'readlinkSync' | 'readFileBytesSync'>,
    rows: readonly LayerRow[],
  ): LayeredFsSync | null {
    const L = new LayeredFsSync(lower, false);
    const up = L.#upper;
    const paths = ['/'];
    const stack = ['/'];
    for (let dir = stack.pop(); dir !== undefined; dir = stack.pop())
      for (const d of explicit.readdirSync(dir)) {
        const p = join(dir, d.name);
        paths.push(p);
        if (d.isSymbolicLink) up.symlinkSync(explicit.readlinkSync(p), p);
        else if (d.isDirectory) {
          up.mkdirSync(p, {});
          stack.push(p);
        } else up.writeFileSync(p, explicit.readFileBytesSync(p));
      }
    for (const r of rows) {
      const parent = L.#backend.resolve(parentOf(r.path));
      const name = r.path.slice(r.path.lastIndexOf('/') + 1);
      if (parent?.kind !== 'dir' || L.#origin.has(parent) || parent.children.has(name)) return null;
      parent.children.set(name, L.#nodeOf(r.origin, lower.get(r.origin) as TemplateEntry));
      parent.sortedDirents = null;
    }
    for (const p of paths) {
      const st = explicit.lstatSync(p);
      if (!st.isSymbolicLink) up.chmodSync(p, st.mode as number);
      up.restoreStatSync(p, {
        mtimeMs: st.mtime as number,
        atimeMs: st.atime as number,
        ctimeMs: st.metadata?.ctime as number,
        birthtimeMs: st.metadata?.birthtime as number,
      });
    }
    return L;
  }
}
