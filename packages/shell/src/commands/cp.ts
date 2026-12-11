import { NotImplementedError } from '@riftydev/io';
import { type FsStat, VfsError, basename, joinPath } from '@riftydev/vfs';
import type { LinkResolvingFsSync } from '@riftydev/vfs/internal';
import type { ShellCommand } from '../types.ts';
import {
  SHELL_UMASK,
  commandFileSystem,
  guardOperands,
  operandPath,
  resolve,
  strerror,
} from './_shared.ts';

interface Opts {
  recursive: boolean; // -r / -R (GNU: implies -P, links copied as links)
  noClobber: boolean; // -n
  verbose: boolean; // -v
  preserve: boolean; // -p: mode (set-id bits too) and atime/mtime; no owners in VFS
}

/** A GNU refusal worded by cp itself, not a `strerror`. */
class CpRefusal extends Error {}

function parse(args: string[]): { opts: Opts; operands: string[] } {
  const opts: Opts = { recursive: false, noClobber: false, verbose: false, preserve: false };
  const operands: string[] = [];
  let optsEnded = false;
  for (const arg of args) {
    if (optsEnded || arg === '-' || !arg.startsWith('-')) {
      operands.push(arg);
      continue;
    }
    if (arg === '--') {
      optsEnded = true;
      continue;
    }
    // Bundled short flags (-rv). Each char validated; unknown ones throw.
    for (const ch of arg.slice(1)) {
      switch (ch) {
        case 'r':
        case 'R':
          opts.recursive = true;
          break;
        case 'n':
          opts.noClobber = true;
          break;
        case 'v':
          opts.verbose = true;
          break;
        case 'p':
          opts.preserve = true;
          break;
        // -a/-d/-P/-L/-H/-u/-f/-i/-l/-s (and any unknown flag) are unimplemented: a
        // silent no-op would be a lie.
        default:
          throw new NotImplementedError(`shell.cp.-${ch}`, `flag -${ch} not implemented`);
      }
    }
  }
  return { opts, operands };
}

function lstatOrNull(fs: LinkResolvingFsSync, path: string): FsStat | null {
  try {
    return fs.lstatSync(path);
  } catch (e) {
    if (e instanceof VfsError && e.code === 'ENOENT') return null;
    throw e;
  }
}

/**
 * Copy the node `src` (its own stat `st`) to `dst`, GNU cp 9.4 (probed): a link is made anew
 * with its target verbatim; a directory is created `mode & ~umask` (kept when it exists) and
 * filled; a file is written through an existing `dst` (link too) keeping that file's mode, or
 * created `mode & 0o777 & ~umask`. `-p` keeps the mode exactly and the times.
 */
function copyNode(fs: LinkResolvingFsSync, src: string, dst: string, st: FsStat, opts: Opts): void {
  const existing = lstatOrNull(fs, dst);
  const times = (set: (atime: number, mtime: number) => void): void => {
    if (opts.preserve && st.mtime !== undefined) set(st.atime ?? st.mtime, st.mtime);
  };
  if (st.isSymbolicLink) {
    if (existing?.isDirectory) {
      throw new CpRefusal(`cannot overwrite directory '${dst}' with non-directory`);
    }
    if (existing) fs.rmSync(dst, {});
    fs.symlinkSync(fs.readlinkSync(src), dst);
    times((a, m) => fs.lutimesSync(dst, a, m));
    return;
  }
  if (st.isDirectory) {
    const real = fs.realpathSync(src);
    const into = fs.canonical(dst, true);
    if (into === real || into.startsWith(`${real}/`)) {
      throw new CpRefusal(`cannot copy a directory, '${src}', into itself, '${dst}'`);
    }
    if (!existing) {
      const mode = st.mode === undefined || opts.preserve ? st.mode : st.mode & ~SHELL_UMASK;
      fs.mkdirSync(dst, { mode });
    } else if (!existing.isDirectory) {
      throw new CpRefusal(`cannot overwrite non-directory '${dst}' with directory '${src}'`);
    }
    for (const name of fs
      .readdirSync(src)
      .map((d) => d.name)
      .sort()) {
      const child = joinPath(src, name);
      copyNode(fs, child, joinPath(dst, name), fs.lstatSync(child), opts);
    }
    if (opts.preserve && st.mode !== undefined) fs.chmodSync(dst, st.mode);
    times((a, m) => fs.utimes(dst, a, m));
    return;
  }
  if (existing?.isDirectory) {
    throw new CpRefusal(`cannot overwrite directory '${dst}' with non-directory`);
  }
  const target = existing?.isSymbolicLink ? fs.statSyncOrNull(dst) : existing;
  if (existing && !target) throw new CpRefusal(`not writing through dangling symlink '${dst}'`);
  fs.copyFileSync(src, dst);
  const mode = opts.preserve
    ? st.mode
    : target
      ? target.mode
      : st.mode === undefined
        ? undefined
        : st.mode & 0o777 & ~SHELL_UMASK;
  if (mode !== undefined) fs.chmodSync(dst, mode);
  times((a, m) => fs.utimes(dst, a, m));
}

/**
 * Copy one src → dst (resolved; an operand naming nothing is its `ENOENT`). Returns 0 on success,
 * 1 (with stderr) on a VfsError.
 */
function copyOne(
  fs: LinkResolvingFsSync,
  src: string | VfsError,
  dst: string | VfsError,
  cwd: string,
  opts: Opts,
  stderr: { write(s: string): void },
): number {
  if (src instanceof VfsError) {
    stderr.write(`cp: cannot stat '': ${strerror(src)}\n`);
    return 1;
  }
  if (opts.noClobber && typeof dst === 'string' && fs.existsSync(dst)) return 0; // skip, not an error
  let st: FsStat;
  try {
    // -R copies a command-line link as a link; without it the link is followed.
    st = opts.recursive ? fs.lstatSync(src) : fs.statSync(src);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    stderr.write(`cp: cannot stat '${src}': ${strerror(e)}\n`);
    return 1;
  }
  if (st.isDirectory && !opts.recursive) {
    stderr.write(`cp: -r not specified; omitting directory '${src}'\n`);
    return 1;
  }
  const target = dst instanceof VfsError ? (st.isDirectory ? cwd : null) : dst;
  if (target === null) {
    // Coreutils 9.4 copy.c: `''` is read as `.` for the existence check (a link meets a directory),
    // while a regular file's openat/create fails ENOENT.
    stderr.write(
      st.isSymbolicLink
        ? "cp: cannot overwrite directory '' with non-directory\n"
        : `cp: cannot create regular file '': ${strerror(dst as VfsError)}\n`,
    );
    return 1;
  }
  try {
    copyNode(fs, src, target, st, opts);
    return 0;
  } catch (e) {
    if (e instanceof CpRefusal) stderr.write(`cp: ${e.message}\n`);
    else if (e instanceof VfsError) stderr.write(`cp: ${strerror(e)}\n`);
    else throw e;
    return 1;
  }
}

/**
 * `cp [-r|-R] [-n] [-p] [-v] SRC DST` / `cp SRC... DIR` — copy files & trees.
 *
 * Exit 0 on success; 1 on any VfsError or usage error (GNU-faithful: `&&`/`||`
 * branch on this). Multi-source form requires DIR to be an existing directory;
 * each source lands at DIR/basename(src). Unsupported flags throw
 * NotImplementedError (no silent no-op). `-n` skips an existing dst (exit 0).
 */
export const cp: ShellCommand = async (args, ctx) => {
  const { opts, operands } = parse(args);
  if (operands.length === 0) {
    ctx.stderr.write('cp: missing file operand\n');
    return 1;
  }
  if (operands.length === 1) {
    ctx.stderr.write('cp: missing destination file operand\n');
    return 1;
  }

  const fs = commandFileSystem(ctx);
  // length >= 2 verified above, so pop() yields the dest and leaves >=1 source.
  const dest = operands[operands.length - 1] as string;
  const sources = operands.slice(0, -1);
  const destResolved = operandPath(ctx.cwd, dest);
  const destIsDir =
    typeof destResolved === 'string' &&
    fs.existsSync(destResolved) &&
    fs.statSync(destResolved).isDirectory;

  // >2 operands ⇒ last MUST be an existing directory (GNU error otherwise).
  if (sources.length > 1 && !destIsDir) {
    ctx.stderr.write(`cp: target '${dest}' is not a directory\n`);
    return 1;
  }

  const copies = sources.map((source) => {
    const sourcePath = operandPath(ctx.cwd, source);
    // TODO(backlog: shell/cp-recursive-dot-source) `src/.` names the contents.
    // Into-directory form: copy as DIR/basename(src). Single-operand dst that is
    // itself a dir also lands inside it (GNU behavior).
    // The root's basename is empty: `/` lands in DIR itself.
    const targetPath =
      destIsDir && typeof destResolved === 'string' && typeof sourcePath === 'string'
        ? resolve(destResolved, basename(sourcePath) || '.')
        : destResolved;
    return { sourcePath, targetPath };
  });
  return await guardOperands(
    ctx.mutationGuard,
    copies.flatMap(({ sourcePath, targetPath }) => {
      if (typeof sourcePath !== 'string') return [];
      if (typeof targetPath === 'string') {
        return [{ kind: 'copy' as const, sourcePath, targetPath }];
      }
      if (opts.recursive) {
        try {
          if (fs.lstatSync(sourcePath).isDirectory) {
            return [{ kind: 'copy' as const, sourcePath, targetPath: ctx.cwd }];
          }
        } catch {
          // missing source: copyOne reports ENOENT without mutating.
        }
      }
      return [];
    }),
    () => {
      let exit = 0;
      for (const { sourcePath, targetPath } of copies) {
        const code = copyOne(fs, sourcePath, targetPath, ctx.cwd, opts, ctx.stderr);
        if (code === 0 && opts.verbose) {
          ctx.stdout.write(
            `'${sourcePath}' -> '${typeof targetPath === 'string' ? targetPath : ctx.cwd}'\n`,
          );
        }
        if (code !== 0) exit = 1;
      }
      return exit;
    },
  );
};
