/**
 * The one completion path of the async `fs` APIs (callback and `fs.promises`; not
 * `read(0)`, stdin's own path), as Node's threadpool round trip. Every call takes two
 * turns: `operation` runs in a host turn (an immediate), its outcome settles in the next
 * I/O completion turn (a Node host's `MessagePort`, its poll phase; elsewhere the immediate
 * queue). So a chain of fs calls yields to timers, the immediates queued beside a call run
 * before its completion, and those a completion queues run before a due timer. Where Node
 * races (a call from a timer, an immediate or the main module: the pool done or not by the
 * next poll) this is Node's later order; one turn where rifty "knows" the turn is not poll
 * was tried and dropped (`backlog/runtime-js/loop-phase-of-current-turn`). The sync exchange
 * behind `operation` is over before the settling turn is queued: two requests never overlap
 * on a sync-RPC ring. The caller parses its arguments at the call as Node's JS layer does
 * (`fs-arguments.ts`); `operation` reads a view's data bytes when it runs (`view-bytes.ts`).
 * A process end (`exit()`, a fatal error) runs the submitted operations, no callback
 * (`fs-io-submitted.ts`; Node joins its pool); `worker.terminate()` and a sandbox stop do not.
 * Cost (PR #468): one extra host turn per call, accepted.
 */
import { inFlightIo } from './fs-io-submitted.ts';
import { type PathLike, pathToString } from './fs-path.ts';
import { clearImmediate, queueIoCompletion, setImmediate } from './timers.ts';

const PromisePrimordial = Promise;

export type Outcome<T> = { readonly value: T } | { readonly error: unknown };
/**
 * Checks around an operation (`fs-signal.ts`), so the operation itself is the caller's function:
 * `before` runs first in its turn (a result skips the operation; a throw is its error), `completion`
 * maps its outcome in the settling turn (a throw rejects).
 */
export type Checks<T, R = T> = {
  before?(): { readonly value: R } | undefined;
  completion?(outcome: Outcome<T>): R;
};
/** An operation, or one with its checks (`ioTurn`'s arguments). */
export type Turn<R> = (() => R) | readonly [() => unknown, Checks<unknown, R>?];

export function ioTurn<T, R = T>(operation: () => T, checks?: Checks<T, R>): Promise<R> {
  return new PromisePrimordial<R>((resolve, reject) => {
    const inFlight = inFlightIo();
    let submitted = true;
    let cancelCompletion: (() => void) | null = null;
    // The process ends first: a submitted operation still runs, nothing settles, no turn is left.
    const end = (): void => {
      inFlight.delete(end);
      clearImmediate(turn);
      cancelCompletion?.();
      if (!submitted) return;
      submitted = false;
      try {
        operation();
      } catch {
        // Its callback would have had it; there is none now.
      }
    };
    const turn = setImmediate(() => {
      submitted = false;
      let early: { readonly value: R } | undefined;
      let outcome: Outcome<T>;
      try {
        early = checks?.before?.();
        outcome = early ? { value: undefined as T } : { value: operation() };
      } catch (error) {
        outcome = { error };
      }
      const settle = (): R => {
        if (early) return early.value;
        if (checks?.completion) return checks.completion(outcome);
        if ('error' in outcome) throw outcome.error;
        return outcome.value as unknown as R;
      };
      cancelCompletion = queueIoCompletion(() => {
        inFlight.delete(end);
        try {
          resolve(settle());
        } catch (error) {
          reject(error);
        }
      });
    });
    // Registered once its turn exists: a throw while scheduling (it rejects) leaves no end step.
    inFlight.add(end);
  });
}

/**
 * `sync` as an async fs API whose arguments are a path and primitives (`open`, `close`,
 * `ftruncate`): its first `paths` arguments (a `Buffer`/`URL` path as its string) are fixed at
 * the call, as Node validates them there.
 */
export function inTurn<A extends unknown[], R>(sync: (...args: A) => R, paths = 1) {
  return (...args: A): Promise<R> => {
    let captured: A;
    try {
      captured = args.map((value, index) =>
        index < paths && typeof value === 'object' && value !== null
          ? pathToString(value as PathLike)
          : value,
      ) as A;
    } catch (error) {
      return PromisePrimordial.reject(error);
    }
    return ioTurn(() => sync(...captured));
  };
}
