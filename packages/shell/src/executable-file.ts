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
  splitEnvArguments,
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
function envForm(argument: string | null, line: string): ExecutableKind {
  // `#!/usr/bin/env` alone, or an `=` (GNU env: an assignment): env runs the file itself again, without end.
  if (argument === null || (!argument.startsWith('-') && argument.includes('='))) {
    throw envRefusal(line, 'makes env run the file itself again');
  }
  if (!argument.startsWith('-')) return { kind: 'env', program: argument, words: [] };
  const words = argument.startsWith('-S') ? splitEnvArguments(argument.slice(2)) : [];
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
  const line = argument === null ? interpreter : `${interpreter} ${argument}`;
  if (ENV.has(interpreter)) return envForm(argument, line);
  if (SH.has(interpreter) || isNodeInterpreter(parsed)) {
    if (argument !== null) {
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
const PROGRAM_DIRS = new Set(['/bin', '/usr/bin']);

/** Whether `dir` holds program `name`: `node` also in its install dir `/usr/local/bin`, alone there. */
export function isProgramDir(dir: string, name: string): boolean {
  return PROGRAM_DIRS.has(dir) || (dir === '/usr/local/bin' && name === 'node');
}

/** `/usr/bin/cat` → `cat`: the program name an absolute path in a program dir names. */
export function programDirName(path: string): string | undefined {
  const slash = path.lastIndexOf('/');
  const name = path.slice(slash + 1);
  return isProgramDir(path.slice(0, slash) || '/', name) ? name : undefined;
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
  /** env ran; its `execvp` found no `program` (127), or only a non-file (`denied`: EACCES, 126). */
  | { readonly kind: 'env-miss'; readonly program: string; readonly denied: boolean }
  /** env's `program` is a command of rifty's sh (`cat`, `ls` …), not a program file. */
  | { readonly kind: 'shell-command'; readonly program: string };

export function isRegularFile(fs: FsSync, path: string): boolean {
  return pathKind(fs, path) === 'file';
}

/**
 * What `execve` meets at `path`: a file, something else (a directory: EACCES, which
 * shadows a program dir's program of that name), or nothing.
 */
export function pathKind(fs: FsSync, path: string): 'file' | 'other' | 'absent' {
  try {
    return fs.statSync(path).isFile ? 'file' : 'other';
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'absent';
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
      const { program, words } = kind;
      const argv = [...words, path, ...args];
      // This machine's program of that name (no file there).
      const machine = (name: string): FileStart | null => {
        if (name === 'node') return { kind: 'node', options: words, argv: [path, ...args] };
        if (name === 'sh') throw shellScriptFileRefusal(path);
        if (SHELL_RUN_PROGRAM_NAMES.has(name)) return { kind: 'shell-command', program: name };
        return null;
      };
      // execvp: an empty name is ENOENT; a name with `/` is run as is (from the cwd), never searched.
      if (program === '') return { kind: 'env-miss', program, denied: false };
      if (program.includes('/')) {
        const candidate = normalizePath(isAbsolute(program) ? program : joinPath(at.cwd, program));
        const found = pathKind(fs, candidate);
        if (found === 'file') {
          const started = startFile(fs, candidate, argv, at, depth + 1);
          return started.kind === 'no-interpreter'
            ? { kind: 'env-miss', program, denied: false }
            : started;
        }
        if (found === 'other') return { kind: 'env-miss', program, denied: true };
        const name = programDirName(candidate);
        return (
          (name === undefined ? null : machine(name)) ?? {
            kind: 'env-miss',
            program,
            denied: false,
          }
        );
      }
      // In PATH order: a file, or this machine's program in a program dir; a
      // non-file is EACCES, remembered while the search goes on.
      let denied = false;
      for (const dir of pathDirectories(at.env.PATH ?? DEFAULT_PATH, at.cwd)) {
        const candidate = joinPath(dir, program);
        const found = pathKind(fs, candidate);
        if (found === 'file') {
          const started = startFile(fs, candidate, argv, at, depth + 1);
          if (started.kind !== 'no-interpreter') return started;
          continue;
        }
        if (found === 'other') {
          denied = true;
          continue;
        }
        if (!isProgramDir(dir, program)) continue;
        const own = machine(program);
        if (own !== null) return own;
      }
      return { kind: 'env-miss', program, denied };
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

/** GNU env's report of a program it cannot run (a name with whitespace gets a hint). */
export function envMissMessage(program: string, denied = false, env = '/usr/bin/env'): string {
  const hint = /[ \t\n\v\f\r]/u.test(program)
    ? `${env}: use -[v]S to pass options in shebang lines\n`
    : '';
  const reason = denied ? 'Permission denied' : 'No such file or directory';
  return `${env}: ${quoteName(program)}: ${reason}\n${hint}`;
}

const C_ESCAPES: Readonly<Record<string, string>> = {
  '\x07': '\\a',
  '\b': '\\b',
  '\f': '\\f',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\v': '\\v',
  '\\': '\\\\',
  "'": "\\'",
};

/**
 * coreutils `quote()` in the C locale: `'name'`, a control or non-ASCII byte as a C escape
 * (`\r`) or octal (`\303`). This machine's environment sets no locale.
 */
function quoteName(name: string): string {
  let out = '';
  for (const byte of new TextEncoder().encode(name)) {
    const char = String.fromCharCode(byte);
    const named = C_ESCAPES[char];
    if (named !== undefined) out += named;
    else if (byte < 0x20 || byte >= 0x7f) out += `\\${byte.toString(8).padStart(3, '0')}`;
    else out += char;
  }
  return `'${out}'`;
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
      ctx.stderr.write(envMissMessage(started.program, started.denied));
      return started.denied ? 126 : 127;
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
