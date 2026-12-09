/**
 * `rm [-r|-R] [-f] PATH...` — remove files/dirs. `-f` ignores missing operands. A link is
 * removed itself, never followed (`-r` included); `link/` names the directory it points to.
 */

import { NotImplementedError } from '@riftydev/io';
import { type FsStat, VfsError, guardVfsMutations } from '@riftydev/vfs';
import type { ShellCommand } from '../types.ts';
import { commandFileSystem, resolve, strerror } from './_shared.ts';

export const rm: ShellCommand = async (args, ctx) => {
  let recursive = false;
  let force = false;
  const paths: string[] = [];
  let optsDone = false;
  for (const a of args) {
    if (optsDone || a === '-' || !a.startsWith('-')) {
      paths.push(a);
      continue;
    }
    if (a === '--') {
      optsDone = true;
      continue;
    }
    // Bundled short flags (-rf/-fr/...). Unknown ones throw (loud gap) — never
    // silently ignored, matching cp/mv/grep/ls.
    for (const ch of a.slice(1)) {
      if (ch === 'r' || ch === 'R') recursive = true;
      else if (ch === 'f') force = true;
      else throw new NotImplementedError(`shell.rm.-${ch}`, `flag -${ch} not implemented`);
    }
  }
  if (paths.length === 0) {
    if (force) return 0; // GNU: `rm -f` with no operand is a silent no-op.
    ctx.stderr.write('rm: missing operand\n');
    return 1;
  }
  const fs = commandFileSystem(ctx);
  const targets = paths.map((path) => ({ path, absolute: resolve(ctx.cwd, path) }));
  return await guardVfsMutations(
    ctx.mutationGuard,
    targets.map(({ absolute }) => ({ kind: 'rm' as const, path: absolute })),
    () => {
      let exit = 0;
      for (const { path, absolute } of targets) {
        // GNU refuses to remove ANY directory (empty or not) without -r/-d. `link/` (coreutils
        // 9.4, probed): "Is a directory" for a directory link without -r, else "Not a directory".
        let own: FsStat | null = null;
        try {
          own = fs.lstatSync(absolute);
        } catch {
          // missing — rmSync reports authoritatively (or -f ignores it).
        }
        let refusal: string | null = own?.isDirectory && !recursive ? 'Is a directory' : null;
        // POSIX (coreutils remove.c): a directory operand whose last name is `.` or `..` is skipped.
        if (own?.isDirectory && recursive && /(?:^|\/)\.\.?\/*$/.test(path)) {
          ctx.stderr.write(`rm: refusing to remove '.' or '..' directory: skipping '${path}'\n`);
          exit = 1;
          continue;
        }
        if (own?.isSymbolicLink && path.endsWith('/')) {
          const dir = fs.statSyncOrNull(absolute)?.isDirectory && !recursive;
          refusal = dir ? 'Is a directory' : 'Not a directory';
        }
        if (refusal !== null) {
          if (force && refusal === 'Not a directory') continue;
          ctx.stderr.write(`rm: cannot remove '${path}': ${refusal}\n`);
          exit = 1;
          continue;
        }
        try {
          fs.rmSync(absolute, { recursive, force });
        } catch (err) {
          // -f ignores a missing operand only (coreutils `ignorable_missing`: ENOENT, ENOTDIR).
          if (force && err instanceof VfsError && (err.code === 'ENOENT' || err.code === 'ENOTDIR'))
            continue;
          const msg = err instanceof VfsError ? strerror(err) : (err as Error).message;
          ctx.stderr.write(`rm: cannot remove '${path}': ${msg}\n`);
          exit = 1;
        }
      }
      return exit;
    },
  );
};
