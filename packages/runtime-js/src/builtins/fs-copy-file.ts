/**
 * `fs.copyFileSync` (and the callback/promise forms over it). The store copies; `COPYFILE_FICLONE` falls back to
 * that copy as Node on a filesystem without reflinks does. `COPYFILE_FICLONE_FORCE` is libuv's sequence on such a
 * filesystem (Node 24.16.0 on ext4, probed): the source and destination opened (their errors first), the clone
 * refused with `ENOTSUP`, the destination removed; a file onto itself succeeds untouched.
 */
import { VfsError, dirname } from '@riftydev/vfs';
import { fsError, withSyscall } from './fs-errors.ts';
import { asked, followedPath, linked, resolvePath } from './fs-path.ts';
import { syncMirror } from './fs-sync-mirror.ts';

const EXCL = 1;
const FICLONE_FORCE = 4;

export function copyFileSync(src: string, dst: string, mode = 0): void {
  if (!Number.isInteger(mode) || mode < 0 || (mode & ~7) !== 0) {
    throw fsError('EINVAL', undefined, 'copyfile');
  }
  const store = syncMirror();
  const at = <T>(op: () => T): T => withSyscall('copyfile', src, op, dst);
  const srcAbs = at(() => resolvePath(src));
  // Source is opened before COPYFILE_EXCL checks the destination: a missing
  // source reports ENOENT/copyfile even when dst already exists (or is empty).
  const from = at(() => store.statSync(followedPath(src)));
  const dest = at(() => asked(dst));
  const dstAbs = dest.entry;
  const excl = (mode & EXCL) !== 0;
  if ((mode & FICLONE_FORCE) === 0) {
    // ADR-0090: native VFS copy (single regular file; dst mtime=now), opened as vfs `create`.
    at(() => linked().create(dest, (path) => store.copyFileSync(srcAbs, path), excl));
    return;
  }
  // The clone's open(O_CREAT) refusals of the name (a slashed one, O_EXCL) before its own steps.
  at(() => linked().create(dest, () => undefined, excl));
  const cloned = at(() => {
    if (from.isDirectory) throw new VfsError('EISDIR', srcAbs);
    const to = store.statSyncOrNull(dstAbs);
    if (to?.isDirectory) throw new VfsError('EISDIR', dstAbs);
    if (srcAbs === dstAbs) return true;
    if (to === null && !store.statSync(dirname(dstAbs)).isDirectory) {
      throw new VfsError('ENOTDIR', dstAbs);
    }
    if (to !== null) store.rmSync(dstAbs, {});
    return false;
  });
  if (!cloned) throw fsError('ENOTSUP', src, 'copyfile', dst);
}
