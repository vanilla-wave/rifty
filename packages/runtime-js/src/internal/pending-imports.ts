/**
 * Pending imports (an `import()`, a program's entry), realm-wide (ADR-0594 §6–7). Where rifty
 * keeps `main`'s outcome, they hold the loop exactly as each import job did before ADR-0594:
 * from the import's start until its promise settles. Elsewhere the count holds nothing.
 * - Shared realm (no-COI toolchain): it outlives its runs, so no run may end before its code does.
 * - Uncounted source: the program made a `MessageChannel` or a `Worker` (a child process too:
 *   rifty's spawn makes a channel); Node refs a port while it has a `'message'` listener, rifty
 *   cannot count that (ADR-0447 gap).
 */
import { ref as keepaliveRef, unref as keepaliveUnref } from './event-loop-keepalive.ts';

interface PendingImportsState {
  pending: number;
  uncounted: boolean;
  shared: boolean;
  held: boolean;
}

const SLOT = Symbol.for('rifty.runtime-js.pending-imports.v1');
const realm = globalThis as typeof globalThis & { [SLOT]?: PendingImportsState };
// One per realm, created at load (before guest code): several bundles share a realm.
if (realm[SLOT] === undefined) {
  Object.defineProperty(realm, SLOT, {
    value: {
      pending: 0,
      uncounted: false,
      shared: false,
      held: false,
    } satisfies PendingImportsState,
    configurable: false,
    enumerable: false,
    writable: false,
  });
}
const state = realm[SLOT] as PendingImportsState;

function sync(): void {
  const hold = (state.uncounted || state.shared) && state.pending > 0;
  if (hold === state.held) return;
  state.held = hold;
  if (hold) keepaliveRef();
  else keepaliveUnref();
}

/** An import starts: where `main` refed the loop. */
export function importStarted(): void {
  state.pending++;
  sync();
}

/** Its promise settled: where `main` unrefed it. */
export function importSettled(): void {
  state.pending--;
  sync();
}

/** The program made a source whose hold rifty cannot count (a `MessageChannel`, a `Worker`). */
export function markUncountedSource(): void {
  if (state.uncounted) return;
  state.uncounted = true;
  sync();
}

/** This realm outlives its runs (no-COI toolchain realm): pending imports hold, as on `main`. */
export function markSharedRealm(): void {
  if (state.shared) return;
  state.shared = true;
  sync();
}

/** No top-level await markers here: no run reports an unsettled entry (ADR-0594 §7). */
export function isSharedRealm(): boolean {
  return state.shared;
}

/** A new program on a reused realm: an earlier one's uncounted sources are not its own. */
export function forgetUncountedSources(): void {
  state.uncounted = false;
  sync();
}
