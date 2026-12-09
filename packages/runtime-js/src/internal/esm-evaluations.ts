/**
 * ES module evaluations suspended at a top-level await, realm-wide (ADR-0594 §6–7). A suspended
 * evaluation holds the loop, as every import job did before ADR-0594, where rifty cannot end the
 * run as Node does:
 * - the program made a `MessageChannel` or a `Worker` (a child process too: rifty's spawn makes a
 *   channel): Node refs a port while it has a `'message'` listener, rifty cannot count that
 *   (ADR-0447 gap);
 * - the realm outlives the run (no-COI shared realm): ended there, the evaluation could resume
 *   into a later run.
 */
import { ref as keepaliveRef, unref as keepaliveUnref } from './event-loop-keepalive.ts';

interface EvaluationsState {
  readonly suspended: Set<object>;
  uncounted: boolean;
  /** The realm outlives its runs: every suspended evaluation holds. */
  shared: boolean;
  held: boolean;
}

const SLOT = Symbol.for('rifty.runtime-js.esm-evaluations.v1');
const realm = globalThis as typeof globalThis & { [SLOT]?: EvaluationsState };
// One per realm, created at load (before guest code): several bundles share a realm.
if (realm[SLOT] === undefined) {
  Object.defineProperty(realm, SLOT, {
    value: {
      suspended: new Set(),
      uncounted: false,
      shared: false,
      held: false,
    } satisfies EvaluationsState,
    configurable: false,
    enumerable: false,
    writable: false,
  });
}
const state = realm[SLOT] as EvaluationsState;

function sync(): void {
  const hold = (state.uncounted || state.shared) && state.suspended.size > 0;
  if (hold === state.held) return;
  state.held = hold;
  if (hold) keepaliveRef();
  else keepaliveUnref();
}

/** The module's evaluation suspends at a top-level await. */
export function evaluationSuspended(job: object): void {
  if (state.suspended.has(job)) return;
  state.suspended.add(job);
  sync();
}

/** The module's evaluation completed or failed. */
export function evaluationEnded(job: object): void {
  if (state.suspended.delete(job)) sync();
}

/** The program made a source whose hold rifty cannot count (a `MessageChannel`, a `Worker`). */
export function markUncountedSource(): void {
  if (state.uncounted) return;
  state.uncounted = true;
  sync();
}

/** This realm outlives its runs (no-COI toolchain realm): no run ends on a suspended evaluation. */
export function holdSuspendedEvaluations(): void {
  if (state.shared) return;
  state.shared = true;
  sync();
}

/** A new program on a reused realm (no-COI): an earlier run's evaluations are not its own. */
export function forgetEvaluations(): void {
  state.suspended.clear();
  state.uncounted = false;
  sync();
}
