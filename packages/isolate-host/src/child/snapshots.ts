/**
 * Worker-side V8 startup snapshot cache + single pre-warmed fresh standby isolate.
 *
 * Each worker builds ONE V8 startup snapshot lazily from `guest.js` using
 * `ivm.Isolate.createSnapshot`. Because `SharedArrayBuffer` and `WebAssembly` are absent during
 * V8 snapshot creation and added per-context on restore, one snapshot serves both SAB modes;
 * per-call `finishWebShimInit()` deletes or binds `SharedArrayBuffer` before any guest code runs.
 *
 * Between calls, while idle and well under the recycle watermark, the worker keeps at most one
 * pre-warmed fresh standby isolate (zero guest code ever ran in it) matching the last call's
 * `memoryLimitMb`. Claiming it eliminates isolate+context creation from the hot path.
 */
import ivm from 'isolated-vm';

export interface IsolateHooks {
  onCatastrophicError: () => void;
  importModuleDynamically: () => never;
  onUnhandledRejection: (reason: unknown) => void;
}

interface Standby {
  readonly isolate: ivm.Isolate;
  readonly context: Promise<ivm.Context>;
  readonly memoryLimitMb: number;
  hooks: IsolateHooks | undefined;
}

/**
 * Guard run at the end of `createSnapshot`: writing `Error.stackTraceLimit` during snapshot
 * creation aborts V8 on context restore (`current_key != *desc->GetKey()`), and leaking the build
 * flag or snapshot-absent globals into the snapshot breaks post-restore intrinsics.
 */
const SNAPSHOT_GUARD = `
  delete globalThis.__riftySnapshotMode;
  if (Object.hasOwn(Error, 'stackTraceLimit') || Object.hasOwn(Error, 'isError')) {
    throw new Error('isolate-host snapshot: Error.stackTraceLimit/isError must not be written during snapshot build');
  }
  for (const k of ['SharedArrayBuffer', 'WebAssembly', 'Float16Array', 'DisposableStack', 'AsyncDisposableStack', 'SuppressedError']) {
    if (Object.hasOwn(globalThis, k)) {
      throw new Error('isolate-host snapshot: unexpected global written during snapshot build: ' + k);
    }
  }
`;

export class SnapshotPool {
  readonly #guestSource: string;
  readonly #onWorkerFatal: () => void;
  #snap: ivm.ExternalCopy<ArrayBuffer> | undefined;
  #standby: Standby | undefined;
  #lastMemoryLimitMb = 256;

  constructor(guestSource: string, onWorkerFatal: () => void) {
    this.#guestSource = guestSource;
    this.#onWorkerFatal = onWorkerFatal;
  }

  /** Build (once per worker) and return the V8 startup snapshot. */
  #snapshot(): ivm.ExternalCopy<ArrayBuffer> {
    this.#snap ??= ivm.Isolate.createSnapshot([
      { code: 'globalThis.__riftySnapshotMode = true;', filename: 'rifty-snapshot-mode.js' },
      { code: this.#guestSource, filename: 'rifty-isolate-guest.js' },
      { code: SNAPSHOT_GUARD, filename: 'rifty-snapshot-guard.js' },
    ]);
    return this.#snap;
  }

  #createFresh(memoryLimitMb: number, initialHooks?: IsolateHooks): Standby {
    const entry: Standby = {
      isolate: undefined as unknown as ivm.Isolate,
      context: undefined as unknown as Promise<ivm.Context>,
      memoryLimitMb,
      hooks: initialHooks,
    };
    const isolate = new ivm.Isolate({
      memoryLimit: memoryLimitMb,
      snapshot: this.#snapshot(),
      onCatastrophicError: () => {
        // Call attribution only if claimed; worker death is ALWAYS unconditional (V8 unrecoverable).
        if (entry.hooks !== undefined) entry.hooks.onCatastrophicError();
        else this.#onWorkerFatal();
      },
      importModuleDynamically: () => {
        if (entry.hooks !== undefined) return entry.hooks.importModuleDynamically();
        throw new Error('unexpected dynamic import before call start');
      },
      onUnhandledRejection: (reason: unknown) => entry.hooks?.onUnhandledRejection(reason),
    });
    (entry as { isolate: ivm.Isolate }).isolate = isolate;
    (entry as { context: Promise<ivm.Context> }).context = isolate.createContext();
    return entry;
  }

  /**
   * Claim the pre-warmed fresh standby isolate if it matches `memoryLimitMb`,
   * else create a fresh isolate from the snapshot. Never reuses an isolate that ran guest code.
   */
  acquire(
    memoryLimitMb: number,
    hooks: IsolateHooks,
  ): { readonly isolate: ivm.Isolate; readonly context: Promise<ivm.Context> } {
    this.#lastMemoryLimitMb = memoryLimitMb;
    const ready = this.#standby;
    if (ready !== undefined && ready.memoryLimitMb === memoryLimitMb && !ready.isolate.isDisposed) {
      this.#standby = undefined;
      ready.hooks = hooks;
      return { isolate: ready.isolate, context: ready.context };
    }
    if (ready !== undefined) this.disposeStandby();
    const fresh = this.#createFresh(memoryLimitMb, hooks);
    return { isolate: fresh.isolate, context: fresh.context };
  }

  get hasStandby(): boolean {
    return this.#standby !== undefined;
  }

  /** Pre-warm one fresh standby isolate matching the last call when idle and well under RSS budget. */
  warmStandby(): void {
    if (this.#standby !== undefined || this.#snap === undefined) return;
    try {
      const entry = this.#createFresh(this.#lastMemoryLimitMb);
      // Discard standby if its context creation rejects before a call claims it.
      entry.context.catch(() => {
        if (this.#standby === entry) this.disposeStandby();
      });
      this.#standby = entry;
    } catch {
      this.#standby = undefined;
    }
  }

  disposeStandby(): void {
    const ready = this.#standby;
    this.#standby = undefined;
    if (ready !== undefined && !ready.isolate.isDisposed) {
      try {
        ready.isolate.dispose();
      } catch {
        // Already disposed.
      }
    }
  }
}
