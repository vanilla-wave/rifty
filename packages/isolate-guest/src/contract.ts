/**
 * The bridge contract between the guest bundle and its embedder (ADR-0558).
 * Shared by the bundle and the host side; no Node or embedder import here.
 * Unstable: any release may change it (README §Versions).
 */
import type { SnapshotOptions } from './snapshot.ts';

/** What the guest can call on the host. Every argument is guest-controlled. */
export interface HostFunctions {
  /** Guest stdout (1) / stderr (2) bytes. */
  write(fd: 1 | 2, bytes: Uint8Array): void;
  /** Arm host timer `id` (1..2^31-1) for `ms` (0..2^31-1; 0 = the next host turn); expiry → `GuestEntry.fire(id)`. */
  timerStart(id: number, ms: number, repeat: boolean): void;
  timerClear(id: number): void;
  /** ms since `timeOrigin` (the call's start). */
  now(): number;
  /** `byteLength` (0..65536) random bytes. */
  random(byteLength: number): Uint8Array;
  /**
   * The run ran out of memory outside its isolate heap (the URL engine's wasm space, or its module
   * could not be built, ADR-0590): end it as out of memory. The guest then throws; it may run on
   * until the embedder stops the isolate.
   */
  exhausted(): void;
  /**
   * A call of the run's host function `index` (`GuestHost.functions`) with its value's bytes
   * (`host-values.ts`, ADR-0591): its id (1, 2, …), settled by `GuestEntry.settle`; 0 when the run
   * takes no call any more (never settled). A throw refuses it.
   */
  call(index: number, bytes: Uint8Array): number;
}

/** `globalThis.__riftyIsolateHost`, set by the embedder before the bundle runs. */
export interface GuestHost extends HostFunctions {
  /** Set before bundle load in a fresh context. Omitted or true permits shared buffers. */
  readonly allowSharedArrayBuffer?: boolean;
  /** The call's start, epoch ms (`HostBridge.timeOrigin`). */
  readonly timeOrigin: number;
  /** The names of the run's host functions (ADR-0591), by index; none: no `rifty:host`. */
  readonly functions?: readonly string[];
  /** Optional one-shot lazy loader returning `eval-ts.js` for invalid-JS `node -e` TS detection. */
  readonly loadEvalTs?: () => string | null;
}

/** `globalThis.__riftyGuest`, defined by the bundle; the embedder takes it before `run`. */
export interface GuestEntry {
  /**
   * Run `code` like `node -e`, once. Resolves with the exit status (judge it with
   * `exitStatus`), or `NATURAL_EXIT`: then ask `status`.
   */
  run(code: string): Promise<number | typeof NATURAL_EXIT>;
  /**
   * `node <path> [args]` over this realm's FS, cwd `/workspace`, once, instead
   * of `run` (ADR-0568). Resolves as `run`.
   */
  runFile(path: string, args: readonly string[]): Promise<number | typeof NATURAL_EXIT>;
  /**
   * After `NATURAL_EXIT`: the exit status, or `NATURAL_EXIT` again while the
   * rejections reported before this call may still run. Call it as its own task
   * (isolated-vm: `Reference.apply`, whose result follows the task's rejection
   * reports) until it returns a status.
   */
  status(): number | typeof NATURAL_EXIT;
  /** Host timer `id` expired; once the run leaves `running` (its status out, a natural exit included) it runs nothing. */
  fire(id: number): void;
  /**
   * An unhandled rejection the embedder saw: a copy of the reason, or `UNCOPYABLE_REJECTION`;
   * it runs until the run's status is out (a natural exit's `'exit'` listeners' included).
   */
  rejection(reason: unknown): void;
  /**
   * Host call `id` settled: `ok` its value, else `{ name, message, code? }` (`name` `Error`,
   * `TypeError` or `RangeError`) the guest's error is made from. Delivered while the run runs only.
   */
  settle(id: number, ok: boolean, value: unknown): void;
  /**
   * The realm's whole FS as a snapshot (ADR-0567) — after `restoreLayered`, its layered state
   * (ADR-0572 §5); whenever no guest code runs, after `run` included.
   */
  snapshot(options: SnapshotOptions): Uint8Array;
  /**
   * Replace the realm's FS with a snapshot; only before `run`, else `ERR_FS_SNAPSHOT_NOT_FRESH`.
   * A failure while writing is `ERR_FS_SNAPSHOT_INCOMPLETE`: `run`, `snapshot` and `restore`
   * then refuse with it — dispose the isolate.
   */
  restore(bytes: Uint8Array, options: SnapshotOptions): void;
  /**
   * Instead of `restore`: the realm's only FS becomes a sandbox over a template — `pack` its
   * layer (`packTemplate`), `bytes` its layered state (`writeLayeredState`). Only before `run`; after it `restore` refuses
   * (`ERR_FS_SNAPSHOT_NOT_FRESH`).
   */
  restoreLayered(pack: ArrayBuffer, bytes: Uint8Array, options: SnapshotOptions): void;
}

/**
 * `run` reached a natural exit: its `'exit'` listeners ran, and Node still processes
 * what they queued — rejections included — before it reads the status (`status`).
 */
export const NATURAL_EXIT = 'isolate-host:natural-exit';

/**
 * `run` rejected `node -e` source as invalid JS while off-thread TypeScript classification is
 * enabled: no guest code ran; the embedder classifies the source off-thread and re-enters via
 * `runWithEvalTs`.
 */
export const NEEDS_EVAL_TS = 'isolate-host:needs-eval-ts';

/** Sent to `rejection` when the reason cannot be copied out of the isolate. */
export const UNCOPYABLE_REJECTION = 'isolate-host:uncopyable-rejection-reason';

/**
 * The directories a fresh guest FS holds: the cwd and rifty's `os.tmpdir()`,
 * both present for any `node` on a machine. A sandbox's first state too (ADR-0568).
 */
export const GUEST_DIRS: readonly string[] = ['/workspace', '/tmp'];

/** The stderr line (prefixed `Error: `) a guest `import()` ends its run with. */
export const IMPORT_GAP =
  'Not implemented: isolate-host.dynamic-import (import() in -e code or vm-compiled source is not available in the rifty isolate host; run a file with sandbox.exec, or use require(), ADR-0557)';
