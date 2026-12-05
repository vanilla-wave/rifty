/** `fs.cpSync` and the copy behind `fs.promises.cp`. */
import { NotImplementedError } from '@riftydev/io';
import { fsError, withSyscall } from './fs-errors.ts';
import { replacingFiles } from './fs-fd.ts';
import { resolvePath } from './fs-path.ts';
import { joinPath, syncMirror } from './fs-sync-mirror.ts';

export interface CpOptions {
  recursive?: boolean;
  /** Called per entry with the src/dest paths AS PASSED (relative stays relative); falsy → skip. */
  filter?: (src: string, dest: string) => boolean;
  /** Overwrite an existing dest (Node default true); `false` skips it (or errors with errorOnExist). */
  force?: boolean;
  errorOnExist?: boolean;
  preserveTimestamps?: boolean;
  /** Follow symlinks — N/A under the no-symlink VFS (ADR-0050); loud-throws. */
  dereference?: boolean;
}

export function cpSync(src: string, dst: string, opts?: CpOptions): void {
  copyPaths(src, dst, opts, false);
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
  if (opts?.dereference) {
    // Node SUPPORTS dereference; rifty has no symlinks (ADR-0050) so there's
    // nothing to follow — loud gap, never a silent same-as-without.
    throw new NotImplementedError('fs.cpSync.dereference');
  }
  // Fast path (preserves ADR-0090 + the VFS cpSync guards) when no edge option
  // changes behaviour: a plain (possibly recursive) overwrite copy.
  const hasEdge =
    !!opts &&
    (opts.filter !== undefined ||
      opts.force === false ||
      !!opts.errorOnExist ||
      !!opts.preserveTimestamps);
  if (!hasEdge) {
    // TODO(backlog: runtime-js/fs-cp-type-mismatch-error-codes) — VFS cpSync surfaces
    // EISDIR/EEXIST for file→dir / dir→file overwrites; Node uses ERR_FS_CP_NON_DIR_TO_DIR
    // / ERR_FS_CP_DIR_TO_NON_DIR.
    const srcAbs = resolvePath(src);
    const dstAbs = resolvePath(dst);
    // Node's cp lstats the source first: a missing src reports `lstat` on src.
    const { isFile } = withSyscall('lstat', src, () => syncMirror().statSync(srcAbs));
    const copy = () => syncMirror().cpSync(srcAbs, dstAbs, { recursive: opts?.recursive });
    // A tree the store refuses before writing (not recursive, into itself) replaces nothing.
    const intoItself = dstAbs === srcAbs || dstAbs.startsWith(`${srcAbs}/`);
    const tree = !isFile && !!opts?.recursive && !intoItself;
    const inPlace = tree && !async;
    withSyscall({ default: 'copyfile', ENOTDIR: 'lstat' }, dst, () =>
      isFile || tree ? replacingFiles(srcAbs, dstAbs, { single: isFile, inPlace }, copy) : copy(),
    );
    return;
  }
  const inTree = async || opts.filter !== undefined;
  cpEntry(resolvePath(src), resolvePath(dst), src, dst, opts, true, inTree);
}

/** Recursive copy honoring the cp edge options, in the runtime-js layer over VFS sync primitives. */
function cpEntry(
  srcAbs: string,
  dstAbs: string,
  srcDisplay: string,
  dstDisplay: string,
  opts: CpOptions,
  replaces: boolean,
  replacesInTree: boolean,
): void {
  if (opts.filter && !opts.filter(srcDisplay, dstDisplay)) return; // skip entry (+ subtree for a dir)
  const st = withSyscall('lstat', srcDisplay, () => syncMirror().statSync(srcAbs));
  if (st.isDirectory) {
    if (!opts.recursive) throw fsError('EISDIR', srcAbs, 'cp');
    withSyscall('lstat', dstDisplay, () => syncMirror().mkdirSync(dstAbs, { recursive: true }));
    for (const child of withSyscall('scandir', srcDisplay, () =>
      syncMirror().readdirSync(srcAbs),
    )) {
      cpEntry(
        joinPath(srcAbs, child.name),
        joinPath(dstAbs, child.name),
        `${srcDisplay}/${child.name}`,
        `${dstDisplay}/${child.name}`,
        opts,
        replacesInTree,
        replacesInTree,
      );
    }
    return;
  }
  if (syncMirror().existsSync(dstAbs) && opts.force === false) {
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
  const copy = () => syncMirror().copyFileSync(srcAbs, dstAbs);
  withSyscall({ default: 'copyfile', ENOTDIR: 'lstat' }, dstDisplay, () =>
    replacingFiles(srcAbs, dstAbs, { single: true, inPlace: !replaces }, copy),
  );
  if (opts.preserveTimestamps) {
    const m = withSyscall('stat', srcDisplay, () => syncMirror().statSync(srcAbs)).mtime ?? 0;
    withSyscall('utime', dstDisplay, () => syncMirror().utimes(dstAbs, m, m));
  }
}
