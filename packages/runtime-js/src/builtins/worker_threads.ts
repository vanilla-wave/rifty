/**
 * Node-compatible `node:worker_threads` (subset).
 *
 * In SAB/COI-capable playground realms, `Worker` spawns a real kernel-backed
 * node-entry worker process and routes `parentPort` over fork IPC. Plain
 * vitest/Node realms keep a loud same-realm fallback for conformance and API
 * tests; it is not used for threaded WASI packages such as Rolldown in-browser.
 */

import {
  NotImplementedError,
  type Readable,
  admitTask,
  bytesToString,
  deferTask,
  primordials,
  retireEventEmitterListeners,
} from '@riftydev/io';
import {
  type ProcessHandle,
  type SpawnWorkerSpec,
  globalProcessManager,
  observeProcessTerminalOutcome,
} from '@riftydev/kernel';
import { type FsSync, dirname, isAbsolute, joinPath, normalizePath } from '@riftydev/vfs';
import {
  assertCloneable,
  isMarkedAsUncloneable,
  isMarkedAsUntransferable,
  markAsUncloneable,
  markAsUntransferable,
} from '../internal/clone-marks.ts';
import { cloneTransferring, nodeMessageChannel } from '../internal/message-port-ref.ts';
import { markUncountedSource } from '../internal/pending-imports.ts';
import { fileURLToPathPosix, isNodeUrl } from '../internal/posix-file-url.ts';
import { isSandboxToolchainRealm } from '../internal/sandbox-toolchain-realm.ts';
import {
  type WorkerReferences,
  attachWorkerReferences,
  referenceParentPort,
  referenceWorker,
} from '../internal/worker-reference.ts';
import { EventEmitter } from './events.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import {
  buildConfiguredNodeEntryWorkerEntry,
  readNodeEntryBootstrapIfPresent,
} from './node-entry-runtime-config.ts';
import { getNodeEntryWorkerUrl } from './node-entry-url.ts';
import {
  readActiveNodeProcessBootstrap,
  setActiveNodeProcessBootstrap,
} from './process-bootstrap-identity.ts';
import { type NodeProcessContextSnapshot, snapshotNodeProcessContext } from './process-context.ts';
import { isNodeProcessExiting } from './process-lifecycle-events.ts';
import { publicNodeProcess } from './process-public.ts';
import { getProcessCwd, nodeProcessWorkerIpc } from './process.ts';
import { type WorkerErrorWire, deserializeWorkerError } from './worker-error-serdes.ts';
import { nodeCloneError } from './worker_threads-clone-error.ts';
import { type WorkerLaunch, resolveWorkerLaunch, sameRealmStdio } from './worker_threads-launch.ts';
import { WorkerStdio } from './worker_threads-stdio.ts';
import {
  readConstructorTransferList,
  readPostTransferList,
} from './worker_threads-transfer-list.ts';

interface WorkerOptions {
  workerData?: unknown;
  transferList?: unknown;
  env?: Record<string, string | undefined> | null;
  eval?: boolean;
  execArgv?: readonly string[] | null;
  stdin?: boolean;
  stdout?: boolean;
  stderr?: boolean;
}

function snapshotWorkerEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const snapshot: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) snapshot[key] = String(value);
  return snapshot;
}

/** A kernel message cloned at the call, with what moved into its clone. */
interface KernelMessage {
  readonly message: unknown;
  readonly transfer: readonly Transferable[];
}

type WorkerScript = string | URL;

type WorkerEntry =
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'data-url'; readonly href: string };

interface WorkerMessageEvent {
  readonly data: unknown;
}

type WorkerMessageHandler = (event: WorkerMessageEvent) => void;

interface WorkerPort extends EventEmitter {
  onmessage: unknown;
  postMessage(msg: unknown, transferList?: unknown): void;
  ref(): unknown;
  unref(): unknown;
  start(): void;
  close(): void;
}

interface WorkerThreadContext {
  readonly parentPort: WorkerPort;
  readonly workerData: unknown;
  readonly threadId: number;
}

type SameRealmWorkerModuleImporter = (vfs: FsSync, script: string, cwd: string) => Promise<unknown>;

let sameRealmWorkerModuleImporter: SameRealmWorkerModuleImporter | null = null;

export function setSameRealmWorkerModuleImporter(importer: SameRealmWorkerModuleImporter): void {
  sameRealmWorkerModuleImporter = importer;
}

// Node's model (`kHandle`): a Proxy forwards them, a guest's string property or method can't collide.
const kThreadEnded = Symbol('kThreadEnded');
const kEnd = Symbol('kEnd');
const DEP0132 =
  'Passing a callback to worker.terminate() is deprecated. It returns a Promise instead.';

export class Worker extends EventEmitter {
  static isMainThread = true;
  threadId: number;
  private readonly entry: WorkerEntry;
  private readonly workerData: unknown;
  private readonly env: Record<string, string>;
  private readonly processContext: NodeProcessContextSnapshot | null;
  private readonly ownerProcess: unknown;
  private readonly ownerBootstrap: ReturnType<typeof readActiveNodeProcessBootstrap>;
  private readonly launch: WorkerLaunch;
  /** ADR-0449 §1: Node's stdout/stderr streams; `null` on the same-realm fallback. */
  private readonly stdio: WorkerStdio | null;
  private exited = false;
  /** The kernel thread's end was observed (its 'exit' follows, or was refused at the owner's exit). */
  private [kThreadEnded] = false;
  private sameRealmContext: WorkerThreadContext | null = null;
  private sameRealmParentPort: WorkerPort | null = null;
  private sameRealmGlobalOnMessage: WorkerMessageHandler | null = null;
  private readonly pendingParentMessages: unknown[] = [];
  private readonly pendingKernelMessages: KernelMessage[] = [];
  /** ADR-0011 phase 2: a real `kernel.spawnWorker` realm, when present. */
  private workerHandle: ProcessHandle | null = null;
  private readonly references: WorkerReferences;
  /** Kernel path: the structured clone taken at construction, carried to the thread as is. */
  private readonly clonedWorkerData: KernelMessage | undefined;

  constructor(script: WorkerScript, opts: WorkerOptions = {}) {
    super();
    this.ownerProcess = (globalThis as { process?: unknown }).process;
    this.ownerBootstrap = readActiveNodeProcessBootstrap();
    const entry = parseWorkerEntry(script, getProcessCwd(), opts.eval);
    if (isSandboxToolchainRealm()) {
      throw new NotImplementedError(
        'worker_threads.Worker',
        'no-COI toolchain Workers require a separate event loop; use cross-origin isolation and the kernel-backed runtime',
      );
    }
    this.launch = resolveWorkerLaunch(opts);
    // ADR-0594: a port it hands over refs Node's loop while listened to; rifty cannot count that.
    markUncountedSource();
    const processContext = snapshotNodeProcessContext();
    const env =
      opts.env == null ? { ...(processContext?.env ?? {}) } : snapshotWorkerEnvironment(opts.env);
    this.entry = entry;
    this.processContext = processContext;
    this.env = env;
    // Node pipes into its bootstrap process's streams, not a reassigned global.
    this.stdio = this.launch.kernelBacked
      ? new WorkerStdio(publicNodeProcess() as { stdout?: unknown }, this.launch.capture)
      : null;
    this.threadId = nextThreadId++;
    try {
      // Node's workerData getter observes installed stdio and an allocated thread id.
      this.workerData = opts.workerData;
      // Fail before a caller can block in Atomics.wait (no async error reaches it); clone once, as Node.
      const transfer = this.launch.kernelBacked
        ? readConstructorTransferList(opts.transferList)
        : [];
      this.clonedWorkerData =
        !this.launch.kernelBacked || (this.workerData === undefined && transfer.length === 0)
          ? undefined
          : cloneAtCall(this.workerData, transfer, 'worker_threads.Worker.workerData');
    } catch (error) {
      this.stdio?.stdout.unpipe();
      this.stdio?.stderr.unpipe();
      throw error;
    }
    // ADR-0446: held from here (after every synchronous validation) to the end.
    this.references = attachWorkerReferences(this);
    // TODO(backlog: runtime-js/worker-threads-prompt-start-atomics-wait):
    // synchronous allocation cannot close prompt-start while entry loading
    // still needs parent-serviced remote FS.
    deferTask(() => this.start(), this.ownerProcess);
  }

  get stdout(): Readable {
    if (this.stdio === null) throw sameRealmStdio();
    return this.stdio.stdout;
  }

  get stderr(): Readable {
    if (this.stdio === null) throw sameRealmStdio();
    return this.stdio.stderr;
  }

  get stdin(): null {
    return null;
  }

  private start(): void {
    if (this.entry.kind === 'data-url') {
      // TODO(backlog: runtime-js/worker-eval-data-url-entry)
      this.fail(
        new NotImplementedError(
          'worker_threads.Worker.data-url',
          'data: URL Worker entries are not implemented',
        ),
      );
      return;
    }
    const script = this.entry.path;
    // ADR-0011 phase 2: a real Worker realm via kernel.spawnWorker, when capability + wiring permit.
    if (this.launch.kernelBacked) {
      this.startViaKernel(script);
      return;
    }
    // ADR-0011 fallback: in-realm polyfill violates worker_threads' separate-
    // event-loop promise, so warn loudly (once per import) but don't throw —
    // conformance + integration paths still rely on same-realm propagation.
    warnSameRealmFallbackOnce();
    this.startSameRealm(script);
  }

  private startViaKernel(script: string): void {
    try {
      const nodeEntryWorkerUrl = getNodeEntryWorkerUrl();
      if (nodeEntryWorkerUrl === null) {
        throw new NotImplementedError(
          'worker_threads.Worker.node-entry',
          'kernel-backed Worker requires setNodeEntryWorkerUrl(...)',
        );
      }
      const env: Record<string, string> = { ...this.env };
      const workerData = this.clonedWorkerData?.message;
      const entry = buildConfiguredNodeEntryWorkerEntry({
        kind: 'worker-thread',
        remoteFs: true,
        threadId: this.threadId,
        // The spawn's init postMessage is its one hop: a SharedArrayBuffer stays shared.
        ...(workerData === undefined ? {} : { workerData }),
        ...(this.launch.execArgv.length === 0 ? {} : { execArgv: this.launch.execArgv }),
      });
      if (this.processContext === null) {
        throw new Error('worker_threads.Worker: kernel Node process context is unavailable');
      }
      const spec: SpawnWorkerSpec = {
        entry,
        argv: ['rifty', script],
        env,
        cwd: this.processContext.cwd,
        // serve:true: the kernel never drain-reaps the worker; its node-entry
        // bootstrap drains it without a cap and exits the Node way (ADR-0446 §5).
        serve: true,
        // A port in workerData moves with the init message; a buffer there was moved at the call.
        ...(this.clonedWorkerData === undefined
          ? {}
          : { transfer: this.clonedWorkerData.transfer }),
      };
      const handle = globalProcessManager.spawnWorkerThread(
        spec,
        { pid: this.processContext.pid, ppid: this.processContext.ppid },
        { cwd: this.processContext.cwd },
      );
      this.workerHandle = handle;
      if (handle.kind === 'worker') {
        this.stdio?.attach(handle.stdout(), handle.stderr());
        handle.on('message', (msg) => this.emitWorkerMessage(msg));
        handle.on('ipc:error', (wire) => this.threadFailed(wire as WorkerErrorWire));
        this.flushKernelMessages(handle);
        // Node: 'online' once the realm exists (the start is deferred at construction).
        this.emitToOwner('online');
      }
      observeProcessTerminalOutcome(handle, (outcome) => {
        this[kThreadEnded] = true;
        if (outcome.kind === 'peererror') {
          // Own microtask: the kernel's emit collects a listener throw and
          // rethrows it after 'exit'; unlistened, it must be uncaught first.
          deferTask(() => this.fail(outcome.error), this.ownerProcess);
          return;
        }
        const code = typeof outcome.code === 'number' ? outcome.code : 1;
        admitTask(() => this.finish(code), this.ownerProcess); // a task of the owner's loop
      });
    } catch (err) {
      this.fail(err);
    }
  }

  private startSameRealm(script: string): void {
    void this.startSameRealmAsync(script);
  }

  private async startSameRealmAsync(script: string): Promise<void> {
    try {
      const source = bytesToString(syncMirror().readFileBytesSync(script), 'utf8');
      const parentPort = createWorkerPort((msg) => {
        assertCloneable(msg);
        this.emitWorkerMessage(msg);
      });
      const context: WorkerThreadContext = {
        parentPort,
        workerData: this.workerData,
        threadId: this.threadId,
      };
      this.sameRealmContext = context;
      this.sameRealmParentPort = parentPort;

      // Node: 'online' when the worker starts executing (the script body, now).
      this.emitToOwner('online');

      const previousGlobalOnMessage = readGlobalOnMessage();
      if (shouldLoadWithModuleLoader(script, source)) {
        const importer = sameRealmWorkerModuleImporter;
        if (importer === null) {
          throw new NotImplementedError(
            'worker_threads.Worker.esm-loader',
            'same-realm ESM Worker loading requires module-loader registration',
          );
        }
        await withSameRealmWorkerContext(context, () =>
          importer(syncMirror(), script, dirname(script)),
        );
      } else {
        const fn = new Function(
          'parentPort',
          'workerData',
          `${source}\n//# sourceURL=${script}`,
        ) as (parentPort: unknown, workerData: unknown) => unknown;
        await withSameRealmWorkerContext(context, () =>
          Promise.resolve(fn(parentPort, this.workerData)),
        );
      }

      const nextGlobalOnMessage = readGlobalOnMessage();
      this.sameRealmGlobalOnMessage =
        nextGlobalOnMessage !== previousGlobalOnMessage ? nextGlobalOnMessage : null;
      this.flushSameRealmMessages();
      const keepsAlive =
        parentPort.listenerCount('message') > 0 ||
        parentPort.onmessage !== null ||
        this.sameRealmGlobalOnMessage !== null;
      if (!keepsAlive) this[kEnd](0);
    } catch (err) {
      // Node: an unlistened 'error' is an uncaught exception, never a rejection.
      deferTask(() => this.fail(err), this.ownerProcess);
    }
  }

  postMessage(msg: unknown, transferList?: unknown): void {
    // Node: after 'exit' the port is gone; neither the value nor the list is read.
    if (this.launch.kernelBacked && this.exited) return;
    if (this.workerHandle?.kind === 'worker') {
      const surface = 'worker_threads.Worker.postMessage';
      sendKernelMessage(
        this.workerHandle,
        msg,
        readPostTransferList(transferList, surface),
        surface,
      );
      return;
    }
    if (this.launch.kernelBacked) {
      // Node clones (and moves the list) at the call; the thread starts a task later.
      const surface = 'worker_threads.Worker.postMessage';
      this.pendingKernelMessages.push(
        cloneAtCall(msg, readPostTransferList(transferList, surface), surface),
      );
      return;
    }
    assertCloneable(msg);
    const context = this.sameRealmContext;
    const parentPort = this.sameRealmParentPort;
    if (!context || !parentPort) {
      this.pendingParentMessages.push(msg);
      return;
    }
    withSameRealmWorkerContextSync(context, () => {
      this.deliverSameRealmMessage(parentPort, msg);
    });
  }

  /**
   * Node's body, in its order: `this.ref()`, a callback (DEP0132), exited: `undefined`, the stop,
   * then its own 'exit' listener. A running thread stops in the call (SIGKILL: no pthread code after
   * its creator freed N-API state); 'exit' 1 and the settle come from its end, none once the owner is
   * exiting (#754). No running thread: 'exit' now. Names this adds are symbol-keyed, as Node's.
   */
  terminate(callback?: unknown): Promise<number | undefined> {
    this.ref();
    if (typeof callback === 'function') {
      const process = publicNodeProcess() as { emitWarning(...args: string[]): void };
      process.emitWarning(DEP0132, 'DeprecationWarning', 'DEP0132');
      if (!this.exited) this.once('exit', (code: unknown) => callback(null, code));
    }
    if (this.exited) return settled(undefined);
    const handle = this.workerHandle;
    if (handle === null || this[kThreadEnded]) {
      this[kEnd](1);
      return settled(1);
    }
    handle.kill('SIGKILL');
    return new primordials.Promise<number | undefined>((resolve) => {
      this.once('exit', (code: unknown) => resolve(code as number));
    });
  }

  /** The thread is gone or never ran: stop what runs in this realm, 'exit' with `code` now. */
  private [kEnd](code: number): void {
    if (this.exited) return;
    if (this.workerHandle !== null && !this[kThreadEnded]) this.workerHandle.kill('SIGKILL');
    // Node's MessagePort is a NodeEventTarget: closing it emits no 'removeListener'.
    if (this.sameRealmParentPort) retireEventEmitterListeners(this.sameRealmParentPort);
    this.sameRealmContext = null;
    this.sameRealmParentPort = null;
    this.sameRealmGlobalOnMessage = null;
    this.finish(code);
  }

  ref(): void {
    referenceWorker(this, 'ref');
  }

  unref(): void {
    referenceWorker(this, 'unref');
  }

  private emitWorkerMessage(msg: unknown): void {
    this.emitToOwner('message', msg);
  }

  private flushKernelMessages(handle: Extract<ProcessHandle, { kind: 'worker' }>): void {
    for (const { message, transfer } of this.pendingKernelMessages.splice(0)) {
      handle.send(message, transfer);
    }
  }

  private flushSameRealmMessages(): void {
    const context = this.sameRealmContext;
    const parentPort = this.sameRealmParentPort;
    if (!context || !parentPort || this.pendingParentMessages.length === 0) return;
    const pending = this.pendingParentMessages.splice(0);
    withSameRealmWorkerContextSync(context, () => {
      for (const msg of pending) this.deliverSameRealmMessage(parentPort, msg);
    });
  }

  private deliverSameRealmMessage(parentPort: WorkerPort, msg: unknown): void {
    const deliveredToParentPort =
      parentPort.listenerCount('message') > 0 || parentPort.onmessage !== null;
    if (deliveredToParentPort) {
      deliverToPort(parentPort, msg);
      return;
    }
    if (this.sameRealmGlobalOnMessage) {
      this.sameRealmGlobalOnMessage({ data: msg });
      return;
    }
    this.pendingParentMessages.push(msg);
  }

  /**
   * Node: 'error', then 'exit' 1 after the microtasks its handling queued. An
   * unlistened 'error' throws on as the owner's uncaught exception; 'exit' still
   * follows (releasing every hold) unless that exception ended the owner.
   */
  private fail(error: unknown): void {
    try {
      this.emitToOwner('error', error);
    } finally {
      deferTask(() => {
        if (!isNodeProcessExiting(this.ownerProcess)) this[kEnd](1);
      }, this.ownerProcess);
    }
  }

  /** Node: the thread's fatal error ('exit' follows on the same port). */
  private threadFailed(wire: WorkerErrorWire): void {
    const error = deserializeWorkerError(wire);
    deferTask(() => {
      if (!this.exited) this.emitToOwner('error', error);
    }, this.ownerProcess);
  }

  private finish(code: number): void {
    if (this.exited) return;
    this.exited = true;
    this.references.dispose();
    this.stdio?.end();
    this.emitToOwner('exit', code);
  }

  private emitToOwner(event: string, ...args: unknown[]): boolean {
    const realm = globalThis as { process?: unknown };
    const previousProcess = realm.process;
    const previousBootstrap = readActiveNodeProcessBootstrap();
    realm.process = this.ownerProcess;
    setActiveNodeProcessBootstrap(
      this.ownerBootstrap?.process ?? null,
      this.ownerBootstrap?.federated ?? false,
    );
    try {
      return this.emit(event, ...args);
    } finally {
      setActiveNodeProcessBootstrap(
        previousBootstrap?.process ?? null,
        previousBootstrap?.federated ?? false,
      );
      realm.process = previousProcess;
    }
  }
}

/** Settled with `value`, no guest-replaceable `Promise.resolve` read. */
const settled = async <T>(value: T): Promise<T> => value;

// Node: the main thread is 0 (`threadId` below), Workers 1, 2, …
let nextThreadId = 1;
let activeSameRealmContext: WorkerThreadContext | null = null;
let cachedProcessWorkerContext: WorkerThreadContext | null | undefined;

/** Same-realm warning once per import; tests reset it ({@link _resetFallbackWarnState}). */
let fallbackWarnFired = false;

function warnSameRealmFallbackOnce(): void {
  if (fallbackWarnFired) return;
  fallbackWarnFired = true;
  console.warn(
    '[rifty:worker_threads] Falling back to same-realm execution: ' +
      'kernel.spawnWorker capability not available ' +
      '(SAB IPC unsupported or kernelWorkerUrl not configured). ' +
      'workerData and parentPort still propagate, but this Worker shares ' +
      'the parent event loop — no real parallelism. ' +
      'To enable real Workers: ensure cross-origin isolation (SharedArrayBuffer) ' +
      'and call kernel.setKernelWorkerUrl(...) at host boot (ADR-0011 phase 2).',
  );
}

/** Test-only: reset the one-shot warn guard. Not public API. */
export function _resetFallbackWarnState(): void {
  fallbackWarnFired = false;
  activeSameRealmContext = null;
  cachedProcessWorkerContext = undefined;
}

/** Test-only: the next Worker gets Node's first id (1). Not public API. */
export function _resetThreadIdCounterForTests(): void {
  nextThreadId = 1;
}

export const isMainThread = true;
export const parentPort: EventEmitter | null = null;
export const threadId = 0;
export const workerData: unknown = undefined;

// `internal/clone-marks.ts` (with the admission walk), Node's module surface. The same-realm fallback
// passes by reference: `createWorkerPort` runs `assertCloneable` both ways (Node's `DataCloneError`).
export { isMarkedAsUncloneable, isMarkedAsUntransferable, markAsUncloneable, markAsUntransferable };

function parseWorkerEntry(
  script: WorkerScript,
  cwd: string,
  evalScript: boolean | undefined,
): WorkerEntry {
  if (evalScript) {
    if (typeof script !== 'string') {
      const error = new TypeError(
        "The property 'options.eval' must be false when 'filename' is not a string. Received true",
      ) as TypeError & { code: string };
      error.code = 'ERR_INVALID_ARG_VALUE';
      throw error;
    }
    // TODO(backlog: runtime-js/worker-eval-data-url-entry)
    throw new NotImplementedError(
      'worker_threads.Worker.eval',
      'eval Worker entries are not implemented',
    );
  }
  if (typeof script === 'string') {
    if (!isAbsolute(script) && !/^\.\.?[\\/]/u.test(script)) throwWorkerPathError(script);
    return {
      kind: 'path',
      path: isAbsolute(script) ? normalizePath(script) : joinPath(cwd, script),
    };
  }
  if (!isNodeUrl(script)) {
    const error = new TypeError(
      'The "filename" argument must be of type string or an instance of URL',
    ) as TypeError & { code: string };
    error.code = 'ERR_INVALID_ARG_TYPE';
    throw error;
  }
  if (script.protocol === 'data:') return { kind: 'data-url', href: script.href };
  return { kind: 'path', path: fileURLToPathPosix(script) };
}

function throwWorkerPathError(script: string): never {
  const wrapHint = script.startsWith('file://')
    ? ' Wrap file:// URLs with `new URL`.'
    : script.startsWith('data:text/javascript')
      ? ' Wrap data: URLs with `new URL`.'
      : '';
  const error = new TypeError(
    `The worker script or module filename must be an absolute path or a relative path starting with './' or '../'.${wrapHint} Received "${script}"`,
  ) as TypeError & { code: string };
  error.code = 'ERR_WORKER_PATH';
  throw error;
}

function shouldLoadWithModuleLoader(script: string, source: string): boolean {
  return script.endsWith('.mjs') || /^\s*(?:import|export)\b/m.test(source);
}

function createWorkerPort(postMessage: (msg: unknown, transferList: unknown) => void): WorkerPort {
  const port = new EventEmitter() as WorkerPort;
  port.onmessage = null;
  port.postMessage = (msg, transferList) => postMessage(msg, transferList);
  port.ref = () => port;
  port.unref = () => port;
  port.start = () => {};
  port.close = () => {
    retireEventEmitterListeners(port);
    port.onmessage = null;
  };
  return port;
}

function deliverToPort(port: WorkerPort, msg: unknown): void {
  port.emit('message', msg);
  const handler = port.onmessage;
  if (typeof handler === 'function') handler({ data: msg });
}

function readGlobalOnMessage(): WorkerMessageHandler | null {
  const candidate = (globalThis as { onmessage?: unknown }).onmessage;
  return typeof candidate === 'function' ? (candidate as WorkerMessageHandler) : null;
}

async function withSameRealmWorkerContext<T>(
  context: WorkerThreadContext,
  fn: () => Promise<T>,
): Promise<T> {
  const previous = activeSameRealmContext;
  activeSameRealmContext = context;
  try {
    return await fn();
  } finally {
    activeSameRealmContext = previous;
  }
}

function withSameRealmWorkerContextSync<T>(context: WorkerThreadContext, fn: () => T): T {
  const previous = activeSameRealmContext;
  activeSameRealmContext = context;
  try {
    return fn();
  } finally {
    activeSameRealmContext = previous;
  }
}

function readProcessWorkerContext(): WorkerThreadContext | null {
  if (cachedProcessWorkerContext !== undefined) return cachedProcessWorkerContext;
  const proc = globalThis.process as unknown;
  const bootstrap = readNodeEntryBootstrapIfPresent();
  if (proc === undefined || bootstrap?.launch.kind !== 'worker-thread') {
    cachedProcessWorkerContext = null;
    return null;
  }
  const launch = bootstrap.launch;
  const ipc = nodeProcessWorkerIpc(proc);
  const parentPort = createWorkerPort((msg, transferList) => {
    const surface = 'worker_threads.parentPort.postMessage';
    const transfer = readPostTransferList(transferList, surface, parentPort);
    if (!sendKernelMessage(ipc, msg, transfer, surface)) {
      throw new NotImplementedError(
        'worker_threads.parentPort.postMessage',
        'kernel worker_threads IPC is closed',
      );
    }
  });
  referenceParentPort(parentPort);
  const context: WorkerThreadContext = {
    parentPort,
    workerData: launch.workerData,
    threadId: launch.threadId,
  };
  ipc.onMessage((msg) => {
    withSameRealmWorkerContextSync(context, () => deliverToPort(parentPort, msg));
  });
  cachedProcessWorkerContext = context;
  return context;
}

function activeWorkerContext(): WorkerThreadContext | null {
  return activeSameRealmContext ?? readProcessWorkerContext();
}

/** The list is read and checked first (its refusal is Node's first), then the value's clone. */
function sendKernelMessage(
  channel: { send(message: unknown, transfer?: readonly Transferable[]): boolean },
  message: unknown,
  transfer: readonly Transferable[],
  surface: string,
): boolean {
  assertCloneable(message);
  try {
    return channel.send(message, transfer);
  } catch (error) {
    throw nodeCloneError(error, surface);
  }
}

/**
 * Node's clone at the call (`workerData` at `new Worker`, a post before the thread starts): the
 * list moves now — a buffer detaches, a port leaves — and travels on as the clone's own transfer.
 */
function cloneAtCall(
  value: unknown,
  transfer: readonly Transferable[],
  surface: string,
): KernelMessage {
  assertCloneable(value);
  try {
    const moved = cloneTransferring({ value, transfer }, transfer) as {
      value: unknown;
      transfer: Transferable[];
    };
    return { message: moved.value, transfer: moved.transfer };
  } catch (error) {
    throw nodeCloneError(error, surface);
  }
}

const worker_threads: Record<string, unknown> = {
  Worker,
  markAsUntransferable,
  isMarkedAsUntransferable,
  markAsUncloneable,
};

Object.defineProperties(worker_threads, {
  // Read late: the realm's recorded constructor is installed pre-entry (ADR-0447).
  // Assignment still works as on Node's writable data property.
  MessageChannel: {
    enumerable: true,
    configurable: true,
    get: nodeMessageChannel,
    set(value: unknown) {
      Object.defineProperty(worker_threads, 'MessageChannel', {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    },
  },
  isMainThread: {
    enumerable: true,
    get: () => activeWorkerContext() === null,
  },
  parentPort: {
    enumerable: true,
    get: () => activeWorkerContext()?.parentPort ?? null,
  },
  threadId: {
    enumerable: true,
    get: () => activeWorkerContext()?.threadId ?? 0,
  },
  workerData: {
    enumerable: true,
    get: () => activeWorkerContext()?.workerData,
  },
});
export default worker_threads;
