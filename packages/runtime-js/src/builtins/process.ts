/**
 * Node-compatible `process` global — the ONE `NodeProcess` class (ADR-0157).
 *
 * Kernel pre-entry constructs one spec-seeded NodeProcess (argv/env/stdio/IPC);
 * the REPL uses `riftyProcess`. No later global process swap.
 *
 * `nextTick` is queued via `queueMicrotask`. To match Node's ordering (nextTick
 * always wins over `Promise.then`), `patchPromiseForNextTick` patches
 * `Promise.prototype.then` in the realm so every then-callback drains pending
 * nextTicks before firing — gated to Node workers at the pre-entry seam (WASI
 * realms leave `then` native).
 * Limitation: code that captured the original `.then` before our patch (via
 * `bind`/closure on boot) bypasses the drain. Acceptable for M3; revisit if a
 * real package breaks.
 */
import {
  type IpcFrame,
  type KernelProcessSpec,
  decodeIpcFrame,
  globalProcessManager,
  hasSpawnedWorker,
  markRealmExiting,
} from '@riftydev/kernel';
import { NotImplementedError, isAbsolute, joinPath, normalizePath } from '@riftydev/vfs';
import {
  beginNodeEvalExplicitExit,
  ref as refEventLoop,
  unref as unrefEventLoop,
} from '../internal/event-loop-keepalive.ts';
import { nodeIpcChannel } from '../internal/node-ipc-channel.ts';
import {
  type NodeIpcSerialization,
  decodeNodeIpcMessage,
  encodeNodeIpcMessage,
} from '../internal/node-ipc-serialization.ts';
import { invalidCallback } from '../internal/node-received.ts';
import { installGlobalAlias } from '../ipc/worker-realm-compat.ts';
import { getegid, geteuid, getgid, getgroups, getuid } from './account.ts';
import { EventEmitter } from './events.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { memoryUsage } from './loud-members.ts';
import {
  type NodeEntryLaunch,
  type NodeEntryTerminalBootstrap,
  readNodeEntryBootstrapIfPresent,
  snapshotNodeEntryTerminalBootstrap,
} from './node-entry-runtime-config.ts';
import {
  attachNodeProcessBootstrapIdentity,
  readActiveNodeProcessBootstrap,
  readNodeProcessBootstrapIdentity,
  setActiveNodeProcessBootstrap,
} from './process-bootstrap-identity.ts';
import { coerceExitCode } from './process-exit-code.ts';
import { installLazyFileStdout } from './process-file-stdout.ts';
import { NODE_PROCESS_IDENTITY, type NodeProcessRelease } from './process-identity.ts';
import {
  NodeProcessExit,
  attachNodeProcessExit,
  dispatchUncaughtException,
  isActiveProcessNodeExiting,
  isRiftyProcessExit,
  rethrowUndispatched,
} from './process-lifecycle-events.ts';
import { defineNodeProcessBrand, defineNodeProcessRelease } from './process-own-identity.ts';
import { defineReallyExit } from './process-really-exit.ts';
import { type NodeStdin, makeStdinReader } from './process-stdin-reader.ts';
import {
  type NodeStdioWriter,
  applyTtyShape,
  makeDefaultStdioWriter,
  makeStdioWriter,
} from './process-stdio-writer.ts';
import { wrappedUmask } from './process-umask.ts';
import { type EmitWarning, installProcessWarnings } from './process-warnings.ts';
import { captureProcessStdio } from './stdio-fd-source.ts';
import { serializeWorkerFatal } from './worker-error-serdes.ts';

const NODE_PROCESS_TERMINAL_BOOTSTRAP = Symbol.for(
  'rifty.runtime-js.process-terminal-bootstrap.v1',
);
const NODE_PROCESS_LISTENING_CONTROL = Symbol.for('rifty.runtime-js.process-listening-control.v1');
const NODE_PROCESS_WORKER_IPC = Symbol.for('rifty.runtime-js.process-worker-ipc.v1');
const NODE_PROCESS_DESCENDANT_AUTHORITY = Symbol.for(
  'rifty.runtime-js.process-descendant-authority.v1',
);
const NODE_PROCESS_BOOTSTRAP_IDENTITY = Symbol.for(
  'rifty.runtime-js.process-bootstrap-identity.v1',
);
let processExitErrorTrapInstalled = false;
const nextTickQueue: Array<{ fn: (...args: unknown[]) => void; args: unknown[] }> = [];
// Head cursor instead of shift()-per-item: O(n) drain, not O(n^2) (#27, perf-audit
// 2026-06-05). Reset to 0 only after a full drain (see drainNextTicks).
let drainHead = 0;
let promisePatched = false;

/**
 * Per-Worker cwd cell (ADR-0019), a snapshot of the active `ProcessRecord.cwd`.
 * Realm-local module state: one process realm per Worker, so the cell is the
 * single source of truth read by `cwd()`/`getProcessCwd()` and written by
 * `chdir`/`setProcessCwd` AND seeded from `spec.cwd` at construction.
 * Default `/workspace` matches the runtime VFS bootstrap convention.
 */
let currentCwd = '/workspace';

export interface NodeProcessDescendantAuthority {
  kill(pid: number, signal: string, realmEnding: boolean): boolean;
  snapshot(): readonly { readonly pid: number }[];
}

function installProcessExitErrorTrap(): void {
  if (processExitErrorTrapInstalled) return;
  const target = globalThis as unknown as {
    addEventListener?: (type: string, listener: (event: unknown) => void) => void;
  };
  if (typeof target.addEventListener !== 'function') return;
  processExitErrorTrapInstalled = true;
  target.addEventListener('error', (event) => {
    if (typeof event !== 'object' || event === null) return;
    // Never a throw of its own: a guest value's traps (a revoked Proxy) would report a second error.
    if (isRiftyProcessExit((event as { error?: unknown }).error)) {
      (event as { preventDefault?: () => void }).preventDefault?.();
    }
  });
}

const reflectApply = Reflect.apply;

function drainNextTicks(): void {
  // Re-read `.length` each iteration so items enqueued mid-drain (nextTick from
  // inside nextTick) are processed — same as the old shift()-until-empty loop.
  // Do NOT snapshot the array.
  while (drainHead < nextTickQueue.length) {
    const item = nextTickQueue[drainHead++];
    if (!item) continue;
    try {
      // Node calls a tick callback plainly: its frame has no receiver name.
      reflectApply(item.fn, undefined, item.args);
    } catch (err) {
      // Surface on the ACTIVE realm process (the one user code attached handlers
      // to): the seeded NodeProcess in a kernel child, else the REPL singleton.
      const active = (globalThis as { process?: unknown }).process;
      const target = active instanceof NodeProcess ? active : riftyProcess;
      const outcome = dispatchUncaughtException(err, 'uncaughtException', target);
      if (outcome.kind === 'handled') continue;
      // ADR-0445: the process is terminating — later ticks never run. An exit()
      // already sent its request; a fatal error goes to the realm terminal path
      // without a second dispatch.
      nextTickQueue.length = 0;
      drainHead = 0;
      if (outcome.kind !== 'exited') rethrowUndispatched(err);
      return;
    }
  }
  // Fully drained: clear the array + cursor so the next nextTick sees length
  // 0->1 and re-arms ensureDrainScheduled. Reached exactly once per drain.
  nextTickQueue.length = 0;
  drainHead = 0;
}

function ensureDrainScheduled(): void {
  if (nextTickQueue.length === 1) {
    queueMicrotask(drainNextTicks);
  }
}

function nextTick(fn: (...args: unknown[]) => void, ...args: unknown[]): void {
  if (typeof fn !== 'function') throw invalidCallback(fn);
  // Node `task_queues.js`: nothing is queued once the process is exiting (`_exiting`).
  if (isActiveProcessNodeExiting()) return;
  nextTickQueue.push({ fn, args });
  ensureDrainScheduled();
}

// `this`-free Node-own members: own fields of every NodeProcess (like nextTick),
// so `import { cwd } from 'node:process'` links and works unbound (Node shape).
function cwd(): string {
  return currentCwd;
}

function chdir(dir: string): void {
  if (typeof dir !== 'string') {
    throw Object.assign(new TypeError('chdir: path must be a string'), {
      code: 'ERR_INVALID_ARG_TYPE',
    });
  }
  const target = normalizePath(isAbsolute(dir) ? dir : joinPath(currentCwd, dir));
  let stat: { isDirectory: boolean };
  try {
    stat = syncMirror().statSync(target);
  } catch (err) {
    throw Object.assign(new Error(`ENOENT: no such file or directory, chdir '${dir}'`), {
      code: 'ENOENT',
      syscall: 'chdir',
      path: target,
      cause: err,
    });
  }
  if (!stat.isDirectory) {
    throw Object.assign(new Error(`ENOTDIR: not a directory, chdir '${dir}'`), {
      code: 'ENOTDIR',
      syscall: 'chdir',
      path: target,
    });
  }
  currentCwd = target;
}

const monotonicNow = performance.now.bind(performance);

function hrtime(time?: [number, number]): [number, number] {
  const ms = monotonicNow();
  const secs = Math.floor(ms / 1000);
  const ns = Math.floor((ms - secs * 1000) * 1e6);
  if (!time) return [secs, ns];
  const [s0, n0] = time;
  return [secs - s0, ns - n0];
}
hrtime.bigint = (): bigint => BigInt(Math.floor(monotonicNow() * 1e6));

function uptime(): number {
  return monotonicNow() / 1000;
}

/** Patch `Promise.prototype.then` so nextTick beats `.then` (Node ordering). */
export function patchPromiseForNextTick(): void {
  if (promisePatched) return;
  promisePatched = true;
  const origThen = Promise.prototype.then;
  Promise.prototype.then = function (this: Promise<unknown>, onF, onR) {
    const wrapF =
      typeof onF === 'function'
        ? (value: unknown) => {
            drainNextTicks();
            return (onF as (v: unknown) => unknown)(value);
          }
        : onF;
    const wrapR =
      typeof onR === 'function'
        ? (reason: unknown) => {
            drainNextTicks();
            return (onR as (r: unknown) => unknown)(reason);
          }
        : onR;
    return origThen.call(this, wrapF as never, wrapR as never);
  } as typeof Promise.prototype.then;
}

export type { NodeStdin } from './process-stdin-reader.ts';

interface ProcessTerminalBootstrap {
  readonly stdoutIsFile?: boolean;
  readonly stdinIsTTY: boolean;
  readonly stdoutIsTTY: boolean;
  readonly stderrIsTTY: boolean;
  readonly cols: number;
  readonly rows: number;
}

function processTerminalBootstrap(launch: NodeEntryLaunch | undefined): ProcessTerminalBootstrap {
  if (launch !== undefined) {
    const terminal = launch.kind === 'worker-thread' ? undefined : launch.terminal;
    return (
      terminal ?? {
        stdinIsTTY: false,
        stdoutIsTTY: false,
        stderrIsTTY: false,
        cols: 80,
        rows: 24,
      }
    );
  }
  return {
    stdinIsTTY: false,
    stdoutIsTTY: false,
    stderrIsTTY: false,
    cols: 80,
    rows: 24,
  };
}

export { coerceExitCode, toUint8ExitCode } from './process-exit-code.ts';
export { resetNodeProcessExit } from './process-lifecycle-events.ts';

/**
 * The unified Node `process`. `instanceof EventEmitter` holds so user code doing
 * `process instanceof require('events')` keeps working.
 */
export class NodeProcess extends EventEmitter {
  declare emitWarning: EmitWarning;
  pid: number;
  ppid: number;
  argv: string[];
  execArgv: string[] = [];
  readonly argv0 = NODE_PROCESS_IDENTITY.argv0;
  readonly execPath = NODE_PROCESS_IDENTITY.execPath;
  readonly platform = NODE_PROCESS_IDENTITY.platform;
  readonly arch = NODE_PROCESS_IDENTITY.arch;
  readonly version = NODE_PROCESS_IDENTITY.version;
  // Each process owns mutable version fields (ADR-0150).
  readonly versions: Record<string, string> = { ...NODE_PROCESS_IDENTITY.versions };
  // Node's accessor (`--[no-]require-module`; rifty has only Node 24's default).
  readonly features = {
    get require_module(): boolean {
      return true;
    },
  };
  declare readonly release: NodeProcessRelease;
  readonly title = NODE_PROCESS_IDENTITY.title;
  env: Record<string, string | undefined>;
  // Node-faithful: assigning an invalid exit code throws at the SETTER (loud),
  // a numeric string coerces; reads return the validated integer, `undefined`
  // until assigned or after `null`/`undefined` (ADR-0445). Own accessor
  // (enumerable, non-configurable, as Node's) defined in the constructor.
  #exitCode: number | undefined;
  declare exitCode: number | undefined;
  readonly #exit = new NodeProcessExit({
    process: this,
    readExitCode: () => this.#exitCode,
    writeExitCode: (v) => {
      this.#exitCode = v === undefined || v === null ? undefined : coerceExitCode(v);
    },
    writeStderr: (text) => {
      this.stderr.write(text);
    },
    requestExit: (signal, explicit) => {
      // A realm that ever created a Worker unwinds instead: blocking it could drop that Worker's
      // termination notice and keep its thread (ADR-0548). Queued work then runs (compat ⚠️).
      const park = explicit && !hasSpawnedWorker() ? this.#awaitTermination : null;
      const request = (): void => {
        this.#requestSelfExit(signal.exitCode);
        // Node's `exit()` ends the output with it: what an unwinding realm still runs prints nothing.
        if (explicit) this.#sealOutput?.();
      };
      const evalLifecycleOwned = beginNodeEvalExplicitExit(
        signal,
        () => {
          request();
          return signal;
        },
        park !== null,
      );
      if (!evalLifecycleOwned && this.#ipcPort !== null) request();
      // Node's `exit()` never returns: the kernel ends this Worker on the frame, nothing queued runs.
      if (this.#selfExitRequested && park !== null) park();
    },
    hasExitControl: () => this.#ipcPort !== null,
    // A Worker its parent ends after this exit: Workers ended meanwhile go with it (ADR-0548).
    exitingChanged: (exiting) => {
      if (this.#awaitTermination !== null) markRealmExiting(exiting);
    },
    fatalToParent: () =>
      this.#workerThread && !this.#controlClosed && this.#ipcPort !== null
        ? (error) =>
            this.#ipcPort?.postMessage({
              kind: 'ipc:error',
              payload: serializeWorkerFatal(error),
            } satisfies IpcFrame)
        : null,
  });
  #stdoutIsFile = false;
  stdout: NodeStdioWriter;
  stderr: NodeStdioWriter;
  stdin: NodeStdin;
  nextTick = nextTick;
  cwd = cwd;
  chdir = chdir;
  hrtime = hrtime;
  uptime = uptime;
  umask = wrappedUmask;
  // Named-loud (ADR-0443): vitest pool workers bind it at load; every call throws.
  memoryUsage = memoryUsage;
  // The account os.userInfo() reports (account.ts).
  getuid = getuid;
  geteuid = geteuid;
  getgid = getgid;
  getegid = getegid;
  getgroups = getgroups;

  /** Fork-IPC (ADR-0045) — present only when seeded with a spec ipc port. */
  send?: (message: unknown, ...unsupported: unknown[]) => boolean;
  disconnect?: () => void;
  connected?: boolean;
  channel?: ReturnType<typeof nodeIpcChannel> | null;

  readonly #stdinPush: (data: string | Uint8Array) => void;
  #ipcPort: MessagePort | null = null;
  #ipcDisconnected = false;
  #controlClosed = false;
  #selfExitRequested = false;
  #awaitTermination: (() => never) | null = null;
  #sealOutput: (() => void) | null = null;
  #publicIpc = false;
  /** A fork program's `serialization`; `null` for a launch-less URL Worker's raw port. */
  #ipcSerialization: NodeIpcSerialization | null = null;
  #ipcKeepaliveHeld = false;
  // Node's `control.refCounted()`: +1 per `'message'` newListener, -1 per removeListener.
  #ipcMessageRefs = 0;
  readonly #ipcReleaseHook = (event: unknown): void => {
    if (event === 'message') this.#syncIpcKeepalive(this.#ipcMessageRefs - 1);
  };
  readonly #workerMessageListeners = new Set<(message: unknown) => void>();
  readonly #workerIpcBacklog: unknown[] = [];
  #workerThread = false;
  #latestTtyControlSize: { readonly cols: number; readonly rows: number } | null = null;
  #descendantAuthority: NodeProcessDescendantAuthority | null = null;
  // Frames received before any `'message'` listener attaches (ADR-0045) — flushed
  // in order on the first listener; mirrors makeStdinReader's pending buffer.
  readonly #ipcBacklog: unknown[] = [];

  constructor(spec?: KernelProcessSpec) {
    super();
    Object.defineProperty(this, 'exitCode', {
      get: (): number | undefined => this.#exitCode,
      set: (v: unknown): void => {
        this.#exitCode = v === undefined || v === null ? undefined : coerceExitCode(v);
      },
      enumerable: true,
      configurable: false,
    });
    attachNodeProcessExit(this, this.#exit);
    defineReallyExit(this, (status) => this.#exit.reallyExit(status));
    defineNodeProcessRelease(this);
    defineNodeProcessBrand(this);
    Object.defineProperty(this, NODE_PROCESS_TERMINAL_BOOTSTRAP, {
      value: (terminal: unknown): void => this.#applyTerminalBootstrap(terminal),
      enumerable: false,
      configurable: false,
      writable: false,
    });
    Object.defineProperty(this, NODE_PROCESS_LISTENING_CONTROL, {
      value: (ports: unknown, previewScope: unknown): void =>
        this.#postListeningControl(ports, previewScope),
      enumerable: false,
      configurable: false,
      writable: false,
    });
    Object.defineProperty(this, NODE_PROCESS_WORKER_IPC, {
      value: (): NodeProcessWorkerIpc => ({
        send: (message, transfer) => this.#sendWorkerMessage(message, transfer),
        onMessage: (listener) => {
          this.#workerMessageListeners.add(listener);
          if (this.#workerIpcBacklog.length > 0) {
            setTimeout(() => {
              for (const message of this.#workerIpcBacklog.splice(0)) {
                for (const current of [...this.#workerMessageListeners]) current(message);
              }
            }, 0);
          }
          return () => this.#workerMessageListeners.delete(listener);
        },
      }),
      enumerable: false,
      configurable: false,
      writable: false,
    });
    Object.defineProperty(this, NODE_PROCESS_DESCENDANT_AUTHORITY, {
      value: (authority: unknown): void => this.#bindDescendantAuthority(authority),
      enumerable: false,
      configurable: false,
      writable: false,
    });
    Object.defineProperty(this, NODE_PROCESS_BOOTSTRAP_IDENTITY, {
      value: (): { readonly pid: number; readonly ppid: number } | null =>
        readNodeProcessBootstrapIdentity(this),
      enumerable: false,
      configurable: false,
      writable: false,
    });
    if (spec) {
      attachNodeProcessBootstrapIdentity(this, spec);
      installProcessExitErrorTrap();
      this.pid = spec.pid;
      this.ppid = spec.ppid;
      this.argv = [...spec.argv];
      const launch = readNodeEntryBootstrapIfPresent()?.launch;
      this.execArgv = [...(launch?.execArgv ?? [])];
      // Copy so per-process env mutation does not leak into the published
      // Readonly spec (the kernel threads spec.env by reference).
      this.env = { ...spec.env };
      currentCwd = spec.cwd;
      this.#awaitTermination = spec.awaitTermination ?? null;
      this.#sealOutput = spec.sealOutput ?? null;
      const terminal = processTerminalBootstrap(launch);
      this.#stdoutIsFile = terminal.stdoutIsFile === true;
      const size = { cols: terminal.cols, rows: terminal.rows };
      this.stdout = makeStdioWriter(spec.stdio.stdout, 1, terminal.stdoutIsTTY, size, nextTick);
      this.stderr = makeStdioWriter(spec.stdio.stderr, 2, terminal.stderrIsTTY, size, nextTick);
      const reader = makeStdinReader(spec.stdio.stdin, terminal.stdinIsTTY, spec.stdio.input);
      this.stdin = reader.stdin;
      this.#stdinPush = reader.push;
      if (
        launch?.kind === 'eval' ||
        (launch?.kind === 'program' && (launch.ipc ?? 'none') === 'none')
      ) {
        this.#wireControl(spec.stdio.ipc);
      } else if (launch?.kind === 'worker-thread') {
        this.#wireWorkerIpc(spec.stdio.ipc);
      } else {
        this.#publicIpc = true;
        const ipc = launch?.kind === 'program' ? launch.ipc : undefined;
        this.#ipcSerialization = ipc === 'json' || ipc === 'advanced' ? ipc : null;
        this.connected = true;
        this.channel = nodeIpcChannel('process');
        this.#wireIpc(spec.stdio.ipc);
        // Node's setupChannel: the hold follows meta-listeners, so every add path counts.
        this.on('newListener', (event: unknown) => {
          if (event === 'message') this.#syncIpcKeepalive(this.#ipcMessageRefs + 1);
        });
        this.on('removeListener', this.#ipcReleaseHook);
      }
    } else {
      this.pid = 1;
      this.ppid = 0;
      this.argv = ['rifty', 'repl'];
      this.env = Object.create(null);
      this.stdout = makeDefaultStdioWriter(1, nextTick);
      this.stderr = makeDefaultStdioWriter(2, nextTick);
      const reader = makeStdinReader();
      this.stdin = reader.stdin;
      this.#stdinPush = reader.push;
    }
    captureProcessStdio(this);
    if (this.#stdoutIsFile) installLazyFileStdout(this);
    installProcessWarnings(this);
  }

  // Own instance-bound fields, not prototype methods: Node's detached
  // `const { exit } = process; exit(3)` / `import { kill }` still hit this process.
  // Node `exit()` (ADR-0445): an argument assigns `exitCode`, `'exit'` fires once,
  // the uint8 status is read after the listeners; throws the exit signal.
  exit: (code?: unknown) => never = (...args: unknown[]): never =>
    this.#exit.exit(args.length !== 0, args[0]) as never;

  kill = (pid: number, signal = 'SIGTERM'): boolean => {
    if (pid !== this.pid || signal !== 'SIGUSR2') {
      throw new NotImplementedError(
        'process.kill',
        'only process.kill(process.pid, "SIGUSR2") is implemented',
      );
    }
    return this.#requestSelfSignal(signal);
  };

  /** Host bridge: deliver terminal/process stdin into this realm's process. */
  pushStdin(data: string | Uint8Array): void {
    this.#stdinPush(data);
  }

  #wireIpc(port: MessagePort): void {
    this.#ipcPort = port;
    // Browsers auto-start a port only with `addEventListener('message')`; using
    // `onmessage = …` requires an explicit `start()` (called below).
    port.onmessage = (ev: MessageEvent): void => {
      const frame = this.#receiveControlFrame(ev.data);
      if (frame === null) return;
      if (frame.kind === 'ipc:message') {
        if (this.#ipcDisconnected) return;
        const serialization = this.#ipcSerialization;
        const payload =
          serialization === null
            ? frame.payload
            : decodeNodeIpcMessage(frame.payload, serialization);
        if (this.listenerCount('message') === 0) {
          this.#ipcBacklog.push(payload);
        } else {
          this.emit('message', payload);
        }
      } else if (frame.kind === 'ipc:tty-resize') {
        this.#resizeTty(frame.cols, frame.rows);
      } else if (frame.kind === 'ipc:disconnect') {
        this.#disconnectIpc();
      } else if (frame.kind === 'control:signal') {
        this.#receiveSignal(frame.signal);
      } else if (frame.kind === 'control:kill-tree') {
        this.#killDescendant(frame.pid, frame.signal, frame.cascade);
      } else {
        this.#rejectControlFrame();
      }
    };
    port.start();

    // Flush frames buffered before the first listener. `newListener` fires BEFORE
    // the listener is added; defer to a MACROTASK (not a microtask) so the flush
    // lands AFTER the entry module finishes evaluating — Node delivers IPC on the
    // event loop, never mid-eval. A microtask delivered the buffered
    // `{__emnapi__:load}` frame in the gap between Rolldown's `wasi-worker.mjs`
    // attaching `parentPort.on('message')` (top) and setting `globalThis.onmessage`
    // (last line), crashing with "globalThis.onmessage is not a function".
    // TODO(backlog: runtime-js/ipc-backlog-flush-entry-resolution): setTimeout(0)
    // is robust only while the entry body fits one macrotask; the Node-correct
    // release is a kernel post-entry hook firing after the entry module resolves.
    this.on('newListener', (event) => {
      if (event !== 'message' || this.#ipcBacklog.length === 0) return;
      setTimeout(() => {
        for (const payload of this.#ipcBacklog.splice(0)) this.emit('message', payload);
      }, 0);
    });

    this.send = (message: unknown, ...unsupported: unknown[]): boolean => {
      if (unsupported.length > 0) throw new NotImplementedError('process.send.arguments');
      if (this.#ipcDisconnected) return false;
      const serialization = this.#ipcSerialization;
      const payload =
        serialization === null ? message : encodeNodeIpcMessage(message, serialization);
      // HTML: postMessage throws only while cloning (a refused value, a guest getter, depth) and
      // a closed port drops the message — so the throw is the guest's, as Node's, port open.
      port.postMessage({ kind: 'ipc:message', payload } satisfies IpcFrame);
      return true;
    };

    this.disconnect = (): void => {
      if (this.#ipcDisconnected) return;
      try {
        port.postMessage({ kind: 'ipc:disconnect' } satisfies IpcFrame);
      } catch {
        /* peer may have closed already */
      }
      this.#disconnectIpc();
    };
  }

  /** Control-only lane for a plain spawn: no public process.send/disconnect. */
  #wireControl(port: MessagePort): void {
    this.#ipcPort = port;
    port.onmessage = (event: MessageEvent): void => {
      const frame = this.#receiveControlFrame(event.data);
      if (frame === null) return;
      if (frame.kind === 'ipc:tty-resize') {
        this.#resizeTty(frame.cols, frame.rows);
      } else if (frame.kind === 'control:signal') {
        this.#receiveSignal(frame.signal);
      } else if (frame.kind === 'control:kill-tree') {
        this.#killDescendant(frame.pid, frame.signal, frame.cascade);
      } else {
        this.#rejectControlFrame();
      }
    };
    port.start();
  }

  /** Structured-clone worker_threads lane with no public process IPC surface. */
  #wireWorkerIpc(port: MessagePort): void {
    this.#ipcPort = port;
    this.#workerThread = true;
    port.onmessage = (event: MessageEvent): void => {
      const frame = this.#receiveControlFrame(event.data);
      if (frame === null) return;
      if (frame.kind === 'ipc:message') {
        if (this.#workerMessageListeners.size === 0) this.#workerIpcBacklog.push(frame.payload);
        else {
          for (const listener of [...this.#workerMessageListeners]) listener(frame.payload);
        }
      } else if (frame.kind === 'ipc:tty-resize') {
        this.#resizeTty(frame.cols, frame.rows);
      } else if (frame.kind === 'control:signal') {
        this.#receiveSignal(frame.signal);
      } else if (frame.kind === 'control:kill-tree') {
        this.#killDescendant(frame.pid, frame.signal, frame.cascade);
      } else {
        this.#rejectControlFrame();
      }
    };
    port.start();
  }

  #sendWorkerMessage(message: unknown, transfer: readonly Transferable[] = []): boolean {
    if (this.#controlClosed || this.#ipcPort === null) return false;
    // A throw is the clone's (DataCloneError, a guest getter, depth), as Node's; the port stays open.
    const frame = { kind: 'ipc:message', payload: message } satisfies IpcFrame;
    this.#ipcPort.postMessage(frame, [...transfer]);
    return true;
  }

  #receiveSignal(signal: string): void {
    if (signal !== 'SIGUSR2') {
      throw new NotImplementedError('process.signal', `signal ${signal} is not implemented`);
    }
    if (this.listenerCount(signal) === 0) {
      this.#requestSelfSignal(signal);
      return;
    }
    this.emit(signal);
  }

  #requestSelfSignal(signal: string): boolean {
    if (this.#controlClosed || this.#ipcPort === null) return false;
    try {
      this.#ipcPort.postMessage({ kind: 'control:self-signal', signal } satisfies IpcFrame);
      return true;
    } catch {
      this.#closeControl();
      return false;
    }
  }

  #requestSelfExit(code: number): void {
    if (this.#controlClosed || this.#ipcPort === null) {
      throw new Error('process exit requires an active control port');
    }
    // ADR-0445: the first delivered request is the status; a later exit() adds none.
    if (this.#selfExitRequested) return;
    try {
      this.#ipcPort.postMessage({ kind: 'control:self-exit', code } satisfies IpcFrame);
      this.#selfExitRequested = true;
    } catch (error) {
      this.#closeControl();
      throw error;
    }
  }

  #receiveControlFrame(value: unknown): IpcFrame | null {
    try {
      return decodeIpcFrame(value);
    } catch {
      this.#rejectControlFrame();
      return null;
    }
  }

  #rejectControlFrame(): void {
    this.#requestSelfExit(1);
  }

  #killDescendant(pid: number, signal: string, realmEnding: boolean): void {
    const authority = this.#descendantAuthority ?? globalProcessManager;
    const killed = authority.kill(pid, signal, realmEnding);
    // Absence proves a federated descendant is already physically retired.
    if (!killed && authority.snapshot().some((row) => row.pid === pid)) {
      throw new Error(`process control could not kill descendant PID ${pid}`);
    }
  }

  #bindDescendantAuthority(authority: unknown): void {
    if (this.#descendantAuthority !== null) {
      throw new Error('process descendant process authority is already bound');
    }
    if (typeof authority !== 'object' || authority === null) {
      throw new TypeError('process descendant authority must be an object');
    }
    const kill = Reflect.get(authority, 'kill');
    const snapshot = Reflect.get(authority, 'snapshot');
    if (typeof kill !== 'function' || typeof snapshot !== 'function') {
      throw new TypeError('process descendant authority requires kill() and snapshot()');
    }
    this.#descendantAuthority = Object.freeze({
      kill: (pid: number, signal: string, realmEnding: boolean): boolean =>
        Reflect.apply(kill, authority, [pid, signal, realmEnding]) as boolean,
      snapshot: (): readonly { readonly pid: number }[] =>
        Reflect.apply(snapshot, authority, []) as readonly { readonly pid: number }[],
    });
  }

  #resizeTty(cols: number, rows: number): void {
    if (!Number.isSafeInteger(cols) || cols <= 0 || !Number.isSafeInteger(rows) || rows <= 0) {
      throw new RangeError(`TTY resize must use positive integer cells; received ${cols}x${rows}`);
    }
    this.#latestTtyControlSize = { cols, rows };
    let changed = false;
    for (const stream of this.#stdoutIsFile ? [this.stderr] : [this.stdout, this.stderr]) {
      if (!stream.isTTY || (stream.columns === cols && stream.rows === rows)) continue;
      stream.columns = cols;
      stream.rows = rows;
      changed = true;
      stream.emit('resize');
    }
    if (changed) this.emit('SIGWINCH');
  }

  #applyTerminalBootstrap(terminal: unknown): void {
    const snapshot = snapshotNodeEntryTerminalBootstrap(terminal, 'process terminal bootstrap');
    const size = this.#latestTtyControlSize ?? { cols: snapshot.cols, rows: snapshot.rows };
    this.stdin.isTTY = snapshot.stdinIsTTY;
    if (snapshot.stdoutIsFile && !this.#stdoutIsFile) installLazyFileStdout(this);
    this.#stdoutIsFile = snapshot.stdoutIsFile === true;
    if (!this.#stdoutIsFile) applyTtyShape(this.stdout, snapshot.stdoutIsTTY, size);
    applyTtyShape(this.stderr, snapshot.stderrIsTTY, size);
  }

  #postListeningControl(ports: unknown, previewScope: unknown): void {
    if (
      !Array.isArray(ports) ||
      ports.some(
        (port) => !Number.isSafeInteger(port) || (port as number) <= 0 || (port as number) > 65_535,
      ) ||
      new Set(ports).size !== ports.length
    ) {
      throw new TypeError('process listening control ports must be unique valid TCP ports');
    }
    if (
      previewScope !== undefined &&
      (typeof previewScope !== 'string' || previewScope.length === 0)
    ) {
      throw new TypeError('process listening control previewScope must be a non-empty string');
    }
    if (this.#controlClosed || this.#ipcPort === null) {
      throw new Error('process listening control channel is closed');
    }
    try {
      this.#ipcPort.postMessage({
        kind: 'control:listening',
        ports: [...(ports as number[])],
        ...(previewScope === undefined ? {} : { previewScope }),
      } satisfies IpcFrame);
    } catch (error) {
      this.#closeControl();
      throw error;
    }
  }

  #disconnectIpc(): void {
    if (this.#ipcDisconnected) return;
    this.#ipcDisconnected = true;
    this.#ipcBacklog.length = 0;
    this.#syncIpcKeepalive();
    if (this.#publicIpc) {
      this.connected = false;
      this.channel = null;
      this.emit('disconnect');
    }
  }

  #syncIpcKeepalive(refs = this.#ipcMessageRefs): void {
    this.#ipcMessageRefs = refs;
    const shouldHold = this.#ipcSerialization !== null && !this.#ipcDisconnected && refs > 0;
    if (shouldHold === this.#ipcKeepaliveHeld) return;
    this.#ipcKeepaliveHeld = shouldHold;
    if (shouldHold) refEventLoop();
    else unrefEventLoop();
  }

  #closeControl(): void {
    if (this.#controlClosed) return;
    this.#controlClosed = true;
    try {
      this.#ipcPort?.close();
    } catch {
      /* peer may have closed */
    }
    this.#workerMessageListeners.clear();
    this.#workerIpcBacklog.length = 0;
    this.#disconnectIpc();
  }
}
// Node's constructor name (`[process]` in a MaxListeners warning, `process {` in inspect).
Object.defineProperty(NodeProcess, 'name', { value: 'process', configurable: true });

/** Apply an exact entry envelope's PTY metadata before that entry runs user code. */
export function applyNodeProcessTerminalBootstrap(
  process: unknown,
  terminal: NodeEntryTerminalBootstrap,
): void {
  if ((typeof process !== 'object' && typeof process !== 'function') || process === null) {
    throw new TypeError('process terminal bootstrap target must be an object');
  }
  const receiver = Reflect.get(process, NODE_PROCESS_TERMINAL_BOOTSTRAP);
  if (typeof receiver !== 'function') {
    throw new TypeError('process terminal bootstrap target is not a runtime-owned NodeProcess');
  }
  (receiver as (value: unknown) => void)(terminal);
}

/** Runtime-host adapter: publish private listening state without guest IPC. */
export function postNodeProcessListeningControl(
  process: unknown,
  ports: readonly number[],
  previewScope?: string,
): void {
  if ((typeof process !== 'object' && typeof process !== 'function') || process === null) {
    throw new TypeError('process listening control target must be an object');
  }
  const receiver = Reflect.get(process, NODE_PROCESS_LISTENING_CONTROL);
  if (typeof receiver !== 'function') {
    throw new TypeError('process listening control target is not a runtime-owned NodeProcess');
  }
  (receiver as (value: unknown, scope: unknown) => void)(ports, previewScope);
}

/** Bind the private descendant manager before guest code (ADR-0334). */
export function bindNodeProcessDescendantAuthority(
  process: unknown,
  authority: NodeProcessDescendantAuthority,
): void {
  if ((typeof process !== 'object' && typeof process !== 'function') || process === null) {
    throw new TypeError('process descendant authority target must be an object');
  }
  const receiver = Reflect.get(process, NODE_PROCESS_DESCENDANT_AUTHORITY);
  if (typeof receiver !== 'function') {
    throw new TypeError('process descendant authority target is not a runtime-owned NodeProcess');
  }
  (receiver as (value: unknown) => void)(authority);
}

/**
 * Adopt the kernel bundle's spec-seeded process into this node-entry bundle.
 * One-shot before guest code (ADR-0334).
 */
export function adoptNodeProcessBootstrap(
  process: unknown,
  authority: NodeProcessDescendantAuthority,
): void {
  const active = readActiveNodeProcessBootstrap();
  if (active !== null) {
    if (active.process !== process || active.identity === null || !active.federated) {
      throw new Error('node process bootstrap is already adopted by another process');
    }
    bindNodeProcessDescendantAuthority(process, authority);
    return;
  }
  if ((typeof process !== 'object' && typeof process !== 'function') || process === null) {
    throw new TypeError('node process bootstrap target must be an object');
  }
  const identityReceiver = Reflect.get(process, NODE_PROCESS_BOOTSTRAP_IDENTITY);
  if (typeof identityReceiver !== 'function') {
    throw new TypeError('node process bootstrap target is not a runtime-owned NodeProcess');
  }
  const identity = (identityReceiver as () => unknown)();
  if (
    typeof identity !== 'object' ||
    identity === null ||
    !Number.isSafeInteger(Reflect.get(identity, 'pid')) ||
    (Reflect.get(identity, 'pid') as number) <= 0 ||
    !Number.isSafeInteger(Reflect.get(identity, 'ppid')) ||
    (Reflect.get(identity, 'ppid') as number) < 0
  ) {
    throw new TypeError('node process bootstrap target has no trusted process identity');
  }
  const pid = Reflect.get(identity, 'pid') as number;
  const ppid = Reflect.get(identity, 'ppid') as number;
  bindNodeProcessDescendantAuthority(process, authority);
  attachNodeProcessBootstrapIdentity(process, { pid, ppid });
  setActiveNodeProcessBootstrap(process, true);
}

export interface NodeProcessWorkerIpc {
  send(message: unknown, transfer?: readonly Transferable[]): boolean;
  onMessage(listener: (message: unknown) => void): () => void;
}

/** Runtime-only worker_threads structured-clone lane; not guest process IPC. */
export function nodeProcessWorkerIpc(process: unknown): NodeProcessWorkerIpc {
  if ((typeof process !== 'object' && typeof process !== 'function') || process === null) {
    throw new TypeError('worker IPC target must be an object');
  }
  const receiver = Reflect.get(process, NODE_PROCESS_WORKER_IPC);
  if (typeof receiver !== 'function') {
    throw new TypeError('worker IPC target is not a runtime-owned NodeProcess');
  }
  return (receiver as () => NodeProcessWorkerIpc)();
}

/** REPL/default singleton (no spec). Kernel children get their own seeded one. */
export const riftyProcess = new NodeProcess();

/** Host bridge: deliver terminal/process stdin into the REPL Worker process. */
export function writeProcessStdin(data: string | Uint8Array): void {
  riftyProcess.pushStdin(data);
}

/**
 * Install the no-spec REPL `process` on `globalThis` + patch Promise for nextTick
 * ordering. Idempotent: skips when `globalThis.process` is already a `NodeProcess`
 * (the kernel pre-entry seam already installed the seeded one), so a stray
 * top-level call in a co-bundled chunk cannot clobber it (ADR-0157;
 * backlog: runtime-js/worker-entry-process-globals-side-effect).
 */
export function installProcessGlobals(): void {
  // A kernel-installed binding is realm-private authority. A later idempotent
  // call must not let a guest-replaced public global replace or downgrade it.
  if (readActiveNodeProcessBootstrap() !== null) return;
  const active = (globalThis as { process?: unknown }).process;
  if (active instanceof NodeProcess) {
    setActiveNodeProcessBootstrap(active);
    return;
  }
  patchPromiseForNextTick();
  (globalThis as unknown as { process: NodeProcess }).process = riftyProcess;
  setActiveNodeProcessBootstrap(riftyProcess);
  // `global === globalThis` via the single helper — Node's descriptor
  // (writable+enumerable+configurable), not a private non-enumerable alias.
  installGlobalAlias();
}

/**
 * Test/host helper: override the per-Worker cwd cell, bypassing `chdir`'s VFS
 * validation. Used by the parity-runner so `process.cwd()` sees a stable anchor
 * matching the Node child's `--cwd`. Not Node API — production code uses `chdir`.
 */
export function setProcessCwd(next: string): void {
  currentCwd = next;
}

/** Internal cwd accessor for sibling builtins (e.g. `fs.resolvePath`). */
export function getProcessCwd(): string {
  return currentCwd;
}

export default riftyProcess;
