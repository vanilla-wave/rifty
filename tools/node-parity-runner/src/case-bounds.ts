/**
 * How the runner bounds a case. The verdict never depends on how long the program
 * runs: a bound only says "this never ended" (traps.md wall-clock-assertion-under-load).
 *
 * Physical-worker kinds: a child's run is the case's work, not its parent's drain.
 * The drain cap reads `parentClock`, which stands still while any constructed child
 * is alive: the cap times only the parent's own loop (a handle left after the last
 * child). The case deadline is re-armed by the first `expected` constructions and
 * exits only, so a slow case that progresses stays green and the whole case is
 * bounded by 2·expected + 1 deadlines; a guest that forks without end or a child
 * that never exits stops re-arming it.
 *
 * In-realm kinds: 1 s, or one fixed hang bound for a case marked `longRunning`.
 */
import type { ParityCase } from './types.ts';

/** The one hang bound of every `longRunning` case — never a per-case number. */
export const LONG_RUNNING_HANG_BOUND_MS = 120_000;
export const DEFAULT_CASE_TIMEOUT_MS = 30_000;

export function isPhysicalWorkerCase(testCase: ParityCase): boolean {
  return (
    testCase.kind === 'worker-env' ||
    testCase.kind === 'child-worker' ||
    testCase.kind === 'node-cli-eval'
  );
}

export function drainCapMs(testCase: ParityCase): number {
  if (isPhysicalWorkerCase(testCase)) {
    if (testCase.longRunning !== undefined) {
      throw new TypeError(
        'ParityCase.longRunning is for in-realm kinds; a physical-worker case is judged by its children',
      );
    }
    return 10_000;
  }
  return testCase.longRunning === true ? LONG_RUNNING_HANG_BOUND_MS : 1_000;
}

/** The disposable Worker's deadline unless the caller sets one; past the drain cap. */
export function defaultCaseTimeoutMs(testCase: ParityCase): number {
  return drainCapMs(testCase) === LONG_RUNNING_HANG_BOUND_MS
    ? LONG_RUNNING_HANG_BOUND_MS + DEFAULT_CASE_TIMEOUT_MS
    : DEFAULT_CASE_TIMEOUT_MS;
}

export interface PhysicalWorkerProgress {
  readonly constructed: number;
  readonly exited: number;
  readonly expected: number;
}

export class PhysicalWorkerClock {
  #live = 0;
  #constructed = 0;
  #exited = 0;
  #childrenSince = 0;
  #childrenTotal = 0;

  constructor(
    private readonly expected: number,
    private readonly onProgress: (progress: PhysicalWorkerProgress) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  constructed(): void {
    if (this.#live++ === 0) this.#childrenSince = this.now();
    if (++this.#constructed <= this.expected) this.onProgress(this.progress());
  }

  exited(): void {
    if (this.#live <= 0) throw new Error('physical Worker exited without a construction');
    if (--this.#live === 0) this.#childrenTotal += this.now() - this.#childrenSince;
    if (++this.#exited <= this.expected) this.onProgress(this.progress());
  }

  /** Monotonic; advances only while no physical child is alive. */
  readonly parentClock = (): number => {
    const t = this.now();
    return t - this.#childrenTotal - (this.#live > 0 ? t - this.#childrenSince : 0);
  };

  progress(): PhysicalWorkerProgress {
    return { constructed: this.#constructed, exited: this.#exited, expected: this.expected };
  }
}

export function isPhysicalWorkerProgress(value: unknown): value is PhysicalWorkerProgress {
  const p = value as Partial<PhysicalWorkerProgress> | null;
  return (
    typeof p === 'object' &&
    p !== null &&
    Number.isSafeInteger(p.constructed) &&
    Number.isSafeInteger(p.exited) &&
    Number.isSafeInteger(p.expected)
  );
}

export function describeProgress(p: PhysicalWorkerProgress): string {
  return `without physical Worker progress (constructed ${p.constructed}, exited ${p.exited}, expected ${p.expected})`;
}
