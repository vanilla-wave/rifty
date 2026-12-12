/**
 * `fs.cpSync` and the copy behind `fs.promises.cp`, as Node 24 has them (parity: fs/cp-*):
 * `cpSync` of a directory without a `filter` is Node's C++ walk (directories new with the
 * default mode, `dereference` not applied below the top, a link copied as a link); every other copy
 * is Node's JS walk (`dereference` per entry, a directory gets its source's mode). A link copied as
 * a link points at its target resolved against the source (absolute) unless `verbatimSymlinks`.
 */
import { VfsError, normalizePath } from '@riftydev/vfs';
import { mkdirSync, rmdirSync } from './fs-entry-ops.ts';
import { fsError, toNodeFsError, withSyscall } from './fs-errors.ts';
import { replacingFiles } from './fs-fd.ts';
import { asked, linked, pathToString, resolvePath, slashed } from './fs-path.ts';
import { joinPath, syncMirror } from './fs-sync-mirror.ts';
import { dirname, join } from './path.ts';
import { currentUmask } from './process-umask.ts';

export interface CpOptions {
  recursive?: boolean;
  /** Called per entry with the src/dest paths AS PASSED (relative stays relative); falsy → skip. */
  filter?: (src: string, dest: string) => boolean;
  /** Overwrite an existing dest (Node default true); `false` skips it (or errors with errorOnExist). */
  force?: boolean;
  errorOnExist?: boolean;
  preserveTimestamps?: boolean;
  /** Follow links in the source. */
  dereference?: boolean;
  /** Keep a copied link's target as written. */
  verbatimSymlinks?: boolean;
}

interface Walk {
  readonly opts: CpOptions;
  /** Node's C++ `cpSyncCopyDir` (sync, no filter, a directory). */
  readonly native: boolean;
  /** Files are replaced, not written in place (fd identity, see `replacingFiles`). */
  readonly replaces: boolean;
  /** `promises.cp`: Node's `checkPaths` runs on every entry. */
  readonly async: boolean;
}

type Kind = { isFile: boolean; isDirectory: boolean; isSymbolicLink?: boolean; mode?: number };

const parent = (p: string): string => p.slice(0, p.lastIndexOf('/')) || '/';

export function cpSync(src: string, dst: string, opts?: CpOptions): void {
  copyPaths(src, dst, opts, false);
}

/** Node's `cpSyncCheckPaths` refusal of a directory (or, as Node 24 has it, a link) without `recursive`. */
function notRecursive(src: string): Error {
  return Object.assign(
    new Error(`Recursive option not enabled, cannot copy a directory: ${src}/`),
    {
      code: 'ERR_FS_EISDIR',
    },
  );
}

/** An error `cpSyncCheckPaths` (C++) throws: a code and a message, nothing else. */
const checkError = (code: string, message: string): Error =>
  Object.assign(new Error(message), { code });

/** A SystemError of Node's JS `cp` (`promises.cp`). */
function cpError(
  code: string,
  errno: 'EINVAL' | 'EISDIR' | 'ENOTDIR',
  message: string,
  path: string,
) {
  const [title, n] = {
    ERR_FS_CP_EINVAL: ['Invalid src or dest', 22],
    ERR_FS_CP_DIR_TO_NON_DIR: ['Cannot overwrite non-directory with directory', 21],
    ERR_FS_CP_NON_DIR_TO_DIR: ['Cannot overwrite directory with non-directory', 20],
  }[code] as [string, number];
  const info = { message, path, syscall: 'cp', errno: n, code: errno };
  return Object.assign(new Error(`${title}: cp returned ${errno} (${message}) ${path}`), {
    name: 'SystemError',
    code,
    errno: n,
    syscall: 'cp',
    path,
    info,
  });
}

/** `std::filesystem::path / name`: appended, nothing collapsed (a `..` after a link stays physical). */
const under = (dir: string, name: string): string => (dir === '/' ? `/${name}` : `${dir}/${name}`);

/** `str` without its trailing slashes (string cuts: a guest may replace `RegExp` methods). */
function trailingSlashesCut(str: string): string {
  let end = str.length;
  while (end > 0 && str[end - 1] === '/') end--;
  return str.slice(0, end);
}

/**
 * `std::filesystem::path::parent_path`: the last element dropped, by name (`''` for a bare name) —
 * Node's own path algebra (libstdc++), not the kernel's walk.
 */
function parentPath(p: string): string {
  const named = trailingSlashesCut(p);
  if (named === '') return p;
  if (named !== p) return named;
  const cut = p.lastIndexOf('/');
  if (cut < 0) return '';
  return trailingSlashesCut(p.slice(0, cut)) || '/';
}

/** Where `abs` is on disk: the deepest existing ancestor's real path, the rest appended. */
function physical(abs: string): string {
  try {
    return syncMirror().realpathSync(abs);
  } catch {
    if (abs === '/') return '/';
    return joinPath(physical(parent(abs)), abs.slice(abs.lastIndexOf('/') + 1));
  }
}

/** The entry `abs` names, final link followed or not; no hard links, so its real path is its identity. */
function entryOf(abs: string, follow: boolean): string | null {
  try {
    if (follow) return syncMirror().realpathSync(abs);
    return joinPath(syncMirror().realpathSync(parent(abs)), abs.slice(abs.lastIndexOf('/') + 1));
  } catch {
    return null;
  }
}

/**
 * `cpSyncCheckPaths` (C++, Node 24), before anything is written: the source's stat is the
 * inverse of `dereference` (a link counts as a directory with it), the dest's is not; sameness
 * follows both; the subdirectory test compares the paths as passed.
 */
function checkSync(src: string, dst: string, srcAbs: string, dstAbs: string, o: CpOptions): void {
  const top = withSyscall(o.dereference ? 'stat' : 'lstat', src, () =>
    linked().lookup(asked(src), o.dereference !== true),
  );
  const srcDir = top.isDirectory || (o.dereference === true && top.isSymbolicLink === true);
  // Its `symlink_status`: a missing name is no dest, any other error the call's (a slash follows).
  const dest = withSyscall('lstat', dst, () => {
    try {
      return linked().lookup(asked(dst), o.dereference === true);
    } catch (error) {
      if (error instanceof VfsError && error.code === 'ENOENT') return null;
      throw error;
    }
  });
  if (dest !== null) {
    const same = entryOf(srcAbs, true);
    if (same !== null && same === entryOf(dstAbs, true))
      throw checkError('ERR_FS_CP_EINVAL', `src and dest cannot be the same ${dst}`);
    if (srcDir && !dest.isDirectory)
      throw checkError(
        'ERR_FS_CP_DIR_TO_NON_DIR',
        `Cannot overwrite non-directory ${dst} with directory ${src}`,
      );
    if (!srcDir && dest.isDirectory)
      throw checkError(
        'ERR_FS_CP_NON_DIR_TO_DIR',
        `Cannot overwrite directory ${dst} with non-directory ${src}`,
      );
  }
  const prefix = src.endsWith('/') ? src : `${src}/`;
  const intoSelf = () =>
    checkError('ERR_FS_CP_EINVAL', `Cannot copy ${prefix} to a subdirectory of self ${dst}`);
  // The strings as passed, then dest's parent by name against src on disk (`equivalent`), when
  // that parent has a parent of its own and is not src's parent by name.
  if (srcDir && dst.startsWith(prefix)) throw intoSelf();
  const up = parentPath(dst);
  const upUp = parentPath(up);
  if (parentPath(src) !== up && upUp !== '' && upUp !== up) {
    const self = entryOf(srcAbs, true);
    if (self !== null && self === entryOf(resolvePath(up), true)) throw intoSelf();
  }
  if (srcDir && !o.recursive) throw notRecursive(src);
  // Last, with no dest (or no parent of it): the dest's parent made, `create_directories`, its error dropped.
  if (up !== '' && (dest === null || syncMirror().statSyncOrNull(resolvePath(up)) === null)) {
    try {
      createDirectories(resolvePath(up), dst);
    } catch {}
  }
}

/** Node's JS `checkPaths` (`promises.cp`, every entry): stat both alike, refuse before writing. */
function checkAsync(
  srcAbs: string,
  dstAbs: string,
  src: string,
  dst: string,
  o: CpOptions,
): { st: Kind; dest: Kind | null } {
  const st = statOf(srcAbs, src, o);
  let dest: Kind | null;
  try {
    dest = statOf(dstAbs, dst, o);
  } catch (error) {
    if ((error as { code?: string }).code !== 'ENOENT') throw error;
    dest = null;
  }
  if (dest !== null) {
    if (entryOf(srcAbs, o.dereference === true) === entryOf(dstAbs, o.dereference === true))
      throw cpError('ERR_FS_CP_EINVAL', 'EINVAL', 'src and dest cannot be the same', dst);
    if (st.isDirectory && !dest.isDirectory)
      throw cpError(
        'ERR_FS_CP_DIR_TO_NON_DIR',
        'EISDIR',
        `cannot overwrite non-directory ${dst} with directory ${src}`,
        dst,
      );
    if (!st.isDirectory && dest.isDirectory)
      throw cpError(
        'ERR_FS_CP_NON_DIR_TO_DIR',
        'ENOTDIR',
        `cannot overwrite directory ${dst} with non-directory ${src}`,
        dst,
      );
  }
  // `isSrcSubdir`: `path.resolve`d, `..` collapsed by name.
  const lsrc = normalizePath(srcAbs);
  const ldst = normalizePath(dstAbs);
  if (st.isDirectory && (ldst === lsrc || ldst.startsWith(`${lsrc}/`) || lsrc === '/'))
    throw subdirOfSelf(src, dst);
  return { st, dest };
}

const subdirOfSelf = (src: string, dst: string): Error =>
  cpError('ERR_FS_CP_EINVAL', 'EINVAL', `cannot copy ${src} to a subdirectory of self ${dst}`, dst);

/** Node's `checkParentPaths` (`promises.cp`, top only): a dest parent that is the source, via links. */
function checkParents(
  srcAbs: string,
  dstAbs: string,
  src: string,
  dst: string,
  o: CpOptions,
): void {
  const self = entryOf(srcAbs, o.dereference === true);
  const stop = parent(normalizePath(srcAbs));
  for (let at = parent(normalizePath(dstAbs)); at !== stop && at !== '/'; at = parent(at)) {
    if (syncMirror().statSyncOrNull(at) === null) return;
    if (entryOf(at, true) === self) throw subdirOfSelf(src, dst);
  }
}

/**
 * Node's `cp` unlinks a file before it copies over it, so an fd on it keeps the old one — except in a
 * directory `cpSync` copies without a `filter` (its C++ walk), written in place. rifty writes in place
 * and takes the file from the fd (`replacingFiles`; the file's identity stays, declared).
 */
export function copyPaths(
  src: string,
  dst: string,
  opts: CpOptions | undefined,
  async: boolean,
): void {
  const o = opts ?? {};
  // Node's `getValidatedPath` of both before the filter runs; the walk after it.
  pathToString(src, 'src');
  pathToString(dst, 'dest');
  if (o.filter && !o.filter(src, dst)) return;
  // A walk that fails reading a name (the empty path) is its first call's: src's `stat`, dest's copy
  // — after src's own failure, as Node stats src first.
  const srcSyscall = o.dereference ? 'stat' : 'lstat';
  const srcAbs = withSyscall(srcSyscall, src, () => resolvePath(src));
  let dstAbs: string;
  try {
    dstAbs = resolvePath(dst);
  } catch (error) {
    const store = syncMirror();
    withSyscall(srcSyscall, src, () =>
      o.dereference ? store.statSync(srcAbs) : store.lstatSync(srcAbs),
    );
    throw toNodeFsError(error, 'copyfile', src, dst);
  }
  if (!async) checkSync(src, dst, srcAbs, dstAbs, o);
  const { st, dest } = async
    ? checkAsync(srcAbs, dstAbs, src, dst, o)
    : { st: statOf(srcAbs, src, o), dest: undefined };
  if (async) {
    checkParents(srcAbs, dstAbs, src, dst, o);
    parentMade(dst);
  }
  const native = !async && o.filter === undefined && st.isDirectory;
  cpEntry(srcAbs, dstAbs, src, dst, { opts: o, native, replaces: !native, async }, true, st, dest);
}

/** Node's JS `checkParentDir`: the dest's `path.dirname`, `stat`ed; missing → `mkdir -p` (its async walk). */
function parentMade(dst: string): void {
  const up = dirname(dst);
  try {
    withSyscall('stat', up, () => syncMirror().statSync(resolvePath(up)));
  } catch (error) {
    if ((error as { code?: string }).code !== 'ENOENT') throw error;
    mkdirSync(up, { recursive: true }, true);
  }
}

function statOf(abs: string, display: string, opts: CpOptions): Kind {
  return withSyscall(opts.dereference ? 'stat' : 'lstat', display, () =>
    // A child's display is joined lexically: only a top name (`display` as given) is slashed.
    slashed(display)
      ? linked().lookup(asked(display), opts.dereference === true)
      : opts.dereference
        ? syncMirror().statSync(abs)
        : syncMirror().lstatSync(abs),
  );
}

/** The dest as Node's walk stats it, by its name (`x/` follows); none there → null. */
function namedOrNull(abs: string, display: string, opts: CpOptions): Kind | null {
  try {
    return statOf(abs, display, opts);
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return null;
    throw error;
  }
}

function cpEntry(
  srcAbs: string,
  dstAbs: string,
  srcDisplay: string,
  dstDisplay: string,
  walk: Walk,
  top: boolean,
  known?: Kind,
  knownDest?: Kind | null,
): void {
  const { opts } = walk;
  if (!top && !walk.native && opts.filter && !opts.filter(srcDisplay, dstDisplay)) return;
  const checked =
    !top && walk.async ? checkAsync(srcAbs, dstAbs, srcDisplay, dstDisplay, opts) : null;
  // Below the top the C++ walk reads the entry itself: a link stays a link.
  const st =
    known ??
    checked?.st ??
    (walk.native
      ? withSyscall('lstat', srcDisplay, () => syncMirror().lstatSync(srcAbs))
      : statOf(srcAbs, srcDisplay, opts));
  // The JS walk's `destStat` (`checkPaths`): no dest → `mkdir` it, as it is named.
  const jsDest = checked !== null ? checked.dest : knownDest;
  if (st.isDirectory) {
    if (!opts.recursive) throw fsError('EISDIR', srcAbs, 'cp');
    // A tree into itself never ends (Node's own walk aborts the process): refused before
    // anything is written, by where both are on disk.
    const srcAt = physical(srcAbs);
    const dstAt = physical(dstAbs);
    if (dstAt === srcAt || dstAt.startsWith(srcAt === '/' ? '/' : `${srcAt}/`))
      throw withSyscall('copyfile', dstDisplay, () => {
        throw new VfsError('EINVAL', srcAbs);
      });
    const created = walk.async ? jsDest === null : syncMirror().statSyncOrNull(dstAbs) === null;
    if (walk.async) {
      if (created)
        withSyscall('mkdir', dstDisplay, () =>
          syncMirror().mkdirSync(dstAbs, { recursive: false, mode: 0o777 & ~currentUmask() }),
        );
    } else if (top && walk.native) createDirectories(dstAbs, dstDisplay);
    // A dangling link where the directory goes (`dereference`: no dest to merge into): Node's
    // `mkdir` meets the link, EEXIST; never the link's target made.
    else if (created && (top || opts.dereference) && lstatOrNull(dstAbs) !== null) {
      throw withSyscall('mkdir', dstDisplay, () => {
        throw new VfsError('EEXIST', dstAbs);
      });
    }
    if (!walk.async)
      withSyscall('lstat', dstDisplay, () =>
        syncMirror().mkdirSync(dstAbs, { recursive: true, mode: 0o777 & ~currentUmask() }),
      );
    for (const child of withSyscall('scandir', srcDisplay, () =>
      syncMirror().readdirSync(srcAbs),
    )) {
      // Node's JS walk names a child `path.join(parent, name)` (`..` collapsed by name, then
      // resolved by the OS); its C++ walk appends the name.
      const from = walk.native ? `${srcDisplay}/${child.name}` : join(srcDisplay, child.name);
      const to = walk.native ? `${dstDisplay}/${child.name}` : join(dstDisplay, child.name);
      cpEntry(
        walk.native ? under(srcAbs, child.name) : resolvePath(from),
        walk.native ? under(dstAbs, child.name) : resolvePath(to),
        from,
        to,
        walk,
        false,
      );
    }
    // Node's JS walk: `setDestMode(dest, srcStat.mode)` on a directory it made.
    if (created && !walk.native && st.mode !== undefined)
      withSyscall('chmod', dstDisplay, () => syncMirror().chmodSync(dstAbs, st.mode as number));
    return;
  }
  if (st.isSymbolicLink) {
    copyLink(srcAbs, dstAbs, dstDisplay, opts, walk.native);
    return;
  }
  const named = top ? namedOrNull(dstAbs, dstDisplay, opts) : undefined;
  // A dest named as a directory with no entry there: Node's `copyFile` open(O_CREAT) refuses it.
  if (named === null && slashed(dstDisplay))
    withSyscall(
      'copyfile',
      srcDisplay,
      () => linked().create(asked(dstDisplay), () => undefined),
      dstDisplay,
    );
  // `cpSyncOverrideFile`: `remove` (a directory: `rmdir`) the dest, then `copy_file` it.
  if (named?.isDirectory && !walk.async && opts.force !== false) {
    try {
      rmdirSync(dstDisplay);
    } catch (error) {
      throw nativeError((error as { code: string }).code, dstDisplay, 'unlink');
    }
    if (slashed(dstDisplay)) throw nativeError('EISDIR', dstDisplay, 'cp');
  }
  // Node's JS walk takes the dest as it takes the source (`lstat`, `stat` with `dereference`: a
  // dangling link is then no dest, written through) and unlinks a link it found before it copies;
  // its C++ walk writes through one (parity: fs/cp-symlinks, fs/cp-onto-links).
  const dest = walk.native
    ? syncMirror().statSyncOrNull(dstAbs)
    : opts.dereference
      ? syncMirror().statSyncOrNull(dstAbs)
      : lstatOrNull(dstAbs);
  const destLink = !walk.native && dest !== null && lstatOrNull(dstAbs)?.isSymbolicLink === true;
  if (dest !== null && opts.force === false) {
    if (opts.errorOnExist) {
      throw Object.assign(
        // Node's message: no `[CODE]:` prefix, the resolved path inside the parens AND a
        // trailing SystemError path suffix — `Target already exists: cp returned EEXIST
        // (<abs> already exists) <abs>`; the code lives on `.code`.
        new Error(`Target already exists: cp returned EEXIST (${dstAbs} already exists) ${dstAbs}`),
        { code: 'ERR_FS_CP_EEXIST', path: dstAbs },
      );
    }
    return; // force:false → skip an existing file
  }
  if (destLink) withSyscall('unlink', dstDisplay, () => syncMirror().rmSync(dstAbs, {}));
  const copy = () => syncMirror().copyFileSync(srcAbs, dstAbs);
  try {
    replacingFiles(srcAbs, dstAbs, !(top || walk.replaces), copy);
  } catch (error) {
    const code = (error as { code?: string }).code;
    // Node's JS walk fails in `copyFileSync(src, dest)`, naming both.
    if (walk.native || code === 'ENOTDIR')
      throw toNodeFsError(error, code === 'ENOTDIR' ? 'lstat' : 'copyfile', dstDisplay);
    throw toNodeFsError(error, 'copyfile', srcDisplay, dstDisplay);
  }
  if (opts.preserveTimestamps) {
    const m = withSyscall('stat', srcDisplay, () => syncMirror().statSync(srcAbs)).mtime ?? 0;
    withSyscall('utime', dstDisplay, () => syncMirror().utimes(dstAbs, m, m));
  }
}

/** glibc's `strerror` for what making or removing the dest can meet. */
const STRERROR: Readonly<Record<string, [number, string]>> = {
  EEXIST: [17, 'File exists'],
  EISDIR: [21, 'Is a directory'],
  EINVAL: [22, 'Invalid argument'],
  ENOTEMPTY: [39, 'Directory not empty'],
  EBUSY: [16, 'Device or resource busy'],
  ENOTDIR: [20, 'Not a directory'],
  ENOENT: [2, 'No such file or directory'],
  ELOOP: [40, 'Too many levels of symbolic links'],
  EACCES: [13, 'Permission denied'],
};

/** A `std::filesystem_error` Node's C++ cp turns into its error: the code, `cp` (or its step), the dest. */
function nativeError(code: string, display: string, syscall = 'cp'): Error {
  const [errno, text] = STRERROR[code] ?? [0, code];
  return Object.assign(new Error(`${code}, ${text} '${display}'`), {
    errno,
    code,
    path: display,
    syscall,
  });
}

/**
 * libstdc++ `create_directories`, as Node's C++ cp makes its dest: the missing names found by
 * walking up from `abs` (a `.`/`..` name skipped, the walk going on from its parent), then each
 * made top down; an existing non-directory `EEXIST`, a dangling link where one goes `EEXIST`.
 */
function createDirectories(abs: string, display: string): void {
  const status = (path: string): Kind | null => {
    try {
      return syncMirror().statSync(path);
    } catch (error) {
      if (!(error instanceof VfsError)) throw error;
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw nativeError(error.code, display);
    }
  };
  const top = status(abs);
  if (top?.isDirectory) return;
  if (top !== null) throw nativeError('EEXIST', display);
  const missing: string[] = [];
  for (let at = abs; at !== '/'; ) {
    const name = at.slice(at.lastIndexOf('/') + 1);
    if (name !== '.' && name !== '..') missing.push(at);
    at = parent(at);
    const st = at === '/' ? null : status(at);
    if (st !== null) {
      if (!st.isDirectory) throw nativeError('ENOTDIR', display);
      break;
    }
  }
  for (const dir of missing.reverse()) {
    try {
      syncMirror().mkdirSync(dir, { recursive: false, mode: 0o777 & ~currentUmask() });
    } catch (error) {
      if (!(error instanceof VfsError)) throw error;
      if (error.code === 'EEXIST' && status(dir)?.isDirectory) continue;
      throw nativeError(error.code, display);
    }
  }
}

function lstatOrNull(abs: string): Kind | null {
  try {
    return syncMirror().lstatSync(abs);
  } catch {
    return null;
  }
}

/**
 * Node's `onLink`: a new link to the source link's target, absolute unless `verbatimSymlinks` —
 * `path.resolve`d (lexical, an absolute target kept); its C++ walk takes `weakly_canonical`.
 */
function copyLink(
  srcAbs: string,
  dstAbs: string,
  dstDisplay: string,
  opts: CpOptions,
  native: boolean,
): void {
  const written = withSyscall('readlink', srcAbs, () => syncMirror().readlinkSync(srcAbs));
  const target = opts.verbatimSymlinks
    ? written
    : native
      ? weaklyCanonical(written.startsWith('/') ? written : `${parent(srcAbs)}/${written}`)
      : written.startsWith('/')
        ? written
        : joinPath(parent(srcAbs), written);
  const replaced = lstatOrNull(dstAbs)?.isSymbolicLink === true;
  // Over an existing link Node replaces it; over anything else its `symlink` meets EEXIST.
  if (replaced) withSyscall('unlink', dstDisplay, () => syncMirror().rmSync(dstAbs, {}));
  withSyscall('symlink', target, () => syncMirror().symlinkSync(target, dstAbs), dstDisplay);
}

/**
 * libstdc++ `weakly_canonical`: all of `raw` canonical if it exists, else its longest existing
 * prefix (`status`: links followed, `x/` a directory) canonical, the rest appended, `lexically_normal`.
 */
function weaklyCanonical(raw: string): string {
  const exists = (p: string): boolean => {
    try {
      // `x/` and `x/.` name a directory: the walk's `path` asks for one.
      syncMirror().statSync(asked(p).path);
      return true;
    } catch (error) {
      if (error instanceof VfsError && (error.code === 'ENOENT' || error.code === 'ENOTDIR'))
        return false;
      // Node: the throwing `status` aborts the process (an ELOOP link: `terminate called`).
      throw toNodeFsError(error, 'stat', p);
    }
  };
  if (exists(raw)) return syncMirror().realpathSync(resolvePath(raw));
  const names = raw.split('/').filter((name) => name !== '');
  if (raw.endsWith('/')) names.push('');
  let at = '/';
  let i = 0;
  for (; i < names.length && exists(`${at === '/' ? '' : at}/${names[i]}`); i++)
    at = `${at === '/' ? '' : at}/${names[i]}`;
  const out = syncMirror().realpathSync(resolvePath(at)).split('/').filter(Boolean);
  // lexically_normal: `.`/`x/..`/a final `/` leave a separator; `..` at the root is dropped.
  let separator = false;
  for (const name of names.slice(i)) {
    if (name === '' || name === '.') separator = true;
    else if (name !== '..') {
      out.push(name);
      separator = false;
    } else if (out.pop() !== undefined) separator = true;
  }
  return `/${out.join('/')}${separator && out.length > 0 ? '/' : ''}`;
}
