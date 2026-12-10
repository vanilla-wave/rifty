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
  /** The kernel thread's end was observed: no stop is asked of it, its 'exit' was delivered or refused. */
  private threadEnded = false;
  /** `terminate()` asked the running thread to stop; its 'exit' comes from its end. */
  private stopping = false;
  private sameRealmContext: WorkerThreadContext | null = null;
  private sameRealmParentPort: WorkerPort | null = null;
  private sameRealmGlobalOnMessage: WorkerMessageHandler | null = null;
  private readonly pendingParentMessages: unknown[] = [];
  private readonly pendingKernelMessages: KernelMessage[] = [];
  /** ADR-0011 phase 2: when present, backed by a real `kernel.spawnWorker`
   * realm and `terminate` routes through it. */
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
      // Fail before a caller can block in Atomics.wait; no async error can
      // reach that caller. Clone once at construction, as Node does.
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
    // ADR-0011 phase 2: real Worker realm via kernel.spawnWorker when
    // capability + host wiring permit.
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
        // Node emits 'online' once the worker realm exists. Construction-start
        // is already deferred at the shared entry above.
        this.emitToOwner('online');
      }
      observeProcessTerminalOutcome(handle, (outcome) => {
        this.threadEnded = true;
        if (outcome.kind === 'peererror') {
          // Own microtask: the kernel's emit collects a listener throw and
          // rethrows it after 'exit'; unlistened, it must be uncaught first.
          deferTask(() => this.fail(outcome.error), this.ownerProcess);
          return;
        }
        // Node: the thread's end is a task of the owner's loop, none once its process is ending.
        const code = typeof outcome.code === 'number' ? outcome.code : 1;
        admitTask(() => this.finish(code), this.ownerProcess);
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

      // Node emits 'online' when the worker starts executing — about to run the
      // script body now.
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
      if (!keepsAlive) this.end(0);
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
   * Node: no exit-code argument; an exited Worker's handle is gone, `undefined` (v24). A running
   * thread is stopped in the call and the promise settles on its 'exit' (code 1), which its end
   * delivers a task later — never once the owner's process is ending (an `'exit'` listener's
   * `terminate()`: neither 'exit' nor a settled promise, Node). No running thread (not started, the
   * same-realm fallback, its end observed): 'exit' at the call, as before.
   */
  terminate(): Promise<number | undefined> {
    if (this.exited) return settled(undefined);
    const handle = this.workerHandle;
    if (handle === null || this.threadEnded) {
      this.end(1);
      return settled(1);
    }
    const exited = new primordials.Promise<number | undefined>((resolve) => {
      this.once('exit', (code: unknown) => resolve(code as number));
    });
    if (!this.stopping) {
      this.stopping = true;
      // A forced stop: a drain-waiting SIGTERM lets pthread code run after its creator has
      // destroyed shared N-API state.
      handle.kill('SIGKILL');
    }
    return exited;
  }

  /** The thread is gone or never ran: stop what runs in this realm, 'exit' with `code` now. */
  private end(code: number): void {
    if (this.exited) return;
    if (this.workerHandle !== null && !this.threadEnded) this.workerHandle.kill('SIGKILL');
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
        if (!isNodeProcessExiting(this.ownerProcess)) this.end(1);
      }, this.ownerProcess);
    }
  }

  /** Node: the thread's fatal error ('exit' follows on the same port); none after terminate(). */
  private threadFailed(wire: WorkerErrorWire): void {
    const error = deserializeWorkerError(wire);
    deferTask(() => {
      if (!this.exited && !this.stopping) this.emitToOwner('error', error);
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

/** A promise already settled with `value`, no guest-replaceable `Promise.resolve` read. */
async function settled<T>(value: T): Promise<T> {
  return value;
}

// Node numbers the main thread 0 and assigns Workers 1, 2, … — so the first
// Worker's id is 1 (see the `threadId` export below = 0 for the main thread).
let nextThreadId = 1;
let activeSameRealmContext: WorkerThreadContext | null = null;
let cachedProcessWorkerContext: WorkerThreadContext | null | undefined;

/** One-shot guard: same-realm warning fires once per module import. Reset via
 * {@link _resetFallbackWarnState} for tests only. */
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

/** Test-only: rewind the threadId counter so the next Worker gets Node's
 * first-worker id (1). Not public API. */
export function _resetThreadIdCounterForTests(): void {
  nextThreadId = 1;
}

export const isMainThread = true;
export const parentPort: EventEmitter | null = null;
export const threadId = 0;
export const workerData: unknown = undefined;

/**
 * `markAsUntransferable` / `markAsUncloneable` live in `internal/clone-marks.ts`
 * with the admission walk; re-exported here as Node's module surface. The
 * same-realm `Worker` fallback passes by reference, so both port directions
 * run `assertCloneable` themselves (`createWorkerPort` is the only `postMessage`
 * writer) to keep Node's `DataCloneError` observable there too.
 */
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
