/**
 * This machine's programs for `child_process` (ADR-0595): `sh` is this shell,
 * every other name is a file found as `execvp` finds it and run by its `#!`
 * line (executable-file.ts). A host installs the result into runtime-js
 * (`installChildCommandExecutor`); the types here match it structurally, so
 * the shell does not import runtime-js. `Shell` itself loads on the first
 * `sh` run: a guest that never starts a shell never loads its commands.
 */

import { NotImplementedError } from '@riftydev/io';
import { type FsStat, type FsSync, joinPath, syncMirror } from '@riftydev/vfs';
import { type LinkResolvingFsSync, askedPath, linkView } from '@riftydev/vfs/internal';
import { SHELL_RUN_PROGRAM_NAMES } from './command-names.ts';
import {
  DEFAULT_PATH,
  envMissMessage,
  isProgramDir,
  pathDirectories,
  programDirName,
  startFile,
} from './executable-file.ts';
import type { CommandContext, ProcessExit, StdinReader } from './types.ts';

export interface ChildCommandOutput {
  write(chunk: Uint8Array | string): void;
}

/** One process's stdio, cwd, env and kill signal. */
export interface ChildCommandStdio {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly stdin?: StdinReader;
  readonly stdout: ChildCommandOutput;
  readonly stderr: ChildCommandOutput;
  readonly signal?: AbortSignal;
}

export type ChildCommandExit =
  | { readonly code: number; readonly signal: null }
  | { readonly code: null; readonly signal: string };

export interface ChildCommandIo extends ChildCommandStdio {
  /** Start `file <argv>` (`node`, or one of `programs`) as a child of this process; resolves its exit. */
  spawn(file: string, argv: readonly string[], stdio: ChildCommandStdio): Promise<ChildCommandExit>;
  /** This machine's programs the runtime itself provides (`ps`, `kill`, node's path): a shell runs them by name. */
  readonly programs: readonly string[];
}

export type ChildCommandProgram = (io: ChildCommandIo) => Promise<ChildCommandExit>;

export type ChildCommandLookup =
  | { readonly kind: 'program'; readonly run: ChildCommandProgram }
  /** A `#!…node` file: `node <argv>` replaces the lookup, one process as Node's `execve`. */
  | { readonly kind: 'node'; readonly argv: readonly string[] }
  /** One of `at.programs` (the runtime's own), found in a program dir: the runtime runs it. */
  | { readonly kind: 'machine'; readonly name: string }
  | { readonly kind: 'error'; readonly code: 'ENOENT' | 'EACCES' }
  | { readonly kind: 'refusal'; readonly error: Error };

export interface ChildCommandExecutor {
  lookup(
    file: string,
    args: readonly string[],
    at: {
      readonly cwd: string;
      readonly env: Readonly<Record<string, string>>;
      readonly programs: readonly string[];
    },
  ): ChildCommandLookup;
}

export interface ShellChildCommandOptions {
  /** The namespace commands run in; the ambient sync mirror when omitted. */
  readonly fileSystem?: () => FsSync;
}

const SH_PATHS = new Set(['/bin/sh', '/usr/bin/sh']);
const SIGNAL_NUMBERS: Readonly<Record<string, number>> = {
  SIGHUP: 1,
  SIGINT: 2,
  SIGQUIT: 3,
  SIGKILL: 9,
  SIGUSR1: 10,
  SIGUSR2: 12,
  SIGPIPE: 13,
  SIGALRM: 14,
  SIGTERM: 15,
};

function errorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : null;
}

/** A child's exit as the shell sees it: signals it cannot carry become `128 + n` (POSIX). */
function shellExit(exit: ChildCommandExit): ProcessExit {
  if (exit.signal === null || exit.signal === 'SIGINT' || exit.signal === 'SIGTERM') {
    return exit as ProcessExit;
  }
  const number = SIGNAL_NUMBERS[exit.signal];
  if (number === undefined) throw new Error(`unknown child signal ${exit.signal}`);
  return { code: 128 + number, signal: null };
}

function stdioOf(ctx: CommandContext): ChildCommandStdio {
  return {
    cwd: ctx.cwd,
    env: ctx.env,
    ...(ctx.stdin === undefined ? {} : { stdin: ctx.stdin }),
    stdout: ctx.stdout,
    stderr: ctx.stderr,
    ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
  };
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** `sh -c <line>`: the line runs in a fresh Shell with this process's cwd, env and stdio. */
function shellProgram(args: readonly string[], fileSystem: ShellChildCommandOptions['fileSystem']) {
  return async (io: ChildCommandIo): Promise<ChildCommandExit> => {
    if (args[1] === undefined) {
      io.stderr.write('sh: 0: -c requires an argument\n');
      return { code: 2, signal: null };
    }
    const { Shell } = await import('./shell.ts');
    const shell = new Shell({
      cwd: io.cwd,
      env: { ...io.env },
      ...(fileSystem === undefined ? {} : { fileSystem: fileSystem() }),
      // A background job would outlive this sh; the kernel ends sh's tree with it.
      allowBackground: false,
      binSh: true,
      execBin: async (path, argv, ctx) =>
        shellExit(await io.spawn('node', [path, ...argv], stdioOf(ctx))),
    });
    // `sh` in the line is this machine's sh again (any form the executor runs or refuses by name).
    for (const name of ['node', 'sh', ...io.programs]) {
      shell.registerCommand(name, async (argv, ctx) =>
        shellExit(await io.spawn(name, argv, stdioOf(ctx))),
      );
    }
    try {
      const result = await shell.run(args[1], {
        ...(io.signal === undefined ? {} : { signal: io.signal }),
        ...(io.stdin === undefined ? {} : { stdin: io.stdin }),
        onOutput: (bytes, stream) => (stream === 'stdout' ? io.stdout : io.stderr).write(bytes),
        awaitAbortSettlement: true,
      });
      return result.exit;
    } catch (error) {
      // As the terminal reports a line it cannot run: loud, status 1.
      io.stderr.write(`sh: ${message(error)}\n`);
      return { code: 1, signal: null };
    } finally {
      await shell.dispose();
    }
  };
}

function shellLookup(
  args: readonly string[],
  fileSystem: ShellChildCommandOptions['fileSystem'],
): ChildCommandLookup {
  if (args[0] !== '-c' || args.length > 2) {
    return {
      kind: 'refusal',
      error: new NotImplementedError(
        'child_process.sh.invocation',
        `sh ${args.join(' ')}: rifty's sh runs 'sh -c <line>' only (no options, script files or positional parameters)`,
      ),
    };
  }
  return { kind: 'program', run: shellProgram(args, fileSystem) };
}

function fileLookup(
  fs: FsSync,
  path: string,
  args: readonly string[],
  at: Parameters<ChildCommandExecutor['lookup']>[2],
): ChildCommandLookup {
  let started: ReturnType<typeof startFile>;
  try {
    started = startFile(fs, path, args, at);
  } catch (error) {
    if (error instanceof NotImplementedError) return { kind: 'refusal', error };
    throw error;
  }
  switch (started.kind) {
    case 'node':
      return { kind: 'node', argv: [...started.options, ...started.argv] };
    case 'env-miss':
      return {
        kind: 'program',
        run: async (io) => {
          io.stderr.write(envMissMessage(started.program, started.denied));
          return { code: started.denied ? 126 : 127, signal: null };
        },
      };
    case 'no-interpreter':
      return { kind: 'error', code: 'ENOENT' };
    case 'shell-command':
      return shellCommandRefusal(started.program);
  }
}

/**
 * `ls`, `git`, `env` … in a program directory: the shell's own commands, not
 * files — ENOENT would tell a tool the machine lacks them, while `sh -c` runs them.
 */
function shellCommandRefusal(name: string): ChildCommandLookup {
  return {
    kind: 'refusal',
    error: new NotImplementedError(
      'child_process.spawn.shell-command',
      `'${name}' is a command of rifty's sh, not a program file; run it through sh -c (exec, shell: true)`,
    ),
  };
}

/** Stat as `execve` sees it: a directory is EACCES, an absent path ENOENT. */
function statLookup(fs: FsSync, path: string): 'file' | 'ENOENT' | 'EACCES' {
  try {
    return fs.statSync(path).isFile ? 'file' : 'EACCES';
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'ENOENT';
    throw error;
  }
}

/**
 * The physical name `entry` lands on, its final name unfollowed and a missing rest kept as written
 * (no file for this machine's programs); `entry` itself when the walk to it fails (the lookup's
 * `stat` meets that failure). One walk: its links count against one budget (`ELOOP` past it).
 */
function landedName(fs: FsSync, entry: string, walk: { hops: number }): string {
  try {
    return linkView(fs).canonical(entry, false, true, walk);
  } catch (error) {
    if (errorCode(error) === 'ELOOP') throw error;
    return entry;
  }
}

/** This machine's program directories and those above them: real directories, no link. */
const MACHINE_DIRS = new Set(['/bin', '/usr', '/usr/bin', '/usr/local', '/usr/local/bin']);

/**
 * `entry` with each leading `..` taken: after a directory the store holds (a link: the directory it
 * lands on) or one of {@link MACHINE_DIRS} it does not (no entry to walk: its programs are this
 * machine's own, its parent is its name's). From the first other `..` on, `entry` is kept as
 * written: the walk takes it.
 */
function machineDotDots(view: LinkResolvingFsSync, entry: string, walk: { hops: number }): string {
  if (!entry.includes('/..')) return entry;
  let kept: string[] = [];
  const parts = entry.split('/');
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] as string;
    if (part === '' || part === '.') continue;
    if (part !== '..') {
      kept.push(part);
      continue;
    }
    if (kept.length === 0) continue;
    const dir = directoryOf(view, `/${kept.join('/')}`, walk);
    if (dir === null) return `/${[...kept, ...parts.slice(i)].join('/')}`;
    kept = dir.split('/').filter((name) => name !== '');
    kept.pop();
  }
  return `/${kept.join('/')}`;
}

/**
 * The directory `path` names, physically, or `null`: none the store holds. Its last name a
 * directory: `path` itself (one `lstat`); a link: where the walk lands.
 */
function directoryOf(
  view: LinkResolvingFsSync,
  path: string,
  walk: { hops: number },
): string | null {
  let own: FsStat;
  try {
    own = view.lstatSync(path);
  } catch {
    return MACHINE_DIRS.has(path) ? path : null;
  }
  if (own.isDirectory) return path;
  if (!own.isSymbolicLink) return null;
  try {
    const landed = view.canonical(path, true, false, walk);
    return view.statSync(landed).isDirectory ? landed : null;
  } catch (error) {
    if (errorCode(error) === 'ELOOP') throw error;
    return null;
  }
}

/**
 * A name found in a program dir (no file there): the runtime's own program,
 * a shell command's refusal, or nothing (`null`: the search goes on).
 */
function programLookup(name: string, programs: readonly string[]): ChildCommandLookup | null {
  if (programs.includes(name)) return { kind: 'machine', name };
  return SHELL_RUN_PROGRAM_NAMES.has(name) ? shellCommandRefusal(name) : null;
}

/** The executor a host installs into runtime-js. */
export function createShellChildCommands(
  options: ShellChildCommandOptions = {},
): ChildCommandExecutor {
  const fileSystem = options.fileSystem;
  return {
    lookup(file, args, at) {
      const fs = fileSystem?.() ?? syncMirror();
      if (file.includes('/')) {
        // execve walks the string as given: a `..` after a link physical, a trailing `/` a directory.
        const asked = askedPath(file, at.cwd);
        const walk = { hops: 0 };
        const walked = machineDotDots(linkView(fs), asked.entry, walk);
        // This machine's own programs have no file: named by where the walk lands, links followed.
        const named = landedName(fs, walked, walk);
        if (SH_PATHS.has(named)) return shellLookup(args, fileSystem);
        let { entry, path } = asked;
        let stat = statLookup(fs, path);
        // A store entry past a program dir the store does not hold: the walk meets that dir first.
        if (stat === 'ENOENT' && walked !== entry) {
          ({ entry, path } = askedPath(asked.slashed ? `${walked}/` : walked, '/'));
          stat = statLookup(fs, path);
        }
        if (stat === 'file') return fileLookup(fs, entry, args, at);
        const program = stat === 'ENOENT' ? programDirName(named) : undefined;
        return (program && programLookup(program, at.programs)) || { kind: 'error', code: stat };
      }
      if (file === '') return { kind: 'error', code: 'ENOENT' };
      let denied = false;
      // execvp, in PATH order: a file, or this machine's program in a program dir.
      for (const dir of pathDirectories(at.env.PATH ?? DEFAULT_PATH, at.cwd)) {
        const path = joinPath(dir, file);
        if (SH_PATHS.has(path)) return shellLookup(args, fileSystem);
        const stat = statLookup(fs, path);
        if (stat === 'file') {
          const found = fileLookup(fs, path, args, at);
          // An `execve` ENOENT (an interpreter this machine lacks) goes on searching.
          if (found.kind !== 'error') return found;
          continue;
        }
        // A non-executable hit is remembered, the search goes on; it shadows the dir's program.
        if (stat === 'EACCES') {
          denied = true;
          continue;
        }
        const program = isProgramDir(dir, file) ? programLookup(file, at.programs) : null;
        if (program !== null) return program;
      }
      return { kind: 'error', code: denied ? 'EACCES' : 'ENOENT' };
    },
  };
}
