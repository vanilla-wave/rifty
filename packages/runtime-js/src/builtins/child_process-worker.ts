/** Validated Worker launch and stdio plan shared by child_process adapters. */

import { NotImplementedError, type Readable } from '@riftydev/io';
import { type ProcessHandle, type SpawnWorkerSpec, globalProcessManager } from '@riftydev/kernel';
import { buildChildExecutionPlan } from '../internal/node-entry-path.ts';
import type { NodeIpcSerialization } from '../internal/node-ipc-serialization.ts';
import { compileNodeStartupOptions } from '../internal/node-startup-options.ts';
import {
  buildConfiguredNodeEntryWorkerEntry,
  nodeChildSpawnOptions,
  readNodeEntryBootstrapIfPresent,
} from './node-entry-runtime-config.ts';
import {
  readActiveNodeProcessBootstrap,
  readNodeProcessBootstrapIdentity,
} from './process-bootstrap-identity.ts';
import { NODE_PROCESS_IDENTITY } from './process-identity.ts';
import { publicNodeProcess } from './process-public.ts';
import { stdinInheritHook } from './process-stdin-inherit.ts';
import { type OutputFdSource, PROCESS_FDS, type ProcessFdSources } from './stdio-fd-source.ts';

type Listener = (...args: unknown[]) => void;

export interface ReadableSource {
  on(event: string | symbol, listener: Listener): unknown;
  off?(event: string | symbol, listener: Listener): unknown;
  removeListener?(event: string | symbol, listener: Listener): unknown;
}

export interface WritableTarget {
  readonly isFile?: boolean;
  write(chunk: unknown): unknown;
  end?(): unknown;
}

export type SpawnStdioEntry = string | number | ReadableSource | WritableTarget | null | undefined;
export type SpawnStdio = string | readonly SpawnStdioEntry[];

export interface ParentStdio {
  readonly stdin?: ReadableSource;
  readonly stdout?: WritableTarget;
  readonly stderr?: WritableTarget;
}

export interface WorkerStdioPlan {
  readonly ipc: boolean;
  readonly expose: readonly [boolean, boolean, boolean];
  readonly slots: number;
  readonly stdin?: ReadableSource;
  readonly stdout?: WritableTarget;
  readonly stderr?: WritableTarget;
}

interface ActiveProcess {
  readonly execArgv?: unknown;
  readonly pid?: unknown;
  readonly argv?: unknown;
  readonly cwd?: unknown;
  readonly env?: unknown;
  readonly stdin?: unknown;
  readonly stdout?: unknown;
  readonly stderr?: unknown;
}

export interface ActiveChildProcessContext {
  readonly pid: number;
  readonly federated: boolean;
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly entryPath?: string;
}

function activeProcess(): ActiveProcess | undefined {
  const active = readActiveNodeProcessBootstrap()?.process;
  if (active !== undefined) return active as ActiveProcess;
  const value = (globalThis as { process?: unknown }).process;
  return typeof value === 'object' && value !== null ? (value as ActiveProcess) : undefined;
}

function readable(value: unknown): ReadableSource | undefined {
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function')
    return undefined;
  return typeof (value as { on?: unknown }).on === 'function'
    ? (value as ReadableSource)
    : undefined;
}

function writable(value: unknown): WritableTarget | undefined {
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function')
    return undefined;
  return typeof (value as { write?: unknown }).write === 'function'
    ? (value as WritableTarget)
    : undefined;
}

function stringEnv(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) return {};
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') result[key] = entry;
  }
  return result;
}

/** A host program's pid while it starts its own `node` child (child_process-commands.ts). */
let spawnParentPid: number | null = null;

/** Run `start` with `pid` as the parent of the children it spawns. */
export function withChildParent<T>(pid: number, start: () => T): T {
  const previous = spawnParentPid;
  spawnParentPid = pid;
  try {
    return start();
  } finally {
    spawnParentPid = previous;
  }
}

/**
 * The cwd the guest sees. A host that keeps its own `globalThis.process` (the parity
 * harness) holds the guest's cwd in the runtime's process, not in that one.
 */
export function activeGuestCwd(): string {
  const owner = (readActiveNodeProcessBootstrap()?.process ?? publicNodeProcess()) as ActiveProcess;
  const cwd = typeof owner.cwd === 'function' ? owner.cwd.call(owner) : undefined;
  return typeof cwd === 'string' ? cwd : '/workspace';
}

export function activeChildProcessContext(): ActiveChildProcessContext {
  const process = activeProcess();
  const active = readActiveNodeProcessBootstrap();
  const identity =
    active?.identity ?? (process === undefined ? null : readNodeProcessBootstrapIdentity(process));
  const cwd = typeof process?.cwd === 'function' ? process.cwd.call(process) : '/workspace';
  return {
    pid: spawnParentPid ?? identity?.pid ?? (typeof process?.pid === 'number' ? process.pid : 1),
    federated: active?.federated ?? false,
    cwd: typeof cwd === 'string' ? cwd : '/workspace',
    env: stringEnv(process?.env),
    ...(Array.isArray(process?.argv) && typeof process.argv[1] === 'string'
      ? { entryPath: process.argv[1] }
      : {}),
  };
}

/**
 * Node's env pairs, taken once per spawn before guest code runs again: `options.env ||
 * process.env`, each value as `${value}`, an `undefined` one left out.
 */
export function snapshotChildEnvironment(
  supplied: Readonly<Record<string, unknown>> | null | undefined,
  inherited: Record<string, string>,
): Record<string, string> {
  const pairs: [string, string][] = [];
  const env: Readonly<Record<string, unknown>> = supplied || inherited;
  // `for…in`: an inherited enumerable key is an entry too (Node's own loop).
  for (const key in env) {
    const value = env[key];
    if (value !== undefined) pairs.push([key, `${value as string}`]);
  }
  // Own data properties: a `__proto__` key is an entry, never the prototype setter.
  return Object.fromEntries(pairs);
}

export function activeProcessStdio(): ParentStdio {
  const process = activeProcess();
  const sources = (process as { [PROCESS_FDS]?: ProcessFdSources } | undefined)?.[PROCESS_FDS];
  const rawOutput = (source: OutputFdSource): WritableTarget => ({
    isFile: source.isFile,
    write(chunk) {
      if (typeof chunk !== 'string' && !(chunk instanceof Uint8Array))
        throw new TypeError('stdio chunk must be bytes or string');
      source.write(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
    },
  });
  return {
    get stdin() {
      return readable(process?.stdin);
    },
    get stdout() {
      return sources?.stdout ? rawOutput(sources.stdout) : writable(process?.stdout);
    },
    get stderr() {
      return sources?.stderr ? rawOutput(sources.stderr) : writable(process?.stderr);
    },
  };
}

function invalidStdio(value: unknown, detail = ''): never {
  const error = new TypeError(
    `The argument 'stdio' is invalid${detail === '' ? '' : ` (${detail})`}. Received ${String(value)}`,
  );
  throw Object.assign(error, { code: 'ERR_INVALID_ARG_VALUE' });
}

function unsupportedStdio(value: unknown, fd?: number): never {
  throw new NotImplementedError(
    'child_process.spawn.stdio',
    `stdio mode ${String(value)}${fd === undefined ? '' : ` at fd ${fd}`} is valid in Node but is not wired`,
  );
}

function inheritedReadable(value: ReadableSource | undefined, fd: number): ReadableSource {
  if (value) return value;
  throw new NotImplementedError(
    'child_process.spawn.stdio.inherit',
    `cannot inherit fd ${fd}: current process has no readable stdin`,
  );
}

function inheritedWritable(value: WritableTarget | undefined, fd: number): WritableTarget {
  if (value) return value;
  throw new NotImplementedError(
    'child_process.spawn.stdio.inherit',
    `cannot inherit fd ${fd}: current process has no writable stream`,
  );
}

function input(
  entry: SpawnStdioEntry,
  inherited: ParentStdio,
): { expose: boolean; source?: ReadableSource } {
  if (entry == null || entry === 'pipe') return { expose: true };
  if (entry === 'inherit') return { expose: false, source: inheritedReadable(inherited.stdin, 0) };
  if (entry === 'ignore') return { expose: false };
  if (entry === 'ipc' || entry === 'overlapped' || typeof entry === 'number') {
    return unsupportedStdio(entry, 0);
  }
  if (typeof entry === 'string') return invalidStdio(entry, 'fd 0');
  const source = readable(entry);
  if (!source) return invalidStdio(entry, 'fd 0 requires a readable stream');
  return { expose: false, source };
}

function output(
  entry: SpawnStdioEntry,
  inherited: WritableTarget | undefined,
  fd: 1 | 2,
): { expose: boolean; target?: WritableTarget } {
  if (entry == null || entry === 'pipe') return { expose: true };
  if (entry === 'inherit') return { expose: false, target: inheritedWritable(inherited, fd) };
  if (entry === 'ignore') return { expose: false };
  if (entry === 'ipc' || entry === 'overlapped' || typeof entry === 'number') {
    return unsupportedStdio(entry, fd);
  }
  if (typeof entry === 'string') return invalidStdio(entry, `fd ${fd}`);
  const target = writable(entry);
  if (!target) return invalidStdio(entry, `fd ${fd} requires a writable stream`);
  return { expose: false, target };
}

function missingForkIpc(): never {
  const error = new TypeError(
    "Forked processes must have an IPC channel, missing value 'ipc' in options.stdio",
  );
  throw Object.assign(error, { code: 'ERR_CHILD_PROCESS_IPC_REQUIRED' });
}

/** Validate the complete stdio/IPC request before PID allocation. */
export function resolveWorkerStdio(
  stdio: SpawnStdio | undefined,
  inherited: ParentStdio,
  forkMode: boolean,
  silent: boolean,
): WorkerStdioPlan {
  if (stdio === undefined) {
    if (forkMode && !silent) {
      return {
        ipc: true,
        expose: [false, false, false],
        slots: 4,
        stdin: inheritedReadable(inherited.stdin, 0),
        stdout: inheritedWritable(inherited.stdout, 1),
        stderr: inheritedWritable(inherited.stderr, 2),
      };
    }
    return { ipc: forkMode, expose: [true, true, true], slots: forkMode ? 4 : 3 };
  }
  if (stdio === 'pipe') {
    return { ipc: forkMode, expose: [true, true, true], slots: forkMode ? 4 : 3 };
  }
  if (stdio === 'inherit') {
    return {
      ipc: forkMode,
      expose: [false, false, false],
      slots: forkMode ? 4 : 3,
      stdin: inheritedReadable(inherited.stdin, 0),
      stdout: inheritedWritable(inherited.stdout, 1),
      stderr: inheritedWritable(inherited.stderr, 2),
    };
  }
  if (stdio === 'ignore') {
    return {
      ipc: forkMode,
      expose: [false, false, false],
      slots: forkMode ? 4 : 3,
    };
  }
  if (!Array.isArray(stdio)) return unsupportedStdio(stdio);

  const inPlan = input(stdio[0], inherited);
  const outPlan = output(stdio[1], inherited.stdout, 1);
  const errPlan = output(stdio[2], inherited.stderr, 2);
  let ipc = false;
  for (let fd = 3; fd < stdio.length; fd += 1) {
    const entry = stdio[fd];
    if (entry == null) continue;
    if (entry === 'ipc') {
      if (!forkMode) unsupportedStdio(entry, fd);
      if (ipc) invalidStdio(entry, 'only one IPC pipe is allowed');
      ipc = true;
      continue;
    }
    if (
      typeof entry === 'string' ||
      typeof entry === 'number' ||
      readable(entry) ||
      writable(entry)
    ) {
      unsupportedStdio(entry, fd);
    }
    invalidStdio(entry, `fd ${fd}`);
  }
  if (forkMode && !ipc) missingForkIpc();
  return {
    ipc,
    expose: [inPlan.expose, outPlan.expose, errPlan.expose],
    slots: Math.max(3, stdio.length),
    ...(inPlan.source === undefined ? {} : { stdin: inPlan.source }),
    ...(outPlan.target === undefined ? {} : { stdout: outPlan.target }),
    ...(errPlan.target === undefined ? {} : { stderr: errPlan.target }),
  };
}

function detach(source: ReadableSource, event: string, listener: Listener): void {
  if (source.removeListener) source.removeListener(event, listener);
  else source.off?.(event, listener);
}

interface StdioHandle {
  stdout(): Readable;
  stderr(): Readable;
  stdin(): WritableTarget;
  once(event: string | symbol, listener: Listener): unknown;
}

function forward(
  source: ReadableSource,
  target: WritableTarget,
  handle: Pick<StdioHandle, 'once'>,
  endTarget: boolean,
): void {
  const onData: Listener = (chunk) => {
    target.write(chunk);
  };
  const onEnd: Listener = () => {
    if (endTarget) target.end?.();
  };
  const cleanup = (): void => {
    detach(source, 'data', onData);
    detach(source, 'end', onEnd);
  };
  source.on('data', onData);
  source.on('end', onEnd);
  handle.once('close', cleanup);
}

/** Node's inherited fd: the child reads the parent's stdin, which stays unread and unheld. */
function forwardStdin(source: ReadableSource, target: WritableTarget, handle: StdioHandle): void {
  const inherit = stdinInheritHook(source);
  if (inherit === undefined) {
    forward(source, target, handle, true);
    return;
  }
  const detach = inherit({
    data: (chunk) => {
      target.write(chunk);
    },
    end: () => {
      target.end?.();
    },
  });
  handle.once('close', detach);
}

export function forwardWorkerStdio(handle: StdioHandle, plan: WorkerStdioPlan): void {
  if (plan.stdin) forwardStdin(plan.stdin, handle.stdin(), handle);
  else if (!plan.expose[0]) handle.stdin().end?.(); // 'ignore': Node's /dev/null, EOF at once
  if (plan.stdout) forward(handle.stdout(), plan.stdout, handle, false);
  if (plan.stderr) forward(handle.stderr(), plan.stderr, handle, false);
}

/**
 * fork's startup tokens (ADR-0449 §3): Node's `options.execArgv || process.execArgv`;
 * when that is the public array itself, the launch's eval pair is removed from a copy.
 */
export function forkExecArgv(value: unknown): readonly string[] {
  const publicArgv = (publicNodeProcess() as ActiveProcess).execArgv;
  let tokens = value || publicArgv || [];
  const launch = readNodeEntryBootstrapIfPresent()?.launch;
  if (tokens === publicArgv && Array.isArray(tokens) && launch?.kind === 'eval') {
    const index = tokens.lastIndexOf(launch.source);
    if (index > 0) tokens = [...tokens.slice(0, index - 1), ...tokens.slice(index + 1)];
  }
  // Node spreads execArgv before spawn validates it; preserve its iterable TypeError.
  const execArgv = tokens as Iterable<unknown>;
  // String startup tokens remain the existing named ceiling.
  return compileNodeStartupOptions(
    typeof tokens === 'string' ? tokens : [...execArgv],
    'child_process.fork',
  ).execArgv;
}

export interface SpawnWorkerChildOptions {
  readonly stdoutIsFile?: boolean;
  readonly cwd?: string;
  readonly env?: Record<string, string>;
  /** The fork's public IPC lane (`serialization`); `none` for a plain spawn. */
  readonly ipc: 'none' | NodeIpcSerialization;
  /** A fork's exact startup tokens (ADR-0449). */
  readonly execArgv?: readonly string[];
  /** `node -e/-p`: an eval launch; `args` are then the script arguments. */
  readonly eval?: {
    readonly source: string;
    readonly print: boolean;
    readonly execArgv: readonly string[];
  };
}

const FILE_STDOUT_TERMINAL = {
  stdinIsTTY: false,
  stdoutIsTTY: false,
  stdoutIsFile: true,
  stderrIsTTY: false,
  cols: 80,
  rows: 24,
} as const;

/** Translate a validated `node <script>` / `node -e` launch to one real remote-FS Worker. */
export function spawnWorkerChild(
  command: string,
  args: readonly string[],
  options: SpawnWorkerChildOptions,
): ProcessHandle {
  const parent = activeChildProcessContext();
  if (options.eval !== undefined) {
    const cwd = buildChildExecutionPlan(parent.cwd, options.cwd).cwd;
    const entry = buildConfiguredNodeEntryWorkerEntry({
      kind: 'eval',
      ...options.eval,
      remoteFs: true,
      ...(options.stdoutIsFile ? { terminal: FILE_STDOUT_TERMINAL } : {}),
    });
    return globalProcessManager.spawnWorker(
      command,
      {
        stdinMode: 'pull',
        entry,
        argv: [NODE_PROCESS_IDENTITY.execPath, ...args],
        env: snapshotChildEnvironment(options.env, parent.env),
        cwd,
        serve: true,
      },
      parent.pid,
      nodeChildSpawnOptions(cwd, parent.federated),
    );
  }
  const plan = buildChildExecutionPlan(parent.cwd, options.cwd, args[0]);
  if (plan.entryPath === undefined) throw new Error('child_process.spawn: missing Node entry path');
  const entryPath = plan.entryPath;
  const entry = buildConfiguredNodeEntryWorkerEntry({
    kind: 'program',
    bin: false,
    remoteFs: true,
    ipc: options.ipc,
    nodeServe: true,
    ...(options.stdoutIsFile ? { terminal: FILE_STDOUT_TERMINAL } : {}),
    ...(options.execArgv === undefined || options.execArgv.length === 0
      ? {}
      : { execArgv: options.execArgv }),
  });
  const spec: SpawnWorkerSpec = {
    stdinMode: 'pull',
    entry,
    argv: ['rifty', entryPath, ...args.slice(1)],
    env: snapshotChildEnvironment(options.env, parent.env),
    cwd: plan.cwd,
    serve: true,
  };
  return globalProcessManager.spawnWorker(
    command,
    spec,
    parent.pid,
    nodeChildSpawnOptions(plan.cwd, parent.federated),
  );
}
