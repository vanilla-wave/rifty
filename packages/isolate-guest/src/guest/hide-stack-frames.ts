/**
 * Node v24.16.0 `internal/errors` `hideStackFrames` + `makeNodeErrorForHideStackFrame`, shared by
 * the guest's `internal/errors` copies (`node-errors.ts`, `node-encoding.ts`). Captured at load.
 */
const apply = Reflect.apply;
const ErrorCtor = Error;
const captureStackTrace = Error.captureStackTrace;
const getOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor;
const isExtensible = Reflect.isExtensible;
const hasOwn = Object.hasOwn;
type Limit = { stackTraceLimit?: unknown };

/** Node's `isErrorStackTraceLimitWritable` (not building a snapshot). */
function isErrorStackTraceLimitWritable(): boolean {
  const desc = getOwnPropertyDescriptor(ErrorCtor, 'stackTraceLimit');
  if (desc === undefined) return isExtensible(ErrorCtor);
  return hasOwn(desc, 'writable') ? desc.writable === true : desc.set !== undefined;
}

/** `makeNodeErrorForHideStackFrame`: built with the limit at 0; `constructor` reads `Base`. */
export function hideStackFramesError<C extends new (...args: never[]) => Error>(
  Err: C,
  Base: abstract new (...args: never[]) => Error,
): C {
  const NodeError: new (...args: never[]) => Error = Err;
  class HideStackFramesError extends NodeError {
    constructor(...args: never[]) {
      if (isErrorStackTraceLimitWritable()) {
        const limit = (ErrorCtor as Limit).stackTraceLimit;
        (ErrorCtor as Limit).stackTraceLimit = 0;
        super(...args);
        (ErrorCtor as Limit).stackTraceLimit = limit;
      } else super(...args);
    }
    // biome-ignore lint/complexity/useLiteralKeys: a class cannot name an accessor `constructor`
    override get ['constructor']() {
      return Base;
    }
  }
  return HideStackFramesError as unknown as C;
}

/** `hideStackFrames`: the error's frames start at the wrapper's caller, only while there is a limit. */
export function hideStackFrames<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  function wrappedFn(this: unknown, ...args: A): R {
    try {
      return apply(fn, this, args) as R;
    } catch (error) {
      if ((ErrorCtor as Limit).stackTraceLimit) captureStackTrace(error as object, wrappedFn);
      throw error;
    }
  }
  (wrappedFn as { withoutStackTrace?: unknown }).withoutStackTrace = fn;
  return wrappedFn;
}
