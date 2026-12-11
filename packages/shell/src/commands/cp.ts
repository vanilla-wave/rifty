import { NotImplementedError } from '@riftydev/io';
import { type FsStat, VfsError, basename, joinPath } from '@riftydev/vfs';
import type { LinkResolvingFsSync } from '@riftydev/vfs/internal';
import type { ShellCommand } from '../types.ts';
import {
  SHELL_UMASK,
  commandFileSystem,
  displayTarget,
  guardOperands,
  lstatOrNull,
  operandPath,
  operandVfsError,
  resolve,
  runEachItem,
  sameEntryOutcome,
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

function reportCopyError(e: unknown, stderr: { write(s: string): void }): void {
  if (e instanceof CpRefusal) stderr.write(`cp: ${e.message}\n`);
  else if (e instanceof VfsError) stderr.write(`cp: ${strerror(e)}\n`);
  else throw e;
}

/**
 * Copy the node `src` (its own stat `st`) to `dst`, GNU cp 9.4 (probed): a link is made anew
 * with its target verbatim; a directory is created `mode & ~umask` (kept when it exists) and
 * filled; a file is written through an existing `dst` (link too) keeping that file's mode, or
 * created `mode & 0o777 & ~umask`. `-p` keeps the mode exactly and the times. Returns `1`
 * when any child failed (remaining siblings are still copied, matching GNU).
 */
async function copyNode(
  fs: LinkResolvingFsSync,
  src: string,
  dst: string,
  st: FsStat,
  opts: Opts,
  stderr: { write(s: string): void },
): Promise<number> {
  const existing = lstatOrNull(fs, dst);
  const same = sameEntryOutcome(
    fs,
    src,
    dst,
    st,
    existing,
    st.isSymbolicLink ? 'cp-link' : 'cp-follow',
  );
  if (same === 'skip') return 0;
  if (same === 'refuse') throw new CpRefusal(`'${src}' and '${dst}' are the same file`);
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
    return 0;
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
    const names = fs
      .readdirSync(src)
      .map((d) => d.name)
      .sort();
    const exit = await runEachItem(
      names,
      (name) => {
        const child = joinPath(src, name);
        return copyNode(fs, child, joinPath(dst, name), fs.lstatSync(child), opts, stderr);
      },
      (e) => reportCopyError(e, stderr),
    );
    if (opts.preserve && st.mode !== undefined) fs.chmodSync(dst, st.mode);
    times((a, m) => fs.utimes(dst, a, m));
    return exit;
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
  return 0;
}

/**
 * Copy one src → dst (resolved; an operand naming nothing is its `ENOENT`). Returns 0 on success,
 * 1 (with stderr) on a VfsError.
 */
async function copyOne(
  fs: LinkResolvingFsSync,
  src: string | VfsError,
  dst: string | VfsError,
  opts: Opts,
  stdout: { write(s: string): void },
  stderr: { write(s: string): void },
): Promise<number> {
  if (src instanceof VfsError) {
    stderr.write(`cp: cannot stat '': ${strerror(src)}\n`);
    return 1;
  }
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
  if (dst instanceof VfsError) {
    if (st.isDirectory) {
      throw new NotImplementedError(
        'shell.cp.empty-dest-directory',
        'merging a directory into the cwd ("") needs per-child intent planning and -n/-p semantics; backlog shell/cp-empty-dest-directory',
      );
    }
    if (st.isSymbolicLink) {
      // Coreutils 9.4 copy.c reads `''` as `.` (existing dir): `-n` skips replacing it.
      if (opts.noClobber) return 0;
      stderr.write("cp: cannot overwrite directory '' with non-directory\n");
      return 1;
    }
    stderr.write(`cp: cannot create regular file '': ${strerror(dst)}\n`);
    return 1;
  }
  try {
    const exit = await copyNode(fs, src, dst, st, opts, stderr);
    if (exit === 0 && opts.verbose) stdout.write(`'${src}' -> '${dst}'\n`);
    return exit;
  } catch (e) {
    reportCopyError(e, stderr);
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

  // Pin the destination directory once per command (GNU `open(dest, O_DIRECTORY)` target_dirfd).
  const destDir =
    destIsDir && typeof destResolved === 'string' ? fs.realpathSync(destResolved) : destResolved;
  const copies = sources.map((source) => {
    const sourcePath = operandPath(ctx.cwd, source);
    // TODO(backlog: shell/cp-recursive-dot-source) `src/.` names the contents.
    // Into-directory form: copy as DIR/basename(src). Single-operand dst that is
    // itself a dir also lands inside it (GNU behavior).
    // The root's basename is empty: `/` lands in DIR itself.
    const targetPath =
      destIsDir && typeof destDir === 'string' && typeof sourcePath === 'string'
        ? resolve(destDir, basename(sourcePath) || '.')
        : destDir;
    return {
      source,
      sourcePath,
      targetPath,
      targetDisplay: displayTarget(source, dest, destIsDir),
    };
  });

  // Single per-operand decision (intent + execution); extended by backlog shell/cp-mv-per-operand-plan.
  const planOne = (item: (typeof copies)[number]) => {
    const { source, sourcePath, targetPath, targetDisplay } = item;
    if (sourcePath instanceof VfsError || targetPath instanceof VfsError) {
      return { kind: 'copy' as const, intent: null };
    }
    let st: FsStat;
    try {
      st = opts.recursive ? fs.lstatSync(sourcePath) : fs.statSync(sourcePath);
    } catch (e) {
      if (e instanceof VfsError) return { kind: 'copy' as const, intent: null };
      throw e;
    }
    if (st.isDirectory && !opts.recursive) return { kind: 'copy' as const, intent: null };
    const dstStat = lstatOrNull(fs, targetPath);
    if (opts.noClobber && dstStat !== null) {
      const danglingTarget =
        !st.isSymbolicLink && dstStat.isSymbolicLink && fs.statSyncOrNull(targetPath) === null;
      if (!danglingTarget) return { kind: 'skip' as const };
    }
    const mode = st.isSymbolicLink ? 'cp-link' : 'cp-follow';
    const same = sameEntryOutcome(fs, sourcePath, targetPath, st, dstStat, mode);
    if (same === 'skip') return { kind: 'skip' as const };
    if (same === 'refuse') {
      return {
        kind: 'error' as const,
        message: `cp: '${source}' and '${targetDisplay}' are the same file\n`,
      };
    }
    return { kind: 'copy' as const, intent: { kind: 'copy' as const, sourcePath, targetPath } };
  };

  return await runEachItem(
    copies,
    async (item) => {
      const pre = planOne(item);
      const intents = pre.kind === 'copy' && pre.intent ? [pre.intent] : [];
      return await guardOperands(ctx.mutationGuard, intents, async () => {
        const entry = planOne(item);
        if (entry.kind === 'skip') return 0;
        if (entry.kind === 'error') {
          ctx.stderr.write(entry.message);
          return 1;
        }
        return await copyOne(fs, item.sourcePath, item.targetPath, opts, ctx.stdout, ctx.stderr);
      });
    },
    operandVfsError('cp', ctx.stderr),
  );
};
