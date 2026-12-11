/**
 * `ls [-a] [-A] [-l] [-1] [-r] [-t] [--color=auto|always|never] [PATH...]`.
 *
 * The rich replacement for the inline `ls`. Layout, sort, dotfile policy and
 * color are GNU-faithful and frozen against coreutils 9.7 (fixtures/ls). The
 * `-l` long format carries the real type, permission bits, size, mtime and link
 * target (ADR-0596); owner/group/nlink stay placeholders (ADR-0050) and there is
 * no `total` line — NOT fixtured against gls; covered structurally in ls.test.ts.
 * Links are listed as links; a command-line link is followed unless `-l` (GNU).
 */

import { NotImplementedError } from '@riftydev/io';
import { type FsStat, type FsSync, dirname } from '@riftydev/vfs';
import type { CommandContext, ShellCommand } from '../types.ts';
import { packColumns } from './_columns.ts';
import { colorize } from './_sgr.ts';
import { commandFileSystem, isWalkErrno, resolve, strerror } from './_shared.ts';

type ColorMode = 'auto' | 'always' | 'never';

interface Opts {
  all: boolean; // -a: incl . and ..
  almostAll: boolean; // -A: dotfiles except . and ..
  long: boolean; // -l: long format (one per line)
  oneLine: boolean; // -1: one entry per line
  reverse: boolean; // -r
  byTime: boolean; // -t: sort by mtime desc
  /** null ⇒ no --color flag seen (GNU default: off). */
  color: ColorMode | null;
}

/** A listable entry: its own kind (a link not followed) and, when -l/-t/color need it, its stat. */
interface Entry {
  name: string;
  /** Absolute path the entry is read at. */
  path: string;
  isDirectory: boolean;
  isSymbolicLink: boolean;
  stat?: FsStat;
}

const mtimeOf = (e: Entry): number => e.stat?.mtime ?? 0;

function parse(args: string[], ctx: CommandContext): { opts: Opts; paths: string[] } {
  const opts: Opts = {
    all: false,
    almostAll: false,
    long: false,
    oneLine: false,
    reverse: false,
    byTime: false,
    color: null,
  };
  const paths: string[] = [];
  let optsDone = false;

  for (const arg of args) {
    if (optsDone || arg === '-' || !arg.startsWith('-')) {
      paths.push(arg);
      continue;
    }
    if (arg === '--') {
      optsDone = true;
      continue;
    }
    if (arg.startsWith('--')) {
      // --color[=WHEN]: bare --color ⇒ auto.
      if (arg === '--color') {
        opts.color = 'auto';
        continue;
      }
      if (arg.startsWith('--color=')) {
        const when = arg.slice('--color='.length);
        if (when !== 'auto' && when !== 'always' && when !== 'never') {
          ctx.stderr.write(`ls: invalid argument '${when}' for '--color'\n`);
          throw new NotImplementedError('shell.ls.--color', `unknown --color value '${when}'`);
        }
        opts.color = when;
        continue;
      }
      throw new NotImplementedError(`shell.ls.${arg}`, `flag ${arg} not implemented`);
    }
    // Bundled short flags (e.g. -altr). Each char validated; unknown ones throw.
    for (const ch of arg.slice(1)) {
      switch (ch) {
        case 'a':
          opts.all = true;
          break;
        case 'A':
          opts.almostAll = true;
          break;
        case 'l':
          opts.long = true;
          break;
        case '1':
          opts.oneLine = true;
          break;
        case 'r':
          opts.reverse = true;
          break;
        case 't':
          opts.byTime = true;
          break;
        default:
          throw new NotImplementedError(`shell.ls.-${ch}`, `flag -${ch} not implemented`);
      }
    }
  }
  return { opts, paths };
}

/** Whether color escapes should be written, resolving --color against isTTY. */
function colorEnabled(mode: ColorMode | null, isTTY: boolean): boolean {
  if (mode === 'always') return true;
  if (mode === 'never' || mode === null) return false;
  return isTTY; // auto
}

/** Byte-order compare (LC_ALL=C): code-unit by code-unit, NOT locale-aware. */
function byteCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Build the listable entries for one directory, applying dotfile policy + sort. */
function collect(fs: FsSync, dir: string, opts: Opts, color: boolean): Entry[] {
  const entries: Entry[] = [];
  // Synthetic '.' / '..' only under -a (they precede real dotfiles in byte order);
  // '..' is the physical parent, as the directory's own '..' is.
  if (opts.all) {
    entries.push({ name: '.', path: dir, isDirectory: true, isSymbolicLink: false });
    const parent = dirname(fs.realpathSync(dir));
    entries.push({ name: '..', path: parent, isDirectory: true, isSymbolicLink: false });
  }
  for (const d of fs.readdirSync(dir)) {
    if (d.name.startsWith('.') && !opts.all && !opts.almostAll) continue;
    entries.push({
      name: d.name,
      path: resolve(dir, d.name),
      isDirectory: d.isDirectory,
      isSymbolicLink: d.isSymbolicLink === true,
    });
  }
  if (opts.byTime || opts.long || color) {
    // '.'/'..' are directories (`dir` itself may be a followed link); the rest lstat.
    entries.forEach((e, i) => {
      e.stat = opts.all && i < 2 ? fs.statSync(e.path) : fs.lstatSync(e.path);
    });
  }

  entries.sort((a, b) =>
    opts.byTime
      ? mtimeOf(b) - mtimeOf(a) || byteCompare(a.name, b.name) // mtime desc, name tiebreak
      : byteCompare(a.name, b.name),
  );
  if (opts.reverse) entries.reverse();
  return entries;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** GNU-ish `MMM DD HH:MM` (UTC, deterministic). -l is not byte-fixtured. */
function formatMtime(ms: number): string {
  const d = new Date(ms);
  const mon = MONTHS[d.getUTCMonth()] ?? '???';
  const day = String(d.getUTCDate()).padStart(2, ' ');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mon} ${day} ${hh}:${mm}`;
}

/** Size column: a link's is its target's byte length (lstat). */
const entrySize = (e: Entry): number => e.stat?.size ?? 0;

/** A provider that keeps no mode lists the Linux create default (umask 0o022). */
function modeOf(e: Entry): number {
  return e.stat?.mode ?? (e.isSymbolicLink ? 0o777 : e.isDirectory ? 0o755 : 0o644);
}

/** `rwxr-xr-x` of `mode`, set-id/sticky as s/S and t/T (`ls -l`, `stat -c %A`). */
export function permString(mode: number): string {
  const triplet = (shift: number, special: number, set: string): string => {
    const bits = (mode >> shift) & 7;
    const x = (bits & 1) !== 0;
    const exec = mode & special ? (x ? set : set.toUpperCase()) : x ? 'x' : '-';
    return `${bits & 4 ? 'r' : '-'}${bits & 2 ? 'w' : '-'}${exec}`;
  };
  return triplet(6, 0o4000, 's') + triplet(3, 0o2000, 's') + triplet(0, 0o1000, 't');
}

const colorKind = (e: Entry) => ({
  isDirectory: e.isDirectory,
  isSymbolicLink: e.isSymbolicLink,
  mode: e.stat?.mode,
});

/**
 * One `-l` line: real type, perms, size, mtime and `-> target`; nlink 1 and
 * owner/group 'user' are placeholders (ADR-0050). `sizeWidth` right-aligns the
 * size column GNU-style across the listing.
 */
function longLine(fs: FsSync, e: Entry, color: boolean, sizeWidth: number): string {
  const typeChar = e.isSymbolicLink ? 'l' : e.isDirectory ? 'd' : '-';
  const size = String(entrySize(e)).padStart(sizeWidth, ' ');
  const name = colorize(e.name, colorKind(e), color);
  const target = e.isSymbolicLink ? ` -> ${fs.readlinkSync(e.path)}` : '';
  return `${typeChar}${permString(modeOf(e))} 1 user user ${size} ${formatMtime(mtimeOf(e))} ${name}${target}`;
}

/** Render one directory's entries to the chosen layout. */
function renderDir(entries: Entry[], opts: Opts, ctx: CommandContext): string {
  const fs = commandFileSystem(ctx);
  const color = colorEnabled(opts.color, ctx.isTTY ?? false);

  if (opts.long) {
    if (entries.length === 0) return '';
    const sizeWidth = Math.max(...entries.map((e) => String(entrySize(e)).length));
    return `${entries.map((e) => longLine(fs, e, color, sizeWidth)).join('\n')}\n`;
  }

  // One-per-line on non-TTY OR -1; column-packed only on an interactive TTY.
  const onePerLine = opts.oneLine || !ctx.isTTY;
  if (onePerLine) {
    if (entries.length === 0) return '';
    return `${entries.map((e) => colorize(e.name, colorKind(e), color)).join('\n')}\n`;
  }
  // Column layout measures PLAIN names; color is applied per cell via `decorate`
  // so SGR bytes never inflate the computed column widths.
  const byName = new Map(entries.map((e) => [e.name, e]));
  const decorate = (name: string): string => {
    const e = byName.get(name);
    return e ? colorize(e.name, colorKind(e), color) : name;
  };
  return packColumns(
    entries.map((e) => e.name),
    ctx.cols ?? 80,
    decorate,
  );
}

/**
 * `ls` — list directory contents. Exit 0 on success; 1 if any operand is
 * missing. Unimplemented flags throw NotImplementedError (never silently
 * ignored). See module doc for the -l placeholder columns (ADR-0050).
 */
export const ls: ShellCommand = async (args, ctx) => {
  const { opts, paths } = parse(args, ctx);
  const fs = commandFileSystem(ctx);
  const operands = paths.length === 0 ? ['.'] : paths;

  // Classify operands; a missing one is reported now (GNU exits 2, lists rest).
  const fileEntries: Entry[] = [];
  const dirOperands: string[] = [];
  let exit = 0;

  for (const p of operands) {
    let abs: string;
    let stat: FsStat;
    try {
      abs = resolve(ctx.cwd, p);
      // GNU: a command-line link is followed unless -l (a dangling one lists itself);
      // a trailing `/` always follows.
      const own = fs.lstatSync(abs);
      if (p.endsWith('/')) stat = fs.statSync(abs);
      else if (own.isSymbolicLink && !opts.long) stat = fs.statSyncOrNull(abs) ?? own;
      else stat = own;
    } catch (e) {
      if (isWalkErrno(e)) {
        ctx.stderr.write(`ls: cannot access '${p}': ${strerror(e)}\n`);
        exit = 2;
        continue;
      }
      throw e;
    }
    if (stat.isDirectory) {
      dirOperands.push(p);
    } else {
      // A file operand is listed by its given name (no dir read), grouped first.
      fileEntries.push({
        name: p,
        path: abs,
        isDirectory: false,
        isSymbolicLink: stat.isSymbolicLink === true,
        stat,
      });
    }
  }

  // Header per directory only when >1 operand total (GNU rule).
  const showHeaders = operands.length > 1;
  const groups: string[] = [];

  if (fileEntries.length > 0) {
    fileEntries.sort((a, b) =>
      opts.byTime
        ? mtimeOf(b) - mtimeOf(a) || byteCompare(a.name, b.name)
        : byteCompare(a.name, b.name),
    );
    if (opts.reverse) fileEntries.reverse();
    // File group is rendered as its own (header-less) block.
    groups.push(renderDir(fileEntries, opts, ctx));
  }

  for (const p of dirOperands) {
    const abs = resolve(ctx.cwd, p);
    const entries = collect(fs, abs, opts, colorEnabled(opts.color, ctx.isTTY ?? false));
    const body = renderDir(entries, opts, ctx);
    groups.push(showHeaders ? `${p}:\n${body}` : body);
  }

  // Blank line between groups (GNU emits one separator, not a trailing one).
  ctx.stdout.write(groups.join('\n'));
  return exit;
};
