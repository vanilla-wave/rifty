/**
 * Event-loop keepalive for run-to-completion child realms
 * ADR-0152. A libuv-style refcount of handles that keep the
 * loop alive (timers/immediates/pending dynamic imports). `awaitDrain` resolves
 * once the count hits zero — the kernel drain seam (ADR-0039) awaits it before
 * reaping, so a child exits on "loop empty" like Node, not at top-level resolve.
 *
 * Loud-fail (no silent stub): a recorded `unhandledrejection` rejects the drain
 * (→ stderr + exit 1: the process's fatal terminal, else the kernel's); a
 * never-draining loop rejects with a self-explanatory cap error rather than
 * hanging the worker forever. The cap is a SAFETY-NET, not a faithfulness
 * feature (Node has no cap) — generous + loud + documented (see ADR + compat
 * matrix).
 */

import { setKernelDrainHook, setKernelFatalStatusHook } from '@riftydev/kernel';
import { projectFatalEvalRejection } from '../builtins/fatal-report.ts';
import {
  dispatchUncaughtException,
  dispatchUnhandledRejection,
  isDrainOnlyNodeProcess,
  isRiftyProcessExit,
  leaveNodeProcessFatalReport,
  nodeFatalReportInstalled,
  readActiveProcessFatalStatus,
  readNodeProcessTerminal,
  takeNodeProcessExitSignal,
  takeUndispatchedRethrow,
  terminateFatal,
  terminateFatalToParent,
} from '../builtins/process-lifecycle-events.ts';

const PromiseConstructorPrimordial = Promise;
const promiseResolvePrimordial = Promise.resolve;
const promiseThenPrimordial = Promise.prototype.then;
const reflectApplyPrimordial = Reflect.apply;

interface KeepaliveState {
  refCount: number;
  rejection: { reason: unknown; origin: NodeEvalTerminalOrigin } | null;
  nodeEvalLifecycle: NodeEvalLifecycleRecord | null;
  nodeEvalDrainOwner: object | null;
  nodeEvalDirectTerminalPending: boolean;
  readonly hostSetTimeout: typeof globalThis.setTimeout;
}

export interface NodeEvalDrainLifecycle {
  beforeExit(): void | Promise<void>;
  projectUnhandled(reason: unknown, origin: NodeEvalUnhandledOrigin): unknown;
  terminateUnhandled(reason: unknown, origin: NodeEvalTerminationOrigin): unknown;
}

export type NodeEvalUnhandledOrigin = 'rejection' | 'uncaught-error';
export type NodeEvalTerminationOrigin = NodeEvalUnhandledOrigin | 'lifecycle-failure';
type NodeEvalTerminalOrigin = NodeEvalUnhandledOrigin | 'explicit-exit';

interface NodeEvalLifecycleRecord {
  readonly lifecycle: NodeEvalDrainLifecycle;
  flush: Promise<void> | null;
  terminalClaimed: boolean;
  pendingTerminal: NodeEvalPendingTerminal | null;
}

type NodeEvalPendingTerminal =
  | {
      readonly kind: 'explicit-exit';
      readonly reason: unknown;
      readonly onFlushed: () => unknown;
    }
  | {
      readonly kind: 'unhandled';
      readonly reason: unknown;
      readonly origin: NodeEvalUnhandledOrigin;
    };

const KEEPALIVE_STATE = Symbol.for('rifty.runtime-js.event-loop-keepalive.v1');

/** The realm at load: `globalThis` is a binding guest code can rebind around a call. */
const realm = globalThis as typeof globalThis & { [KEEPALIVE_STATE]?: KeepaliveState };

/** The realm's one state; created at load, before guest code, and read only from here after. */
function createKeepaliveState(): KeepaliveState {
  if (realm[KEEPALIVE_STATE] === undefined) {
    Object.defineProperty(realm, KEEPALIVE_STATE, {
      value: {
        refCount: 0,
        rejection: null,
        nodeEvalLifecycle: null,
        nodeEvalDrainOwner: null,
        nodeEvalDirectTerminalPending: false,
        // awaitDrain MUST use the host timer, not installTimerGlobals' ref-counted
        // wrapper. Store the first bundle's capture on the realm so later
        // node-entry chunks share both the counter and the original timer.
        hostSetTimeout: realm.setTimeout.bind(realm),
      } satisfies KeepaliveState,
      configurable: false,
      enumerable: false,
      writable: false,
    });
  }
  return realm[KEEPALIVE_STATE] as KeepaliveState;
}
// Created later, at a first `ref()`, the slot could be a guest's accessor and its creation ran
// `Object.defineProperty`/`bind` inside post-guest paths (a hold).
const STATE = createKeepaliveState();
const keepaliveState = (): KeepaliveState => STATE;

/** Increment the active-handle count (timer/immediate/import scheduled). */
export function ref(): void {
  keepaliveState().refCount += 1;
}

/** Decrement the active-handle count (handle fired/cleared/settled). Floors at 0. */
export function unref(): void {
  const state = keepaliveState();
  if (state.refCount > 0) state.refCount -= 1;
}

/** Current active-handle count. */
export function activeRefs(): number {
  return keepaliveState().refCount;
}

/** Record the first unhandled rejection so `awaitDrain` surfaces it loudly. */
export function recordRejection(
  reason: unknown,
  origin: NodeEvalUnhandledOrigin = 'rejection',
): void {
  if (beginNodeEvalUnhandled(reason, origin)) return;
  const state = keepaliveState();
  if (currentRejection(state) === null) state.rejection = { reason, origin };
}

/** A serialized invocation reports this failure once; live handles and eval lifecycle remain. */
export function takeUnhandledRejection(): { readonly reason: unknown } | null {
  const state = keepaliveState();
  const rejection = currentRejection(state);
  state.rejection = null;
  return rejection;
}

/**
 * The recorded rejection, unless it is an exit signal reported as a rejection
 * that is not this invocation's terminal: a reused process (no-COI) may record
 * an earlier invocation's late exit-signal rejection before it is reset; it is
 * dropped. An eval-owned explicit exit is never stale.
 */
function currentRejection(state: KeepaliveState): KeepaliveState['rejection'] {
  const rejection = state.rejection;
  if (
    rejection !== null &&
    rejection.origin !== 'explicit-exit' &&
    isRiftyProcessExit(rejection.reason) &&
    readNodeProcessTerminal() !== rejection.reason
  ) {
    state.rejection = null;
    return null;
  }
  return rejection;
}

/** Install the one eval invocation's deferred print/error work into the existing drain. */
export function registerNodeEvalDrainLifecycle(lifecycle: NodeEvalDrainLifecycle): void {
  const state = keepaliveState();
  if (state.nodeEvalLifecycle !== null) {
    throw new Error('node eval drain lifecycle is already registered');
  }
  state.nodeEvalLifecycle = {
    lifecycle,
    flush: null,
    terminalClaimed: false,
    pendingTerminal: null,
  };
}

function flushNodeEvalDrainLifecycle(record: NodeEvalLifecycleRecord): Promise<void> {
  startNodeEvalFlush(record);
  const flush = record.flush as Promise<void>;
  const clear = (): void => {
    const state = keepaliveState();
    if (state.nodeEvalLifecycle === record) state.nodeEvalLifecycle = null;
  };
  // Keep the terminal claim through asynchronous printing, until its consumer owns the result.
  void reflectApplyPrimordial(promiseThenPrimordial, flush, [clear, clear]);
  return flush;
}

/** Starts `record.flush` once; true = `beforeExit` returned at once with nothing left to flush. */
function startNodeEvalFlush(record: NodeEvalLifecycleRecord): boolean {
  if (record.flush !== null) return false;
  let resolveFlush!: () => void;
  let rejectFlush!: (reason: unknown) => void;
  record.flush = new PromiseConstructorPrimordial<void>((resolve, reject) => {
    resolveFlush = resolve;
    rejectFlush = reject;
  });
  let beforeExit: void | Promise<void>;
  try {
    beforeExit = record.lifecycle.beforeExit();
  } catch (error) {
    rejectFlush(error);
    return false;
  }
  if (beforeExit === undefined) {
    resolveFlush();
    return true;
  }
  let settled: Promise<void>;
  try {
    settled = reflectApplyPrimordial(promiseResolvePrimordial, PromiseConstructorPrimordial, [
      beforeExit,
    ]) as Promise<void>;
  } catch (error) {
    rejectFlush(error);
    return false;
  }
  void reflectApplyPrimordial(promiseThenPrimordial, settled, [resolveFlush, rejectFlush]);
  return false;
}

/**
 * Own a post-evaluation `process.exit`: the active drain flushes + rejects with
 * the exit sentinel, while a served/no-drain eval flushes before its caller
 * sends the physical exit control. `direct` (a Worker the kernel ends on that
 * control): a flush done at once sends it now, inside `exit()`, as Node's.
 */
export function beginNodeEvalExplicitExit(
  reason: unknown,
  onFlushed: () => unknown,
  direct = false,
): boolean {
  const state = keepaliveState();
  const record = state.nodeEvalLifecycle;
  if (record === null) return false;
  if (record.terminalClaimed) return true;
  record.terminalClaimed = true;
  const pending = { kind: 'explicit-exit', reason, onFlushed } satisfies NodeEvalPendingTerminal;
  record.pendingTerminal = pending;
  state.rejection = { reason, origin: 'explicit-exit' };
  if (direct) {
    if (startNodeEvalFlush(record)) {
      if (state.nodeEvalLifecycle === record) state.nodeEvalLifecycle = null;
      state.nodeEvalDirectTerminalPending = true;
      settleNodeEvalExplicitExit(state, record, pending);
      return true;
    }
    // A failed or asynchronous print still belongs to the drain (or its serve handoff).
    // Observe rejection now, before the next task takes the very same promise.
    if (state.nodeEvalDrainOwner !== null) {
      void reflectApplyPrimordial(promiseThenPrimordial, record.flush, [undefined, () => {}]);
    }
  }
  if (state.nodeEvalDrainOwner !== null) return true;
  completeNodeEvalTerminalWithoutDrain(state, record, pending);
  return true;
}

function completeNodeEvalTerminalWithoutDrain(
  state: KeepaliveState,
  record: NodeEvalLifecycleRecord,
  pending: NodeEvalPendingTerminal,
): void {
  // No control port (an in-process host) = no physical direct terminal: the
  // claim stays pending, and the drain the host opens next settles with it.
  if (state.nodeEvalDirectTerminalPending || isDrainOnlyNodeProcess()) return;
  state.nodeEvalDirectTerminalPending = true;
  const flush = flushNodeEvalDrainLifecycle(record);
  void reflectApplyPrimordial(promiseThenPrimordial, flush, [
    () => {
      if (pending.kind === 'explicit-exit') {
        settleNodeEvalExplicitExit(state, record, pending);
        return;
      }
      terminateNodeEvalWithoutDrain(state, record, pending.reason, pending.origin);
    },
    (error: unknown) => terminateNodeEvalWithoutDrain(state, record, error, 'lifecycle-failure'),
  ]);
}

function settleNodeEvalExplicitExit(
  state: KeepaliveState,
  record: NodeEvalLifecycleRecord,
  pending: Extract<NodeEvalPendingTerminal, { readonly kind: 'explicit-exit' }>,
): void {
  try {
    const terminal = pending.onFlushed();
    if (!isRiftyProcessExit(terminal)) {
      throw new Error('node eval explicit exit callback did not terminate the process');
    }
    state.rejection = { reason: terminal, origin: 'explicit-exit' };
  } catch (error) {
    terminateNodeEvalWithoutDrain(state, record, error, 'lifecycle-failure');
  }
}

function throwOutsideLifecycle(error: unknown): void {
  keepaliveState().hostSetTimeout(() => {
    throw error;
  }, 0);
}

function terminateNodeEvalWithoutDrain(
  state: KeepaliveState,
  record: NodeEvalLifecycleRecord,
  reason: unknown,
  origin: NodeEvalTerminationOrigin,
): void {
  let projected: unknown;
  try {
    projected =
      origin === 'lifecycle-failure' ? reason : record.lifecycle.projectUnhandled(reason, origin);
  } catch (error) {
    terminateNodeEvalWithoutDrain(state, record, error, 'lifecycle-failure');
    return;
  }
  try {
    const terminal = record.lifecycle.terminateUnhandled(projected, origin);
    if (!isRiftyProcessExit(terminal)) {
      throw new Error('node eval lifecycle terminator did not terminate the process');
    }
    state.rejection = { reason: terminal, origin: 'explicit-exit' };
  } catch (error) {
    if (origin !== 'lifecycle-failure') {
      terminateNodeEvalWithoutDrain(state, record, error, 'lifecycle-failure');
      return;
    }
    throwOutsideLifecycle(error);
  }
}

/** Claim the first post-evaluation error/rejection and flush before it terminates. */
export function beginNodeEvalUnhandled(reason: unknown, origin: NodeEvalUnhandledOrigin): boolean {
  const state = keepaliveState();
  const record = state.nodeEvalLifecycle;
  if (record === null || isRiftyProcessExit(reason)) return false;
  if (record.terminalClaimed) return true;
  record.terminalClaimed = true;
  const pending = { kind: 'unhandled', reason, origin } satisfies NodeEvalPendingTerminal;
  record.pendingTerminal = pending;
  state.rejection = { reason, origin };
  if (state.nodeEvalDrainOwner !== null) return true;
  completeNodeEvalTerminalWithoutDrain(state, record, pending);
  return true;
}

/** Test-only: reset module state between cases. */
export function resetKeepalive(): void {
  const state = keepaliveState();
  state.refCount = 0;
  state.rejection = null;
  state.nodeEvalLifecycle = null;
  state.nodeEvalDrainOwner = null;
  state.nodeEvalDirectTerminalPending = false;
}

/**
 * Release a pending eval drain after a listened port wins the run-vs-serve
 * decision. The drain's identity check makes its later queued tick inert; the
 * live lifecycle remains registered for a served terminal to flush exactly once.
 */
export function releaseNodeEvalDrainOwnership(): void {
  const state = keepaliveState();
  if (state.nodeEvalDrainOwner === null) return;
  state.nodeEvalDrainOwner = null;
  const record = state.nodeEvalLifecycle;
  if (record?.pendingTerminal !== null && record?.pendingTerminal !== undefined) {
    completeNodeEvalTerminalWithoutDrain(state, record, record.pendingTerminal);
  }
}

/** Generous default cap — a safety-net against a genuine hang/leak, not Node parity. */
export const DEFAULT_DRAIN_CAP_MS = 30_000;

export interface DrainOptions {
  capMs?: number;
  /** Additional caller-owned handles (e.g. listening ports) that keep this realm alive. */
  hasRef?: () => boolean;
  /** Schedule a check on the MACROTASK queue (seam for tests; defaults to setTimeout 0). */
  scheduleMacrotask?: (cb: () => void) => void;
  /** Monotonic clock (seam for tests; defaults to performance.now). */
  now?: () => number;
  /** The program's entry still evaluates: the cap counts from its end (`drainProgramEntry`). */
  entryPending?: () => boolean;
}

/**
 * Resolve once the event loop has drained (refCount→0), reject on a recorded
 * rejection, with the active process's exit terminal, or once `capMs` elapses
 * without draining.
 *
 * The first check runs on the MACROTASK queue so all pending microtasks (e.g. a
 * detached `import(...).then(run)` chain whose loader reads are microtask-driven)
 * complete before refCount is first sampled — that is what makes the prettier-
 * class detached promise reach `run()` before the realm is reaped.
 */
export function awaitDrain(opts: DrainOptions = {}): Promise<void> {
  const initialState = keepaliveState();
  if (initialState.nodeEvalDirectTerminalPending) {
    // A direct terminal already owns print + diagnostic/control. Resolving or
    // rejecting here would let a later run-vs-serve drain terminate it twice.
    return new PromiseConstructorPrimordial<void>(() => {});
  }
  const nodeEvalDrainLease = initialState.nodeEvalLifecycle === null ? null : {};
  if (nodeEvalDrainLease !== null) initialState.nodeEvalDrainOwner = nodeEvalDrainLease;
  const capMs = opts.capMs ?? DEFAULT_DRAIN_CAP_MS;
  const schedule =
    opts.scheduleMacrotask ??
    ((cb: () => void) => {
      keepaliveState().hostSetTimeout(cb, 0);
    });
  const now = opts.now ?? (() => performance.now());
  let start = now();
  return new PromiseConstructorPrimordial<void>((resolve, reject) => {
    let terminal = false;
    let idleConfirmed = false;
    const finish = (
      outcome:
        | { readonly kind: 'resolved' }
        | {
            readonly kind: 'rejected';
            readonly reason: unknown;
            readonly origin: NodeEvalTerminalOrigin;
          },
    ): void => {
      if (terminal) return;
      terminal = true;
      const state = keepaliveState();
      if (nodeEvalDrainLease !== null && state.nodeEvalDrainOwner !== nodeEvalDrainLease) {
        resolve();
        return;
      }
      if (state.nodeEvalDrainOwner === nodeEvalDrainLease) {
        state.nodeEvalDrainOwner = null;
      }
      const record = state.nodeEvalLifecycle;
      if (record !== null) record.terminalClaimed = true;
      const lifecycle = record?.lifecycle;
      const beforeExit = record === null ? undefined : flushNodeEvalDrainLifecycle(record);
      const settled = reflectApplyPrimordial(
        promiseResolvePrimordial,
        PromiseConstructorPrimordial,
        [beforeExit],
      ) as Promise<void>;
      void reflectApplyPrimordial(promiseThenPrimordial, settled, [
        () => {
          try {
            if (outcome.kind === 'resolved') resolve();
            else {
              const projected =
                outcome.origin === 'explicit-exit'
                  ? outcome.reason
                  : (lifecycle?.projectUnhandled(outcome.reason, outcome.origin) ?? outcome.reason);
              // The isolate's Node report prints a thrown non-Error as itself;
              // main's text elsewhere.
              reject(
                nodeFatalReportInstalled() || projected instanceof Error
                  ? projected
                  : new Error(String(projected)),
              );
            }
          } catch (error) {
            reject(error);
          }
        },
        reject,
      ]);
    };
    const tick = (): void => {
      const state = keepaliveState();
      if (nodeEvalDrainLease !== null && state.nodeEvalDrainOwner !== nodeEvalDrainLease) {
        terminal = true;
        resolve();
        return;
      }
      const rejection = currentRejection(state);
      if (rejection !== null) {
        finish({ kind: 'rejected', reason: rejection.reason, origin: rejection.origin });
        return;
      }
      // ADR-0445: the process's first terminal ends its loop in-realm, as the
      // control port ends a kernel child; no later task runs as that process.
      const exited = readNodeProcessTerminal();
      if (exited !== null) {
        finish({ kind: 'rejected', reason: exited, origin: 'explicit-exit' });
        return;
      }
      if (state.refCount <= 0 && !opts.hasRef?.()) {
        // ADR-0445 rule 7: Chromium queues `unhandledrejection` as its own task,
        // possibly behind this sample — settle only when the next host task
        // still sees zero refs and no rejection.
        if (idleConfirmed) {
          finish({ kind: 'resolved' });
          return;
        }
        idleConfirmed = true;
        schedule(tick);
        return;
      }
      idleConfirmed = false;
      if (opts.entryPending?.()) start = now();
      if (now() - start > capMs) {
        if (state.nodeEvalDrainOwner === nodeEvalDrainLease) {
          state.nodeEvalDrainOwner = null;
        }
        reject(
          new Error(
            `child realm exceeded keepalive drain cap (${capMs}ms) — suspected hang or leaked handle (${state.refCount} active ref(s))`,
          ),
        );
        return;
      }
      schedule(tick);
    };
    schedule(tick);
  });
}

/**
 * A program entry's loop (ADR-0594): the drain runs from launch and the entry's
 * evaluation is no handle (Node's import job holds the loop only through the work it
 * starts). Resolves once drained — the entry settled, or stalled: its natural exit
 * reports that — and rejects with the entry's error, else the drain's.
 */
export function drainProgramEntry(entry: Promise<void>, opts: DrainOptions = {}): Promise<void> {
  let pending = true;
  return new PromiseConstructorPrimordial<void>((resolve, reject) => {
    // Guest code ran inside `entry`'s launch: no lookup on a promise it can reach.
    void reflectApplyPrimordial(promiseThenPrimordial, entry, [
      () => {
        pending = false;
      },
      (error: unknown) => {
        pending = false;
        reject(error);
      },
    ]);
    const drained = awaitDrain({ ...opts, entryPending: () => pending });
    void reflectApplyPrimordial(promiseThenPrimordial, drained, [resolve, reject]);
  });
}

interface RejectionEventLike {
  reason: unknown;
  promise?: unknown;
  preventDefault?(): void;
}
interface RejectionTarget {
  addEventListener(type: 'unhandledrejection', cb: (ev: RejectionEventLike) => void): void;
}

interface ErrorEventLike {
  readonly error?: unknown;
  readonly message?: unknown;
  readonly defaultPrevented?: boolean;
  preventDefault?(): void;
}
interface ErrorTarget {
  addEventListener(type: 'error', cb: (ev: ErrorEventLike) => void): void;
}

/**
 * A realm-uncaught error (ADR-0445): process listeners first; unhandled → the
 * eval terminal claim, else the default Worker report. True = cancel the report.
 * `guestValue`: the host knows it is no exit signal, so its brand is not read (guest getters).
 */
export function handleRealmUncaughtError(reason: unknown, guestValue = false): boolean {
  if (!guestValue && takeNodeProcessExitSignal(reason)) return true;
  if (!takeUndispatchedRethrow(reason)) {
    const { kind } = dispatchUncaughtException(reason, 'uncaughtException', undefined, guestValue);
    if (kind === 'handled' || kind === 'exited') return true;
  }
  // A worker thread's goes to its parent's 'error' on the exit's port, ahead of the exit.
  if (terminateFatalToParent(reason) !== null) return true;
  return beginNodeEvalUnhandled(reason, 'uncaught-error');
}

/**
 * A realm-unhandled rejection (ADR-0445): process listeners first; unhandled →
 * the eval terminal claim, else the fatal terminal runs now (stderr, one exit
 * request) and the drain settles with its exit signal. True = cancel the
 * browser report. An exit signal is never dispatched: the drain carries its code.
 */
export function handleRealmUnhandledRejection(reason: unknown, promise: unknown): boolean {
  // An exit signal requested its exit when thrown; one that is not this run's
  // terminal belongs to an earlier invocation of a reused process (no-COI) and
  // must not end the current one. Node's exit() never rejects anything.
  if (isRiftyProcessExit(reason) && readNodeProcessTerminal() !== reason) return true;
  const outcome = isRiftyProcessExit(reason) ? null : dispatchUnhandledRejection(reason, promise);
  if (outcome?.kind === 'handled' || outcome?.kind === 'exited') return true;
  // Node's fatal reason: an `Error` as is, any other value wrapped as
  // `UnhandledPromiseRejection` by the dispatch.
  const fatalReason =
    outcome?.kind === 'unhandled' && nodeFatalReportInstalled() ? outcome.error : reason;
  if (beginNodeEvalUnhandled(fatalReason, 'rejection')) return true;
  // No claim: past an eval's drain (a natural exit's 'exit' listeners) it still decorates.
  const fatal =
    outcome?.kind === 'unhandled'
      ? terminateFatal(
          readNodeProcessTerminal() === null
            ? projectFatalEvalRejection(outcome.error)
            : outcome.error,
        )
      : null;
  recordRejection(fatal ?? reason);
  // A current exit signal still settles the drain, but is never a guest error.
  return isRiftyProcessExit(reason) || fatal !== null;
}

export function installUnhandledErrorTrap(
  target: ErrorTarget = self as unknown as ErrorTarget,
): void {
  target.addEventListener('error', (event) => {
    const reason =
      'error' in event
        ? event.error
        : typeof event.message === 'string'
          ? new Error(event.message)
          : new Error('Worker terminated by an uncaught error');
    if (handleRealmUncaughtError(reason)) return void event.preventDefault?.();
    leaveNodeProcessFatalReport(reason, () => event.defaultPrevented === true);
  });
}

/**
 * Trap async unhandled rejections in the worker realm. A try/catch around the
 * entry CANNOT see an async rejection (it's not thrown synchronously); this
 * listener is the only way to make a detached `promise.then` that rejects fail
 * LOUDLY.
 *
 * Eval claims are controlled terminal paths: print flushes before the drain or
 * served-worker fallback emits the diagnostic and exit. Other realms run the
 * process's fatal terminal at once (ADR-0445 rule 3); a realm without a process
 * keeps default reporting while its run-to-completion drain records the reason.
 */
export function installUnhandledRejectionTrap(
  target: RejectionTarget = self as unknown as RejectionTarget,
): void {
  target.addEventListener('unhandledrejection', (ev: RejectionEventLike) => {
    if (handleRealmUnhandledRejection(ev.reason, ev.promise)) ev.preventDefault?.();
  });
}

/**
 * Install the full keepalive surface in a worker realm: the unhandledrejection
 * trap + register the kernel drain hook (the kernel awaits it for
 * run-to-completion children only). Call once during the worker bootstrap,
 * alongside the process-shim install.
 */
export function installEventLoopKeepalive(): void {
  installUnhandledRejectionTrap();
  installUnhandledErrorTrap();
  setKernelDrainHook(() => awaitDrain());
  // A kernel child's entry throw ends with Node's fatal status, not always 1.
  setKernelFatalStatusHook(readActiveProcessFatalStatus);
}
