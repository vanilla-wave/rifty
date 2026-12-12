/**
 * `realpath [-e] [-m] [-P] [-q] NAME...` — print each NAME as its canonical
 * absolute path (links followed, `..` taken physically: realpath(3), ADR-0596),
 * one per line. Default / `-e` require the path to exist; `-m` allows missing
 * components (the existing prefix is resolved, the rest normalized). `-P`
 * (physical) is the default.
 *
 * Exit 0 when every required path resolved; 1 if any required path was missing
 * (load-bearing: shell &&/|| branch on it) or no operand was given. Missing
 * operands under `-q` still exit 1 — `-q` only mutes the diagnostic.
 *
 * Unsupported flags throw {@link NotImplementedError}: `--relative-to` /
 * `--relative-base`, `-s`, `-L`. Divergence: GNU's default is `-E` (a missing
 * final name is allowed); here the default stays `-e`.
 */

import { NotImplementedError } from '@riftydev/io';
import { VfsError, isAbsolute, joinPath, normalizePath } from '@riftydev/vfs';
import type { LinkResolvingFsSync } from '@riftydev/vfs/internal';
import type { ShellCommand } from '../types.ts';
import { bareName, commandFileSystem, isWalkErrno, strerror } from './_shared.ts';

const USAGE = 'usage: realpath [-e] [-m] [-P] [-q] NAME...\n';

interface Opts {
  mustExist: boolean; // -e / default require existence; -m relaxes it
  quiet: boolean; // -q suppress diagnostics (exit code unchanged)
}

function parse(args: string[]): { opts: Opts; names: string[] } {
  const opts: Opts = { mustExist: true, quiet: false };
  const names: string[] = [];
  let optsEnded = false;
  for (const arg of args) {
    if (optsEnded || arg === '-' || !arg.startsWith('-')) {
      names.push(arg);
      continue;
    }
    if (arg === '--') {
      optsEnded = true;
      continue;
    }
    // Long options: --relative-to / --relative-base are unimplemented. Strip
    // any `=VALUE` so `--relative-to=/x` matches `relative-to`.
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = arg.slice(2, eq === -1 ? undefined : eq);
      if (name === 'relative-to' || name === 'relative-base') {
        throw new NotImplementedError(
          `shell.realpath.--${name}`,
          `long option --${name} not implemented`,
        );
      }
      throw new NotImplementedError(
        `shell.realpath.--${name}`,
        `long option --${name} not implemented`,
      );
    }
    // Bundled short flags (-eq). Each char validated; unknown ones throw.
    for (const ch of arg.slice(1)) {
      switch (ch) {
        case 'e':
          opts.mustExist = true;
          break;
        case 'P':
          break;
        case 'm':
          opts.mustExist = false;
          break;
        case 'q':
          opts.quiet = true;
          break;
        default:
          throw new NotImplementedError(`shell.realpath.-${ch}`, `flag -${ch} not implemented`);
      }
    }
  }
  return { opts, names };
}

export const realpath: ShellCommand = async (args, ctx) => {
  const { opts, names } = parse(args);
  if (names.length === 0) {
    ctx.stderr.write('realpath: missing operand\n');
    ctx.stderr.write(USAGE);
    return 1;
  }

  const fs = commandFileSystem(ctx);
  let exit = 0;
  for (const name of names) {
    try {
      // Not normalized: `link/..` is the link target's parent, not the link's directory.
      if (name === '') throw new VfsError('ENOENT', name);
      const abs = isAbsolute(name) ? name : `${ctx.cwd}/${name}`;
      ctx.stdout.write(`${opts.mustExist ? fs.realpathSync(abs) : canonicalMissing(fs, abs)}\n`);
    } catch (e) {
      if (!isWalkErrno(e)) throw e;
      if (!opts.quiet) ctx.stderr.write(`realpath: ${bareName(name)}: ${strerror(e)}\n`);
      exit = 1;
    }
  }
  return exit;
};

/** `-m`: the longest prefix that resolves (links followed), the rest normalized onto it. */
function canonicalMissing(fs: LinkResolvingFsSync, abs: string): string {
  const parts = abs.split('/');
  for (let i = parts.length; ; i--) {
    try {
      const head = fs.canonical(parts.slice(0, i).join('/') || '/', true);
      return normalizePath(joinPath(head, parts.slice(i).join('/')));
    } catch (e) {
      const miss = e instanceof VfsError && (e.code === 'ENOENT' || e.code === 'ENOTDIR');
      if (!miss || i === 0) throw e;
    }
  }
}
