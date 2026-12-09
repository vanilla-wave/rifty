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
import { type FsSync, isAbsolute, joinPath, normalizePath } from '@riftydev/vfs';
import { SHELL_RUN_PROGRAM_NAMES } from './command-names.ts';
import type { CommandContext, ShellCommandResult } from './types.ts';

export type ExecutableKind =
  | { readonly kind: 'node' }
  /** `#!/bin/sh`, `#!/usr/bin/env sh`, or no `#!` (ENOEXEC → `sh file`). */
  | { readonly kind: 'sh-script' }
  /** `#!/usr/bin/env <program>`: env finds `program` on `PATH` (startFile). */
  | { readonly kind: 'env'; readonly program: string }
  /** An absolute interpreter this machine lacks: `execve` fails with ENOENT. */
  | { readonly kind: 'bad-interpreter'; readonly interpreter: string };

const SH = new Set(['/bin/sh', '/usr/bin/sh']);
const ENV = new Set(['/usr/bin/env', '/bin/env']);
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

function isNode(interpreter: string): boolean {
  return interpreter.startsWith('/') && interpreter.endsWith('/node');
}

/** Classify a file's bytes; an interpreter form rifty cannot run is a named refusal. */
export function classifyExecutable(bytes: Uint8Array): ExecutableKind {
  if (bytes[0] !== 0x23 || bytes[1] !== 0x21) return { kind: 'sh-script' };
  let end = bytes.indexOf(0x0a);
  if (end === -1) end = bytes.length;
  const line = decoder.decode(bytes.subarray(2, end)).replace(/\r$/u, '').trim();
  const space = line.search(/[ \t]/u);
  const interpreter = space === -1 ? line : line.slice(0, space);
  // Linux passes the rest of the line as ONE optional argument.
  const argument = space === -1 ? '' : line.slice(space).trim();
  if (ENV.has(interpreter)) {
    if (argument === '' || argument.startsWith('-') || /[ \t]/u.test(argument)) {
      throw new NotImplementedError(
        'shell.exec.env-interpreter',
        `interpreter line '#!${line}' passes options to env; rifty runs '#!/usr/bin/env <program>' only`,
      );
    }
    if (argument === 'node') return { kind: 'node' };
    if (argument === 'sh') return { kind: 'sh-script' };
    return { kind: 'env', program: argument };
  }
  if (SH.has(interpreter) || isNode(interpreter)) {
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
/** `execvp`'s search path when the environment has no `PATH` (glibc `_CS_PATH`). */
export const DEFAULT_PATH = '/bin:/usr/bin';
/** Interpreter files one start may pass through (an `env` loop would never end). */
const MAX_INTERPRETERS = 8;

/** What `execve(path, [path, ...args])` starts on this machine. */
export type FileStart =
  /** `node <argv>`: one process, as Node's `execve` of a `#!…node` file. */
  | { readonly kind: 'node'; readonly argv: readonly string[] }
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
      return { kind: 'node', argv: [path, ...args] };
    case 'sh-script':
      throw shellScriptFileRefusal(path);
    case 'bad-interpreter':
      return { kind: 'no-interpreter', interpreter: kind.interpreter };
    case 'env': {
      const dirs = pathDirectories(at.env.PATH ?? DEFAULT_PATH, at.cwd);
      for (const dir of dirs) {
        const candidate = joinPath(dir, kind.program);
        if (!isRegularFile(fs, candidate)) continue;
        const started = startFile(fs, candidate, [path, ...args], at, depth + 1);
        if (started.kind !== 'no-interpreter') return started;
      }
      return SHELL_RUN_PROGRAM_NAMES.has(kind.program) && dirs.some((dir) => PROGRAM_DIRS.has(dir))
        ? { kind: 'shell-command', program: kind.program }
        : { kind: 'env-miss', program: kind.program };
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

/** Run a resolved file as the kernel would: by its `#!` line; node via `execBin`. */
export async function runFile(
  fs: FsSync,
  execBin: (path: string, args: string[], ctx: CommandContext) => Promise<ShellCommandResult>,
  cmd: string,
  path: string,
  args: string[],
  ctx: CommandContext,
): Promise<ShellCommandResult> {
  const started = startFile(fs, path, args, ctx);
  switch (started.kind) {
    case 'node':
      return execBin(started.argv[0]!, started.argv.slice(1), ctx);
    case 'env-miss':
      ctx.stderr.write(`/usr/bin/env: '${started.program}': No such file or directory\n`);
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
