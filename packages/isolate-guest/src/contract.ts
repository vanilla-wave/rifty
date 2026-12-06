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
  /** A tick was queued outside a call (in a microtask): once the call is over, `GuestEntry.ticks`. */
  ticksQueued(): void;
}

/** `globalThis.__riftyIsolateHost`, set by the embedder before the bundle runs. */
export interface GuestHost extends HostFunctions {
  /** Set before bundle load in a fresh context. Omitted or true permits shared buffers. */
  readonly allowSharedArrayBuffer?: boolean;
  /** The call's start, epoch ms (`HostBridge.timeOrigin`). */
  readonly timeOrigin: number;
}

/**
 * `globalThis.__riftyGuest`, defined by the bundle; the embedder takes it before `run`.
 *
 * Node's tick order (`process.nextTick` against promise jobs) needs the embedder's loop (README
 * §Turns): one call at a time per isolate (`run`/`runFile`, `fire`, `rejection`, `status`), each
 * its own task; once it returned (isolated-vm: its promise settled), `ticks` while `ticksQueued`
 * came, then `rejection` with what was reported meanwhile, and again; only then the next call.
 */
export interface GuestEntry {
  /**
   * Start `code` like `node -e`, once: the main module and its ticks; the run's end is `ended`.
   */
  run(code: string): void;
  /**
   * `node <path> [args]` over this realm's FS, cwd `/workspace`, once, instead
   * of `run` (ADR-0568).
   */
  runFile(path: string, args: readonly string[]): void;
  /**
   * After `run`/`runFile`: resolves with the exit status (judge it with `exitStatus`), or
   * `NATURAL_EXIT`: then ask `status`.
   */
  ended(): Promise<number | typeof NATURAL_EXIT> | undefined;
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
   * The unhandled rejections the embedder saw since the last call, in order: a copy of each
   * reason, or `UNCOPYABLE_REJECTION`; they run until the run's status is out (a natural exit's
   * `'exit'` listeners' included).
   */
  rejection(reasons: readonly unknown[]): void;
  /**
   * After `HostFunctions.ticksQueued`, as its own task once the call is over: the ticks microtasks
   * queued, and those they queue; nothing once the run has ended.
   */
  ticks(): void;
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

/** Sent to `rejection` when the reason cannot be copied out of the isolate. */
export const UNCOPYABLE_REJECTION = 'isolate-host:uncopyable-rejection-reason';

/**
 * The directories a fresh guest FS holds: the cwd and rifty's `os.tmpdir()`,
 * both present for any `node` on a machine. A sandbox's first state too (ADR-0568).
 */
export const GUEST_DIRS: readonly string[] = ['/workspace', '/tmp'];

/** The stderr line (prefixed `Error: `) a guest `import()` ends its run with. */
export const IMPORT_GAP =
  'Not implemented: isolate-host.dynamic-import (import() is not available in the rifty isolate host; use require(), ADR-0557)';
