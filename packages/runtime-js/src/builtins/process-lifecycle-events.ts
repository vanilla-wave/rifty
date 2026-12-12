/**
 * Node process lifecycle (ADR-0445): uncaught errors/unhandled rejections reach the realm's active
 * `NodeProcess` listeners before any terminal path (Node v24); `exit()` keeps `_exiting`, one
 * `'exit'` emission. Callers in another bundle reach the state via the `Symbol.for` slot.
 */
import { kEnhanceStackBeforeInspector, primordials, setProcessEndingProbe } from '@riftydev/io';
import { defineData } from '../internal/primordial-error.ts';
import { endUnsettledEntry } from './entry-unsettled-await.ts';
import { FATAL_TRAILER, formatFatalReport, formatFatalStack } from './fatal-report.ts';
import { completeSubmittedIo } from './fs-io-submitted.ts';
import { readActiveNodeProcess } from './process-bootstrap-identity.ts';
import { toUint8ExitCode } from './process-exit-code.ts';
import { callReallyExit } from './process-really-exit.ts';

const NODE_PROCESS_LIFECYCLE = Symbol.for('rifty.runtime-js.process-lifecycle.v1');
const UNDISPATCHED_RETHROW = Symbol.for('rifty.runtime-js.process-undispatched-rethrow.v1');
const RIFTY_PROCESS_EXIT = 'RIFTY_PROCESS_EXIT';

const objectGetPrototypeOf = Object.getPrototypeOf;
const objectGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
const objectHasOwn = Object.hasOwn;
const reflectApply = Reflect.apply;
const arrayIsArray = Array.isArray;
const functionToString = Function.prototype.toString;
const symbolToString = Symbol.prototype.toString;
const bigintToString = BigInt.prototype.toString;
const objectPrototypeToString = Object.prototype.toString;
const errorPrototypeToString = Error.prototype.toString;
const dateGetTime = Date.prototype.getTime;
const regexpSourceGetter = objectGetOwnPropertyDescriptor(RegExp.prototype, 'source')?.get;
const queueMicrotaskPrimordial = globalThis.queueMicrotask.bind(globalThis);

export type UncaughtOrigin = 'uncaughtException' | 'unhandledRejection';
/**
 * `handled`: a listener took it. `unhandled`: no listener; the fatal `'exit'` ran
 * for `error`. `exited`: an `exit()`/exit-7 terminal owns it.
 */
export type LifecycleDispatch =
  | { readonly kind: 'handled' | 'no-process' }
  | { readonly kind: 'unhandled'; readonly error: unknown }
  | { readonly kind: 'exited'; readonly signal: RiftyProcessExitSignal };

const HANDLED = { kind: 'handled' } as const;
const NO_PROCESS = { kind: 'no-process' } as const;

export interface RiftyProcessExitSignal extends Error {
  readonly code: typeof RIFTY_PROCESS_EXIT;
  readonly exitCode: number;
}

export function isRiftyProcessExit(value: unknown): value is RiftyProcessExitSignal {
  try {
    return (
      typeof value === 'object' &&
      value !== null &&
      (value as { readonly code?: unknown }).code === RIFTY_PROCESS_EXIT &&
      typeof (value as { readonly exitCode?: unknown }).exitCode === 'number'
    );
  } catch {
    // A guest's value that cannot be read (a revoked Proxy, a throwing getter) is none of ours.
    return false;
  }
}

/** A realm report's guest answer: canceled? Read once its dispatch is over (`settleReports`). */
type ReportCanceled = () => boolean;

interface LifecycleEmitter {
  emit(event: string, ...args: unknown[]): boolean;
}

export interface NodeProcessExitHost {
  readonly process: LifecycleEmitter;
  readExitCode(): number | undefined;
  /** The validating `exitCode` setter. */
  writeExitCode(value: unknown): void;
  writeStderr(text: string): void;
  /**
   * Request the kernel exit for `signal` (eval-owned or control port; the port sends once).
   * `explicit`: Node's `exit()`, which never returns — a host that can, does not.
   */
  requestExit(signal: RiftyProcessExitSignal, explicit: boolean): void;
  /** A control port can carry the exit; without one only the drain ends the process. */
  hasExitControl(): boolean;
  /** Only a kernel child whose explicit end request reached the control port. */
  explicitExitSent(): boolean;
  /** A worker thread's: posts its fatal error to the parent's `'error'` (Node prints nothing). */
  fatalToParent?(): ((error: unknown) => void) | null;
  /** `exiting` changed: an end began, or one was called off. */
  exitingChanged?(exiting: boolean): void;
}

/**
 * One process's exit state. `exiting` is rifty's own (the process is ending: no queue
 * of its runs); `_exiting` is Node's guest-visible flag, read where Node reads it
 * (`exit()`, the fatal handler, `nextTick`) — a guest may write it, as in Node.
 *
 * Member notes sit here: a comment inside a class ships in the isolate guest's bundle.
 * - `alreadyDead`: an unwinding kernel child's queued work cannot manufacture a realm report
 *   after reallyExit. Natural or called-off exits still report. Only a drain-only host stops at
 *   the first fatal itself (a throw during its report still needs delivery on a control port).
 * - `exiting`: an `exit()`, a fatal or a natural exit has begun — rifty's own state.
 * - `nodeExiting`: the slot behind `process._exiting` (its setter coerces); `#claimNodeExiting`
 *   is Node's `if (!process._exiting) { process._exiting = true; … }`, through the property.
 * - `beginNatural` (Node `EmitProcessExitInternal`): the field set directly, `'exit'` emitted
 *   unless the end already began, no terminal; the pool is joined before and after the
 *   listeners, where `exit()` joins it — an fs call queued after them is not completed.
 * - `terminateAsIs`: the status as it stands with no `'exit'`, `exitCode ?? fallback` (0 after a
 *   natural exit's drain, 1 in a fatal handler); once a fatal began, always its status.
 * - `beginFatal` writes 1 before anything that can throw, so no code set earlier is the fatal's
 *   status; `fatalStatus` is `exitCode ?? 1` as its `'exit'` listeners left it, null before one.
 *   It joins the pool itself: hosts that print the report never reach `#terminate`.
 *   The first fatal's stays: a second uncaught error finds Node's process gone (`dispatch*`).
 * - `forgetFatal`: a new entry on a reused process is another program; its fatal is its first.
 * - `openReport`: an uncaught error's report left to the browser, which a guest may cancel (ADR-0340).
 *   `settleReports` reads them after the dispatch (a microtask, or the next uncaught dispatch); the
 *   fatal is called off once all were canceled and the first was its own error's. Begun before the
 *   guest's listeners, not decided after them: Node's fatal `'exit'` precedes every job queued before
 *   the throw, and those run ahead of any microtask the dispatch queues (#635 round 4).
 * - `exitThrew`: an `exit()` whose `'exit'` listener threw has not ended the process (Node never
 *   reaches `reallyExit`); `takeExitSignal` re-ends it when rifty takes that very value for its exit
 *   signal (backlog/runtime-js/forgeable-process-exit-brand). No guest value is read for either.
 * - `afterReport`: Node reads the status after its report, whose own guest code (a
 *   `prepareStackTrace` hook) may set it; what ran since the `'exit'` listeners may not.
 */
export class NodeProcessExit {
  readonly #host: NodeProcessExitHost;
  #exiting = false;
  #nodeExiting = false;
  /** The first requested terminal: after it the process is gone for Node. */
  #terminal: RiftyProcessExitSignal | null = null;
  /** `exitCode` as the fatal `'exit'` listeners left it; null before `beginFatal`. */
  #fatalExitCode: { readonly value: number | undefined } | null = null;
  /** The begun fatal's error, `exiting` before it, and its realm reports still open (`openReport`). */
  #fatalFor: {
    readonly error: unknown;
    readonly exiting: boolean;
    open: ReportCanceled[];
    stands: boolean | null;
  } | null = null;
  /** The value an `exit()`'s throwing `'exit'` listener threw (`takeExitSignal`). */
  #exitThrew: { readonly error: unknown } | null = null;
  #reallyExits = 0;

  constructor(host: NodeProcessExitHost) {
    this.#host = host;
  }

  get exiting(): boolean {
    return this.#exiting;
  }

  #setExiting(exiting: boolean): void {
    if (this.#exiting === exiting) return;
    this.#exiting = exiting;
    this.#host.exitingChanged?.(exiting);
  }

  get fatalStatus(): number | null {
    return this.#fatalExitCode === null ? null : (this.#fatalExitCode.value ?? 1);
  }

  get nodeExiting(): boolean {
    return this.#nodeExiting;
  }

  set nodeExiting(value: unknown) {
    this.#nodeExiting = !!value;
  }

  #claimNodeExiting(): boolean {
    const process = this.#host.process as unknown as Record<string, unknown>;
    if (process._exiting) return false;
    process._exiting = true;
    return true;
  }

  /** The first requested terminal; null while the process lives. */
  get terminal(): RiftyProcessExitSignal | null {
    return this.#terminal;
  }

  get hasExitControl(): boolean {
    return this.#host.hasExitControl();
  }

  get alreadyDead(): boolean {
    return this.#host.explicitExitSent() || (this.fatalStatus !== null && !this.hasExitControl);
  }

  /** Node `per_thread.js` `exit()`: a guest `reallyExit` that never ends it calls the end off. */
  exit(hasCode: boolean, code: unknown): undefined {
    if (hasCode) this.#host.writeExitCode(code);
    const wasExiting = this.#exiting;
    this.#setExiting(true);
    if (this.#claimNodeExiting()) {
      completeSubmittedIo(); // Node's pool has finished what was submitted before 'exit' listeners.
      try {
        this.#host.process.emit('exit', this.#host.readExitCode() ?? 0);
      } catch (error) {
        // Unless the listener ended it otherwise (a nested `exit()`, a fatal it reported).
        if (this.#terminal === null && this.#fatalExitCode === null) {
          this.#setExiting(wasExiting);
          this.#exitThrew = { error };
        }
        throw error;
      }
    }
    const ended = this.#reallyExits;
    try {
      return callReallyExit(this.#host.process);
    } finally {
      if (this.#reallyExits === ended && this.#fatalExitCode === null) this.#setExiting(wasExiting);
    }
  }
  reallyExit(code: number): never {
    this.#reallyExits++;
    return this.#terminate(toUint8ExitCode(code), undefined, true, true);
  }

  beginNatural(): void {
    this.#nodeExiting = true;
    if (this.#exiting) return;
    this.#setExiting(true);
    completeSubmittedIo();
    endUnsettledEntry(this.#host);
    this.#host.process.emit('exit', this.#host.readExitCode() ?? 0);
    completeSubmittedIo();
  }

  terminateAsIs(fallback: number, joinPool: boolean): never {
    if (this.#terminal !== null) throw this.#terminal;
    const code = this.fatalStatus ?? this.#host.readExitCode() ?? fallback;
    return this.#terminate(toUint8ExitCode(code), undefined, joinPool);
  }

  /** No listener: Node sets `exitCode = 1` and emits `'exit'` 1 behind `_exiting`. */
  beginFatal(error: unknown): void {
    // The first one's: Node's process is gone before a second uncaught error.
    if (this.#fatalExitCode !== null || this.#terminal !== null) return;
    this.#fatalFor = { error, exiting: this.#exiting, open: [], stands: null };
    this.#setExiting(true);
    let claimed = false;
    try {
      claimed = this.#claimNodeExiting();
      if (claimed) {
        this.#host.writeExitCode(1);
        completeSubmittedIo();
        this.#host.process.emit('exit', 1);
      }
    } catch {
      // Node: "Nothing to be done about it at this point."
    }
    if (claimed) completeSubmittedIo();
    this.#fatalExitCode = { value: this.#host.readExitCode() };
  }

  /**
   * After `beginFatal`, Node prints and exits with `exitCode ?? 1` read after its
   * report, inside its handler (TriggerUncaughtException): no task runs between
   * the `'exit'` listeners and the report, so a later one's `exitCode` (an
   * in-process host's catch runs after microtasks) is undone first. An `exit()`
   * that already ended the process (e.g. in the fatal `'exit'`) keeps its status.
   */
  fatal(error: unknown): never {
    if (this.#terminal !== null) throw this.#terminal;
    const toParent = this.#host.fatalToParent?.() ?? null;
    const status = this.afterReport(() =>
      toParent === null ? this.#host.writeStderr(fatalReportText(error)) : toParent(error),
    );
    return this.#terminate(status, { cause: error });
  }

  get reportsToParent(): boolean {
    return (this.#host.fatalToParent?.() ?? null) !== null;
  }

  forgetFatal(): void {
    this.#fatalExitCode = null;
    this.#fatalFor = null;
  }

  openReport(error: unknown, canceled: ReportCanceled): void {
    const fatal = this.#fatalFor;
    if (fatal === null) return;
    fatal.stands ??= !primordials.ObjectIs(fatal.error, error);
    fatal.open[fatal.open.length] = canceled;
  }

  settleReports(): void {
    const fatal = this.#fatalFor;
    if (fatal === null || fatal.open.length === 0) return;
    for (let i = 0; i < fatal.open.length; i++) if (!fatal.open[i]?.()) fatal.stands = true;
    fatal.open = [];
    if (fatal.stands || this.#terminal !== null) return;
    this.#setExiting(fatal.exiting);
    this.#fatalExitCode = null;
    this.#fatalFor = null;
  }

  takeExitSignal(value: unknown): void {
    const threw = this.#exitThrew;
    this.#exitThrew = null;
    if (threw !== null && primordials.ObjectIs(threw.error, value)) this.#setExiting(true);
  }

  afterReport(report: () => void): number {
    const begun = this.#fatalExitCode !== null;
    if (begun) this.#host.writeExitCode(this.#fatalExitCode?.value);
    report();
    // No fatal began (an exit-shaped value): nothing read the status.
    if (!begun && !this.#exiting) return 1;
    const value = this.#host.readExitCode();
    if (begun) this.#fatalExitCode = { value };
    return toUint8ExitCode(value ?? 1);
  }

  /** A throwing `uncaughtException` listener: stderr, status 7, no `'exit'`; a worker thread's: its parent's `'error'`, status 1. */
  listenerThrew(error: unknown): never {
    const toParent = this.#host.fatalToParent?.() ?? null;
    if (toParent === null) this.#host.writeStderr(fatalReportText(error));
    else toParent(error);
    this.#setExiting(true);
    return this.#terminate(toParent === null ? 7 : 1, { cause: error });
  }

  /** A fresh in-process invocation on a reused process (no-COI, test harness). */
  reset(): void {
    this.#host.writeExitCode(undefined);
    this.#setExiting(false);
    this.#nodeExiting = false;
    this.#terminal = null;
    this.#fatalExitCode = null;
    this.#fatalFor = null;
    this.#exitThrew = null;
  }

  /** `died.cause`: what a terminal ended the process for (no-COI runBin reads a gap from it). */
  #terminate(
    status: number,
    died?: { readonly cause: unknown },
    joinPool = true,
    explicit = false,
  ): never {
    if (joinPool) completeSubmittedIo();
    const signal = (
      died === undefined
        ? new primordials.Error(`process.exit(${status})`)
        : new primordials.Error(`process.exit(${status})`, died)
    ) as RiftyProcessExitSignal;
    defineData(signal, 'code', RIFTY_PROCESS_EXIT);
    defineData(signal, 'exitCode', status);
    this.#host.requestExit(signal, explicit);
    this.#terminal ??= signal;
    throw signal;
  }
}

type NodeProcessExitLike = Omit<NodeProcessExit, 'exit'>;

export function attachNodeProcessExit(process: object, exit: NodeProcessExit): void {
  Object.defineProperty(process, NODE_PROCESS_LIFECYCLE, {
    value: exit,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  // Node's own enumerable accessor (`nextTick` and the streams' ticks read it).
  Object.defineProperty(process, '_exiting', {
    get: () => exit.nodeExiting,
    set: (value: unknown) => {
      exit.nodeExiting = value;
    },
    enumerable: true,
    configurable: true,
  });
}

function exitStateOf(process: unknown): NodeProcessExitLike | null {
  if ((typeof process !== 'object' && typeof process !== 'function') || process === null) {
    return null;
  }
  // A non-configurable own slot (`attachNodeProcessExit`): read directly, no replaceable intrinsic.
  const exit = (process as { [NODE_PROCESS_LIFECYCLE]?: NodeProcessExitLike })[
    NODE_PROCESS_LIFECYCLE
  ];
  return exit === undefined ? null : exit;
}

setProcessEndingProbe((owner) =>
  owner === undefined ? isActiveProcessExiting() : isNodeProcessExiting(owner),
);

/** True once `process`'s exit has begun (Node `_exiting`); false for a non-runtime process. */
export function isNodeProcessExiting(process: unknown): boolean {
  return exitStateOf(process)?.exiting === true;
}

/** The active process is ending (`exit()`, a fatal error): Node runs no later task. */
export function isActiveProcessExiting(): boolean {
  return lifecycleTarget(undefined)?.exit.exiting === true;
}

/**
 * The active process's first terminal. The drain settles with it: an in-process
 * host has no control port to carry the exit request.
 */
export function readNodeProcessTerminal(target?: unknown): RiftyProcessExitSignal | null {
  return lifecycleTarget(target)?.exit.terminal ?? null;
}

/**
 * The active runtime process has no control port (an in-process host: isolate
 * guest, no-COI command): its terminal ends it only through its drain.
 */
export function isDrainOnlyNodeProcess(): boolean {
  return lifecycleTarget(undefined)?.exit.hasExitControl === false;
}

/**
 * A drain-only host's natural exit (isolate guest): `'exit'` behind `_exiting`; its
 * listeners' queued work and rejections then run, and `process.exit()` takes the status.
 */
export function beginNodeProcessNaturalExit(process: unknown): void {
  naturalExitState(process).beginNatural();
}

/**
 * End a drain-only host's process with `exitCode ?? fallback` (0 after a natural exit,
 * 1 for a fatal), thrown as `process.exit()` throws it — never through `exit()`, which
 * re-emits `'exit'` once a guest cleared `_exiting`.
 */
export function terminateNodeProcess(process: unknown, fallback: 0 | 1): never {
  // A natural exit joined the pool at its `'exit'` (`beginNatural`); a fatal joins it now.
  return naturalExitState(process).terminateAsIs(fallback, fallback === 1);
}

/**
 * A host's natural exit once its loop drained (Node `EmitProcessExitInternal`, then
 * `exitCode ?? 0`): never the guest-visible `exit()`, whose `'exit'` a guest's write
 * of `_exiting` gates. Throws the terminal as `process.exit()` does.
 */
export function exitNodeProcessNaturally(process: unknown): never {
  const exit = naturalExitState(process);
  exit.beginNatural();
  return exit.terminateAsIs(0, false);
}

function naturalExitState(process: unknown): NodeProcessExitLike {
  const exit = exitStateOf(process);
  if (exit === null)
    throw new TypeError('process exit state target is not a runtime-owned NodeProcess');
  return exit;
}

/**
 * The active process's fatal status, Node's `exitCode ?? 1`: as the fatal's `'exit'`
 * listeners left it, else as it stands (a throw no fatal handled); 1 without a process.
 */
export function readActiveProcessFatalStatus(): number {
  const active = lifecycleTarget(undefined);
  if (active === null) return 1;
  const code = active.exit.fatalStatus ?? (active.process as { exitCode?: unknown }).exitCode;
  return typeof code === 'number' ? toUint8ExitCode(code) : 1;
}

/**
 * `error`'s report is left to the browser: a guest listener after rifty's may cancel it (ADR-0340).
 * Settled in a microtask — Chromium and Firefox run it once the dispatch is over, before the next
 * task (probe, #635) — or by the next dispatch, whichever comes first.
 */
export function leaveNodeProcessFatalReport(error: unknown, canceled: ReportCanceled): void {
  const exit = lifecycleTarget(undefined)?.exit;
  if (exit === undefined) return;
  exit.openReport(error, canceled);
  queueMicrotaskPrimordial(() => exit.settleReports());
}

/** `value` is rifty's exit signal (`isRiftyProcessExit`), taken as one: the process ends. */
export function takeNodeProcessExitSignal(value: unknown, target?: unknown): boolean {
  if (!isRiftyProcessExit(value)) return false;
  lifecycleTarget(target)?.exit.takeExitSignal(value);
  return true;
}

/** A new entry begins: a previous program's fatal is not this one's. */
export function forgetNodeProcessFatal(): void {
  lifecycleTarget(undefined)?.exit.forgetFatal();
}

/** The active process's fatal status once `report` wrote its report (Node's order). */
export function fatalStatusAfterReport(report: () => void): number {
  const active = lifecycleTarget(undefined);
  if (active !== null) return active.exit.afterReport(report);
  report();
  return 1;
}

/**
 * Node `nextTick`'s check: the active process's own `_exiting`, read through the property
 * as Node reads it — no intrinsic a guest can replace.
 */
export function isActiveProcessNodeExiting(): boolean {
  const process = readActiveNodeProcess() as { _exiting?: unknown } | null;
  return process !== null && !!process._exiting;
}

/** Reset a reused in-process `NodeProcess` to an unset, not-exiting invocation. */
export function resetNodeProcessExit(process: unknown): void {
  const exit = exitStateOf(process);
  if (exit === null)
    throw new TypeError('process exit state target is not a runtime-owned NodeProcess');
  exit.reset();
}

function lifecycleTarget(
  target: unknown,
): { readonly process: LifecycleEmitter; readonly exit: NodeProcessExitLike } | null {
  const process = target ?? readActiveNodeProcess() ?? undefined;
  const exit = exitStateOf(process);
  return exit === null ? null : { process: process as LifecycleEmitter, exit };
}

/**
 * Deliver an uncaught error: `uncaughtExceptionMonitor`, then `uncaughtException`
 * listeners. No listener → the fatal `'exit'` 1 and `unhandled` (the caller's
 * terminal path runs). A throwing listener → exit 7 without `'exit'`.
 */
export function dispatchUncaughtException(
  error: unknown,
  origin: UncaughtOrigin,
  target?: unknown,
  guestValue = false,
): LifecycleDispatch {
  if (!guestValue && takeNodeProcessExitSignal(error, target)) {
    return { kind: 'exited', signal: error as RiftyProcessExitSignal };
  }
  const active = lifecycleTarget(target);
  if (active === null) return NO_PROCESS;
  // An earlier report whose dispatch is over has its answer: a canceled one ends nothing.
  active.exit.settleReports();
  if (active.exit.alreadyDead) return HANDLED;
  try {
    active.process.emit('uncaughtExceptionMonitor', error, origin);
    if (active.process.emit('uncaughtException', error, origin)) return HANDLED;
  } catch (thrown) {
    if (isRiftyProcessExit(thrown)) return { kind: 'exited', signal: thrown };
    try {
      active.exit.listenerThrew(thrown);
    } catch (signal) {
      if (isRiftyProcessExit(signal)) return { kind: 'exited', signal };
      throw signal;
    }
  }
  active.exit.beginFatal(error);
  return { kind: 'unhandled', error };
}

/**
 * Deliver an unhandled rejection: `unhandledRejection(reason, promise)`, else
 * `uncaughtException` with origin `unhandledRejection` and Node's
 * `UnhandledPromiseRejection` wrap for a reason without an own `stack`.
 */
export function dispatchUnhandledRejection(
  reason: unknown,
  promise: unknown,
  target?: unknown,
): LifecycleDispatch {
  if (isRiftyProcessExit(reason)) return { kind: 'exited', signal: reason };
  const active = lifecycleTarget(target);
  if (active === null) return NO_PROCESS;
  active.exit.settleReports();
  if (active.exit.alreadyDead) return HANDLED;
  try {
    if (active.process.emit('unhandledRejection', reason, promise)) return HANDLED;
  } catch (thrown) {
    if (isRiftyProcessExit(thrown)) return { kind: 'exited', signal: thrown };
    return dispatchUncaughtException(thrown, 'uncaughtException', target);
  }
  const error = isErrorLike(reason) ? reason : new UnhandledPromiseRejection(reason);
  return dispatchUncaughtException(error, 'unhandledRejection', target);
}

/**
 * The fatal terminal of an `unhandled` dispatch, run now: stderr, then the one
 * kernel exit request, so no later task's `exit()` overrides the status.
 */
export function terminateFatal(error: unknown, target?: unknown): RiftyProcessExitSignal | null {
  const active = lifecycleTarget(target);
  if (active === null) return null;
  try {
    return active.exit.fatal(error);
  } catch (signal) {
    if (isRiftyProcessExit(signal)) return signal;
    throw signal;
  }
}

/** A worker thread's unhandled fatal (Node: to its parent's `'error'`); null elsewhere. */
export function terminateFatalToParent(error: unknown): RiftyProcessExitSignal | null {
  const active = lifecycleTarget(undefined);
  return active?.exit.reportsToParent ? terminateFatal(error) : null;
}

/**
 * Run an async-API callback the way Node's event loop does: its throw is an
 * uncaught exception for the realm `error` trap, never a rejection of the
 * runtime promise that settled it.
 */
export function runNodeCallback<A extends unknown[]>(
  callback: (...args: A) => unknown,
  ...args: A
): void {
  try {
    callback(...args);
  } catch (error) {
    queueMicrotaskPrimordial(() => {
      throw error;
    });
  }
}

interface UndispatchedRethrowSlot {
  pending: { readonly error: unknown } | null;
}

function undispatchedRethrowSlot(): UndispatchedRethrowSlot {
  const realm = globalThis as typeof globalThis & {
    [UNDISPATCHED_RETHROW]?: UndispatchedRethrowSlot;
  };
  if (realm[UNDISPATCHED_RETHROW] === undefined) {
    defineData(
      realm,
      UNDISPATCHED_RETHROW,
      {
        pending: null,
      } satisfies UndispatchedRethrowSlot,
      false,
    );
  }
  return realm[UNDISPATCHED_RETHROW] as UndispatchedRethrowSlot;
}

/**
 * Hand an already-dispatched fatal error to the realm's terminal path: thrown
 * from a microtask so the realm `error` trap reports it without dispatching again.
 */
export function rethrowUndispatched(error: unknown): void {
  undispatchedRethrowSlot().pending = { error };
  queueMicrotaskPrimordial(() => {
    throw error;
  });
}

/** True once for the error `rethrowUndispatched` handed over. */
export function takeUndispatchedRethrow(error: unknown): boolean {
  const slot = undispatchedRethrowSlot();
  if (slot.pending === null || !primordials.ObjectIs(slot.pending.error, error)) return false;
  slot.pending = null;
  return true;
}

function isErrorLike(value: unknown): boolean {
  return typeof value === 'object' && value !== null && objectHasOwn(value, 'stack');
}

const UNHANDLED_REJECTION_PREFIX =
  'This error originated either by throwing inside of an async function without a catch block, ' +
  'or by rejecting a promise which was not handled with .catch(). The promise rejected with the ' +
  'reason ';

/** Node v24 `lib/internal/process/promises.js` `UnhandledPromiseRejection`. */
class UnhandledPromiseRejection extends Error {
  code = 'ERR_UNHANDLED_REJECTION';
  override name = 'UnhandledPromiseRejection';
  constructor(reason: unknown) {
    super(`${UNHANDLED_REJECTION_PREFIX}"${noSideEffectsToString(reason)}".`);
  }
}

/** `[[Get]]` restricted to data properties: accessors and proxies are never run. */
function dataProperty(value: object, key: PropertyKey): unknown {
  let current: object | null = value;
  while (current !== null) {
    const descriptor = objectGetOwnPropertyDescriptor(current, key);
    if (descriptor !== undefined) return 'value' in descriptor ? descriptor.value : undefined;
    current = objectGetPrototypeOf(current) as object | null;
  }
  return undefined;
}

function brandChecks(value: object, method: ((...args: never[]) => unknown) | undefined): boolean {
  if (method === undefined) return false;
  try {
    reflectApply(method, value, []);
    return true;
  } catch {
    return false;
  }
}

/** V8 `JSReceiver::class_name` for the builtins a reason can plausibly be. */
function builtinTag(value: object): string {
  if (arrayIsArray(value)) return 'Array';
  if (brandChecks(value, dateGetTime)) return 'Date';
  if (brandChecks(value, regexpSourceGetter)) return 'RegExp';
  return 'Object';
}

function errorToString(value: object): string {
  const name = dataProperty(value, 'name');
  const message = dataProperty(value, 'message');
  const nameText = typeof name === 'string' ? name : '';
  const messageText = typeof message === 'string' ? message : '';
  if (nameText === '') return messageText;
  if (messageText === '') return nameText;
  return `${nameText}: ${messageText}`;
}

/** V8 `Object::NoSideEffectsToString` (Node's rejection-reason rendering). */
function noSideEffectsToString(value: unknown): string {
  if (typeof value === 'symbol') return reflectApply(symbolToString, value, []) as string;
  if (typeof value === 'bigint') return reflectApply(bigintToString, value, []) as string;
  if (typeof value === 'function') {
    const source = reflectApply(functionToString, value, []) as string;
    return source.length > 128
      ? `${source.slice(0, 111)}...<omitted>...${source.slice(source.length - 2)}`
      : source;
  }
  if (typeof value !== 'object' || value === null) return String(value);
  const toString = dataProperty(value, 'toString');
  if (toString === errorPrototypeToString) return errorToString(value);
  if (toString === objectPrototypeToString) {
    const ctor = dataProperty(value, 'constructor');
    if (typeof ctor === 'function') {
      const name = objectGetOwnPropertyDescriptor(ctor, 'name')?.value;
      if (typeof name === 'string' && name !== '') return `#<${name}>`;
    }
  }
  const tag = dataProperty(value, Symbol.toStringTag);
  return `[object ${typeof tag === 'string' ? tag : builtinTag(value)}]`;
}

/** main's fatal text for a thrown value (every host but the isolate guest). */
function formatThrown(error: unknown): string {
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`;
  return noSideEffectsToString(error);
}

let nodeFatalReport = false;

/**
 * The isolate guest's one switch (ADR-0557, ADR-0571): its
 * fatal text is Node's report (`builtins/fatal-report.ts`). The browser hosts
 * keep main's text (ADR-0445 2026-11-23 rollback).
 */
export function installNodeFatalReport(): void {
  nodeFatalReport = true;
}

/** Whether the realm prints Node's fatal report (`installNodeFatalReport`). */
export function nodeFatalReportInstalled(): boolean {
  return nodeFatalReport;
}

/**
 * Node's `fatalExceptionStackEnhancers.beforeInspector` (`internal/errors.js`): an error thrown by
 * `emit('error')` with no listener carries Node's enhancer under `kEnhanceStackBeforeInspector`
 * (the generated `internal/errors`' symbol), which appends `Emitted 'error' event … at:`.
 */
function beforeInspector(error: unknown): void {
  if ((typeof error !== 'object' && typeof error !== 'function') || error === null) return;
  const enhance = (error as Record<symbol, unknown>)[kEnhanceStackBeforeInspector];
  if (typeof enhance !== 'function') return;
  try {
    (error as { stack?: unknown }).stack = (enhance as () => unknown)();
  } catch {
    // Node: enhancing only; a failure leaves the stack.
  }
}

/**
 * The fatal text: main's `err.stack` line, or — in the isolate guest — Node's
 * report; where inspecting a guest value throws, its stack alone (Node's
 * fallback); without one, the value's side-effect-free text and the trailer.
 */
export function fatalReportText(error: unknown): string {
  beforeInspector(error);
  if (!nodeFatalReport) return `${formatThrown(error)}\n`;
  try {
    return formatFatalReport(error);
  } catch {
    try {
      return formatFatalStack(error) ?? `${noSideEffectsToString(error)}\n${FATAL_TRAILER}`;
    } catch {
      return `Uncaught exception\n${FATAL_TRAILER}`;
    }
  }
}
