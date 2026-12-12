/**
 * The embedder's `__riftyIsolateHost` functions (`GuestHost`, `../contract.ts`), taken at load, then removed from
 * the realm: guest code cannot call the host directly (`done` would bypass the process lifecycle) — ADR-0557 §6.
 * In V8 snapshot mode (`__riftySnapshotMode`), the bundle evaluates once into a snapshot and `bindHostBridge`
 * fills the closed-over bridge before any guest code runs in each restored isolate.
 * A module of its own: the stdio sink reaches the host through no unchecked code (`tools/checks/primordials-only.mjs`).
 */
import type { GuestHost } from '../contract.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const rootGlobal = globalThis as unknown as Record<string, unknown>;

/** True when evaluated inside `ivm.Isolate.createSnapshot` (no per-call host bridge yet). */
export const snapshotMode: boolean = rootGlobal.__riftySnapshotMode === true;

/** Clear the build marker at the end of snapshot creation so `isBuildingSnapshot()` returns 0 after restore. */
export function finishSnapshotBuild(): void {
  // biome-ignore lint/performance/noDelete: internal build marker must not survive in the snapshot.
  delete rootGlobal.__riftySnapshotMode;
}

const notBound = (): never => {
  throw new Error('isolate-host guest: host bridge not bound');
};

let evalTsLoader: (() => string | null) | undefined;

export const bridge: GuestHost = (() => {
  if (snapshotMode) {
    return {
      timeOrigin: 0,
      allowSharedArrayBuffer: typeof SharedArrayBuffer === 'function',
      write: notBound,
      timerStart: notBound,
      timerClear: notBound,
      now: notBound,
      random: notBound,
      exhausted: notBound,
      call: notBound,
    };
  }
  const g = globalThis as unknown as Record<string, unknown>;
  const host = g.__riftyIsolateHost as GuestHost | undefined;
  if (typeof host?.write !== 'function') throw new Error('isolate-host guest: host bridge missing');
  // biome-ignore lint/performance/noDelete: the property must be gone, not undefined.
  delete g.__riftyIsolateHost;
  evalTsLoader = typeof host.loadEvalTs === 'function' ? host.loadEvalTs : undefined;
  return host;
})();

/** Bind the per-call host bridge after restoring from a V8 snapshot, before any guest code runs. */
export function bindHostBridge(host: GuestHost): void {
  if (typeof host?.write !== 'function') throw new Error('isolate-host guest: host bridge missing');
  const target = bridge as Mutable<GuestHost>;
  target.write = host.write;
  target.timerStart = host.timerStart;
  target.timerClear = host.timerClear;
  target.now = host.now;
  target.random = host.random;
  target.exhausted = host.exhausted;
  target.call = host.call;
  target.timeOrigin = host.timeOrigin;
  target.allowSharedArrayBuffer = host.allowSharedArrayBuffer;
  target.functions = host.functions;
  evalTsLoader = typeof host.loadEvalTs === 'function' ? host.loadEvalTs : undefined;
}

/** Consume and drop the one-shot `eval-ts` loader reference without mutating a frozen classic bridge. */
export function takeEvalTsLoader(): (() => string | null) | undefined {
  const loader = evalTsLoader;
  evalTsLoader = undefined;
  return loader;
}

/** Drop the one-shot `eval-ts` loader reference before guest code executes. */
export function clearEvalTsLoader(): void {
  evalTsLoader = undefined;
}
