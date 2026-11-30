/**
 * `process.exitCode` and the exit status, on primordials captured at load: a guest's
 * replacement decides neither (PR #486).
 */
import { withCode } from '../internal/primordial-error.ts';

const reflectApply = Reflect.apply;
const NumberPrimordial = Number;
const numberIsInteger = Number.isInteger;
const mathTrunc = Math.trunc;
const stringTrim = String.prototype.trim;
const RangeErrorPrimordial = RangeError;
const TypeErrorPrimordial = TypeError;

/** A process exit code is a uint8 (`exit(256)` → 0, `exit(-1)` → 255). */
export function toUint8ExitCode(n: number): number {
  return ((mathTrunc(n) % 256) + 256) % 256;
}

function outOfRange(received: string): Error {
  return withCode(
    new RangeErrorPrimordial(
      `The value of "code" is out of range. It must be an integer. Received ${received}`,
    ),
    'ERR_OUT_OF_RANGE',
  );
}

export function coerceExitCode(v: unknown): number {
  if (v === undefined || v === null) return 0;
  if (typeof v === 'number') {
    if (numberIsInteger(v)) return v;
    throw outOfRange(`${v}`);
  }
  if (typeof v === 'string') {
    const n = NumberPrimordial(v);
    if (reflectApply(stringTrim, v, []) !== '' && numberIsInteger(n)) return n;
    throw outOfRange(`'${v}'`);
  }
  throw withCode(
    new TypeErrorPrimordial(
      `The "code" argument must be of type number or string. Received ${typeof v}`,
    ),
    'ERR_INVALID_ARG_TYPE',
  );
}
