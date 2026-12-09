/**
 * What running a file means on this machine, decided by the file as the kernel
 * decides it (`execve` + `execvp`'s ENOEXEC fallback): its `#!` line, or no
 * `#!` at all. One answer for a typed command and a `child_process` spawn.
 *
 * The machine has `node` (any absolute `…/node`; declared), `sh` at `/bin/sh`
 * and `/usr/bin/sh`, `env` at `/usr/bin/env` and `/bin/env`. No executable bit
 * exists in the VFS yet: every regular file counts as executable (declared).
 */

import { NotImplementedError } from '@riftydev/io';
import {
  type FsSync,
  isAbsolute,
  isNodeInterpreter,
  joinPath,
  normalizePath,
  parseInterpreterLine,
} from '@riftydev/vfs';
import { SHELL_RUN_PROGRAM_NAMES } from './command-names.ts';
import type { CommandContext, ShellCommand, ShellCommandResult } from './types.ts';

export type ExecutableKind =
  | { readonly kind: 'node' }
  /** `#!/bin/sh`, no `#!`, or an interpreter the kernel's buffer cuts (ENOEXEC → `sh file`). */
  | { readonly kind: 'sh-script' }
  /**
   * `#!/usr/bin/env <program>`: env finds `program` on `PATH` (startFile);
   * `-S` splits the line, its further words go before the file.
   */
  | { readonly kind: 'env'; readonly program: string; readonly words: readonly string[] }
  /** An absolute interpreter this machine lacks: `execve` fails with ENOENT. */
  | { readonly kind: 'bad-interpreter'; readonly interpreter: string };

const SH = new Set(['/bin/sh', '/usr/bin/sh']);
const ENV = new Set(['/usr/bin/env', '/bin/env']);

function envRefusal(line: string, why: string): NotImplementedError {
  return new NotImplementedError(
    'shell.exec.env-interpreter',
    `interpreter line '#!${line}' ${why}`,
  );
}

/** env's argument on a `#!` line: a program name (spaces and all), or `-S` words. */
function envForm(argument: string, line: string): ExecutableKind {
  // `#!/usr/bin/env` alone, or an `=` (GNU env: an assignment): env runs the file itself again, without end.
  if (argument === '' || (!argument.startsWith('-') && argument.includes('='))) {
    throw envRefusal(line, 'makes env run the file itself again');
  }
  if (!argument.startsWith('-')) return { kind: 'env', program: argument, words: [] };
  const words = argument.startsWith('-S')
    ? argument
        .slice(2)
        .split(/[ \t]+/u)
        .filter(Boolean)
    : [];
  const [program, ...rest] = words;
  if (
    program === undefined ||
    program.startsWith('-') ||
    program.includes('=') ||
    words.some((word) => /["'\\$]/u.test(word))
  ) {
    throw envRefusal(
      line,
      "passes env options rifty's env lacks; it runs '-S <program> <words>' only",
    );
  }
  return { kind: 'env', program, words: rest };
}

/** Classify a file's bytes; an interpreter form rifty cannot run is a named refusal. */
export function classifyExecutable(bytes: Uint8Array): ExecutableKind {
  const parsed = parseInterpreterLine(bytes);
  if (parsed === null) return { kind: 'sh-script' };
  const { interpreter, argument } = parsed;
  const line = argument === '' ? interpreter : `${interpreter} ${argument}`;
  if (ENV.has(interpreter)) return envForm(argument, line);
  if (SH.has(interpreter) || isNodeInterpreter(parsed)) {
    if (argument !== '') {
      throw new NotImplementedError(
        'shell.exec.interpreter-argument',
        `interpreter line '#!${line}' carries an argument rifty does not pass to its interpreter`,
      );
    }
    return SH.has(interpreter) ? { kind: 'sh-script' } : { kind: 'node' };
  }
  return { kind: 'bad-interpreter', interpreter };
}

/** The refusal for a shell script file: the rifty shell runs lines, not script files. */
export function shellScriptFileRefusal(path: string): NotImplementedError {
  return new NotImplementedError(
    'shell.script-file',
    `${path} is a shell script; rifty's sh runs typed lines and 'sh -c', not script files (no positional parameters)`,
  );
}

/** `PATH` entries as absolute directories; an empty entry is the cwd (POSIX). */
export function pathDirectories(path: string, cwd: string): readonly string[] {
  return path
    .split(':')
    .map((entry) =>
      normalizePath(entry === '' ? cwd : isAbsolute(entry) ? entry : joinPath(cwd, entry)),
    );
}

/** Where a POSIX machine keeps the programs this shell runs as its own commands. */
export const PROGRAM_DIRS = new Set(['/bin', '/usr/bin', '/usr/local/bin']);

/** `/usr/bin/cat` → `cat`: the program name an absolute path in a program dir names. */
export function programDirName(path: string): string | undefined {
  const slash = path.lastIndexOf('/');
  return PROGRAM_DIRS.has(path.slice(0, slash) || '/') ? path.slice(slash + 1) : undefined;
}
/** `execvp`'s search path when the environment has no `PATH` (glibc `_CS_PATH`). */
export const DEFAULT_PATH = '/bin:/usr/bin';
/** Interpreter files one start may pass through (an `env` loop would never end). */
const MAX_INTERPRETERS = 8;

/** What `execve(path, [path, ...args])` starts on this machine. */
export type FileStart =
  /** `node <options> <argv>`: one process, as Node's `execve` of a `#!…node` file. */
  | {
      readonly kind: 'node';
      readonly options: readonly string[];
      readonly argv: readonly string[];
    }
  /** `execve` fails with ENOENT: the `#!` interpreter is absent. */
  | { readonly kind: 'no-interpreter'; readonly interpreter: string }
  /** env ran; its `execvp` found no `program`: it exits 127. */
  | { readonly kind: 'env-miss'; readonly program: string }
  /** env's `program` is a command of rifty's sh (`cat`, `ls` …), not a program file. */
  | { readonly kind: 'shell-command'; readonly program: string };

export function isRegularFile(fs: FsSync, path: string): boolean {
  try {
    return fs.statSync(path).isFile;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

/**
 * Start a file as `execve` does; `#!/usr/bin/env <program>` searches the
 * environment's `PATH` as env's `execvp` does (past a file whose interpreter
 * is absent). A form rifty cannot run throws its named refusal.
 */
export function startFile(
  fs: FsSync,
  path: string,
  args: readonly string[],
  at: { readonly cwd: string; readonly env: Readonly<Record<string, string>> },
  depth = 0,
): FileStart {
  if (depth === MAX_INTERPRETERS) {
    throw new NotImplementedError(
      'shell.exec.interpreter-chain',
      `${path}: more than ${MAX_INTERPRETERS} '#!/usr/bin/env' interpreters in one start`,
    );
  }
  const kind = classifyExecutable(fs.readFileBytesSync(path));
  switch (kind.kind) {
    case 'node':
      return { kind: 'node', options: [], argv: [path, ...args] };
    case 'sh-script':
      throw shellScriptFileRefusal(path);
    case 'bad-interpreter':
      return { kind: 'no-interpreter', interpreter: kind.interpreter };
    case 'env': {
      // env's execvp, in PATH order: a file, or this machine's program in a program dir.
      for (const dir of pathDirectories(at.env.PATH ?? DEFAULT_PATH, at.cwd)) {
        const candidate = joinPath(dir, kind.program);
        if (isRegularFile(fs, candidate)) {
          const started = startFile(fs, candidate, [...kind.words, path, ...args], at, depth + 1);
          if (started.kind !== 'no-interpreter') return started;
          continue;
        }
        if (!PROGRAM_DIRS.has(dir)) continue;
        if (kind.program === 'node') {
          return { kind: 'node', options: kind.words, argv: [path, ...args] };
        }
        if (kind.program === 'sh') throw shellScriptFileRefusal(path);
        if (SHELL_RUN_PROGRAM_NAMES.has(kind.program)) {
          return { kind: 'shell-command', program: kind.program };
        }
      }
      return { kind: 'env-miss', program: kind.program };
    }
  }
}

/** A file `execve` cannot start (absent interpreter): `execvp` searches on past it. */
export function lacksInterpreter(fs: FsSync, path: string): boolean {
  try {
    return classifyExecutable(fs.readFileBytesSync(path)).kind === 'bad-interpreter';
  } catch (error) {
    // A form rifty refuses still has its interpreter: the search stops there.
    if (error instanceof NotImplementedError) return false;
    throw error;
  }
}

/** GNU env's report of a program it cannot find (a name with whitespace gets a hint). */
export function envMissMessage(program: string): string {
  const hint = /[ \t\n\v\f\r]/u.test(program)
    ? '/usr/bin/env: use -[v]S to pass options in shebang lines\n'
    : '';
  return `/usr/bin/env: '${program}': No such file or directory\n${hint}`;
}

/**
 * Run a resolved file as the kernel would: by its `#!` line; node via
 * `execBin`, or with node options (`env -S node --flag`) via the shell's `node`.
 */
export async function runFile(
  fs: FsSync,
  execBin: (path: string, args: string[], ctx: CommandContext) => Promise<ShellCommandResult>,
  node: ShellCommand | undefined,
  cmd: string,
  path: string,
  args: string[],
  ctx: CommandContext,
): Promise<ShellCommandResult> {
  const started = startFile(fs, path, args, ctx);
  switch (started.kind) {
    case 'node':
      if (started.options.length === 0) {
        return execBin(started.argv[0]!, started.argv.slice(1), ctx);
      }
      if (node === undefined) {
        throw new NotImplementedError(
          'shell.exec.node-option',
          `${path}: node options on its '#!' line need a node command in this shell`,
        );
      }
      return node([...started.options, ...started.argv], ctx);
    case 'env-miss':
      ctx.stderr.write(envMissMessage(started.program));
      return 127;
    case 'no-interpreter':
      // `/bin/sh` (dash) reports the failed execve as a miss: 127.
      ctx.stderr.write(
        `${cmd}: ${started.interpreter}: bad interpreter: No such file or directory\n`,
      );
      return 127;
    case 'shell-command':
      throw new NotImplementedError(
        'shell.exec.env-command',
        `${path}: '#!/usr/bin/env ${started.program}' names a command of rifty's sh, not a program file`,
      );
  }
}
