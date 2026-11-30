/**
 * rifty's in-memory FS over an immutable template (ADR-0572 §2): a sandbox's files whose
 * template stays outside its state. Every call runs on an upper {@link MemoryFsSync} after the
 * touch it needs, so its semantics and errors are `MemoryFsSync`'s by construction.
 *
 * Template entries enter the upper lazily, by node: a template directory as a directory with an
 * origin (the template directory it is) and, until a path through it is first touched, a lazy
 * mark (children not materialized; then materialized, its own times kept); a template file as a
 * file whose bytes ARE the template's bytes (the same reference) with an origin. Origins and marks
 * belong to their node: they move with it on `rename`, go with it on `rm`.
 *
 * One source decides a mutating call's effects — the set of paths it writes (each path it names,
 * each destination path of a recursive copy, a removed or replaced subtree whole): before the call
 * reaches the upper, every directory from `/` down to each written path is marked changed (reads
 * mark nothing). A call failing midway leaves marks over a superset of what it wrote; an extra mark
 * only makes a directory explicit.
 *
 * The state ({@link LayeredFsSync.describe}), from `/` down: a node untouched from its origin O is
 * one row — `lazy(O)` for a directory (its subtree not descended into), `ref(O)` for a file; `/`
 * and any other directory are explicit and opaque (their children exactly those described under
 * them); any other file carries its bytes. Untouched from O: a file holding O's bytes reference
 * with O's times, or a directory with origin O not marked changed. Reading never changes it.
 */
import type { FsSync } from './fs-sync.ts';
import { normalizeAbsolute } from './path.ts';
import type { FsStat } from './stat-metadata.ts';
import { MemoryFsSync } from './sync-mirror.ts';
import type { VfsDirent } from './types.ts';

export interface EntryTimes {
  readonly mtimeMs: number;
  readonly atimeMs: number;
  readonly ctimeMs: number;
  readonly birthtimeMs: number;
}
/** One template entry: a directory, or a file and its bytes (never written). */
export interface TemplateEntry extends EntryTimes {
  readonly dir: boolean;
  readonly bytes: Uint8Array;
}
/** An immutable template, by absolute path; `children` sorted by code unit. */
export interface TemplateIndex {
  get(path: string): TemplateEntry | undefined;
  children(path: string): readonly string[];
}
/** One item of the state: an explicit node, or a row naming the template entry it is. */
export type DescribedNode =
  | { readonly kind: 'dir'; readonly path: string; readonly times: EntryTimes }
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly times: EntryTimes;
      readonly bytes: Uint8Array;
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
const sameTimes = (a: EntryTimes, b: EntryTimes): boolean =>
  a.mtimeMs === b.mtimeMs &&
  a.atimeMs === b.atimeMs &&
  a.ctimeMs === b.ctimeMs &&
  a.birthtimeMs === b.birthtimeMs;

export class LayeredFsSync implements FsSync {
  readonly #upper = new MemoryFsSync();
  readonly #lower: TemplateIndex;
  /** Directory → its template directory; `#lazy` ⊆ these: children not materialized. */
  readonly #dirOrigin = new Map<string, string>();
  readonly #lazy = new Set<string>();
  /** File → the template file whose bytes it holds (identity). */
  readonly #origin = new Map<string, { readonly lower: string; readonly bytes: Uint8Array }>();
  /** Directories with a mutation at or below them since materialized or rebuilt. */
  readonly #changed = new Set<string>();

  /** A sandbox holding exactly the template (`/` its root); `fresh` false: an empty upper. */
  constructor(lower: TemplateIndex, fresh = true) {
    this.#lower = lower;
    const root = lower.get('/');
    if (!fresh || root === undefined) return;
    this.#dirOrigin.set('/', '/');
    this.#lazy.add('/');
    this.#upper.restoreStatSync('/', timesOf(root));
  }

  #timesAt(p: string): EntryTimes {
    const st = this.#upper.statSync(p);
    return {
      mtimeMs: st.mtime as number,
      atimeMs: st.atime as number,
      ctimeMs: st.metadata?.ctime as number,
      birthtimeMs: st.metadata?.birthtime as number,
    };
  }

  #materialize(dir: string): void {
    if (!this.#lazy.has(dir)) return;
    this.#lazy.delete(dir);
    const low = this.#dirOrigin.get(dir) as string;
    const own = this.#timesAt(dir);
    for (const name of this.#lower.children(low)) {
      const up = join(dir, name);
      const lp = join(low, name);
      const e = this.#lower.get(lp) as TemplateEntry;
      if (e.dir) {
        this.#upper.mkdirSync(up, {});
        this.#dirOrigin.set(up, lp);
        this.#lazy.add(up);
      } else {
        this.#upper.writeFileSync(up, e.bytes);
        this.#origin.set(up, { lower: lp, bytes: e.bytes });
      }
      this.#upper.restoreStatSync(up, timesOf(e));
    }
    // Materializing is not a change: the directory keeps its own times.
    this.#upper.restoreStatSync(dir, own);
  }
  /** Every existing ancestor of `p` materialized (a lazy mark exists only on an existing directory). */
  #touch(p: string): void {
    if (this.#lazy.size === 0) return;
    this.#materialize('/');
    for (let at = p.indexOf('/', 1); at !== -1; at = p.indexOf('/', at + 1)) {
      const cur = p.slice(0, at);
      if (this.#lazy.has(cur)) this.#materialize(cur);
    }
  }
  /** `p` and every directory below it materialized (a copy's source tree). */
  #touchTree(p: string): void {
    this.#touch(p);
    this.#materialize(p);
    const st = this.#upper.statSyncOrNull(p);
    if (st === null || !st.isDirectory) return;
    for (const d of this.#upper.readdirSync(p)) if (d.isDirectory) this.#touchTree(join(p, d.name));
  }
  /** A mutation at `p`: every directory from `/` down to `p` changed. */
  #dirty(p: string): void {
    this.#changed.add('/');
    for (let at = p.indexOf('/', 1); at !== -1; at = p.indexOf('/', at + 1))
      this.#changed.add(p.slice(0, at));
    this.#changed.add(p);
  }
  /** The marks of a mutating call: `paths` each written, `gone` each removed or replaced whole. */
  #mark(paths: readonly string[], gone: readonly string[] = []): void {
    for (const p of paths) this.#dirty(p);
    for (const p of gone) this.#dirty(parentOf(p));
  }
  /** The upper's paths at and below `p` (a lazy directory is a leaf): the op's own footprint. */
  #subtree(p: string, out: string[] = []): string[] {
    const st = this.#upper.statSyncOrNull(p);
    if (st === null) return out;
    out.push(p);
    if (st.isDirectory && !this.#lazy.has(p))
      for (const d of this.#upper.readdirSync(p)) this.#subtree(join(p, d.name), out);
    return out;
  }
  /** Origins, marks and change records of `paths` follow a rename to `to`, or go (`to` null). */
  #rekey(from: string, to: string | null, paths: readonly string[]): void {
    for (const k of paths) {
      const n = to === null ? null : to + k.slice(from.length);
      for (const m of [this.#dirOrigin, this.#origin] as Map<string, unknown>[]) {
        if (!m.has(k)) continue;
        const v = m.get(k);
        m.delete(k);
        if (n !== null) m.set(n, v);
      }
      for (const set of [this.#lazy, this.#changed]) {
        if (!set.has(k)) continue;
        set.delete(k);
        if (n !== null) set.add(n);
      }
    }
  }
  /** `p`'s ancestors and `p` itself materialized: a directory's own stat counts its children. */
  #self(path: string): string {
    const n = normalizeAbsolute(path);
    this.#touch(n);
    this.#materialize(n);
    return n;
  }
  #at(path: string): string {
    const n = normalizeAbsolute(path);
    this.#touch(n);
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
  writeFileSync(path: string, data: Uint8Array): void {
    const n = this.#at(path);
    this.#mark([n]);
    this.#upper.writeFileSync(n, data);
  }
  mkdirSync(path: string, options: { recursive?: boolean }): void {
    const n = this.#at(path);
    this.#mark([n]);
    this.#upper.mkdirSync(n, options);
  }
  rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void {
    const n = this.#at(path);
    // A non-recursive rm of a template directory must see its children (ENOTEMPTY).
    if (!options.recursive) this.#materialize(n);
    const gone = this.#subtree(n);
    this.#mark([], [n]);
    this.#upper.rmSync(n, options);
    if (gone.length > 0 && !this.#upper.existsSync(n)) this.#rekey(n, null, gone);
  }
  utimes(path: string, atimeMs: number, mtimeMs: number): void {
    const n = this.#at(path);
    this.#mark([n]);
    this.#upper.utimes(n, atimeMs, mtimeMs);
  }
  /** Not an `FsSync` method (a snapshot restore, a host write's rollback): marks its path. */
  restoreStatSync(path: string, stat: EntryTimes): void {
    const n = this.#at(path);
    this.#dirty(n);
    this.#upper.restoreStatSync(n, stat);
  }
  copyFileSync(src: string, dst: string): void {
    const s = this.#at(src);
    const d = this.#at(dst);
    this.#mark([d]);
    this.#upper.copyFileSync(s, d);
  }
  cpSync(src: string, dst: string, options: { recursive?: boolean } = {}): void {
    // A recursive copy merges into its destination: the directories it writes into hold their
    // real children (only those, found by walking the source); every path it writes is marked.
    const s = normalizeAbsolute(src);
    const d = normalizeAbsolute(dst);
    this.#touchTree(s);
    this.#touch(d);
    const to: string[] = [];
    this.#copied(s, d, (q, dir) => {
      if (dir) this.#materialize(q);
      to.push(q);
    });
    this.#mark(to);
    this.#upper.cpSync(s, d, options);
  }
  renameSync(src: string, dst: string): void {
    const s = this.#at(src);
    const d = this.#at(dst);
    // Replacing a directory needs its real children (ENOTEMPTY).
    if (this.#upper.statSyncOrNull(d)?.isDirectory === true) this.#materialize(d);
    const replaced = s === d ? [] : this.#subtree(d);
    const moved = s === d ? [] : this.#subtree(s);
    this.#mark([], [s, d]);
    this.#upper.renameSync(s, d);
    if (s !== d && !under(d, s) && !this.#upper.existsSync(s)) {
      this.#rekey(d, null, replaced);
      this.#rekey(s, d, moved);
    }
  }
  /** The destination paths a recursive copy of `s` to `d` writes: `d` + each path of the source tree. */
  #copied(s: string, d: string, visit: (to: string, dir: boolean) => void): void {
    const st = this.#upper.statSyncOrNull(s);
    if (st === null) return;
    visit(d, st.isDirectory);
    if (st.isDirectory)
      for (const e of this.#upper.readdirSync(s))
        this.#copied(join(s, e.name), join(d, e.name), visit);
  }

  // ---- the state ----
  /** Untouched directory: only a marked mutation changes a directory's times or children. */
  #untouchedDir(p: string): string | undefined {
    if (p === '/') return undefined;
    const o = this.#dirOrigin.get(p);
    return o === undefined || this.#changed.has(p) ? undefined : o;
  }
  #untouchedFile(p: string): string | undefined {
    const o = this.#origin.get(p);
    if (o === undefined || this.#upper.readFileBytesSync(p) !== o.bytes) return undefined;
    const e = this.#lower.get(o.lower);
    return e !== undefined && sameTimes(this.#timesAt(p), e) ? o.lower : undefined;
  }
  /**
   * The state, pre-order, siblings by code unit (the rule above); `visit` gets each item. O(the
   * state): only explicit directories are entered.
   */
  describe(visit: (node: DescribedNode) => void): void {
    const node = (p: string, isDir: boolean): void => {
      if (isDir) {
        const o = this.#untouchedDir(p);
        if (o !== undefined) {
          // Its times are its origin's (no stat of a wide directory).
          visit({
            kind: 'lazy',
            path: p,
            origin: o,
            times: timesOf(this.#lower.get(o) as TemplateEntry),
          });
          return;
        }
        this.#materialize(p);
        visit({ kind: 'dir', path: p, times: this.#timesAt(p) });
        for (const d of this.#upper.readdirSync(p)) node(join(p, d.name), d.isDirectory);
        return;
      }
      const o = this.#untouchedFile(p);
      const times = this.#timesAt(p);
      if (o !== undefined) visit({ kind: 'ref', path: p, origin: o, times });
      else visit({ kind: 'file', path: p, times, bytes: this.#upper.readFileBytesSync(p) });
    };
    node('/', true);
  }

  /**
   * Rebuild a state: `explicit` holds its explicit nodes (`/` and every explicit directory and
   * file, with their times), `rows` the rest, each under an explicit directory (the caller
   * validates them: canonical, unique, naming a template entry of their kind).
   */
  static fromWire(
    lower: TemplateIndex,
    explicit: Pick<FsSync, 'readdirSync' | 'statSync' | 'readFileBytesSync'>,
    rows: readonly LayerRow[],
  ): LayeredFsSync {
    const L = new LayeredFsSync(lower, false);
    const byParent = new Map<string, LayerRow[]>();
    for (const r of rows) {
      const list = byParent.get(parentOf(r.path)) ?? [];
      list.push(r);
      byParent.set(parentOf(r.path), list);
    }
    const timesIn = (p: string): EntryTimes => {
      const st = explicit.statSync(p);
      return {
        mtimeMs: st.mtime as number,
        atimeMs: st.atime as number,
        ctimeMs: st.metadata?.ctime as number,
        birthtimeMs: st.metadata?.birthtime as number,
      };
    };
    const up = L.#upper;
    const build = (dir: string): void => {
      for (const d of explicit.readdirSync(dir)) {
        const p = join(dir, d.name);
        if (d.isDirectory) {
          up.mkdirSync(p, {});
          build(p);
        } else up.writeFileSync(p, explicit.readFileBytesSync(p));
        up.restoreStatSync(p, timesIn(p));
      }
      for (const r of byParent.get(dir) ?? []) {
        const e = lower.get(r.origin) as TemplateEntry;
        if (r.kind === 'lazy') {
          up.mkdirSync(r.path, {});
          L.#dirOrigin.set(r.path, r.origin);
          L.#lazy.add(r.path);
        } else {
          up.writeFileSync(r.path, e.bytes);
          L.#origin.set(r.path, { lower: r.origin, bytes: e.bytes });
        }
        up.restoreStatSync(r.path, r.times);
      }
    };
    build('/');
    up.restoreStatSync('/', timesIn('/'));
    return L;
  }
}
