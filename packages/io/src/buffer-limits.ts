/**
 * `node:buffer`'s `kMaxLength` / `kStringMaxLength` (and `constants`), and the allocation refusal
 * Node gives at sizes within `kMaxLength` its host cannot hold.
 *
 * `kMaxLength`: Node's 2^53 - 1 on every host. An engine refusing a smaller length (Chromium's V8
 * sandbox: past 2^35 - 1, "Invalid typed array length") is a host that cannot give the bytes, as
 * Node short of memory: the allocation answers with Node's allocation-failure error.
 *
 * `kStringMaxLength`: the engine's own longest string, read once at load (V8: 2^29 - 24, Node's;
 * SpiderMonkey 2^30 - 2). Strings cannot be translated, so the number follows the engine.
 */

const RangeErrorCtor = RangeError;

/** Node's `kMaxLength` on 64-bit: V8's typed-array maximum. */
export const kMaxLength = 2 ** 53 - 1;

/** A rope of `n` code units (doublings joined: no flat copy), or `false` when the engine refuses `n`. */
function holdsString(n: number): boolean {
  let piece = 'a';
  let s = '';
  try {
    for (let rest = n; ; ) {
      if (rest % 2 === 1) s += piece;
      rest = Math.floor(rest / 2);
      if (rest === 0) break;
      piece += piece;
    }
  } catch {
    // The engine's refusal, its only throw here: V8's `RangeError`, SpiderMonkey's `InternalError`.
    return false;
  }
  return s.length === n;
}

/** The largest `n` the engine holds as one string (2^32: past every engine's limit). */
function longestString(): number {
  let lo = 0;
  let hi = 2 ** 32;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (holdsString(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** The engine's `String::kMaxLength`. */
export const kStringMaxLength: number = longestString();

/** Node's `buffer.constants`: a plain object, its two members read-only. */
export function bufferConstants(): {
  readonly MAX_LENGTH: number;
  readonly MAX_STRING_LENGTH: number;
} {
  const constants = {};
  Object.defineProperties(constants, {
    MAX_LENGTH: { value: kMaxLength, writable: false, enumerable: true, configurable: false },
    MAX_STRING_LENGTH: {
      value: kStringMaxLength,
      writable: false,
      enumerable: true,
      configurable: false,
    },
  });
  return constants as { readonly MAX_LENGTH: number; readonly MAX_STRING_LENGTH: number };
}

/**
 * `new FastBuffer(size)` (`alloc` without a fill, `from` of a length): V8's own `RangeError` when
 * the host cannot give the bytes.
 */
export function allocationFailed(): RangeError {
  return new RangeErrorCtor('Array buffer allocation failed');
}

/** Node's `createUnsafeBuffer` (`allocUnsafe*`, a filled `alloc`, `concat`): its binding's refusal. */
export function memoryAllocationFailed(): RangeError {
  const error = new RangeErrorCtor('Failed to allocate memory') as RangeError & { code: string };
  error.code = 'ERR_MEMORY_ALLOCATION_FAILED';
  return error;
}
