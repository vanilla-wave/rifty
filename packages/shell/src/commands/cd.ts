/**
 * `cd [DIR]` — change the shell's cwd. No arg ⇒ `$HOME` (falls back to `/`).
 *
 * Factory closure: takes the shell's `setCwd` sink so the builtin can mutate
 * shell state without a reverse import. Errors (missing / not-a-dir) exit 1.
 *
 * The PWD is logical, as bash's `cd` without `-P`: `..` drops the previous name lexically (`cd
 * link/..` stays put), but only after the path up to it stats as a directory (bash's
 * `sh_canonpath` check: `cd dangling/..` fails with the walk's errno).
 */

import { VfsError } from '@riftydev/vfs';
import type { ShellCommand } from '../types.ts';
import { commandFileSystem, isWalkErrno, strerror } from './_shared.ts';

export const cd =
  (setCwd: (p: string) => void): ShellCommand =>
  async (args, ctx) => {
    const target = args[0] ?? ctx.env.HOME ?? '/';
    const fs = commandFileSystem(ctx);
    const names: string[] = [];
    const here = (): string => `/${names.join('/')}`;
    const isDirectory = (): boolean => {
      try {
        if (fs.statSync(here()).isDirectory) return true;
        ctx.stderr.write(`cd: ${target}: ${strerror(new VfsError('ENOTDIR', here()))}\n`);
      } catch (error) {
        if (!isWalkErrno(error)) throw error;
        ctx.stderr.write(`cd: ${target}: ${strerror(error)}\n`);
      }
      return false;
    };
    const start = target.startsWith('/') ? '' : ctx.cwd;
    for (const name of `${start}/${target}`.split('/')) {
      if (name === '' || name === '.') continue;
      if (name !== '..') names.push(name);
      else if (names.length > 0) {
        if (!isDirectory()) return 1;
        names.pop();
      }
    }
    if (!isDirectory()) return 1;
    setCwd(here());
    return 0;
  };
