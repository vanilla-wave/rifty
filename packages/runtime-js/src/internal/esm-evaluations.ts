/**
 * ES module evaluations suspended at a top-level await, realm-wide (ADR-0594 §6–7).
 *
 * - Node refs a `MessagePort` while it has a `'message'` listener; rifty cannot count that
 *   (ADR-0447 gap). Once a program made a `MessageChannel` or a `Worker`, a suspended
 *   evaluation holds the loop, as every import job did before ADR-0594.
 * - no-COI: a run that ends with one still suspended retires its shared realm, where the
 *   evaluation could resume into a later run.
 */
import { ref as keepaliveRef, unref as keepaliveUnref } from './event-loop-keepalive.ts';

interface EvaluationsState {
  readonly suspended: Set<object>;
  uncounted: boolean;
  held: boolean;
}

const SLOT = Symbol.for('rifty.runtime-js.esm-evaluations.v1');
const realm = globalThis as typeof globalThis & { [SLOT]?: EvaluationsState };
// One per realm, created at load (before guest code): several bundles share a realm.
if (realm[SLOT] === undefined) {
  Object.defineProperty(realm, SLOT, {
    value: { suspended: new Set(), uncounted: false, held: false } satisfies EvaluationsState,
    configurable: false,
    enumerable: false,
    writable: false,
  });
}
const state = realm[SLOT] as EvaluationsState;

function sync(): void {
  const hold = state.uncounted && state.suspended.size > 0;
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

/** Some ES module evaluation is still suspended. */
export function evaluationsPending(): boolean {
  return state.suspended.size > 0;
}

/** A new program on a reused realm (no-COI): an earlier run's evaluations are not its own. */
export function forgetEvaluations(): void {
  state.suspended.clear();
  state.uncounted = false;
  sync();
}
