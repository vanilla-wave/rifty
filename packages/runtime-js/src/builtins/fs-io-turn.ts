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
 * A process end (`exit()`, a fatal error) runs the submitted calls — checks, then operation, as
 * their turn would — no callback (`fs-io-submitted.ts`; Node joins its pool); `worker.terminate()`
 * and a sandbox stop do not.
 * Cost (PR #468): one extra host turn per call, accepted.
 */
import { inFlightIo } from './fs-io-submitted.ts';
import { type PathLike, pathToString } from './fs-path.ts';
import { clearImmediate, queueIoCompletion, setImmediate } from './timers.ts';

// Load-time intrinsics: a program's replacement reaches no call (`fs/no-signal-altered-globals`).
const PromisePrimordial = Promise;
export const { apply } = Reflect;
const { add: setAdd, delete: setDelete } = Set.prototype;

/** What an operation did, told apart by its own `kind`, never by a property's presence. */
export type Outcome<T> =
  | { readonly kind: 'value'; readonly value: T }
  | { readonly kind: 'error'; readonly error: unknown };
/**
 * Checks around an operation (`fs-signal.ts`), so the operation itself is the caller's function:
 * `before` runs first, in the operation's turn (a settling step skips the operation; a throw is the
 * call's error), then the operation, then — not at the process end — `after` over its outcome, in
 * the same turn; the step it returns gives the call's result in the settling turn.
 */
export type Checks<T, R = T> = {
  readonly before: () => (() => R) | null;
  readonly after: (outcome: Outcome<T>) => () => R;
};

/** The outcome's value, its error thrown. */
export function valueOf<T>(outcome: Outcome<T>): T {
  if (outcome.kind === 'error') throw outcome.error;
  return outcome.value;
}

/** `f` without an inferred name: an operation's stack shows `<anonymous>`. */
const anonymous = <F>(f: F): F => f;

/** A promise rejected with `error` (a throw at the call). */
export function rejected<R>(error: unknown): Promise<R> {
  return new PromisePrimordial<R>((_, reject) => reject(error));
}

export function ioTurn<T, R = T>(operation: () => T, checks?: Checks<T, R>): Promise<R> {
  return new PromisePrimordial<R>((resolve, reject) => {
    const inFlight = inFlightIo();
    let submitted = true;
    let cancelCompletion: (() => void) | null = null;
    // The one way to the operation: the submitted call, once — its checks, then its operation — as
    // its turn, or at the process end (`atEnd`: nothing settles).
    const run = anonymous((atEnd?: unknown): void => {
      submitted = false;
      let settle: () => R;
      try {
        const early = checks === undefined ? null : checks.before();
        if (early !== null) settle = early;
        else {
          let outcome: Outcome<T>;
          try {
            outcome = { kind: 'value', value: operation() };
          } catch (error) {
            outcome = { kind: 'error', error };
          }
          if (atEnd === true) return;
          settle =
            checks === undefined
              ? () => valueOf(outcome as unknown as Outcome<R>)
              : checks.after(outcome);
        }
      } catch (error) {
        settle = () => {
          throw error;
        };
      }
      if (atEnd === true) return;
      cancelCompletion = queueIoCompletion(() => {
        apply(setDelete, inFlight, [end]);
        try {
          resolve(settle());
        } catch (error) {
          reject(error);
        }
      });
    });
    // The process ends first: the submitted call still runs, nothing settles, no turn is left.
    const end = (): void => {
      apply(setDelete, inFlight, [end]);
      clearImmediate(turn);
      cancelCompletion?.();
      if (submitted) run(true);
    };
    const turn = setImmediate(run);
    // Registered once its turn exists: a throw while scheduling (it rejects) leaves no end step.
    apply(setAdd, inFlight, [end]);
  });
}

/**
 * `sync` as an async fs API whose arguments are a path and primitives (`open`, `close`,
 * `ftruncate`): its first `paths` arguments (a `Buffer`/`URL` path as its string) are fixed at
 * the call, as Node validates them there.
 */
export function inTurn<A extends unknown[], R>(sync: (...args: A) => R, paths = 1) {
  return (...args: A): Promise<R> => {
    try {
      for (let i = 0; i < paths && i < args.length; i++) {
        const value = args[i];
        if (typeof value === 'object' && value !== null) args[i] = pathToString(value as PathLike);
      }
    } catch (error) {
      return rejected(error);
    }
    return ioTurn(() => apply(sync, undefined, args) as R);
  };
}
