/**
 * How the runner bounds a physical-worker case (`worker-env`, `child-worker`,
 * `node-cli-eval`). A child's run is the case's work, not its parent's drain: the
 * drain cap reads `parentClock`, which stands still while any constructed child is
 * alive. The case deadline is an inactivity deadline: it restarts on each of the first
 * `expected` constructions and exits, whichever child they belong to, so the sum of
 * the children's runs is not judged.
 *
 * Costs, accepted:
 * - the deadline is wall-clock, 30 s by default; overlapping children restart it for
 *   each other, so one hung child may red later than 30 s after its construction;
 * - a child that exits before it fires is green: a rifty-only exit delay below 30 s,
 *   red at 10 s before, no longer reds;
 * - a handle the parent leaks while a child lives reds at that deadline, without
 *   the drain cap's ref count;
 * - the whole case may take 2·expected + 1 deadlines (N = 12: 12.5 min) until
 *   `terminate()` is asked for, and `terminate()` itself is unbounded;
 * - the Node oracle keeps 30 s for the whole case, and an outer vitest timeout
 *   (35 s, 90 s) may fire first: still red, without this text.
 */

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

function describeProgress(p: PhysicalWorkerProgress): string {
  return `; last declared physical Worker progress: constructed ${p.constructed}, exited ${p.exited}, expected ${p.expected}`;
}

/** The parent-owned case deadline: a declared child event re-arms it; expiry names the last one. */
export class CaseDeadline {
  #timer: ReturnType<typeof setTimeout>;
  #last: PhysicalWorkerProgress | null = null;
  readonly #arm: () => ReturnType<typeof setTimeout>;

  constructor(
    ms: number,
    onExpire: (error: Error) => void,
    set: (run: () => void, ms: number) => ReturnType<typeof setTimeout>,
    private readonly clearTimer: (timer: ReturnType<typeof setTimeout>) => void,
  ) {
    this.#arm = () =>
      set(() => {
        const last = this.#last === null ? '' : describeProgress(this.#last);
        onExpire(new Error(`rifty parity case timed out after ${ms}ms${last}`));
      }, ms);
    this.#timer = this.#arm();
  }

  progress(progress: PhysicalWorkerProgress): void {
    this.#last = progress;
    this.clearTimer(this.#timer);
    this.#timer = this.#arm();
  }

  clear(): void {
    this.clearTimer(this.#timer);
  }
}
