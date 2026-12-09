import { invalidArgType, normalizeEncoding } from './buffer-codec.ts';
/**
 * Node's `buffer.transcode(source, fromEnc, toEnc)` (lib/buffer.js over src/node_i18n.cc): ascii,
 * latin1, ucs2/utf16le, utf8, each pair under the rule Node's converter for it applies (ICU's
 * converters, simdutf for utf8 ↔ ucs2), as measured on v24.16.0:
 * - from ascii/latin1 to ucs2: every byte widened (a byte past 0x7F too);
 * - into ascii/latin1: a code point past the target's range, a malformed sequence, a lone surrogate → `?`,
 *   but an unmappable default-ignorable code point is skipped (ICU's substitute callback);
 * - into utf8 from ascii: a byte past 0x7F → U+FFFD; from utf8: malformed → U+FFFD (maximal subpart);
 * - utf8 → ucs2 and ucs2 → utf8: malformed input or a lone surrogate refuse (`U_INVALID_CHAR_FOUND`),
 *   as does a ucs2 source of no whole unit;
 * - from ucs2: a trailing odd byte dropped, but ucs2 → ucs2 makes it and each lone surrogate U+FFFD
 *   (a final lone high surrogate and the odd byte after it: one).
 * The bytes are walked directly (no string between): any source length a Buffer holds.
 */
import { type Buffer, unpooledCopy } from './buffer.ts';

const reflectApply = Reflect.apply;
const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype) as object;
const typedArrayTag = Object.getOwnPropertyDescriptor(typedArrayPrototype, Symbol.toStringTag)
  ?.get as (this: unknown) => string | undefined;
const ErrorCtor = Error;

const U_ILLEGAL_ARGUMENT_ERROR = 1;
const U_INVALID_CHAR_FOUND = 10;
const ICU_NAMES: Readonly<Record<number, string>> = {
  [U_ILLEGAL_ARGUMENT_ERROR]: 'U_ILLEGAL_ARGUMENT_ERROR',
  [U_INVALID_CHAR_FOUND]: 'U_INVALID_CHAR_FOUND',
};
const REPLACEMENT = 0xfffd;
const QUESTION = 0x3f;

type Supported = 'ascii' | 'latin1' | 'utf16le' | 'utf8';

/** ICU's `IS_DEFAULT_IGNORABLE_CODE_POINT` (ucnv_err.cpp), verbatim. */
function defaultIgnorable(c: number): boolean {
  return (
    c === 0xad ||
    c === 0x34f ||
    c === 0x61c ||
    c === 0x115f ||
    c === 0x1160 ||
    (c >= 0x17b4 && c <= 0x17b5) ||
    (c >= 0x180b && c <= 0x180f) ||
    (c >= 0x200b && c <= 0x200f) ||
    (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2060 && c <= 0x206f) ||
    c === 0x3164 ||
    (c >= 0xfe00 && c <= 0xfe0f) ||
    c === 0xfeff ||
    c === 0xffa0 ||
    (c >= 0xfff0 && c <= 0xfff8) ||
    (c >= 0x1bca0 && c <= 0x1bca3) ||
    (c >= 0x1d173 && c <= 0x1d17a) ||
    (c >= 0xe0000 && c <= 0xe0fff)
  );
}

/** Output bytes, grown as written. */
class Sink {
  bytes: Uint8Array;
  length = 0;
  constructor(capacity: number) {
    this.bytes = new Uint8Array(Math.max(capacity, 4));
  }
  push(byte: number): void {
    if (this.length === this.bytes.length) {
      const grown = new Uint8Array(this.bytes.length * 2);
      grown.set(this.bytes);
      this.bytes = grown;
    }
    this.bytes[this.length++] = byte;
  }
  /** One code point in `to` (a lone surrogate reaches only ascii/latin1/utf16le). */
  codePoint(cp: number, to: Supported): void {
    if (to === 'ascii' || to === 'latin1') {
      if (cp <= (to === 'ascii' ? 0x7f : 0xff)) this.push(cp);
      else if (!defaultIgnorable(cp)) this.push(QUESTION);
    } else if (to === 'utf16le') {
      if (cp > 0xffff) {
        const v = cp - 0x10000;
        this.unit(0xd800 | (v >> 10));
        this.unit(0xdc00 | (v & 0x3ff));
      } else this.unit(cp);
    } else if (cp < 0x80) this.push(cp);
    else if (cp < 0x800) {
      this.push(0xc0 | (cp >> 6));
      this.push(0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      this.push(0xe0 | (cp >> 12));
      this.push(0x80 | ((cp >> 6) & 0x3f));
      this.push(0x80 | (cp & 0x3f));
    } else {
      this.push(0xf0 | (cp >> 18));
      this.push(0x80 | ((cp >> 12) & 0x3f));
      this.push(0x80 | ((cp >> 6) & 0x3f));
      this.push(0x80 | (cp & 0x3f));
    }
  }
  unit(u: number): void {
    this.push(u & 0xff);
    this.push(u >> 8);
  }
}

/**
 * The WHATWG UTF-8 decoder (malformed → U+FFFD per maximal subpart, as ICU's): each code point to
 * `emit`; `false` once a sequence was malformed.
 */
function utf8CodePoints(src: Uint8Array, emit: (cp: number) => void): boolean {
  let wellFormed = true;
  let cp = 0;
  let need = 0;
  let seen = 0;
  let lower = 0x80;
  let upper = 0xbf;
  for (let i = 0; i < src.length; i++) {
    const b = src[i] as number;
    if (need === 0) {
      if (b <= 0x7f) emit(b);
      else if (b >= 0xc2 && b <= 0xdf) {
        need = 1;
        cp = b & 0x1f;
      } else if (b >= 0xe0 && b <= 0xef) {
        if (b === 0xe0) lower = 0xa0;
        if (b === 0xed) upper = 0x9f;
        need = 2;
        cp = b & 0xf;
      } else if (b >= 0xf0 && b <= 0xf4) {
        if (b === 0xf0) lower = 0x90;
        if (b === 0xf4) upper = 0x8f;
        need = 3;
        cp = b & 0x7;
      } else {
        wellFormed = false;
        emit(REPLACEMENT);
      }
      continue;
    }
    if (b < lower || b > upper) {
      cp = need = seen = 0;
      lower = 0x80;
      upper = 0xbf;
      wellFormed = false;
      emit(REPLACEMENT);
      i--;
      continue;
    }
    lower = 0x80;
    upper = 0xbf;
    cp = (cp << 6) | (b & 0x3f);
    if (++seen === need) {
      emit(cp);
      cp = need = seen = 0;
    }
  }
  if (need !== 0) {
    wellFormed = false;
    emit(REPLACEMENT);
  }
  return wellFormed;
}

/** UTF-16LE whole units as code points; a lone surrogate as `lone(unit)`. `false` if one was lone. */
function utf16CodePoints(src: Uint8Array, emit: (cp: number) => void, lone: (u: number) => void) {
  let paired = true;
  const units = src.length >> 1;
  for (let k = 0; k < units; k++) {
    const u = (src[2 * k] as number) | ((src[2 * k + 1] as number) << 8);
    if (u >= 0xd800 && u <= 0xdbff && k + 1 < units) {
      const next = (src[2 * k + 2] as number) | ((src[2 * k + 3] as number) << 8);
      if (next >= 0xdc00 && next <= 0xdfff) {
        emit(0x10000 + ((u - 0xd800) << 10) + (next - 0xdc00));
        k++;
        continue;
      }
    }
    if (u >= 0xd800 && u <= 0xdfff) {
      paired = false;
      lone(u);
    } else emit(u);
  }
  return paired;
}

/** The pair's bytes, or the ICU status Node reports. */
function convert(src: Uint8Array, from: Supported, to: Supported): Uint8Array | number {
  const out = new Sink(src.length * (to === 'utf8' ? 3 : 2));
  const put = (cp: number) => out.codePoint(cp, to);
  if (from === 'ascii' || from === 'latin1') {
    for (let i = 0; i < src.length; i++) {
      const b = src[i] as number;
      // ICU's US-ASCII decoder: a byte past 0x7F is U+FFFD — except into ucs2 (Node's own widening).
      put(from === 'ascii' && b > 0x7f && to !== 'utf16le' ? REPLACEMENT : b);
    }
  } else if (from === 'utf8') {
    if (!utf8CodePoints(src, put) && to === 'utf16le') return U_INVALID_CHAR_FOUND;
  } else {
    const units = src.length >> 1;
    if (to === 'utf8' && units === 0) return U_INVALID_CHAR_FOUND;
    const lone = to === 'utf16le' ? () => out.unit(REPLACEMENT) : () => out.push(QUESTION);
    if (!utf16CodePoints(src, put, lone) && to === 'utf8') return U_INVALID_CHAR_FOUND;
    // ICU's incomplete tail: the odd byte, with a high surrogate before it (its U+FFFD already out).
    const last = units > 0 ? (src[2 * units - 1] as number) : 0;
    if (to === 'utf16le' && src.length % 2 === 1 && !(last >= 0xd8 && last <= 0xdb))
      out.unit(REPLACEMENT);
  }
  return out.bytes.subarray(0, out.length);
}

function supported(enc: unknown): Supported | undefined {
  const canonical = normalizeEncoding(enc);
  return canonical === 'ascii' ||
    canonical === 'latin1' ||
    canonical === 'utf16le' ||
    canonical === 'utf8'
    ? canonical
    : undefined;
}

/** `node:buffer.transcode`: a new Buffer of its own store (never the pool). */
function transcode(source: Uint8Array, fromEncoding: unknown, toEncoding: unknown): Buffer {
  if (!ArrayBuffer.isView(source) || reflectApply(typedArrayTag, source, []) !== 'Uint8Array')
    throw invalidArgType('source', 'an instance of Buffer or Uint8Array', source);
  if (source.length === 0) return unpooledCopy([]);
  const from = supported(fromEncoding);
  const to = supported(toEncoding);
  const result =
    from === undefined || to === undefined ? U_ILLEGAL_ARGUMENT_ERROR : convert(source, from, to);
  if (typeof result !== 'number') return unpooledCopy(result);
  const code = ICU_NAMES[result] as string;
  const error = new ErrorCtor(`Unable to transcode Buffer [${code}]`) as Error & {
    code: string;
    errno: number;
  };
  error.code = code;
  error.errno = result;
  throw error;
}

// Its `name` set as Node's: a minifier renames the declaration (`tests/buffer-names-bundled.test.ts`).
const named = /* @__PURE__ */ Object.defineProperty(transcode, 'name', { value: 'transcode' });
export { named as transcode };
