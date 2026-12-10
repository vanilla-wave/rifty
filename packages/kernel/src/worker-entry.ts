/// <reference lib="webworker" />

/**
 * Kernel-side Worker bootstrap (ADR-0011 phase 1, ADR-0039).
 *
 * Loaded by `kernel.spawn` (phase 2 wires this entry into a `new Worker(...)`
 * via a bundler `?worker&url` import). For each spawned child, the bootstrap:
 *   1. Waits for a single `init` message carrying {@link WorkerSpawnSpec}.
 *   2. Builds a {@link SabRing} over `spec.syncRing`, backing a
 *      {@link SyncRpcClient} for the parent-bound sync-call shim.
 *   3. Publishes the sync-call shim via {@link publishKernelSyncApi}.
 *   4. Publishes a typed {@link KernelProcessSpec} via
 *      {@link publishKernelProcessSpec} (ADR-0039) — a runtime-agnostic
 *      snapshot of `{pid, ppid, argv, env, cwd, stdio}`. Kernel does NOT
 *      install a Node-shape `globalThis.process`; that lives in
 *      `@riftydev/runtime-js`.
 *   5. Invokes and awaits the optional pre-entry hook
 *      ({@link setKernelPreEntryHook}).
 *      Node-style hosts use it to install the Node `process` global from
 *      runtime-js before user code runs.
 *   6. Runs the entry (eval'd source or a dynamic `import(url)`).
 *   7. Posts `{ type: 'exit', code }` and closes the stdio ports.
 *
 * The exit code follows Node:
 *   - normal completion / promise resolution → 0
 *   - any throw / unhandled rejection → 1
 *   - higher layer signals exit (by throwing an `Error` with
 *     `code === 'RIFTY_PROCESS_EXIT'` and a numeric `exitCode`) → that code.
 *
 * Out of scope:
 *   - Node-API installation — runtime-js owns it (ADR-0039).
 *   - Sync syscall servicing — registered by higher layers via
 *     `dispatcher.register('method', handler)`.
 *   - Stdin support — `spec.stdio.stdin` is reserved for ADR-0011 phase 2
 *     follow-ups.
 */

import { DEFAULT_PAYLOAD_CAPACITY, SabRing } from './ipc/sab-ring.ts';
import { SyncRpcClient } from './ipc/sync-client.ts';
import {
  KERNEL_SYNC_BINARY_CALL_KEY,
  KERNEL_SYNC_CALL_KEY,
  type KernelEntryBootstrapEnvelope,
  type KernelProcessSpec,
  type KernelSyncBinaryCall,
  type KernelSyncCall,
  publishKernelEntryBootstrap,
  publishKernelProcessSpec,
  publishKernelSyncApi,
  readKernelSyncApi,
} from './shared-globals.ts';
import { workerInputReader } from './worker-stdin-rpc.ts';
import {
  type WorkerOutputState,
  bindWorkerStdioOutput,
  sealWorkerControl,
  sealWorkerOutput,
  watchWorkerControlClose,
  workerOutputAttestation,
} from './worker-stdio-drain.ts';

const scheduleWorkerMicrotask = globalThis.queueMicrotask.bind(globalThis);

// Legacy re-exports: historical consumers (runtime-js, tests) imported these
// from here. Canonical home is now `shared-globals.ts`; new code SHOULD prefer
// the shared-globals publish/read helpers.
export {
  KERNEL_SYNC_BINARY_CALL_KEY,
  KERNEL_SYNC_CALL_KEY,
  type KernelSyncBinaryCall,
  type KernelSyncCall,
};

/**
 * Stdio + IPC channels passed to the worker. Each is a transferred
 * MessagePort.
 *
 * `ipc` carries the fork-mode IPC channel (ADR-0045) — structured-cloned
 * `{ kind: 'ipc:message', payload }` and `{ kind: 'ipc:disconnect' }`
 * frames between the parent's `WorkerProcessHandle.send` and the child
 * realm's `process.send` / `process.on('message', …)`. The name `stdio`
 * is preserved for ABI continuity; conceptually it's now the wider
 * "kernel-owned ports" struct.
 */
export interface WorkerStdioPorts {
  readonly stdout: MessagePort;
  readonly stderr: MessagePort;
  readonly stdin: MessagePort;
  readonly ipc: MessagePort;
}

/** Entry script descriptor. Either inlined source or a URL to `import()`. */
export type WorkerEntryDescriptor =
  | { readonly kind: 'source'; readonly code: string; readonly sourceUrl: string }
  | {
      readonly kind: 'url';
      readonly url: string;
      /** Entry-scoped higher-runtime metadata; kernel transports it opaquely. */
      readonly bootstrap?: KernelEntryBootstrapEnvelope;
    };

/**
 * Bootstrap payload sent from `kernel.spawn` to a fresh kernel Worker.
 * Transferable fields (`syncRing`, the three `stdio` ports) MUST appear in
 * the parent's `postMessage` transfer list.
 */
export interface WorkerSpawnSpec {
  readonly stdinMode?: 'pull';
  readonly entry: WorkerEntryDescriptor;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
  readonly stdio: WorkerStdioPorts;
  /** Opaque kernel-owned capability for the stdout/stderr terminal cut. */
  readonly outputState: WorkerOutputState;
  readonly syncRing: SharedArrayBuffer;
  /**
   * Per-direction SAB ring payload capacity (ADR-0084 #19). The parent picks
   * it when allocating `syncRing`; the child attaches with the SAME value so
   * both peers compute identical REQ/REP offsets. Defaults to
   * {@link DEFAULT_PAYLOAD_CAPACITY} for backward compatibility when absent.
   * `SabRing.attach` rejects a value inconsistent with `syncRing.byteLength`,
   * so a desynced capacity fails loudly instead of reading the wrong slot.
   */
  readonly payloadCapacity?: number;
  readonly pid: number;
  readonly ppid: number;
  /**
   * Server-process flag (ADR-0144). When `true`, a worker whose entry finishes
   * setup WITHOUT throwing is NOT reaped: the kernel skips the exit message,
   * port close, and `self.close()`, leaving the realm alive (its open ports /
   * timers keep it live) until the parent terminates it. A run-to-completion
   * process (`serve` absent/false) reaps the instant its entry settles, as
   * before. Replaces the `await new Promise<never>(() => {})` keep-alive hack
   * (the ADR-0077 follow-up; the serve-worker gate for ADR-0143 single-store-owner).
   */
  readonly serve?: boolean;
}

/** Init wire message. The parent posts exactly one of these per worker. */
export interface WorkerInitMessage {
  readonly type: 'init';
  readonly spec: WorkerSpawnSpec;
}

/** Exit wire message. The worker posts exactly one of these before close. */
export interface WorkerExitMessage {
  readonly type: 'exit';
  readonly code: number;
  /**
   * Proof the frame came from the worker runtime and not from guest code on
   * the shared worker-global channel — {@link workerOutputAttestation} of the
   * kernel-owned output state, which guests never receive.
   */
  readonly attestation: string;
}

/**
 * Optional pre-entry hook signature. The kernel calls the hook (when
 * registered) right after publishing the {@link KernelProcessSpec} and
 * right before running the user's entry. Hosts that spawn Node-style
 * children register `installNodeRuntime` from `@riftydev/runtime-js` so
 * the user script sees a fully-shaped `globalThis.process`.
 *
 * The hook MAY throw or return readiness. Throw/rejection is treated like any
 * other entry failure: exit 1 with the stack on stderr.
 */
export type KernelPreEntryHook = (spec: WorkerSpawnSpec) => void | Promise<void>;

let preEntryHook: KernelPreEntryHook | null = null;

/**
 * Register the pre-entry hook (ADR-0039). Idempotent — re-registering
 * replaces the previous hook. Pass `null` to unregister (test teardown).
 *
 * The hook MUST be registered before the `'init'` message arrives;
 * runtime-js's `install-process` module side-effects this at module load,
 * and the host's kernel-worker chunk imports `install-process` before
 * `@riftydev/kernel/worker-entry`.
 */
export function setKernelPreEntryHook(hook: KernelPreEntryHook | null): void {
  preEntryHook = hook;
}

/** Test-only accessor — current pre-entry hook value. */
export function getKernelPreEntryHook(): KernelPreEntryHook | null {
  return preEntryHook;
}

/**
 * Optional drain hook (ADR-0152). For a run-to-completion
 * child (`serve` absent/false) that finished its entry top-level WITHOUT
 * throwing, the kernel `await`s this BEFORE reaping — letting the realm drain
 * its event loop (pending timers/immediates/imports) the way real Node exits on
 * "loop empty", not "top-level resolved". Opaque to the kernel: runtime-js
 * registers a refcount-backed implementation. Resolve = drained cleanly; reject
 * = a recorded unhandledrejection or a drain-cap timeout → treated like any
 * entry failure (stderr + exit 1), preserving "no silent stub".
 *
 * NOT awaited for `serve === true` (servers are kept alive by their own
 * ports, never drain-reaped).
 */
export type KernelDrainHook = (spec: WorkerSpawnSpec) => Promise<void>;

let drainHook: KernelDrainHook | null = null;

/** Register the drain hook (idempotent replace; `null` unregisters). */
export function setKernelDrainHook(hook: KernelDrainHook | null): void {
  drainHook = hook;
}

/**
 * The status of a child whose entry threw a non-exit error: Node's fatal status,
 * `exitCode ?? 1` as the fatal's `'exit'` listeners left it. Registered by the
 * runtime; without one (or a value outside 0..255) it is 1.
 */
export type KernelFatalStatusHook = () => number;

let fatalStatusHook: KernelFatalStatusHook | null = null;

/** Register the fatal-status hook (idempotent replace; `null` unregisters). */
export function setKernelFatalStatusHook(hook: KernelFatalStatusHook | null): void {
  fatalStatusHook = hook;
}

function fatalStatus(hook: KernelFatalStatusHook | null | undefined): number {
  try {
    const code = hook?.();
    // No intrinsic a guest can replace: an integer 0..255 is its own `| 0`.
    return typeof code === 'number' && (code | 0) === code && code >= 0 && code <= 255 ? code : 1;
  } catch {
    return 1;
  }
}

/** Test-only accessor — current drain hook value. */
export function getKernelDrainHook(): KernelDrainHook | null {
  return drainHook;
}

/**
 * Higher-layer exit signal: a thrown `Error` with `code === 'RIFTY_PROCESS_EXIT'`
 * and a numeric `exitCode` field maps to the worker's exit code. This is how
 * `runtime-js`'s `installNodeProcessShim` makes `process.exit(N)` propagate
 * out of the entry function — kernel itself stays Node-API-agnostic and
 * just looks for the shape.
 */
const RIFTY_PROCESS_EXIT_CODE = 'RIFTY_PROCESS_EXIT';
interface RiftyProcessExitShape {
  code: typeof RIFTY_PROCESS_EXIT_CODE;
  exitCode: number;
}
function isRiftyProcessExit(err: unknown): err is RiftyProcessExitShape {
  if (typeof err !== 'object' || err === null) return false;
  const candidate = err as { code?: unknown; exitCode?: unknown };
  return candidate.code === RIFTY_PROCESS_EXIT_CODE && typeof candidate.exitCode === 'number';
}

const STDIO_ENCODER = new TextEncoder();

function publishSyncCallShim(ring: SabRing): void {
  const client = new SyncRpcClient(ring);
  const shim: KernelSyncCall = (method, payload) => client.call(method, payload);
  const binaryShim: KernelSyncBinaryCall = (method, payload) => client.callBinary(method, payload);
  publishKernelSyncApi({ call: shim, callBinary: binaryShim });
}

/** {@link KernelProcessSpec.awaitTermination}: the parent's `terminate()` wakes nothing, it ends the thread. */
export function awaitWorkerTermination(): never {
  const cell = new Int32Array(new SharedArrayBuffer(4));
  for (;;) Atomics.wait(cell, 0, 0);
}

function publishProcessSpec(spec: WorkerSpawnSpec): void {
  watchWorkerControlClose(spec.stdio.ipc);
  const out: KernelProcessSpec = {
    awaitTermination: awaitWorkerTermination,
    sealOutput: () => {
      sealWorkerOutput(spec.outputState);
    },
    pid: spec.pid,
    ppid: spec.ppid,
    argv: spec.argv,
    env: spec.env,
    cwd: spec.cwd,
    stdio: {
      stdout: bindWorkerStdioOutput(spec.stdio.stdout, spec.outputState, 'stdout', spec.stdio.ipc),
      stderr: bindWorkerStdioOutput(spec.stdio.stderr, spec.outputState, 'stderr', spec.stdio.ipc),
      stdin: spec.stdio.stdin,
      ...(spec.stdinMode === 'pull' ? { input: workerInputReader(readKernelSyncApi()!) } : {}),
      ipc: spec.stdio.ipc,
    },
  };
  publishKernelProcessSpec(out);
}

async function runEntry(entry: WorkerEntryDescriptor): Promise<void> {
  if (entry.kind === 'url') {
    // Import via an indirectly-eval'd importer so NO bundler's static dynamic-
    // import analysis sees a literal `import(<var>)` here. The kernel is layer-0
    // and bundler-agnostic: a literal variable import() lets a bundler/dev-server
    // inject its OWN client/helper module into this realm (e.g. an HMR ping that
    // never clears) — but this realm must stay a faithful, infra-free process
    // realm: it runs run-to-completion children that drain their event loop, and
    // a stray infra timer would pin the loop forever. The indirect eval is
    // invisible to static import lexers; behaviour is an identical dynamic import.
    // (CSP: this realm already permits eval — see the new AsyncFunction below.)
    // Cost: the eval'd importer carries no source map for this one import call —
    // acceptable, the imported entry is the realm bootstrap (infra), not user code.
    // biome-ignore lint/security/noGlobalEval: indirect eval hides the import() literal from bundler static analysis — intentional, see comment above
    // biome-ignore lint/style/noCommaOperator: (0, eval) is the standard idiom for indirect eval — avoids direct `eval` name which some bundlers still detect
    const indirectImport = (0, eval)('u => import(u)') as (u: string) => Promise<unknown>;
    await indirectImport(entry.url);
    return;
  }
  // Compile via `new AsyncFunction(code)` so top-level await works; append a
  // sourceURL pragma for correct stack traces. Kernel does NOT thread
  // runtime-js's require/module here — higher layer's job via the pre-entry
  // hook (ADR-0039).
  const AsyncFunction = Object.getPrototypeOf(async function noop() {}).constructor as new (
    body: string,
  ) => () => Promise<void>;
  const body = `${entry.code}\n//# sourceURL=${entry.sourceUrl}`;
  const fn = new AsyncFunction(body);
  await fn();
}

function closeWorkerPorts(ports: WorkerStdioPorts): void {
  try {
    ports.stdout.close();
  } catch {
    /* port already closed by parent */
  }
  try {
    ports.stderr.close();
  } catch {
    /* port already closed by parent */
  }
  try {
    ports.stdin.close();
  } catch {
    /* port already closed by parent */
  }
  try {
    ports.ipc.close();
  } catch {
    /* port already closed by parent */
  }
}

/** Outcome of running a worker entry: did it throw, and the resolved exit code. */
export interface WorkerEntryOutcome {
  readonly threw: boolean;
  readonly code: number;
}

/**
 * Realm-independent seam for {@link runEntryLifecycle}: the pieces of the
 * bootstrap that the realm-gated `onMessage` wires in (the registered hooks, the
 * entry runner, and the worker's stderr sink). Extracting them lets the
 * serve-skip / await-drain / reject→exit1 decision be unit-tested without a
 * Worker realm or the COI-gated SAB path (mirrors {@link finalizeWorkerEntry}).
 */
export interface EntryLifecycleDeps {
  readonly preEntryHook: KernelPreEntryHook | null;
  readonly drainHook: KernelDrainHook | null;
  runEntry(entry: WorkerEntryDescriptor): Promise<void>;
  /** Sink for the failure stack/message — the worker's stderr port. */
  writeStderr(bytes: Uint8Array): void;
  /** A non-exit throw's status (absent: 1). */
  readonly fatalStatus?: KernelFatalStatusHook | null;
}

interface InternalEntryLifecycleDeps extends EntryLifecycleDeps {
  readonly prepareEntry?: (spec: WorkerSpawnSpec) => void;
}

/**
 * Run and await the pre-entry hook + entry, drain a run-to-completion child's
 * event loop, and compute the exit outcome — the realm-independent core.
 *
 *  - `serve!==true` child: after the entry resolves, `await`s the drain hook
 *    (when registered) so it exits on loop-empty like Node, not at top-level
 *    resolve. A `serve` child never drains here (kept alive by its ports).
 *  - Any throw — from the pre-entry hook, the entry, OR a drain rejection
 *    (recorded `unhandledrejection` / cap timeout) — is exit 1 + the stack on
 *    stderr (no silent stub), EXCEPT a `RIFTY_PROCESS_EXIT` shape, which carries
 *    its own `process.exit(N)` code with no stderr write.
 */
async function runEntryLifecycleInternal(
  spec: WorkerSpawnSpec,
  deps: InternalEntryLifecycleDeps,
): Promise<WorkerEntryOutcome> {
  let code = 0;
  let threw = false;
  try {
    deps.prepareEntry?.(spec);
    // One publication boundary for every entry lifecycle. URL entries expose
    // their opaque higher-runtime envelope; URL-without-envelope and source
    // entries publish null so stale host/test state cannot cross entries.
    publishKernelEntryBootstrap(spec.entry.kind === 'url' ? (spec.entry.bootstrap ?? null) : null);
    if (deps.preEntryHook !== null) await deps.preEntryHook(spec);
    await deps.runEntry(spec.entry);
    if (spec.serve !== true && deps.drainHook !== null) {
      await deps.drainHook(spec);
    }
  } catch (err) {
    threw = true;
    if (isRiftyProcessExit(err)) {
      code = err.exitCode;
    } else {
      code = fatalStatus(deps.fatalStatus);
      const message = err instanceof Error ? `${err.stack ?? err.message}\n` : `${String(err)}\n`;
      try {
        deps.writeStderr(STDIO_ENCODER.encode(message));
      } catch {
        /* stderr may already be closed */
      }
    }
  }
  return { threw, code };
}

export function runEntryLifecycle(
  spec: WorkerSpawnSpec,
  deps: EntryLifecycleDeps,
): Promise<WorkerEntryOutcome> {
  return runEntryLifecycleInternal(spec, deps);
}

/**
 * Post-entry teardown decision (ADR-0144 — kernel server-process model). A
 * `serve` process that finished its entry WITHOUT throwing stays ALIVE — the
 * realm is kept live by its own open MessagePorts / timers until the parent
 * terminates it — so we skip the exit message, the port close, and
 * `self.close()`. Everything else (a run-to-completion process, or a `serve`
 * entry that THREW during setup — including `process.exit` →
 * `RIFTY_PROCESS_EXIT`) posts the exit message, closes the stdio ports, and
 * closes the realm, exactly as before.
 *
 * Pure + exported so the serve/reap decision is unit-testable without a Worker
 * realm (the full SAB `onMessage` path still needs COI). Replaces the
 * `await new Promise<never>(() => {})` keep-alive hack (ADR-0077 follow-up).
 */
export function finalizeWorkerEntry(
  target: { postMessage(message: unknown): void; close(): void },
  spec: WorkerSpawnSpec,
  outcome: WorkerEntryOutcome,
): void {
  if (spec.serve === true && !outcome.threw) return;
  const exitMessage: WorkerExitMessage = {
    type: 'exit',
    code: outcome.code,
    attestation: workerOutputAttestation(spec.outputState),
  };
  let firstError: unknown;
  const childSealed = sealWorkerOutput(spec.outputState);
  try {
    if (childSealed) {
      sealWorkerControl(spec.outputState, spec.stdio.ipc);
      target.postMessage(exitMessage);
    }
  } catch (error) {
    firstError ??= error;
    try {
      spec.stdio.ipc.postMessage({ kind: 'control:peer-closing' });
    } catch {
      /* original attestation failure remains the actionable error */
    }
  }
  closeWorkerPorts(spec.stdio);
  try {
    target.close();
  } catch (error) {
    firstError ??= error;
  }
  if (firstError !== undefined) throw firstError;
}

/** Bind the realm's native close to one generation-scoped peer-death proof. */
export function installWorkerPeerCloseAttestation(
  target: { postMessage(message: unknown): void; close(): void },
  spec: WorkerSpawnSpec,
): () => void {
  const nativeClose = target.close.bind(target);
  let closing = false;
  target.close = (): void => {
    if (closing) {
      nativeClose();
      return;
    }
    closing = true;
    try {
      if (sealWorkerOutput(spec.outputState)) {
        try {
          spec.stdio.ipc.postMessage({ kind: 'control:peer-closing' });
        } catch {
          target.postMessage({
            type: 'exit',
            code: 1,
            attestation: workerOutputAttestation(spec.outputState),
          } satisfies WorkerExitMessage);
        }
      }
    } finally {
      nativeClose();
    }
  };
  return () => {
    closing = true;
    nativeClose();
  };
}

/**
 * Internal bootstrap entry. Exported (instead of running on import) so the
 * conformance test can drive a stub host without spinning up a full Worker.
 * Phase 2's `kernel.spawn` is responsible for invoking
 * {@link installWorkerEntry} from the actual worker module that Vite emits.
 */
// Module-local declaration keeps the packed public graph self-contained. The
// bootstrap needs only EventTarget, postMessage and close from the Worker realm.
interface DedicatedWorkerGlobalScope extends EventTarget {
  postMessage(message: unknown): void;
  close(): void;
}

const installedTargets = new WeakSet<DedicatedWorkerGlobalScope>();

export function installWorkerEntry(
  target: DedicatedWorkerGlobalScope = self as DedicatedWorkerGlobalScope,
): void {
  if (installedTargets.has(target)) return;
  installedTargets.add(target);
  // Bound before guest code: a guest's replaced `postMessage` never sees the attested exit.
  const postToParent = target.postMessage.bind(target);

  const onMessage = async (ev: MessageEvent): Promise<void> => {
    const msg = ev.data as WorkerInitMessage | undefined;
    if (!msg || msg.type !== 'init') return;
    // Init is one-shot: detach so a stray second message doesn't double-execute.
    target.removeEventListener('message', onMessage as unknown as EventListener);

    const spec = msg.spec;
    const closeAfterExit = installWorkerPeerCloseAttestation(target, spec);
    target.addEventListener('error', (event) => {
      scheduleWorkerMicrotask(() => {
        if (!event.defaultPrevented) sealWorkerOutput(spec.outputState);
      });
    });
    const stderr = bindWorkerStdioOutput(
      spec.stdio.stderr,
      spec.outputState,
      'stderr',
      spec.stdio.ipc,
    );
    // Run pre-entry hook + entry, drain a run-to-completion child's loop, and
    // compute the outcome — the realm-independent core (unit-tested via
    // runEntryLifecycle). ADR-0152: serve workers are kept
    // alive by their ports (never drained here); a drain rejection (recorded
    // unhandledrejection / cap timeout) becomes stderr + exit 1 (no silent stub).
    const outcome = await runEntryLifecycleInternal(spec, {
      prepareEntry: (workerSpec) => {
        const ring = SabRing.attach(
          workerSpec.syncRing,
          workerSpec.payloadCapacity ?? DEFAULT_PAYLOAD_CAPACITY,
        );
        publishSyncCallShim(ring);
        publishProcessSpec(workerSpec);
      },
      preEntryHook,
      drainHook,
      fatalStatus: fatalStatusHook,
      runEntry,
      writeStderr: (bytes) => {
        stderr.write(bytes);
      },
    });

    // ADR-0144: a `serve` worker that finished setup cleanly stays alive; every
    // other case posts exit + closes the realm. (Lets the parent observe exit
    // before the realm dies.)
    finalizeWorkerEntry(
      {
        postMessage: postToParent,
        close: closeAfterExit,
      },
      spec,
      outcome,
    );
  };

  target.addEventListener('message', onMessage as unknown as EventListener);
}

// Auto-install when loaded as a real Worker: `self` is a
// DedicatedWorkerGlobalScope (has `postMessage`, lacks `window`).
declare const WorkerGlobalScope: { prototype: object } | undefined;
const isWorkerRealm =
  typeof WorkerGlobalScope !== 'undefined' &&
  typeof (globalThis as unknown as { postMessage?: unknown }).postMessage === 'function' &&
  typeof (globalThis as unknown as { window?: unknown }).window === 'undefined';

if (isWorkerRealm) {
  installWorkerEntry();
}
