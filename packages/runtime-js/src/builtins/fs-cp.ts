/**
 * `fs.cpSync` and the copy behind `fs.promises.cp`, as Node 24 has them (parity: fs/cp-*):
 * `cpSync` of a directory without a `filter` is Node's C++ walk (directories new with the
 * default mode, `dereference` not applied below the top, a link copied as a link); every other copy
 * is Node's JS walk (`dereference` per entry, a directory gets its source's mode). A link copied as
 * a link points at its target resolved against the source (absolute) unless `verbatimSymlinks`.
 */
import { VfsError } from '@riftydev/vfs';
import { fsError, withSyscall } from './fs-errors.ts';
import { replacingFiles } from './fs-fd.ts';
import { resolvePath } from './fs-path.ts';
import { joinPath, syncMirror } from './fs-sync-mirror.ts';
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
  const srcAbs = resolvePath(src);
  const dstAbs = resolvePath(dst);
  if (!async && o.filter === undefined) {
    // `cpSyncCheckPaths` (C++): its stat is the inverse of `dereference` (Node 24).
    const top = withSyscall('lstat', src, () =>
      o.dereference ? syncMirror().lstatSync(srcAbs) : syncMirror().statSync(srcAbs),
    );
    if ((top.isDirectory || top.isSymbolicLink) && !o.recursive) throw notRecursive(src);
  }
  if (o.filter && !o.filter(src, dst)) return;
  const st = statOf(srcAbs, src, o);
  const native = !async && o.filter === undefined && st.isDirectory;
  cpEntry(srcAbs, dstAbs, src, dst, { opts: o, native, replaces: !native }, true, st);
}

function statOf(abs: string, display: string, opts: CpOptions): Kind {
  return withSyscall('lstat', display, () =>
    opts.dereference ? syncMirror().statSync(abs) : syncMirror().lstatSync(abs),
  );
}

function cpEntry(
  srcAbs: string,
  dstAbs: string,
  srcDisplay: string,
  dstDisplay: string,
  walk: Walk,
  top: boolean,
  known?: Kind,
): void {
  const { opts } = walk;
  if (!top && !walk.native && opts.filter && !opts.filter(srcDisplay, dstDisplay)) return;
  // Below the top the C++ walk reads the entry itself: a link stays a link.
  const st =
    known ??
    (walk.native
      ? withSyscall('lstat', srcDisplay, () => syncMirror().lstatSync(srcAbs))
      : statOf(srcAbs, srcDisplay, opts));
  if (st.isDirectory) {
    if (!opts.recursive) throw fsError('EISDIR', srcAbs, 'cp');
    // A tree into itself never ends: refused before anything is written.
    if (dstAbs === srcAbs || dstAbs.startsWith(`${srcAbs}/`))
      throw withSyscall('copyfile', dstDisplay, () => {
        throw new VfsError('EINVAL', srcAbs);
      });
    const created = syncMirror().statSyncOrNull(dstAbs) === null;
    withSyscall('lstat', dstDisplay, () =>
      syncMirror().mkdirSync(dstAbs, { recursive: true, mode: 0o777 & ~currentUmask() }),
    );
    for (const child of withSyscall('scandir', srcDisplay, () =>
      syncMirror().readdirSync(srcAbs),
    )) {
      cpEntry(
        joinPath(srcAbs, child.name),
        joinPath(dstAbs, child.name),
        `${srcDisplay}/${child.name}`,
        `${dstDisplay}/${child.name}`,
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
    copyLink(srcAbs, dstAbs, dstDisplay, opts);
    return;
  }
  // Node's JS walk takes the dest by `lstat` and unlinks a link there (dangling too) before it
  // copies; its C++ walk writes through one (parity: fs/cp-symlinks).
  const destLink = !walk.native && lstatOrNull(dstAbs)?.isSymbolicLink === true;
  if ((destLink || syncMirror().existsSync(dstAbs)) && opts.force === false) {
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
  withSyscall({ default: 'copyfile', ENOTDIR: 'lstat' }, dstDisplay, () =>
    replacingFiles(srcAbs, dstAbs, !(top || walk.replaces), copy),
  );
  if (opts.preserveTimestamps) {
    const m = withSyscall('stat', srcDisplay, () => syncMirror().statSync(srcAbs)).mtime ?? 0;
    withSyscall('utime', dstDisplay, () => syncMirror().utimes(dstAbs, m, m));
  }
}

function lstatOrNull(abs: string): Kind | null {
  try {
    return syncMirror().lstatSync(abs);
  } catch {
    return null;
  }
}

/** Node's `onLink`: a new link to the source link's target, absolute unless `verbatimSymlinks`. */
function copyLink(srcAbs: string, dstAbs: string, dstDisplay: string, opts: CpOptions): void {
  const written = withSyscall('readlink', srcAbs, () => syncMirror().readlinkSync(srcAbs));
  const target =
    opts.verbatimSymlinks || written.startsWith('/') ? written : joinPath(parent(srcAbs), written);
  const replaced = lstatOrNull(dstAbs)?.isSymbolicLink === true;
  // Over an existing link Node replaces it; over anything else its `symlink` meets EEXIST.
  if (replaced) withSyscall('unlink', dstDisplay, () => syncMirror().rmSync(dstAbs, {}));
  withSyscall('symlink', target, () => syncMirror().symlinkSync(target, dstAbs), dstDisplay);
}
