/**
 * `rm [-r|-R] [-f] PATH...` — remove files/dirs. `-f` ignores missing operands. A link is
 * removed itself, never followed (`-r` included); `link/` names the directory it points to.
 */

import { NotImplementedError } from '@riftydev/io';
import { type FsStat, VfsError } from '@riftydev/vfs';
import type { ShellCommand } from '../types.ts';
import { commandFileSystem, guardOperands, operandPath, strerror } from './_shared.ts';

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
    if (a === '--preserve-root') continue; // GNU default: always active.
    if (a === '--no-preserve-root') {
      throw new NotImplementedError('shell.rm.--no-preserve-root', 'removing / is not implemented');
    }
    if (a.startsWith('--')) {
      throw new NotImplementedError(`shell.rm.${a}`, `flag ${a} not implemented`);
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
  const isDotOrDotDot = (path: string): boolean => /(?:^|\/)\.\.?\/*$/.test(path);
  type RmPlan =
    | { readonly kind: 'skip' }
    | { readonly kind: 'error'; readonly message: string }
    | { readonly kind: 'remove'; readonly path: string; readonly absolute: string };

  // Single per-operand decision function: run before guarding to derive intents strictly from
  // `remove` entries, and re-run per operand during execution so sequential removals (`rm -rf d d/.`)
  // observe entries removed earlier in the same command without stale refusals.
  const planOne = (path: string): RmPlan => {
    const absolute = operandPath(ctx.cwd, path);
    if (absolute instanceof VfsError) {
      return force
        ? { kind: 'skip' }
        : { kind: 'error', message: `rm: cannot remove '${path}': ${strerror(absolute)}\n` };
    }
    let own: FsStat;
    try {
      own = fs.lstatSync(absolute);
    } catch (err) {
      if (err instanceof VfsError) {
        // -f ignores a missing operand only (coreutils `ignorable_missing`: ENOENT, ENOTDIR).
        if (force && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return { kind: 'skip' };
        return { kind: 'error', message: `rm: cannot remove '${path}': ${strerror(err)}\n` };
      }
      throw err;
    }
    // POSIX (coreutils remove.c): a directory operand whose last name is `.` or `..` is skipped.
    if (own.isDirectory && recursive && isDotOrDotDot(path)) {
      return {
        kind: 'error',
        message: `rm: refusing to remove '.' or '..' directory: skipping '${path}'\n`,
      };
    }
    // GNU default --preserve-root: never remove `/` recursively (checked after `.`/`..`).
    if (own.isDirectory && recursive && absolute === '/') {
      const same = path === '/' ? '' : " (same as '/')";
      return {
        kind: 'error',
        message: `rm: it is dangerous to operate recursively on '${path}'${same}\nrm: use --no-preserve-root to override this failsafe\n`,
      };
    }
    // GNU refuses to remove ANY directory (empty or not) without -r/-d.
    if (own.isDirectory && !recursive) {
      return { kind: 'error', message: `rm: cannot remove '${path}': Is a directory\n` };
    }
    // `file/` or `link/` (path_resolution(7) / coreutils 9.4): "Is a directory" for a directory link without -r, else "Not a directory" (`-f` skips ENOTDIR).
    if (!own.isDirectory && path.endsWith('/')) {
      const dir = own.isSymbolicLink && fs.statSyncOrNull(absolute)?.isDirectory && !recursive;
      if (dir) return { kind: 'error', message: `rm: cannot remove '${path}': Is a directory\n` };
      return force
        ? { kind: 'skip' }
        : { kind: 'error', message: `rm: cannot remove '${path}': Not a directory\n` };
    }
    return { kind: 'remove', path, absolute };
  };

  const planned = paths.map(planOne);
  return await guardOperands(
    ctx.mutationGuard,
    planned.flatMap((entry) =>
      entry.kind === 'remove' ? [{ kind: 'rm' as const, path: entry.absolute }] : [],
    ),
    () => {
      let exit = 0;
      for (const path of paths) {
        const entry = planOne(path);
        if (entry.kind === 'skip') continue;
        if (entry.kind === 'error') {
          ctx.stderr.write(entry.message);
          exit = 1;
          continue;
        }
        try {
          fs.rmSync(entry.absolute, { recursive, force });
        } catch (err) {
          if (force && err instanceof VfsError && (err.code === 'ENOENT' || err.code === 'ENOTDIR'))
            continue;
          const msg = err instanceof VfsError ? strerror(err) : (err as Error).message;
          ctx.stderr.write(`rm: cannot remove '${entry.path}': ${msg}\n`);
          exit = 1;
        }
      }
      return exit;
    },
  );
};
