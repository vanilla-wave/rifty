/**
 * The host's command executor (ADR-0595): what this machine runs for a
 * `child_process` command other than `node`. runtime-js cannot import the
 * shell; a host installs an executor (Workbench: its shell as `/bin/sh`, files
 * by their `#!` line). With none installed the machine has no such programs:
 * every non-`node` command is Node's ENOENT. A found command runs as a kernel
 * process in this realm whose own children (`node`, this runtime's programs)
 * are started by `spawn` under its pid, so killing it ends its tree.
 */

import { Readable, Writable } from '@riftydev/io';
import { type ProcessHandle, globalProcessManager } from '@riftydev/kernel';
import { syncMirror } from './fs-sync-mirror.ts';
import { nodeChildSpawnOptions } from './node-entry-runtime-config.ts';

export interface ChildCommandOutput {
  write(chunk: Uint8Array | string): void;
}

export interface ChildCommandStdinReader {
  read(): Promise<Uint8Array | null>;
}

/** One process's stdio, cwd, env and kill signal. */
export interface ChildCommandStdio {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly stdin?: ChildCommandStdinReader;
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
  /** One of `at.programs` (runtime-js's own), found in a program dir: runtime-js runs it. */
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

/** Programs this machine has whatever the host installs: they read the kernel's process table. */
export const MACHINE_PROGRAMS = ['ps', 'kill'] as const;
/** The programs runtime-js itself runs, found by name as the executor finds files. */
const RUNTIME_PROGRAMS: readonly string[] = ['node', ...MACHINE_PROGRAMS];

// One slot per realm: every bundle copy of runtime-js in it reads the same executor.
const EXECUTOR = Symbol.for('rifty.runtime-js.child-command-executor.v1');

/** Install (or with `null` remove) this realm's command executor. */
export function installChildCommandExecutor(executor: ChildCommandExecutor | null): void {
  Object.defineProperty(globalThis, EXECUTOR, {
    value: executor,
    configurable: true,
    writable: true,
  });
}

export function childCommandExecutor(): ChildCommandExecutor | null {
  return (globalThis as { [EXECUTOR]?: ChildCommandExecutor | null })[EXECUTOR] ?? null;
}

const ERRNO = { ENOENT: -2, ENOTDIR: -20, EACCES: -13 } as const;

/**
 * Whether a child can start in `cwd` (libuv's `chdir`): `null` when it can, `'ENOENT'`
 * when the path is absent, `'ENOTDIR'` when it, or a directory on the way, is not one.
 */
export function cwdStartFailure(cwd: string): 'ENOENT' | 'ENOTDIR' | null {
  try {
    return syncMirror().statSync(cwd).isDirectory ? null : 'ENOTDIR';
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return code;
    throw error;
  }
}

/** Node's error for a command that never became a process (`spawn` / `spawnSync`). */
export function commandStartError(
  syscall: 'spawn' | 'spawnSync',
  file: string,
  args: readonly string[],
  code: keyof typeof ERRNO,
): Error & { readonly errno: number; readonly code: string } {
  return Object.assign(new Error(`${syscall} ${file} ${code}`), {
    errno: ERRNO[code],
    code,
    syscall: `${syscall} ${file}`,
    path: file,
    spawnargs: [...args],
  });
}

export function commandErrno(code: keyof typeof ERRNO): number {
  return ERRNO[code];
}

/**
 * Resolve `file` on this machine; a form the executor cannot run throws its
 * refusal. With no executor only runtime-js's programs exist, by name or in
 * `/bin`, `/usr/bin` (no `PATH` search).
 */
export function lookupChildCommand(
  file: string,
  args: readonly string[],
  at: { readonly cwd: string; readonly env: Readonly<Record<string, string>> },
): Exclude<ChildCommandLookup, { readonly kind: 'refusal' }> {
  const executor = childCommandExecutor();
  if (executor === null) {
    const name = file.replace(/^\/(?:usr\/)?bin\//u, '');
    return RUNTIME_PROGRAMS.includes(name)
      ? { kind: 'machine', name }
      : { kind: 'error', code: 'ENOENT' };
  }
  const found = executor.lookup(file, args, { ...at, programs: RUNTIME_PROGRAMS });
  if (found.kind === 'refusal') throw found.error;
  return found;
}

/** A child's stdin as the program reads it: written chunks in order, `null` at end. */
class StdinQueue implements ChildCommandStdinReader {
  readonly writable: Writable;
  readonly #chunks: Uint8Array[] = [];
  #ended = false;
  #wake: (() => void) | null = null;

  constructor() {
    this.writable = new Writable({
      write: (chunk, _encoding, callback) => {
        this.#chunks.push(
          typeof chunk === 'string'
            ? new TextEncoder().encode(chunk)
            : new Uint8Array(chunk as Uint8Array),
        );
        this.#notify();
        callback();
      },
      final: (callback) => {
        this.end();
        callback();
      },
    });
  }

  end(): void {
    this.#ended = true;
    this.#notify();
  }

  async read(): Promise<Uint8Array | null> {
    for (;;) {
      const chunk = this.#chunks.shift();
      if (chunk !== undefined) return chunk;
      if (this.#ended) return null;
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
  }

  #notify(): void {
    const wake = this.#wake;
    this.#wake = null;
    wake?.();
  }
}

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

export interface HostCommandProcess {
  readonly handle: ProcessHandle;
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
}

/** Run a found program as a kernel process of this realm, child of `ppid`. */
export function startHostCommand(
  file: string,
  run: ChildCommandProgram,
  at: {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly ppid: number;
    readonly federated: boolean;
  },
  spawnChild: (
    ppid: number,
    file: string,
    argv: readonly string[],
    stdio: ChildCommandStdio,
  ) => Promise<ChildCommandExit>,
  programs: readonly string[],
): HostCommandProcess {
  const stdout = new Readable({ read() {} });
  const stderr = new Readable({ read() {} });
  const stdin = new StdinQueue();
  const wiring: { handle?: ProcessHandle } = {};
  const handle = globalProcessManager.spawn(
    file,
    async (io) => {
      const own = wiring.handle;
      if (own === undefined) throw new Error('child_process: command started before wiring');
      io.signal.addEventListener('abort', () => stdin.end(), { once: true });
      const exit = await run({
        cwd: at.cwd,
        env: at.env,
        stdin,
        stdout: { write: (chunk) => io.write('stdout', chunk) },
        stderr: { write: (chunk) => io.write('stderr', chunk) },
        signal: io.signal,
        spawn: (child, argv, stdio) => spawnChild(own.pid, child, argv, stdio),
        programs,
      });
      // A program reports a child's signal as the shell does: 128 + n.
      io.complete(exit.signal === null ? exit.code : 128 + (SIGNAL_NUMBERS[exit.signal] ?? 0));
    },
    at.ppid,
    nodeChildSpawnOptions(at.cwd, at.federated),
  );
  wiring.handle = handle;
  handle.on('stdout', (chunk) => stdout.push(chunk));
  handle.on('stderr', (chunk) => stderr.push(chunk));
  return { handle, stdin: stdin.writable, stdout, stderr };
}
