/**
 * Node's ending for an ES module entry still evaluating when its loop drained
 * (ADR-0594; Node `SpinEventLoopInternal` → `CheckUnsettledTopLevelAwait`): with
 * `exitCode` 0 or unset, each stalled module's warning on stderr, then `exitCode` 13,
 * all before `'exit'` — whose listeners see 13 and may change it.
 */
import type { NodeProcessExitHost } from './process-lifecycle-events.ts';

/** Node's `ExitCode::kUnsettledTopLevelAwait`. */
const UNSETTLED_TOP_LEVEL_AWAIT = 13;

/** One program at a time per realm: each `runNodeEntry` starts with none. */
interface PendingEntry {
  readonly warnings: () => string;
}

const SLOT = Symbol.for('rifty.runtime-js.unsettled-entry.v1');
const realm = globalThis as typeof globalThis & { [SLOT]?: { pending: PendingEntry | null } };
// One per realm, created at load (before guest code): the entry and the process may be
// in different bundles.
if (realm[SLOT] === undefined) {
  Object.defineProperty(realm, SLOT, {
    value: { pending: null },
    configurable: false,
    enumerable: false,
    writable: false,
  });
}
const slot = realm[SLOT] as { pending: PendingEntry | null };

/** The program's ES module entry evaluates; the returned call marks it settled. */
export function trackEntryEvaluation(warnings: () => string): () => void {
  const pending: PendingEntry = { warnings };
  slot.pending = pending;
  return () => {
    if (slot.pending === pending) slot.pending = null;
  };
}

/** A new program on a reused process: an earlier entry's evaluation is not its own. */
export function forgetEntryEvaluation(): void {
  slot.pending = null;
}

/** A natural exit, before its `'exit'`. */
export function endUnsettledEntry(
  host: Pick<NodeProcessExitHost, 'readExitCode' | 'writeExitCode' | 'writeStderr'>,
): void {
  const pending = slot.pending;
  if (pending === null) return;
  slot.pending = null;
  if ((host.readExitCode() ?? 0) !== 0) return;
  const warnings = pending.warnings();
  if (warnings !== '') host.writeStderr(warnings);
  host.writeExitCode(UNSETTLED_TOP_LEVEL_AWAIT);
}
