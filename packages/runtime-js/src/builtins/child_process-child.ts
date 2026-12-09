/** The `ChildProcess` object `spawn` returns, and the one for a spawn that never ran. */

import {
  EventEmitter,
  NotImplementedError,
  Readable,
  Writable,
  deferTask,
  deferTick,
  retireEventEmitterListeners,
} from '@riftydev/io';
import type { ProcessHandle } from '@riftydev/kernel';
import { referenceChildPipe } from '../internal/child-pipe-reference.ts';
import { nodeIpcChannel } from '../internal/node-ipc-channel.ts';
import {
  type NodeIpcSerialization,
  decodeNodeIpcMessage,
  encodeNodeIpcMessage,
} from '../internal/node-ipc-serialization.ts';
import { WorkerReference } from '../internal/worker-reference.ts';
import type { resolveWorkerStdio } from './child_process-worker.ts';
import {
  readActiveNodeProcessBootstrap,
  setActiveNodeProcessBootstrap,
} from './process-bootstrap-identity.ts';
import { readNodeProcessTerminal } from './process-lifecycle-events.ts';

/**
 * A process a host program started (`sh -c` running `node`) is that program's
 * child, not the caller's: only the program's own ChildProcess holds the
 * caller's loop, so its `unref()` lets the caller end (Node's sh child).
 */
export let releaseOwnerLoop: (child: ChildProcess) => void;

export class ChildProcess extends EventEmitter {
  /** Allocated by `ProcessManager` — PID space is unified across the runtime. */
  readonly pid: number;
  readonly stdout: Readable;
  readonly stderr: Readable;
  readonly stdin: Writable;
  readonly stdio: readonly (Readable | Writable | null)[];
  killed = false;
  connected = false;
  declare channel?: ReturnType<typeof nodeIpcChannel> | null;
  declare send?: (message: unknown, ...unsupported: unknown[]) => boolean;
  declare disconnect?: () => void;
  private readonly handle: ProcessHandle;
  private readonly ownerProcess: unknown;
  private readonly ownerBootstrap: ReturnType<typeof readActiveNodeProcessBootstrap>;
  readonly #reference = new WorkerReference();
  readonly #pipeReferences: WorkerReference[] = [];
  #ipcClosedByParent = false;
  #spawned = false;
  #killing = false;
  /** Node's `exitCode`/`signalCode`: set as 'exit' is reported, not when the handle dies. */
  #status: { readonly code: number | null; readonly signal: string | null } | null = null;
  /** Bus the child's script subscribes to for parent-sent `'childMessage'`
   * events. Exposed to the spawner via `internalIpc()`. */
  readonly inboundIpc: EventEmitter = new EventEmitter();

  constructor(
    handle: ProcessHandle,
    /** The fork's IPC `serialization`; `null` without an IPC channel. */
    ipc: NodeIpcSerialization | null,
    streams: {
      readonly stdout: Readable;
      readonly stderr: Readable;
      readonly stdin: Writable;
      readonly expose: readonly [boolean, boolean, boolean];
      readonly slots: number;
    },
  ) {
    super();
    this.handle = handle;
    this.ownerProcess = (globalThis as { process?: unknown }).process;
    this.ownerBootstrap = readActiveNodeProcessBootstrap();
    this.pid = handle.pid;
    this.stdin = (streams.expose[0] ? streams.stdin : null) as unknown as Writable;
    this.stdout = (streams.expose[1] ? streams.stdout : null) as unknown as Readable;
    this.stderr = (streams.expose[2] ? streams.stderr : null) as unknown as Readable;
    const stdio: (Readable | Writable | null)[] = [this.stdin, this.stdout, this.stderr];
    while (stdio.length < streams.slots) stdio.push(null);
    this.stdio = stdio;
    this.#reference.ref();
    for (const stream of this.stdio) {
      if (stream === null) continue;
      this.#pipeReferences.push(referenceChildPipe(stream, stream === this.stdin));
    }
    // Node: `process.nextTick(onSpawnNT)` once the process exists, ahead of its exit.
    deferTick(() => this.#announceSpawn());
    // Node's end: at exit stdin is destroyed; each readable pipe flows to 'end' (flushStdio,
    // read or not) and closes; 'close' follows the exit and the last pipe's close, ahead
    // of the caller's own listener on that pipe (registered here, first).
    const pipes = [streams.stdout, streams.stderr];
    let pending = pipes.length + 1;
    let closed: { code: unknown; signal: unknown; silent: boolean } | null = null;
    const maybeClose = (): void => {
      if (pending !== 0 || closed === null || closed.silent) return;
      const { code, signal } = closed;
      closed = { code, signal, silent: true };
      if (handle.kind === 'same-realm') {
        deferTask(() => this.emitToOwner('close', code, signal), this.ownerProcess);
      } else {
        this.emitToOwner('close', code, signal);
      }
    };
    const settle = (): void => {
      pending--;
      maybeClose();
    };
    for (const pipe of pipes) {
      pipe.once('end', () => pipe.destroy());
      pipe.once('close', settle);
    }
    const exit = (code: unknown, signal: unknown): void => {
      this.#announceSpawn();
      this.finishIpc();
      streams.stdin.destroy();
      this.#status = { code: code as number | null, signal: signal as string | null };
      this.emitToOwner('exit', code, signal);
      settle();
    };
    handle.on('exit', (code, signal) => {
      // Node reports a kill's exit from the loop, never inside `kill()`.
      if (this.#killing) deferTask(() => exit(code, signal), this.ownerProcess);
      else exit(code, signal);
    });
    handle.on('close', (code, signal) => {
      this.#releaseKeepalive();
      const parentEnded = readNodeProcessTerminal(this.ownerProcess) !== null;
      if (parentEnded) {
        retireEventEmitterListeners(streams.stdout);
        retireEventEmitterListeners(streams.stderr);
      }
      // Node 24 leaves its IPC close count pending after parent disconnect (parity-pinned).
      closed = { code, signal, silent: parentEnded || this.#ipcClosedByParent };
      for (const pipe of pipes) {
        if (!pipe._readableState.ended) pipe.push(null);
        if (!parentEnded && pipe.listenerCount('readable') === 0) pipe.resume();
      }
      if (parentEnded) for (const pipe of pipes) pipe.destroy();
      maybeClose();
    });
    handle.on('peererror', (error) => {
      this.emitToOwner('error', error instanceof Error ? error : new Error(String(error)));
    });
    if (ipc !== null) {
      this.connected = true;
      this.channel = nodeIpcChannel('child_process');
      this.send = (message: unknown, ...unsupported: unknown[]): boolean => {
        if (unsupported.length > 0) {
          throw new NotImplementedError('child_process.send.arguments');
        }
        if (!this.connected) return false;
        const payload = encodeNodeIpcMessage(message, ipc);
        if (handle.kind === 'worker') return handle.send(payload);
        queueMicrotask(() =>
          this.inboundIpc.emit('childMessage', decodeNodeIpcMessage(payload, ipc)),
        );
        return true;
      };
      this.disconnect = (): void => {
        if (!this.connected) return;
        this.#ipcClosedByParent = true;
        if (handle.kind === 'worker') handle.disconnect();
        this.finishIpc();
      };
      handle.on('message', (message) => {
        this.emitToOwner('message', decodeNodeIpcMessage(message, ipc));
      });
      handle.on('disconnect', () => this.finishIpc());
    }
  }

  #announceSpawn(): void {
    if (this.#spawned) return;
    this.#spawned = true;
    this.emitToOwner('spawn');
  }

  private finishIpc(): void {
    if (!this.connected) return;
    this.connected = false;
    this.channel = null;
    this.emitToOwner('disconnect');
  }

  private emitToOwner(event: string, ...args: unknown[]): boolean {
    if (readNodeProcessTerminal(this.ownerProcess) !== null) return false;
    const realm = globalThis as { process?: unknown };
    const previous = realm.process;
    const previousBootstrap = readActiveNodeProcessBootstrap();
    realm.process = this.ownerProcess;
    setActiveNodeProcessBootstrap(
      this.ownerBootstrap?.process ?? null,
      this.ownerBootstrap?.federated ?? false,
    );
    try {
      return super.emit(event, ...args);
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        (error as { code?: unknown }).code === 'RIFTY_PROCESS_EXIT'
      ) {
        return true;
      }
      throw error;
    } finally {
      setActiveNodeProcessBootstrap(
        previousBootstrap?.process ?? null,
        previousBootstrap?.federated ?? false,
      );
      realm.process = previous;
    }
  }

  static {
    // A failed spawn's stand-in holds nothing.
    releaseOwnerLoop = (child) => {
      if (#reference in child) child.#releaseKeepalive();
    };
  }

  #releaseKeepalive(): void {
    WorkerReference.dispose(this.#reference);
    for (const reference of this.#pipeReferences) WorkerReference.dispose(reference);
  }

  ref(): void {
    this.#reference.ref();
  }

  unref(): void {
    this.#reference.unref();
  }

  get exitCode(): number | null {
    return this.#status?.code ?? null;
  }
  get signalCode(): string | null {
    return this.#status?.signal ?? null;
  }
  /** Per-ADR-0019: cwd is owned by the kernel record. */
  get cwd(): string {
    return this.handle.cwd;
  }

  kill(signal = 'SIGTERM'): boolean {
    if (this.#status !== null) return false;
    this.killed = true;
    // Ended but its exit not yet reported: kill(2) on an unreaped process succeeds.
    if (this.handle.exitCode !== null || this.handle.signalCode !== null) return true;
    if (this.handle.kind === 'same-realm') {
      queueMicrotask(() => {
        if (signal === 'SIGUSR2' && this.inboundIpc.emit('signal', signal)) return;
        this.handle.kill(signal);
      });
      return true;
    }
    this.#killing = true;
    try {
      return this.handle.kill(signal);
    } finally {
      this.#killing = false;
    }
  }
}

/**
 * A spawn that never produces a process — a `cwd` it cannot enter, a command
 * the machine lacks — reports it asynchronously on the returned object (no
 * pid, `'error'` then `'close'` with the negative errno), never by throwing
 * and never as a process that ran: tools branch on `error.code`.
 *
 * Node's order (24.16.0, `missing-command-error`): `'error'`; each pipe flows
 * to `'end'` (flushStdio, even unread: execa's get-stream settles on it);
 * stderr closes, then stdout, whose close emits the child's `'close'`; stdin
 * closes last.
 */
export function failedSpawn(
  error: Error,
  errno: number,
  stdio: ReturnType<typeof resolveWorkerStdio> | null = null,
): ChildProcess {
  const expose = stdio?.expose ?? [false, true, true];
  const ended = (): Readable => {
    const stream = new Readable({ read() {} });
    stream.push(null);
    return stream;
  };
  // A pipe no process reads: a write stays pending (`false`) until stdin is destroyed.
  let pendingWrite: ((error: Error) => void) | null = null;
  const stdin = expose[0]
    ? new Writable({
        highWaterMark: 0,
        write: (_chunk, _encoding, callback) => {
          pendingWrite = callback;
        },
      })
    : null;
  const stdout = expose[1] ? ended() : null;
  const stderr = expose[2] ? ended() : null;
  const child = Object.assign(new EventEmitter(), {
    // Node leaves `pid` undefined when the process never existed.
    pid: undefined,
    stdin,
    stdout,
    stderr,
    stdio: [stdin, stdout, stderr],
    exitCode: null as number | null,
    signalCode: null,
    killed: false,
    connected: false,
    kill: () => false,
    // No handle holds the loop: Node's ref/unref of a dead handle do nothing.
    ref: () => {},
    unref: () => {},
  });
  // A `ChildProcess` as Node's (`instanceof`); its own fields shadow the live child's accessors.
  Object.setPrototypeOf(child, ChildProcess.prototype);
  const close = (): void => {
    child.emit('close', errno, null);
    stdin?.destroy();
    // The pending write meets a pipe whose reader never existed: EPIPE, as Node's.
    pendingWrite?.(
      Object.assign(new Error('write EPIPE'), { errno: -32, code: 'EPIPE', syscall: 'write' }),
    );
  };
  // Listeners registered before the caller's: the last pipe's close emits the
  // child's 'close' ahead of the caller's own listener on that pipe, as Node's.
  const pipes = [stderr, stdout].filter((stream) => stream !== null);
  let open = pipes.length;
  let flowing = pipes.length;
  for (const stream of pipes) {
    stream.once('close', () => {
      if (--open === 0) close();
    });
    stream.once('end', () => {
      if (--flowing === 0) for (const pipe of pipes) pipe.destroy();
    });
  }
  deferTick(() => {
    child.exitCode = errno;
    child.emit('error', error);
    if (pipes.length === 0) close();
    else for (const stream of [stdout, stderr]) stream?.resume();
  });
  return child as unknown as ChildProcess;
}
