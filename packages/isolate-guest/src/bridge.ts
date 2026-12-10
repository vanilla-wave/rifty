/**
 * Host side of the bridge (ADR-0558): the guest is hostile, so every argument
 * is validated, every failure is a guest-safe `TypeError` (name + message, no
 * host frame or path), and nothing a call or a timer does throws into the
 * embedder's own event loop. Embedder-neutral: the embedder wraps
 * `functions` in its own callback type.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { HostFunctions } from './contract.ts';

let cachedEvalTsSource: string | null | undefined;
function readEvalTsSource(): string | null {
  if (cachedEvalTsSource !== undefined) return cachedEvalTsSource;
  for (const rel of ['./eval-ts.js', '../dist/eval-ts.js']) {
    try {
      cachedEvalTsSource = readFileSync(new URL(rel, import.meta.url), 'utf8');
      return cachedEvalTsSource;
    } catch {}
  }
  cachedEvalTsSource = null;
  return null;
}

const MAX_TIMER = 2 ** 31 - 1;

/** Errors `refuse` created: the only ones `guard` lets through. */
const refusals = new WeakSet<object>();

/** A refusal the guest sees: no host stack crosses the boundary. */
function refuse(message: string): never {
  const error = new TypeError(`isolate-host bridge: ${message}`);
  error.stack = `TypeError: ${error.message}`;
  refusals.add(error);
  throw error;
}

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** Run `fn`; anything but the bridge's own refusal becomes `<name> failed`, never a host error. */
function guard<A extends unknown[], R>(name: string, fn: (...args: A) => R): (...args: A) => R {
  return (...args) => {
    try {
      return fn(...args);
    } catch (error) {
      // By identity: a hook's own `TypeError('isolate-host bridge: …')` carries host text and stack.
      if (refusals.has(error as object)) throw error;
      return refuse(`${name} failed`);
    }
  };
}

/** What the embedder does with validated calls. */
export interface HostHooks {
  write(fd: 1 | 2, bytes: Uint8Array): void;
  /**
   * Deliver expiry to the guest (`GuestEntry.fire`). Return a promise that settles
   * once the guest ran it: a repeating timer re-arms only then (no tick queues
   * behind a running callback), keeping Node's period from the tick's start.
   * A throw or a rejection ends that timer.
   */
  fire(id: number): unknown;
  /** The guest's `exhausted()`: end the run as out of memory (the embedder's `termination`). */
  exhausted(): void;
  /**
   * A host-function call (`HostFunctions.call`, ADR-0591), its arguments checked as to type: its id,
   * or 0. Omitted: the embedder gives no functions, and a call is refused.
   */
  call?(index: number, bytes: Uint8Array): number;
}

export interface HostBridge {
  /** Install these, and only these, for the guest (plus `timeOrigin`). */
  readonly functions: HostFunctions;
  /** The guest's `performance.timeOrigin`: this bridge's creation, epoch ms. */
  readonly timeOrigin: number;
  /** End of the call: clear every host timer; later `timerStart` arms nothing. */
  close(): void;
}

/** One armed timer: its host cancel, or `null` while its expiry is with the guest. */
interface Slot {
  cancel: (() => void) | null;
}

export function createHostBridge(hooks: HostHooks): HostBridge {
  // The guest's clock starts with its call, as a fresh `node -e` process's does:
  // never the embedder's uptime, and nothing that links one call to another.
  const origin = performance.now();
  // Per id, the slot of its current timer: a reused id gets a new slot, so a
  // stale delivery of the old timer can only touch its own.
  const timers = new Map<number, Slot>();
  let closed = false;
  let evalTsServed = false;
  const clear = (id: number): void => {
    timers.get(id)?.cancel?.();
    timers.delete(id);
  };
  const functions: HostFunctions = {
    write: guard('write', (fd: unknown, bytes: unknown) => {
      if (fd !== 1 && fd !== 2) refuse('write: fd must be 1 or 2');
      if (!(bytes instanceof Uint8Array)) refuse('write: bytes must be a Uint8Array');
      hooks.write(fd, bytes);
    }),
    timerStart: guard('timerStart', (id: unknown, ms: unknown, repeat: unknown) => {
      if (!isInt(id, 1, MAX_TIMER)) refuse('timerStart: id must be an integer in 1..2^31-1');
      if (typeof ms !== 'number' || !(ms >= 0 && ms <= MAX_TIMER))
        refuse('timerStart: ms out of range');
      if (typeof repeat !== 'boolean') refuse('timerStart: repeat must be a boolean');
      if (closed) return;
      clear(id);
      const slot: Slot = { cancel: null };
      timers.set(id, slot);
      const live = (): boolean => !closed && timers.get(id) === slot;
      // 0 ms = the next host turn (the guest's `setImmediate`): the host's check phase,
      // not a 1 ms timer.
      const arm = (delay: number): void => {
        if (delay === 0) {
          const handle = setImmediate(tick);
          slot.cancel = () => clearImmediate(handle);
        } else {
          const handle = setTimeout(tick, delay);
          slot.cancel = () => clearTimeout(handle);
        }
      };
      const tick = (): void => {
        const started = performance.now();
        slot.cancel = null;
        if (!repeat) timers.delete(id);
        // Node re-arms from the tick's start (its period holds; an overrun ticks again at
        // once), but only once the guest ran it: no tick queues behind a running one.
        // Whole ms, rounded up: a fractional delay fires early.
        const rearm = (): void => {
          if (repeat && live()) arm(Math.max(1, Math.ceil(started + ms - performance.now())));
        };
        // A rejection (the isolate is gone) ends the timer and never reaches the embedder's loop.
        const end = (): void => {
          if (live()) timers.delete(id);
        };
        try {
          const delivered = hooks.fire(id);
          const then = (delivered as PromiseLike<unknown> | null | undefined)?.then;
          if (typeof then === 'function') then.call(delivered, rearm, end);
          else rearm();
        } catch {
          // The embedder cannot deliver: this timer has nothing left to do.
          if (live()) clear(id);
        }
      };
      arm(ms);
    }),
    timerClear: guard('timerClear', (id: unknown) => {
      if (!isInt(id, 1, MAX_TIMER)) refuse('timerClear: id must be an integer in 1..2^31-1');
      clear(id);
    }),
    now: guard('now', () => performance.now() - origin),
    exhausted: guard('exhausted', () => {
      hooks.exhausted();
    }),
    call: guard('call', (index: unknown, bytes: unknown) => {
      if (!isInt(index, 0, MAX_TIMER)) refuse('call: index must be an integer in 0..2^31-1');
      if (!(bytes instanceof Uint8Array)) refuse('call: bytes must be a Uint8Array');
      if (hooks.call === undefined) refuse('call: no host functions');
      return hooks.call(index, bytes);
    }),
    random: guard('random', (n: unknown) => {
      if (!isInt(n, 0, 65536)) refuse('random: length must be an integer in 0..65536');
      return new Uint8Array(randomBytes(n));
    }),
    loadEvalTs: guard('loadEvalTs', () => {
      if (closed || evalTsServed) return null;
      evalTsServed = true;
      return readEvalTsSource();
    }),
  };
  return {
    functions,
    timeOrigin: performance.timeOrigin + origin,
    close() {
      closed = true;
      for (const slot of timers.values()) slot.cancel?.();
      timers.clear();
    },
  };
}

/** The run's exit status from what `GuestEntry.run` resolved with: an integer 0..255, else 1. */
export function exitStatus(value: unknown): number {
  return isInt(value, 0, 255) ? value : 1;
}
