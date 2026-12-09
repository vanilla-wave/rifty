/// <reference lib="webworker" />
/**
 * Pass-through observer on this worker realm's OPFS handle methods — the
 * browser boundary under the drain (#256 I3 count rows, #650). Every call goes
 * to the real method and its OWN promise is returned, so the caller's await is
 * untouched; a side reaction only counts the settle. Per phase: calls per
 * method and peak in flight. Clock reads happen only while `timing` (the probe
 * windows), never inside the timed faithful/product drains.
 */

/** The promise-returning OPFS methods: what the drain, the probes and the
 * tree proof call, plus the entry points a flush() could reach for (root,
 * sync access handle, entry identity). Unobserved (no count row sees them):
 * directory iteration, `resolve`, `move`/`remove`, permission queries,
 * StorageManager `estimate`/`persisted`, the writable's `seek`/`truncate` and
 * `getWriter()` writes, the sync access handle's own synchronous methods. */
const OBSERVED = [
  ['StorageManager', 'getDirectory'],
  ['FileSystemHandle', 'isSameEntry'],
  ['FileSystemDirectoryHandle', 'getDirectoryHandle'],
  ['FileSystemDirectoryHandle', 'getFileHandle'],
  ['FileSystemDirectoryHandle', 'removeEntry'],
  ['FileSystemFileHandle', 'createWritable'],
  ['FileSystemFileHandle', 'createSyncAccessHandle'],
  ['FileSystemFileHandle', 'getFile'],
  ['FileSystemWritableFileStream', 'write'],
  ['FileSystemWritableFileStream', 'close'],
] as const;

export interface PhaseCalls {
  /** Calls per method name; absent = 0. */
  readonly calls: Record<string, number>;
  readonly peakInFlight: number;
}

type AsyncMethod = (this: unknown, ...args: unknown[]) => Promise<unknown>;

export class OpfsCallObserver {
  private current = 'setup';
  private inFlight = 0;
  private readonly phases = new Map<string, { calls: Record<string, number>; peak: number }>();
  /** Busy ms of calls settled since `startTiming()`; null = not timing. */
  private timedMs: number | null = null;

  /** Wraps the realm's prototypes once; idempotence is the caller's (one per worker). */
  install(): void {
    const realm = globalThis as unknown as Record<string, { prototype: object } | undefined>;
    for (const [ctor, name] of OBSERVED) {
      const proto = realm[ctor]?.prototype as Record<string, AsyncMethod> | undefined;
      const real = proto?.[name];
      if (!proto || typeof real !== 'function') throw new Error(`no ${ctor}.${name} to observe`);
      const observe = (call: Promise<unknown>): Promise<unknown> => this.observe(name, call);
      proto[name] = function (this: unknown, ...args: unknown[]): Promise<unknown> {
        return observe(real.apply(this, args));
      };
    }
  }

  /** Later calls count under `phase`. */
  enter(phase: string): void {
    this.current = phase;
  }

  startTiming(): void {
    this.timedMs = 0;
  }

  /** Busy ms since `startTiming()`; stops timing. */
  stopTiming(): number {
    const ms = this.timedMs;
    if (ms === null) throw new Error('OpfsCallObserver: not timing');
    this.timedMs = null;
    return ms;
  }

  snapshot(): Record<string, PhaseCalls> {
    const out: Record<string, PhaseCalls> = {};
    for (const [phase, { calls, peak }] of this.phases) {
      out[phase] = { calls: { ...calls }, peakInFlight: peak };
    }
    return out;
  }

  private observe(name: string, call: Promise<unknown>): Promise<unknown> {
    let phase = this.phases.get(this.current);
    if (!phase) {
      phase = { calls: {}, peak: 0 };
      this.phases.set(this.current, phase);
    }
    phase.calls[name] = (phase.calls[name] ?? 0) + 1;
    this.inFlight += 1;
    phase.peak = Math.max(phase.peak, this.inFlight);
    const t0 = this.timedMs === null ? null : performance.now();
    const settle = (): void => {
      this.inFlight -= 1;
      if (t0 !== null && this.timedMs !== null) this.timedMs += performance.now() - t0;
    };
    call.then(settle, settle);
    return call;
  }
}
