/**
 * The embedder's `__riftyIsolateHost` functions (`GuestHost`, `../contract.ts`), taken at load, then removed from
 * the realm: guest code cannot call the host directly (`done` would bypass the process lifecycle) — ADR-0557 §6.
 * A module of its own: the stdio sink reaches the host through no unchecked code (`tools/checks/primordials-only.mjs`).
 */
import type { GuestHost } from '../contract.ts';

export const bridge: GuestHost = (() => {
  const g = globalThis as unknown as Record<string, unknown>;
  const host = g.__riftyIsolateHost as GuestHost | undefined;
  if (typeof host?.write !== 'function') throw new Error('isolate-host guest: host bridge missing');
  // biome-ignore lint/performance/noDelete: the property must be gone, not undefined.
  delete g.__riftyIsolateHost;
  return host;
})();
