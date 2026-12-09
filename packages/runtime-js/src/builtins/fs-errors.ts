/**
 * Node-shaped fs error kit shared by every `node:fs` surface (fs.ts,
 * fs-streams.ts): `fsError` renders the exact Node message + `code`/`errno`/
 * `syscall`/`path`/`dest` fields, and `withSyscall` is the single VfsError→Node
 * translation boundary (review 2026-07-05). Parity contract:
 * `cases/fs/error-shape-errno-syscall.case.ts` — real libraries switch on
 * `err.errno`/`err.syscall`, so a raw `VfsError` leaking to user code is a bug.
 */

import { VfsError } from '@riftydev/vfs';
import { fsError } from './fs-error-shape.ts';
import { type PathLike, pathToString } from './fs-path.ts';

export { FS_ERRNO, fsError } from './fs-error-shape.ts';

/**
 * Per-op syscall name for the error a `VfsError` code maps to. A plain string
 * covers ops whose failures Node attributes to one syscall; the record form
 * covers split attribution (`readFileSync`: ENOENT → `open`, EISDIR → `read`).
 */
export type SyscallSpec = string | { readonly default: string; readonly [code: string]: string };

/** `withSyscall`'s translation step, usable directly in async/event error paths. */
export function toNodeFsError(
  err: unknown,
  spec: SyscallSpec,
  p?: PathLike,
  dest?: string,
): unknown {
  if (err instanceof VfsError) {
    const syscall = typeof spec === 'string' ? spec : (spec[err.code] ?? spec.default);
    // fsError drops the path for PATHLESS_SYSCALLS.
    return fsError(err.code, p === undefined ? undefined : pathToString(p), syscall, dest);
  }
  return err;
}

/**
 * The single VfsError→Node translation boundary (review 2026-07-05). Every
 * public `fs` entry point funnels backend errors through here so user programs
 * always observe Node-shaped errors: `code` + `errno` + `syscall` + `path`
 * (the path AS PASSED by the caller, not the resolved absolute — Node parity)
 * + `dest` on two-path ops + Node's message rendering. Non-VfsError errors
 * (already Node-shaped `fsError`s, TypeError validation) pass through.
 */
export function withSyscall<T>(
  spec: SyscallSpec,
  p: PathLike | undefined,
  fn: () => T,
  dest?: string,
): T {
  try {
    return fn();
  } catch (err) {
    throw toNodeFsError(err, spec, p, dest);
  }
}
