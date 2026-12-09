import type { PersistOperation } from './opfs-drain-scheduler.ts';
import type { PersistFailure } from './opfs-sync.ts';
import { dirnameNormalized } from './path.ts';

interface TrackedPersistFailure {
  readonly failure: PersistFailure;
  readonly operationSequence: number;
  /** Settled structural failure; timeouts instead retain the scheduler's real-operation fence. */
  subtreeSequence?: number;
}

/** `OpfsFsSync`'s exact, uncapped logical-path failures; later successful state heals them. */
export class PersistLedger {
  readonly failures = new Map<string, TrackedPersistFailure>();

  record(
    path: string,
    op: PersistFailure['op'],
    err: unknown,
    operationSequence: number,
    provisional = false,
  ): void {
    const current = this.failures.get(path);
    const subtreeSequence =
      !provisional && (op === 'rm' || op === 'rename')
        ? Math.max(operationSequence, current?.subtreeSequence ?? 0)
        : current?.subtreeSequence;
    if (current && current.operationSequence > operationSequence) {
      current.subtreeSequence = subtreeSequence;
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    this.failures.set(path, {
      failure: { path, op, message },
      operationSequence,
      subtreeSequence,
    });
  }

  heal(path: string, operationSequence: number, entryOnly = false): void {
    const current = this.failures.get(path);
    if (!current || (entryOnly && current.subtreeSequence !== undefined)) return;
    if (current.operationSequence <= operationSequence) {
      this.failures.delete(path);
    } else if (
      current.subtreeSequence !== undefined &&
      current.subtreeSequence <= operationSequence
    ) {
      current.subtreeSequence = undefined;
    }
  }

  recordOperation(operation: PersistOperation, err: unknown, provisional = false): void {
    for (const path of operation.paths) {
      this.record(path, operation.op, err, operation.sequence, provisional);
    }
  }

  /** Heal `path` and every ledger entry beneath it (recursive rm / moved-away
   * subtree): once disk agrees the subtree is gone, its unhealed write
   * failures no longer describe a divergence. */
  clearUnder(path: string, operationSequence: number): void {
    const prefix = path === '/' ? '/' : `${path}/`;
    for (const key of [...this.failures.keys()]) {
      if (key === path || key.startsWith(prefix)) {
        this.heal(key, operationSequence);
      }
    }
  }

  /** A persisted write/dir at `path` proves each ANCESTOR directory exists on
   * disk: mkdir creates the chain, and writeFile can now only succeed when the
   * chain is already present. A stale ancestor mkdir failure no longer
   * describes a divergence — clear it. Guarded on a non-empty ledger so the
   * common (nothing-failed) path stays O(1). */
  healAncestors(path: string, operationSequence: number): void {
    if (this.failures.size === 0) return;
    let parent = dirnameNormalized(path);
    while (parent !== '/') {
      this.heal(parent, operationSequence, true);
      const next = dirnameNormalized(parent);
      if (next === parent) break;
      parent = next;
    }
  }
}
