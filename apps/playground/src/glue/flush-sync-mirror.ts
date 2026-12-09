import type { PersistFailureReport } from '@riftydev/vfs';
import { syncStore } from '@riftydev/vfs/internal';

/** Drain this realm's OPFS write-through; memory/remote mirrors are no-ops. The store, not the link view (ADR-0596). */
export async function flushSyncMirror(): Promise<PersistFailureReport | undefined> {
  const mirror = syncStore() as { flush?: () => Promise<PersistFailureReport | undefined> };
  return typeof mirror.flush === 'function' ? await mirror.flush() : undefined;
}
