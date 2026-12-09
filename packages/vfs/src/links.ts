/**
 * Symbolic-link resolution for one namespace (ADR-0596). A store keeps link nodes and never
 * follows one: it throws `VfsError('ELINK', <link>)` where a walk must follow. This view runs each
 * call on the store and, on that signal, reads the link, puts its target in place of the link's
 * part of the path and runs the call again — Linux's walk, at most {@link LINK_HOPS} links, then
 * `ELOOP`. A link-free path costs no extra store call. A `..` after a component is resolved
 * physically (after the links before it), by a walk over `lstat` — only for such paths.
 *
 * {@link setSyncMirror} installs it over the FsSync a realm sees, so an absolute target is read in
 * that realm's namespace (a guest path in a guest, wherever the store lives).
 */
import { NotImplementedError, VfsError } from './errors.ts';
import type { FsSync } from './fs-sync.ts';
import { dirnameNormalized, normalizeAbsolute } from './path.ts';
import { type FsStat, LINK_HOPS } from './stat-metadata.ts';

/** The links one path walk has followed (Linux: at most {@link LINK_HOPS}, then `ELOOP`). */
export interface Walk {
  hops: number;
}
const newWalk = (): Walk => ({ hops: 0 });
import type { Vfs, VfsDirent, VfsStat } from './types.ts';

const isLink = (error: unknown): error is VfsError =>
  error instanceof VfsError && error.code === 'ELINK';

/** What a non-throwing probe answers as "no entry" when the walk to it fails. */
const isMiss = (error: unknown): boolean =>
  error instanceof VfsError &&
  (error.code === 'ELOOP' || error.code === 'ENOENT' || error.code === 'ENOTDIR');

/** A `..` segment after a name: lexical collapse would skip a link the name may be. */
function dotDotAfterName(path: string): boolean {
  let named = false;
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (named) return true;
    } else named = true;
  }
  return false;
}

/** A link target naming a directory: a final `/` or `.` (string tests: a guest may replace `RegExp` methods). */
const namesDirectory = (target: string): boolean =>
  target.endsWith('/') || target === '.' || target.endsWith('/.');

const join = (dir: string, name: string): string => (dir === '/' ? `/${name}` : `${dir}/${name}`);

/**
 * The namespace a link's target was written in, when it is not the store's own: a Workbench
 * owner reads links a guest wrote (ADR-0596 §2). `path` is the store directory in that namespace.
 */
export interface LinkRealm {
  readonly path: string;
  /** A path of that namespace → the store's; throws (by name) for one no store entry backs. */
  toStore(path: string): string;
  /** A store path that namespace does not show (reached through its link: `ENOENT`). */
  hides?(storePath: string): boolean;
}

export interface LinkViewOptions {
  /** The namespace of the links under a store directory, or `null`: the store's own. */
  readonly realm?: (directory: string) => LinkRealm | null;
}

/** One mount of a realm's namespace over a store directory (a Workbench guest mount, ADR-0531). */
export interface LinkMount {
  /** Absolute, normalized: the realm path. */
  readonly guest: string;
  /** Absolute, normalized: the store directory under it. */
  readonly owner: string;
  /** Names directly under the mount the realm does not show (a Workbench project's `.rifty`). */
  readonly reserved?: readonly string[];
}

const within = (ancestor: string, path: string): boolean =>
  ancestor === '/' || path === ancestor || path.startsWith(`${ancestor}/`);

const longest = (mounts: readonly LinkMount[], path: string, side: 'guest' | 'owner') => {
  let best: LinkMount | null = null;
  for (const mount of mounts)
    if (within(mount[side], path) && (best === null || mount[side].length > best[side].length))
      best = mount;
  return best;
};

const rebase = (path: string, from: string, to: string): string => {
  const rest = from === '/' ? path : path.slice(from.length);
  return to === '/' ? rest || '/' : `${to}${rest === '/' ? '' : rest}`;
};

/**
 * Links under `mounts`' store directories were written in the realm the mounts make: a target is
 * read there and mapped back. A realm path no mount covers, or under a mount's reserved name, is
 * `ENOENT` (the realm has nothing there), unless it is an ancestor of a mount — a realm directory
 * with no store entry: refused.
 */
export function mountedLinkRealm(
  mounts: readonly LinkMount[],
): NonNullable<LinkViewOptions['realm']> {
  const toStore = (path: string): string => {
    const mount = longest(mounts, path, 'guest');
    if (mount !== null) return rebase(path, mount.guest, mount.owner);
    if (mounts.some((m) => within(path, m.guest)))
      throw new NotImplementedError(
        'vfs.links.realm-target-unbacked',
        `link target ${path} is a directory above the mounts; the store has no entry for it`,
      );
    throw new VfsError('ENOENT', path);
  };
  const hidden = mounts.flatMap((m) =>
    (m.reserved ?? []).map((name) => (m.owner === '/' ? `/${name}` : `${m.owner}/${name}`)),
  );
  const hides = (storePath: string): boolean => hidden.some((h) => within(h, storePath));
  return (directory) => {
    const mount = longest(mounts, directory, 'owner');
    return mount === null
      ? null
      : { path: rebase(directory, mount.owner, mount.guest), toStore, hides };
  };
}

type Fixtures = Readonly<Record<string, string>>;

/** A target's `..` that a realm mapping could not take exactly (it would climb a mapped name). */
const mappedDotDot = (target: string): NotImplementedError =>
  new NotImplementedError(
    'vfs.links.realm-target-dotdot',
    `link target ${target}: '..' after a name, read outside the namespace it was written in`,
  );

export class LinkResolvingFsSync implements FsSync {
  /** The store's own `loadFixture` (an editor save), when it has one. */
  readonly loadFixture?: (files: Fixtures) => void;
  readonly #realm: LinkViewOptions['realm'];

  constructor(
    readonly store: FsSync & { loadFixture?(files: Fixtures): void },
    options: LinkViewOptions = {},
  ) {
    if (typeof store.loadFixture === 'function')
      this.loadFixture = (files) => store.loadFixture?.(files);
    this.#realm = options.realm;
  }

  /**
   * The store path `target` (read from the link at store path `link`) names. In the link's realm:
   * leading `..` climb the link's directory there (physical already), the names after them are
   * mapped to the store; a `..` after a name would climb a mapped name — refused by name.
   */
  #targetIn(link: string, target: string): { path: string; realm: LinkRealm | null } {
    const dir = dirnameNormalized(link);
    const realm = this.#realm?.(dir) ?? null;
    if (realm === null) return { path: target.startsWith('/') ? target : join(dir, target), realm };
    const segments = target.split('/').filter((s) => s !== '' && s !== '.');
    let head = target.startsWith('/') ? '/' : realm.path;
    let at = 0;
    for (; segments[at] === '..'; at++) head = dirnameNormalized(head);
    for (; at < segments.length; at++) {
      if (segments[at] === '..') throw mappedDotDot(target);
      head = join(head, segments[at] as string);
    }
    return { path: realm.toStore(head), realm };
  }

  /**
   * `path` with the link `link` (a prefix of it, or itself) replaced by the link's target, a `..`
   * after a name then taken physically; what the link's namespace hides is `ENOENT`.
   */
  #through(path: string, link: string, walk: Walk): string {
    const rest = normalizeAbsolute(path).slice(link.length);
    const target = this.store.readlinkSync(link);
    const { path: base, realm } = this.#targetIn(link, target);
    let next = rest === '' ? base : `${base}${rest}`;
    // A target ending in `/` (or `/.`) names a directory, as a path given so does.
    if (rest === '' && namesDirectory(target) && !next.endsWith('/.')) {
      let end = next.length;
      while (end > 1 && next[end - 1] === '/') end--;
      next = `${next.slice(0, end)}/.`;
    }
    next = this.physical(next, walk);
    if (realm?.hides?.(next)) throw new VfsError('ENOENT', path);
    return next;
  }

  /**
   * The physical canonical form of `path` (no `.`/`..`/link before its final name; the final
   * name followed when `follow`). A missing final name stays as written; a missing directory is
   * `ENOENT`, a file used as one `ENOTDIR` (both naming `path`) — unless `missingTail`: then a
   * missing name with no `..` after it ends the walk, the rest appended (the call then meets the
   * miss itself, as `mkdir -p` does not). `walk` carries the links already followed on this walk.
   */
  canonical(path: string, follow: boolean, missingTail = false, walk: Walk = newWalk()): string {
    if (!path.startsWith('/')) normalizeAbsolute(path);
    const pending = path.split('/').reverse();
    let current = '/';
    // The namespace of a link followed: what it hides stays out of the walk from there on.
    let entered: LinkRealm | null = null;
    // Names on top of `pending` that came from a link's target, not from `path`.
    let linked = 0;
    while (pending.length > 0) {
      const name = pending.pop() as string;
      const fromLink = linked > 0;
      if (fromLink) linked--;
      if (name === '' || name === '.') continue;
      if (name === '..') {
        current = dirnameNormalized(current);
        continue;
      }
      // A `/` or `.` after the name makes it a directory to go through, not the final name.
      const last = pending.length === 0;
      const next = join(current, name);
      if (entered?.hides?.(next)) throw new VfsError('ENOENT', path);
      if (last && !follow) return next;
      let stat: FsStat;
      try {
        stat = this.store.lstatSync(next);
      } catch (error) {
        if (last && error instanceof VfsError && error.code === 'ENOENT') return next;
        // Only a name `path` itself carries: a missing name of a link's target is that link dangling.
        if (
          missingTail &&
          !fromLink &&
          error instanceof VfsError &&
          error.code === 'ENOENT' &&
          !pending.includes('..')
        ) {
          const rest = pending.filter((s) => s !== '' && s !== '.').reverse();
          const whole = `${next}/${rest.join('/')}`;
          if (entered?.hides?.(whole)) throw new VfsError('ENOENT', path);
          return whole;
        }
        if (error instanceof VfsError && (error.code === 'ENOENT' || error.code === 'ENOTDIR'))
          throw new VfsError(error.code, path);
        throw error;
      }
      if (stat.isSymbolicLink) {
        if (++walk.hops > LINK_HOPS) throw new VfsError('ELOOP', path);
        const target = this.store.readlinkSync(next);
        let names: string[];
        if (this.#realm === undefined) {
          names = target.split('/');
          if (target.startsWith('/')) current = '/';
        } else {
          const followed = this.#targetIn(next, target);
          names = followed.path.split('/');
          entered = followed.realm ?? entered;
          current = '/';
        }
        pending.push(...names.reverse());
        linked += names.length;
        continue;
      }
      if (!last && !stat.isDirectory) throw new VfsError('ENOTDIR', path);
      current = next;
    }
    return current;
  }

  /**
   * `path` with each `..` after a name dropped with that name: one `lstat` of the name proves it a
   * directory, not a link (then its parent is the lexical one); a link anywhere on that prefix takes
   * the full {@link canonical} walk.
   */
  #collapse(path: string, walk: Walk): string {
    const names: string[] = [];
    for (const segment of path.split('/')) {
      if (segment === '' || segment === '.') continue;
      if (segment !== '..') {
        names.push(segment);
        continue;
      }
      if (names.length === 0) continue;
      let stat: FsStat;
      try {
        stat = this.store.lstatSync(`/${names.join('/')}`);
      } catch (error) {
        if (isLink(error)) return this.canonical(path, false, true, walk);
        if (error instanceof VfsError && (error.code === 'ENOENT' || error.code === 'ENOTDIR'))
          throw new VfsError(error.code, path);
        throw error;
      }
      if (stat.isSymbolicLink) return this.canonical(path, false, true, walk);
      if (!stat.isDirectory) throw new VfsError('ENOTDIR', path);
      names.pop();
    }
    return `/${names.join('/')}`;
  }

  /** `path` with each `..` after a name taken physically; a path without one is returned as is. */
  physical(path: string, walk: Walk = newWalk()): string {
    // A final `.`: the directory the walk reached, its name gone through (it must be one).
    if (path.endsWith('/.')) return this.canonical(path, true, false, walk);
    return path.includes('..') && dotDotAfterName(path) ? this.#collapse(path, walk) : path;
  }

  /** `path` with `link` (the store's `ELINK`, a prefix of `path` or itself) replaced by its target; one more hop on `walk`. */
  followed(path: string, link: string, walk: Walk = newWalk()): string {
    walk.hops++;
    return this.#through(path, link, walk);
  }

  /**
   * Run `call` on `paths`, following each `ELINK` the store answers: a link on the way of a path,
   * or that path itself where `final[i]` says the call follows its final name (rename never does —
   * a link named by one path and on the way of the other is replaced on that way only). `onLink`
   * sees each link before it is followed.
   */
  #run<T>(
    paths: readonly string[],
    call: (...paths: string[]) => T,
    final: readonly boolean[] = [true],
    onLink?: (link: string) => void,
  ): T {
    // One walk per path: the links followed before a `..` and after it share its count.
    const walks = paths.map(newWalk);
    const at = paths.map((p, i) => this.physical(p, walks[i]));
    for (;;) {
      try {
        return call(...at);
      } catch (error) {
        if (!isLink(error)) throw error;
        const link = error.path;
        onLink?.(link);
        let moved = false;
        for (let i = 0; i < at.length; i++) {
          const p = normalizeAbsolute(at[i] as string);
          if (p === link ? final[i] === false : !p.startsWith(`${link}/`)) continue;
          const walk = walks[i] as Walk;
          if (walk.hops >= LINK_HOPS) throw new VfsError('ELOOP', paths[0] as string);
          walk.hops++;
          at[i] = this.#through(p, link, walk);
          moved = true;
        }
        // A store must name a link on one of the paths it was given.
        if (!moved) throw error;
      }
    }
  }

  /** One path: a link-free call allocates nothing beyond the store's own work. */
  #one<T>(path: string, call: (path: string) => T, onLink?: (link: string) => void): T {
    try {
      return call(this.physical(path));
    } catch (error) {
      if (!isLink(error)) throw error;
      return this.#run([path], (p) => call(p as string), [true], onLink);
    }
  }

  /**
   * `mkdir -p` meets a link: one to a directory is gone through, a dangling one (or a loop) is
   * `ENOENT` naming `path` — never its target made (Node's `MKDirpSync` `stat`s what exists).
   */
  danglingStop(path: string): (link: string) => void {
    return (link) => {
      if (this.statSyncOrNull(link) === null) throw new VfsError('ENOENT', path);
    };
  }

  existsSync(path: string): boolean {
    try {
      return this.#one(path, (p) => this.store.existsSync(p));
    } catch (error) {
      if (isMiss(error)) return false;
      throw error;
    }
  }
  readFileBytesSync(path: string): Uint8Array {
    return this.#one(path, (p) => this.store.readFileBytesSync(p));
  }
  /** The file's bytes and its real path (the links on the way followed): one read, no extra call. */
  readFileReal(path: string): { bytes: Uint8Array; path: string } {
    let real = path;
    const bytes = this.#one(path, (p) => {
      real = p;
      return this.store.readFileBytesSync(p);
    });
    return { bytes, path: normalizeAbsolute(real) };
  }
  readFileRangeSync(path: string, position: number, length: number): Uint8Array {
    return this.#one(path, (p) => this.store.readFileRangeSync(p, position, length));
  }
  writeFileSync(path: string, data: Uint8Array, mode?: number): void {
    this.#one(path, (p) => this.store.writeFileSync(p, data, mode));
  }
  writeFileRangeSync(path: string, data: Uint8Array, position: number | null): number {
    return this.#one(path, (p) => this.store.writeFileRangeSync(p, data, position));
  }
  syncFile(path: string): Promise<void> | undefined {
    return this.#one(path, (p) => this.store.syncFile(p));
  }
  readdirSync(path: string): readonly VfsDirent[] {
    return this.#one(path, (p) => this.store.readdirSync(p));
  }
  mkdirSync(path: string, options: { recursive?: boolean; mode?: number }): void {
    this.#one(
      path,
      (p) => this.store.mkdirSync(p, options),
      options.recursive ? this.danglingStop(path) : undefined,
    );
  }
  rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void {
    this.#one(path, (p) => this.store.rmSync(p, options));
  }
  statSync(path: string): FsStat {
    return this.#one(path, (p) => this.store.statSync(p));
  }
  statSyncOrNull(path: string): FsStat | null {
    try {
      return this.#one(path, (p) => this.store.statSyncOrNull(p));
    } catch (error) {
      if (isMiss(error)) return null;
      throw error;
    }
  }
  utimes(path: string, atimeMs: number, mtimeMs: number): void {
    this.#one(path, (p) => this.store.utimes(p, atimeMs, mtimeMs));
  }
  copyFileSync(src: string, dst: string): void {
    this.#run([src, dst], (s, d) => this.store.copyFileSync(s as string, d as string), [
      true,
      true,
    ]);
  }
  /**
   * A directory is walked here, one entry at a time, so a link already in `dst`'s tree is met as
   * the view meets any (a store's own walk could only name it, deep in a call it cannot resume).
   */
  cpSync(src: string, dst: string, options?: { recursive?: boolean }): void {
    const st = this.lstatSync(src);
    if (!st.isDirectory) {
      this.#run([src, dst], (s, d) => this.store.cpSync(s as string, d as string, options), [
        false,
        true,
      ]);
      return;
    }
    if (!options?.recursive) throw new VfsError('EISDIR', src);
    const from = this.canonical(src, true);
    const to = this.canonical(dst, true, true);
    if (to === from || to.startsWith(`${from}/`)) throw new VfsError('EINVAL', src);
    this.mkdirSync(dst, { recursive: true, mode: st.mode });
    for (const entry of this.readdirSync(src))
      this.cpSync(join(src, entry.name), join(dst, entry.name), options);
  }
  /**
   * `rename(2)`: a final `.`/`..` on either name is `EBUSY` once the walk to it holds; no final
   * name is followed.
   */
  renameSync(src: string, dst: string): void {
    for (const path of [src, dst]) {
      const last = path.slice(path.lastIndexOf('/') + 1);
      if (last !== '..' && last !== '.') continue;
      this.statSync(path);
      throw new VfsError('EBUSY', path);
    }
    this.#run([src, dst], (s, d) => this.store.renameSync(s as string, d as string), [
      false,
      false,
    ]);
  }
  lstatSync(path: string): FsStat {
    return this.#one(path, (p) => this.store.lstatSync(p));
  }
  readlinkSync(path: string): string {
    return this.#one(path, (p) => this.store.readlinkSync(p));
  }
  symlinkSync(target: string, path: string): void {
    this.#one(path, (p) => this.store.symlinkSync(target, p));
  }
  chmodSync(path: string, mode: number): void {
    this.#one(path, (p) => this.store.chmodSync(p, mode));
  }
  lutimesSync(path: string, atimeMs: number, mtimeMs: number): void {
    this.#one(path, (p) => this.store.lutimesSync(p, atimeMs, mtimeMs));
  }
  realpathSync(path: string): string {
    return this.#one(path, (p) => this.store.realpathSync(p));
  }
}

/** `fs` as a view that follows links in `fs`'s own namespace (`fs` itself when it is one). */
export function linkView(fs: FsSync, options?: LinkViewOptions): LinkResolvingFsSync {
  return fs instanceof LinkResolvingFsSync ? fs : new LinkResolvingFsSync(fs, options);
}

/** The store under a namespace view, or `fs` itself. */
export function linkStore(fs: FsSync): FsSync {
  return fs instanceof LinkResolvingFsSync ? fs.store : fs;
}

/** A realm's async {@link Vfs}, resolved through its sync view's links (ADR-0596). */
export class LinkResolvingVfs implements Vfs {
  constructor(
    readonly store: Vfs,
    private readonly links: LinkResolvingFsSync,
  ) {}

  /** As the sync view's walk: the store names the link it met (the final one only where the call
   * follows it), that link alone is replaced, `..` physical. */
  async #at<T>(
    path: string,
    call: (path: string) => Promise<T>,
    onLink?: (link: string) => void,
  ): Promise<T> {
    const walk = newWalk();
    let at = this.links.physical(path, walk);
    for (;;) {
      try {
        return await call(at);
      } catch (error) {
        if (!isLink(error)) throw error;
        if (walk.hops >= LINK_HOPS) throw new VfsError('ELOOP', path);
        onLink?.(error.path);
        const p = normalizeAbsolute(at);
        if (p !== error.path && !p.startsWith(`${error.path}/`)) throw error;
        at = this.links.followed(p, error.path, walk);
      }
    }
  }
  readFile(path: string): Promise<Uint8Array> {
    return this.#at(path, (p) => this.store.readFile(p));
  }
  readFileText(path: string, encoding?: 'utf8'): Promise<string> {
    return this.#at(path, (p) => this.store.readFileText(p, encoding));
  }
  writeFile(path: string, data: Uint8Array | string): Promise<void> {
    return this.#at(path, (p) => this.store.writeFile(p, data));
  }
  readdir(path: string): Promise<readonly VfsDirent[]> {
    return this.#at(path, (p) => this.store.readdir(p));
  }
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    return this.#at(
      path,
      (p) => this.store.mkdir(p, options),
      options?.recursive ? this.links.danglingStop(path) : undefined,
    );
  }
  rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void> {
    return this.#at(path, (p) => this.store.rm(p, options));
  }
  stat(path: string): Promise<VfsStat> {
    return this.#at(path, (p) => this.store.stat(p));
  }
  exists(path: string): Promise<boolean> {
    return this.#at(path, (p) => this.store.exists(p)).catch((error: unknown) => {
      if (isMiss(error)) return false;
      throw error;
    });
  }
  utimes(path: string, atimeMs: number, mtimeMs: number): Promise<void> {
    return this.#at(path, (p) => this.store.utimes(p, atimeMs, mtimeMs));
  }
  chmod(path: string, mode: number): Promise<void> {
    return this.#at(path, (p) => this.store.chmod(p, mode));
  }
  openReadable(
    path: string,
    opts?: { chunkSize?: number; start?: number; end?: number },
  ): Promise<ReadableStream<Uint8Array>> {
    return this.#at(path, (p) => this.store.openReadable(p, opts));
  }
}
