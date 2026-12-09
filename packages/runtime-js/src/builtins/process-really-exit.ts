/**
 * Node's `process.reallyExit` (bootstrap `process.reallyExit = rawMethods.reallyExit`): ends the
 * process with `code` (C++ `Int32Value`), no `'exit'`. `process.exit()` ends in it, looked up on
 * the process at call time, so a guest's replacement (signal-exit) runs, and a replacement that
 * returns lets `exit()` return, as in Node (`per_thread.js` `exit`).
 */
const defineProperty = Object.defineProperty;

export function defineReallyExit(process: object, end: (status: number) => never): void {
  // Rest parameter: Node's native has `length` 0.
  const { reallyExit } = {
    reallyExit(...args: unknown[]): never {
      let status = 0;
      try {
        status = (args[0] as number) | 0;
      } catch {
        // C++ `Int32Value(…).FromMaybe(0)`: a BigInt, Symbol or throwing `valueOf` ends with 0.
      }
      return end(status);
    },
  };
  defineProperty(process, 'reallyExit', {
    value: reallyExit,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/** `process.reallyExit(process.exitCode || kNoFailure)`, both read through the process. */
export function callReallyExit(node: object): undefined {
  // Named `process`: a missing member throws V8's `process.reallyExit is not a function`.
  const process = node as { reallyExit(code: unknown): unknown; exitCode: unknown };
  process.reallyExit(process.exitCode || 0);
  return undefined;
}
