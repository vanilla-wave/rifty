/**
 * Node's fs error shape (message, errno, code, syscall, path, dest): a leaf, so a module
 * `fs-path.ts` reaches (`process` chdir) can build one without a cycle. The kit: `fs-errors.ts`.
 */

// Node-shaped errno (negative Linux ABI, matches builtins/os.ts table) + the
// message prose Node renders: "ENOENT: no such file or directory, open '/x'".
// Covers every code `VfsErrorCode` can emit (plus fd-level EBADF) so no
// VfsError crosses the boundary without errno/description.
export const FS_ERRNO: Record<string, { errno: number; description: string }> = {
  EACCES: { errno: -13, description: 'permission denied' },
  EROFS: { errno: -30, description: 'read-only file system' },
  ESPIPE: { errno: -29, description: 'invalid seek' },
  EBADF: { errno: -9, description: 'bad file descriptor' },
  EDQUOT: { errno: -122, description: 'disk quota exceeded' },
  EEXIST: { errno: -17, description: 'file already exists' },
  EINVAL: { errno: -22, description: 'invalid argument' },
  EIO: { errno: -5, description: 'i/o error' },
  EISDIR: { errno: -21, description: 'illegal operation on a directory' },
  ELOOP: { errno: -40, description: 'too many symbolic links encountered' },
  ENOENT: { errno: -2, description: 'no such file or directory' },
  ENOTDIR: { errno: -20, description: 'not a directory' },
  ENOTEMPTY: { errno: -39, description: 'directory not empty' },
  ENOTSUP: { errno: -95, description: 'operation not supported on socket' },
  EPERM: { errno: -1, description: 'operation not permitted' },
  EXDEV: { errno: -18, description: 'cross-device link not permitted' },
  EBUSY: { errno: -16, description: 'resource busy or locked' },
};

// Syscalls Node renders WITHOUT a path (fd-level ops + opendir). Enforced
// inside `fsError` itself so no call site can mint a pathful fd error —
// review 2026-07-05 handoff #3 found several (readSync/writeSync/ftruncate
// carried the fd's backing path).
const PATHLESS_SYSCALLS = new Set([
  'read',
  'write',
  'ftruncate',
  'fstat',
  'futime',
  'fchmod',
  'close',
  'opendir',
  'fsync',
  'fdatasync',
]);

export function fsError(
  code: string,
  rawPath?: string,
  syscall?: string,
  dest?: string,
): NodeJS.ErrnoException {
  const path = syscall !== undefined && PATHLESS_SYSCALLS.has(syscall) ? undefined : rawPath;
  const info = FS_ERRNO[code];
  // Node renders every combination: ", open 'x'", ", rename 'a' -> 'b'", and
  // syscall-only (fd/opendir paths carry no name): "EISDIR: …, read".
  const suffix = syscall
    ? `, ${syscall}${path !== undefined ? ` '${path}'` : ''}${dest !== undefined ? ` -> '${dest}'` : ''}`
    : path !== undefined
      ? `: ${path}`
      : '';
  const message = info ? `${code}: ${info.description}${suffix}` : `${code}${suffix}`;
  const err = new Error(message) as NodeJS.ErrnoException & { dest?: string };
  // Node's own-key order (`uvException`): errno, code, syscall, path, dest.
  if (info) err.errno = info.errno;
  err.code = code;
  err.syscall = syscall;
  if (path !== undefined) err.path = path;
  if (dest !== undefined) err.dest = dest;
  return err;
}
