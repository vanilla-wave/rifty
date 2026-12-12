import { runtimeProxy } from '../internal/proxy-identity.ts';
/**
 * Inner script-execution helper for `child_process.spawn`. Split out of
 * `child_process.ts` to keep that file under the ADR-0024 line budget.
 *
 * Owns the actual `new Function(...)` eval, the `__process` proxy passed to
 * the script (argv/env/stdout/stderr/optional IPC), and the exit-code
 * translation that the kernel `ProcessManager` needs (ENOENT-127,
 * `process.exit(N)`) — see `child_process.ts` for the outer wrapper.
 */

import {
  EventEmitter,
  NotImplementedError,
  Writable,
  bytesToString,
  isNodeBuiltinSpecifier,
  loadBuiltin,
} from '@riftydev/io';
import type { ProcessHandle, ProcessIO } from '@riftydev/kernel';
import { bindModuleCreateRequire } from '../internal/loader-module-builtin.ts';
import { nodeIpcChannel } from '../internal/node-ipc-channel.ts';
import {
  type NodeIpcSerialization,
  decodeNodeIpcMessage,
  encodeNodeIpcMessage,
} from '../internal/node-ipc-serialization.ts';
import { Console } from './console.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { createRequire as createFileRequire } from './module.ts';
import {
  attachNodeProcessBootstrapIdentity,
  readActiveNodeProcessBootstrap,
  setActiveNodeProcessBootstrap,
} from './process-bootstrap-identity.ts';
import { NODE_PROCESS_IDENTITY } from './process-identity.ts';
import { defineNodeProcessIdentity } from './process-own-identity.ts';
import { makeStdioWriter } from './process-stdio-writer.ts';
import { patchPromiseForNextTick, riftyProcess } from './process.ts';
import { captureProcessStdio } from './stdio-fd-source.ts';
import {
  clearImmediate as runtimeClearImmediate,
  setImmediate as runtimeSetImmediate,
} from './timers.ts';

export interface ExecScriptArgs {
  command: string;
  args: string[];
  opts: {
    cwd?: string;
    env?: Record<string, string>;
    __fork?: boolean;
    serialization?: NodeIpcSerialization;
  };
  io: ProcessIO;
  ownHandle: ProcessHandle;
  inboundIpc: EventEmitter;
  stdoutPush: (chunk: unknown) => void;
  stderrPush: (chunk: unknown) => void;
  /** Bus shared with the outer ChildProcess wrapper so `__process.send`
   * can surface `'message'` events on it. */
  outboundMessages: EventEmitter;
  stdinPipe: SameRealmStdinPipe;
  /** Trusted parent realm authority inherited by this logical child. */
  federated: boolean;
}

type Listener = (...args: unknown[]) => void;

/** Real in-realm pipe used only when a physical Worker route is unavailable. */
export class SameRealmStdinPipe {
  readonly writable: Writable;
  readonly #child = new EventEmitter();
  readonly #pending: unknown[] = [];
  #attached = false;
  #ended = false;
  #notify: () => void = () => {};

  constructor() {
    this.writable = new Writable({
      write: (chunk, _encoding, callback) => {
        if (this.#attached) this.#child.emit('data', chunk);
        else this.#pending.push(chunk);
        callback();
      },
      final: (callback) => {
        this.#ended = true;
        this.#flush();
        callback();
        this.#notify();
      },
    });
  }

  attach(notify: () => void): EventEmitter {
    this.#attached = true;
    this.#notify = notify;
    return this.#child;
  }

  flush(): void {
    this.#flush();
  }

  isActive(): boolean {
    return (
      !this.#ended &&
      (this.#child.listenerCount('data') > 0 || this.#child.listenerCount('end') > 0)
    );
  }

  #flush(): void {
    if (!this.#attached) return;
    for (const chunk of this.#pending.splice(0)) this.#child.emit('data', chunk);
    if (this.#ended) this.#child.emit('end');
  }
}

const hostSetTimeout = globalThis.setTimeout.bind(globalThis);
const hostClearTimeout = globalThis.clearTimeout.bind(globalThis);
const hostSetInterval = globalThis.setInterval.bind(globalThis);
const hostClearInterval = globalThis.clearInterval.bind(globalThis);

/** Run a same-realm script; the kernel owns terminal publication and retirement. */
export async function execScript(a: ExecScriptArgs): Promise<void> {
  let streamsClosed = false;
  const writeStdout = (chunk: string | Uint8Array): void => {
    a.io.write('stdout', chunk);
  };
  const writeStderr = (chunk: string | Uint8Array): void => {
    a.io.write('stderr', chunk);
  };
  const closeStreams = (): void => {
    if (streamsClosed) return;
    streamsClosed = true;
    a.stdoutPush(null);
    a.stderrPush(null);
  };
  let finished = false;
  const finish = (exitCode: number): void => {
    if (finished || a.ownHandle.exitCode !== null || a.ownHandle.signalCode !== null) return;
    finished = true;
    closeStreams();
    a.io.complete(exitCode);
  };

  if (a.command !== 'node') {
    writeStderr(`spawn ${a.command} ENOENT\n`);
    closeStreams();
    finish(127);
    return;
  }
  const scriptPath = a.args[0];
  if (!scriptPath) {
    writeStderr('node: missing script\n');
    closeStreams();
    finish(1);
    return;
  }

  try {
    const source = syncMirror().readFileBytesSync(scriptPath);
    const code = bytesToString(source, 'utf8');
    patchPromiseForNextTick();
    let wakeLifecycle = (): void => {};
    const lifecycleWake = (): void => wakeLifecycle();
    const stdin = a.stdinPipe.attach(lifecycleWake);
    const processEvents = new EventEmitter();
    const timeouts = new Set<ReturnType<typeof hostSetTimeout>>();
    const intervals = new Set<ReturnType<typeof hostSetInterval>>();
    const immediates = new Set<ReturnType<typeof runtimeSetImmediate>>();
    const ownedChildren = new Set<object>();
    let ipcActive = false;
    let aborted = a.io.signal.aborted;
    let childProcess!: {
      argv: string[];
      env: Record<string, string>;
      platform: string;
      arch: string;
      versions: Record<string, string>;
      pid: number;
      ppid: number;
      stdin: EventEmitter;
      stdout: { write(c: string): void };
      stderr: { write(c: string): void };
      cwd(): string;
      send?: (msg: unknown, ...unsupported: unknown[]) => boolean;
      disconnect?: () => void;
      connected?: boolean;
      channel?: ReturnType<typeof nodeIpcChannel> | null;
      on(event: string, cb: Listener): unknown;
      once(event: string, cb: Listener): unknown;
      kill(pid: number, signal?: string): boolean;
      exit(code?: number): never;
    };
    const withChildProcess = <T>(run: () => T): T => {
      const realm = globalThis as { process?: unknown };
      const previous = realm.process;
      const previousActive = readActiveNodeProcessBootstrap();
      realm.process = childProcess;
      setActiveNodeProcessBootstrap(childProcess, a.federated);
      try {
        return run();
      } finally {
        setActiveNodeProcessBootstrap(
          previousActive?.process ?? null,
          previousActive?.federated ?? false,
        );
        realm.process = previous;
      }
    };
    const cleanupTimers = (): void => {
      for (const handle of timeouts) hostClearTimeout(handle);
      for (const handle of intervals) hostClearInterval(handle);
      for (const handle of immediates) runtimeClearImmediate(handle);
      timeouts.clear();
      intervals.clear();
      immediates.clear();
    };
    const localSetTimeout = (callback: Listener, delay?: number, ...args: unknown[]) => {
      const handle = hostSetTimeout(() => {
        timeouts.delete(handle);
        try {
          withChildProcess(() => callback(...args));
        } finally {
          lifecycleWake();
        }
      }, delay);
      timeouts.add(handle);
      lifecycleWake();
      return handle;
    };
    const localClearTimeout = (handle: ReturnType<typeof hostSetTimeout>): void => {
      hostClearTimeout(handle);
      timeouts.delete(handle);
      lifecycleWake();
    };
    const localSetInterval = (callback: Listener, delay?: number, ...args: unknown[]) => {
      const handle = hostSetInterval(() => withChildProcess(() => callback(...args)), delay);
      intervals.add(handle);
      lifecycleWake();
      return handle;
    };
    const localClearInterval = (handle: ReturnType<typeof hostSetInterval>): void => {
      hostClearInterval(handle);
      intervals.delete(handle);
      lifecycleWake();
    };
    const localSetImmediate = (callback: Listener, ...args: unknown[]) => {
      const handle = runtimeSetImmediate(() => {
        immediates.delete(handle);
        try {
          withChildProcess(() => callback(...args));
        } finally {
          lifecycleWake();
        }
      });
      immediates.add(handle);
      lifecycleWake();
      return handle;
    };
    const localClearImmediate = (
      handle: ReturnType<typeof runtimeSetImmediate> | undefined,
    ): void => {
      runtimeClearImmediate(handle);
      if (handle !== undefined) immediates.delete(handle);
      lifecycleWake();
    };
    const invokeGuest = (listener: Listener, ...args: unknown[]): void => {
      try {
        withChildProcess(() => listener(...args));
      } catch (error) {
        if (
          typeof error !== 'object' ||
          error === null ||
          (error as { code?: unknown }).code !== 'RIFTY_PROCESS_EXIT'
        ) {
          throw error;
        }
      }
    };
    const onChildMessage = (message: unknown): void => {
      invokeGuest(() => processEvents.emit('message', message));
    };
    const onSignal = (signal: unknown): void => {
      invokeGuest(() => {
        if (!processEvents.emit(String(signal))) a.ownHandle.kill(String(signal));
      });
    };
    a.inboundIpc.on('childMessage', onChildMessage);
    a.inboundIpc.on('signal', onSignal);
    a.io.signal.addEventListener(
      'abort',
      () => {
        aborted = true;
        cleanupTimers();
        closeStreams();
        lifecycleWake();
      },
      { once: true },
    );
    // Node: a child starts in the parent's cwd at spawn unless `cwd` is given.
    const childCwd =
      a.opts.cwd ?? (globalThis as { process?: { cwd?: () => string } }).process?.cwd?.() ?? '/';
    childProcess = {
      argv: ['rifty', scriptPath, ...a.args.slice(1)],
      env: a.opts.env ?? {},
      platform: NODE_PROCESS_IDENTITY.platform,
      arch: NODE_PROCESS_IDENTITY.arch,
      // Own mutable copy (ADR-0150), read with the brand by Node detectors (ADR-0345).
      versions: { ...NODE_PROCESS_IDENTITY.versions },
      pid: a.ownHandle.pid,
      ppid: a.ownHandle.ppid,
      stdin,
      stdout: makeStdioWriter(
        { write: (bytes) => writeStdout(bytes) },
        1,
        false,
        { cols: 80, rows: 24 },
        (callback) =>
          riftyProcess.nextTick(() => {
            if (!finished && !aborted) invokeGuest(callback);
          }),
      ),
      stderr: makeStdioWriter(
        { write: (bytes) => writeStderr(bytes) },
        2,
        false,
        { cols: 80, rows: 24 },
        (callback) =>
          riftyProcess.nextTick(() => {
            if (!finished && !aborted) invokeGuest(callback);
          }),
      ),
      cwd: () => childCwd,
      on(event, cb) {
        processEvents.on(event, cb);
        if (event === 'message') ipcActive = true;
        lifecycleWake();
        return childProcess;
      },
      once(event, cb) {
        const wrapped: Listener = (...args) => {
          processEvents.removeListener(event, wrapped);
          cb(...args);
          if (event === 'message' && processEvents.listenerCount('message') === 0) {
            ipcActive = false;
          }
          lifecycleWake();
        };
        processEvents.on(event, wrapped);
        if (event === 'message') ipcActive = true;
        lifecycleWake();
        return childProcess;
      },
      kill(pid, signal = 'SIGTERM') {
        if (pid !== a.ownHandle.pid || signal !== 'SIGUSR2') {
          throw new NotImplementedError(
            'process.kill',
            'same-realm child supports only process.kill(process.pid, "SIGUSR2")',
          );
        }
        closeStreams();
        return a.ownHandle.kill(signal);
      },
      exit(exitCode = 0) {
        finish(exitCode);
        cleanupTimers();
        throw Object.assign(new Error('__process.exit'), { code: 'RIFTY_PROCESS_EXIT' });
      },
    };
    if (a.opts.__fork) {
      childProcess.connected = true;
      childProcess.channel = nodeIpcChannel('process');
      childProcess.send = (msg, ...unsupported) => {
        if (unsupported.length > 0) throw new NotImplementedError('process.send.arguments');
        const serialization = a.opts.serialization ?? 'json';
        const payload = encodeNodeIpcMessage(msg, serialization);
        queueMicrotask(() =>
          a.outboundMessages.emit('message', decodeNodeIpcMessage(payload, serialization)),
        );
        return true;
      };
      childProcess.disconnect = () => {
        if (!childProcess.connected) return;
        childProcess.connected = false;
        childProcess.channel = null;
        ipcActive = false;
        lifecycleWake();
      };
    }
    captureProcessStdio(childProcess);
    defineNodeProcessIdentity(childProcess);
    attachNodeProcessBootstrapIdentity(childProcess, {
      pid: a.ownHandle.pid,
      ppid: a.ownHandle.ppid,
    });
    const childConsole = new Console(childProcess.stdout, childProcess.stderr) as Console & {
      Console: typeof Console;
    };
    childConsole.Console = Console;
    const trackOwnedChild = <T>(value: T, event: 'close' | 'exit'): T => {
      if ((typeof value !== 'object' || value === null) && typeof value !== 'function') {
        return value;
      }
      const candidate = value as {
        once?: (name: string, listener: (...args: unknown[]) => void) => unknown;
      };
      if (typeof candidate.once !== 'function') return value;
      const identity = value as object;
      ownedChildren.add(identity);
      candidate.once(event, () => {
        ownedChildren.delete(identity);
        lifecycleWake();
      });
      lifecycleWake();
      return value;
    };
    let childProcessBuiltin: Record<string, unknown> | null = null;
    let childModule: Record<string, unknown> | undefined;
    let childOs: Record<string, unknown> | undefined;
    let workerThreadsBuiltin: Record<string, unknown> | null = null;
    let timersBuiltin: Record<string, unknown> | null = null;
    const bindChildProcessBuiltin = (builtin: Record<string, unknown>): Record<string, unknown> => {
      if (childProcessBuiltin !== null) return childProcessBuiltin;
      const bound = { ...builtin };
      for (const name of ['spawn', 'exec', 'fork', 'execSync'] as const) {
        const value = builtin[name];
        if (typeof value !== 'function') continue;
        bound[name] = (...args: unknown[]) => {
          const result = withChildProcess(() => Reflect.apply(value, undefined, args));
          return name === 'execSync' ? result : trackOwnedChild(result, 'close');
        };
      }
      childProcessBuiltin = bound;
      return bound;
    };
    const bindWorkerThreadsBuiltin = (
      builtin: Record<string, unknown>,
    ): Record<string, unknown> => {
      if (workerThreadsBuiltin !== null) return workerThreadsBuiltin;
      const bound = Object.create(
        Object.getPrototypeOf(builtin),
        Object.getOwnPropertyDescriptors(builtin),
      ) as Record<string, unknown>;
      const WorkerConstructor = builtin.Worker;
      if (typeof WorkerConstructor === 'function') {
        const processWorker = runtimeProxy(WorkerConstructor, {
          construct(target, args, newTarget) {
            return trackOwnedChild(
              withChildProcess(() => Reflect.construct(target, args, newTarget)),
              'exit',
            );
          },
        });
        Object.defineProperty(bound, 'Worker', {
          ...Object.getOwnPropertyDescriptor(builtin, 'Worker'),
          value: processWorker,
        });
      }
      workerThreadsBuiltin = bound;
      return bound;
    };
    const bindTimersBuiltin = (builtin: Record<string, unknown>): Record<string, unknown> => {
      if (timersBuiltin !== null) return timersBuiltin;
      timersBuiltin = {
        ...builtin,
        setTimeout: localSetTimeout,
        clearTimeout: localClearTimeout,
        setInterval: localSetInterval,
        clearInterval: localClearInterval,
        setImmediate: localSetImmediate,
        clearImmediate: localClearImmediate,
      };
      return timersBuiltin;
    };
    // Keep the loader's file resolution, cache and function properties. Only builtins are child-local.
    function createRequire(from: string | URL) {
      return runtimeProxy(createFileRequire(from), {
        apply(target, self, args) {
          const id = args[0];
          return typeof id === 'string' && isNodeBuiltinSpecifier(id)
            ? childRequire(id)
            : Reflect.apply(target, self, args);
        },
      });
    }
    function childRequire(specifier: unknown): unknown {
      if (typeof specifier !== 'string') {
        throw new TypeError('require specifier must be a string');
      }
      const name = specifier.startsWith('node:') ? specifier.slice(5) : specifier;
      if (name === 'process') return childProcess;
      if (name === 'console') return childConsole;
      const builtin = loadBuiltin(specifier);
      if (builtin !== null) {
        if (name === 'module') {
          childModule ??= bindModuleCreateRequire(builtin, createRequire);
          return childModule;
        }
        // A Promise callback can outlive the child's active-process binding.
        if (name === 'os') {
          childOs ??= {
            ...builtin,
            platform: () => childProcess.platform,
            arch: () => childProcess.arch,
          };
          return childOs;
        }
        if (name === 'child_process') return bindChildProcessBuiltin(builtin);
        if (name === 'worker_threads') return bindWorkerThreadsBuiltin(builtin);
        if (name === 'timers') return bindTimersBuiltin(builtin);
        return builtin;
      }
      throw new NotImplementedError(
        'child_process.same-realm.require',
        `same-realm child cannot require non-builtin ${specifier}`,
      );
    }
    const childGlobal = Object.create(globalThis) as Record<PropertyKey, unknown>;
    Object.defineProperties(childGlobal, {
      process: {
        value: childProcess,
        enumerable: true,
        configurable: true,
        writable: true,
      },
      globalThis: { value: childGlobal, configurable: true },
      global: { value: childGlobal, configurable: true },
      self: { value: childGlobal, configurable: true },
      console: { value: childConsole, configurable: true, writable: true },
      setTimeout: { value: localSetTimeout, configurable: true },
      clearTimeout: { value: localClearTimeout, configurable: true },
      setInterval: { value: localSetInterval, configurable: true },
      clearInterval: { value: localClearInterval, configurable: true },
      setImmediate: { value: localSetImmediate, configurable: true },
      clearImmediate: { value: localClearImmediate, configurable: true },
    });
    const validatedFunction = new Function(
      '__stdout_write',
      '__stderr_write',
      '__process',
      'process',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'setImmediate',
      'clearImmediate',
      'globalThis',
      'global',
      'self',
      'require',
      `${code}\n//# sourceURL=${scriptPath}`,
    ) as (...args: unknown[]) => unknown;
    const createChildFunction = new Function(
      'console',
      `return (${Function.prototype.toString.call(validatedFunction)});`,
    ) as (console: Console) => (...args: unknown[]) => unknown;
    const fn = createChildFunction(childConsole);
    const result = withChildProcess(() =>
      fn(
        writeStdout,
        writeStderr,
        childProcess,
        childProcess,
        localSetTimeout,
        localClearTimeout,
        localSetInterval,
        localClearInterval,
        localSetImmediate,
        localClearImmediate,
        childGlobal,
        childGlobal,
        childGlobal,
        childRequire,
      ),
    );
    a.stdinPipe.flush();
    await Promise.resolve(result);
    const drainGuestMicrotasks = (): Promise<void> =>
      new Promise((resolve) => hostSetTimeout(resolve, 0));
    await drainGuestMicrotasks();
    while (
      !finished &&
      !aborted &&
      (timeouts.size > 0 ||
        intervals.size > 0 ||
        immediates.size > 0 ||
        ownedChildren.size > 0 ||
        a.stdinPipe.isActive() ||
        ipcActive)
    ) {
      await new Promise<void>((resolve) => {
        wakeLifecycle = resolve;
      });
      wakeLifecycle = () => {};
      await drainGuestMicrotasks();
    }
    cleanupTimers();
    a.inboundIpc.off('childMessage', onChildMessage);
    a.inboundIpc.off('signal', onSignal);
    closeStreams();
  } catch (err) {
    const isProcessExit =
      err && typeof err === 'object' && (err as { code?: string }).code === 'RIFTY_PROCESS_EXIT';
    if (isProcessExit) return;
    writeStderr(err instanceof Error ? `${err.stack ?? err.message}\n` : String(err));
    closeStreams();
    finish(1);
  }
}
