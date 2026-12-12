/**
 * Static syntactic name parser for `Function.prototype.toString()` headers (V8's
 * `Object::NoSideEffectsToString` / `SharedFunctionInfo::Name`, ADR-0598).
 * Pure character scanning over captured `String.prototype` methods: never runs `RegExp#exec`
 * (which mutates guest-visible `RegExp.$1` / `RegExp.lastMatch`) and never uses array
 * destructuring (which invokes `Array.prototype[Symbol.iterator]`).
 */
type Fn = (...args: never[]) => unknown;
const apply = Reflect.apply as (fn: Fn, self: unknown, args: readonly unknown[]) => unknown;
const slice = String.prototype.slice as Fn;
const charCodeAt = String.prototype.charCodeAt as Fn;
const fromCodePoint = String.fromCodePoint;
const NumberCtor = Number;
const isNaNNumber = Number.isNaN;
const BigIntCtor = BigInt;
const cut = (s: string, start: number, end?: number): string =>
  apply(slice, s, end === undefined ? [start] : [start, end]) as string;
const codeAt = (s: string, i: number): number => apply(charCodeAt, s, [i]) as number;

const isWs = (c: number): boolean =>
  c === 32 ||
  (c >= 9 && c <= 13) ||
  c === 0xa0 ||
  c === 0x1680 ||
  (c >= 0x2000 && c <= 0x200a) ||
  c === 0x2028 ||
  c === 0x2029 ||
  c === 0x202f ||
  c === 0x205f ||
  c === 0x3000 ||
  c === 0xfeff;
const isIdentStop = (c: number): boolean =>
  isWs(c) ||
  c === 40 || // (
  c === 41 || // )
  c === 42 || // *
  c === 44 || // ,
  c === 47 || // /
  c === 58 || // :
  c === 59 || // ;
  c === 61 || // =
  c === 91 || // [
  c === 93 || // ]
  c === 123 || // {
  c === 125; // }
function hexVal(c: number): number {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 65 && c <= 70) return c - 55;
  if (c >= 97 && c <= 102) return c - 87;
  return -1;
}
function skipWsComments(s: string, from: number): number {
  const n = s.length;
  let i = from;
  while (i < n) {
    const c = codeAt(s, i);
    if (isWs(c)) {
      i++;
      continue;
    }
    if (c === 47 && i + 1 < n) {
      const next = codeAt(s, i + 1);
      if (next === 42) {
        i += 2;
        while (i + 1 < n && !(codeAt(s, i) === 42 && codeAt(s, i + 1) === 47)) i++;
        i = i + 1 < n ? i + 2 : n;
        continue;
      }
      if (next === 47) {
        i += 2;
        while (
          i < n &&
          codeAt(s, i) !== 10 &&
          codeAt(s, i) !== 13 &&
          codeAt(s, i) !== 0x2028 &&
          codeAt(s, i) !== 0x2029
        )
          i++;
        continue;
      }
    }
    break;
  }
  return i;
}
let identEnd = 0;
function readIdent(s: string, from: number): string {
  const n = s.length;
  let i = from;
  let out = '';
  let start = from;
  while (i < n) {
    const c = codeAt(s, i);
    if (isIdentStop(c)) break;
    if (c === 92 && i + 1 < n && codeAt(s, i + 1) === 117) {
      if (i > start) out += cut(s, start, i);
      if (i + 2 < n && codeAt(s, i + 2) === 123) {
        let j = i + 3;
        let cp = 0;
        let digits = 0;
        while (j < n && codeAt(s, j) !== 125) {
          const h = hexVal(codeAt(s, j));
          if (h < 0) break;
          cp = cp * 16 + h;
          digits++;
          j++;
        }
        if (digits > 0 && j < n && codeAt(s, j) === 125 && cp <= 0x10ffff) {
          out += fromCodePoint(cp);
          i = j + 1;
          start = i;
          continue;
        }
      } else if (i + 5 < n) {
        const h0 = hexVal(codeAt(s, i + 2));
        const h1 = hexVal(codeAt(s, i + 3));
        const h2 = hexVal(codeAt(s, i + 4));
        const h3 = hexVal(codeAt(s, i + 5));
        if (h0 >= 0 && h1 >= 0 && h2 >= 0 && h3 >= 0) {
          out += fromCodePoint((h0 << 12) | (h1 << 8) | (h2 << 4) | h3);
          i += 6;
          start = i;
          continue;
        }
      }
    }
    i++;
  }
  if (i > start) out += cut(s, start, i);
  identEnd = i;
  return out;
}
function readBracketName(s: string, from: number): string | null {
  const n = s.length;
  if (from >= n || codeAt(s, from) !== 91) return null;
  let depth = 0;
  for (let i = from; i < n; i++) {
    const c = codeAt(s, i);
    if (c === 91) depth++;
    else if (c === 93) {
      depth--;
      if (depth === 0) {
        identEnd = i + 1;
        return cut(s, from, i + 1);
      }
    }
  }
  return null;
}
function readStringLiteral(s: string, from: number): string | undefined {
  const n = s.length;
  const quote = codeAt(s, from);
  let i = from + 1;
  let out = '';
  let start = i;
  while (i < n) {
    const c = codeAt(s, i);
    if (c === quote) {
      if (i > start) out += cut(s, start, i);
      identEnd = i + 1;
      return out;
    }
    if (c === 92 && i + 1 < n) {
      if (i > start) out += cut(s, start, i);
      const esc = codeAt(s, i + 1);
      if (esc === 110) {
        out += '\n';
        i += 2;
      } else if (esc === 114) {
        out += '\r';
        i += 2;
      } else if (esc === 116) {
        out += '\t';
        i += 2;
      } else if (esc === 98) {
        out += '\b';
        i += 2;
      } else if (esc === 102) {
        out += '\f';
        i += 2;
      } else if (esc === 118) {
        out += '\v';
        i += 2;
      } else if (esc === 48) {
        out += '\0';
        i += 2;
      } else if (esc === 13) {
        i += i + 2 < n && codeAt(s, i + 2) === 10 ? 3 : 2;
      } else if (esc === 10 || esc === 0x2028 || esc === 0x2029) {
        i += 2;
      } else if (esc === 120 && i + 3 < n) {
        const h0 = hexVal(codeAt(s, i + 2));
        const h1 = hexVal(codeAt(s, i + 3));
        if (h0 >= 0 && h1 >= 0) {
          out += fromCodePoint((h0 << 4) | h1);
          i += 4;
        } else {
          out += 'x';
          i += 2;
        }
      } else if (esc === 117) {
        if (i + 2 < n && codeAt(s, i + 2) === 123) {
          let j = i + 3;
          let cp = 0;
          let digits = 0;
          while (j < n && codeAt(s, j) !== 125) {
            const h = hexVal(codeAt(s, j));
            if (h < 0) break;
            cp = cp * 16 + h;
            digits++;
            j++;
          }
          if (digits > 0 && j < n && codeAt(s, j) === 125 && cp <= 0x10ffff) {
            out += fromCodePoint(cp);
            i = j + 1;
          } else {
            out += 'u';
            i += 2;
          }
        } else if (i + 5 < n) {
          const h0 = hexVal(codeAt(s, i + 2));
          const h1 = hexVal(codeAt(s, i + 3));
          const h2 = hexVal(codeAt(s, i + 4));
          const h3 = hexVal(codeAt(s, i + 5));
          if (h0 >= 0 && h1 >= 0 && h2 >= 0 && h3 >= 0) {
            out += fromCodePoint((h0 << 12) | (h1 << 8) | (h2 << 4) | h3);
            i += 6;
          } else {
            out += 'u';
            i += 2;
          }
        } else {
          out += 'u';
          i += 2;
        }
      } else {
        out += cut(s, i + 1, i + 2);
        i += 2;
      }
      start = i;
      continue;
    }
    i++;
  }
  return undefined;
}
function readNumericLiteral(s: string, from: number): string | undefined {
  const n = s.length;
  let i = from;
  let raw = '';
  let prev = 0;
  while (i < n) {
    const c = codeAt(s, i);
    const isNumChar =
      (c >= 48 && c <= 57) ||
      (c >= 65 && c <= 90) ||
      (c >= 97 && c <= 122) ||
      c === 46 ||
      c === 95 ||
      ((c === 43 || c === 45) && (prev === 69 || prev === 101));
    if (!isNumChar) break;
    if (c !== 95) raw += cut(s, i, i + 1);
    prev = c;
    i++;
  }
  if (raw === '') return undefined;
  identEnd = i;
  try {
    if (codeAt(raw, raw.length - 1) === 110) return `${BigIntCtor(cut(raw, 0, raw.length - 1))}`;
    // Legacy octal integer literal in sloppy mode (`010` → `'8'`, `077` → `'63'`); `08`/`09` keep `'08'`/`'09'`.
    if (raw.length > 1 && codeAt(raw, 0) === 48) {
      if (raw === '08' || raw === '09') return raw;
      let allOctal = true;
      let octVal = 0;
      for (let j = 1; j < raw.length; j++) {
        const d = codeAt(raw, j);
        if (d < 48 || d > 55) {
          allOctal = false;
          break;
        }
        octVal = octVal * 8 + (d - 48);
      }
      if (allOctal) return `${octVal}`;
    }
    const num = NumberCtor(raw);
    return isNaNNumber(num) ? undefined : `${num}`;
  } catch {
    return undefined;
  }
}
/** Reads a method/accessor property name: string, `null` for computed `[...]`, or `undefined`. */
function readMethodPropName(s: string, from: number): string | null | undefined {
  const n = s.length;
  if (from >= n) return undefined;
  const c = codeAt(s, from);
  if (c === 91) return null;
  if (c === 39 || c === 34) return readStringLiteral(s, from);
  if ((c >= 48 && c <= 57) || c === 46) return readNumericLiteral(s, from);
  const id = readIdent(s, from);
  return id === '' ? undefined : id;
}
const isNativeCodeBody = (s: string): boolean =>
  s.length >= 17 && cut(s, s.length - 17) === '{ [native code] }';

function skipQuoted(s: string, from: number, quote: number): number {
  const n = s.length;
  let i = from + 1;
  while (i < n) {
    const c = codeAt(s, i);
    if (c === 92) {
      i += 2;
      continue;
    }
    if (c === quote) return i + 1;
    i++;
  }
  return n;
}
function skipTemplate(s: string, from: number): number {
  const n = s.length;
  let i = from + 1;
  while (i < n) {
    const c = codeAt(s, i);
    if (c === 92) {
      i += 2;
      continue;
    }
    if (c === 96) return i + 1;
    if (c === 36 && i + 1 < n && codeAt(s, i + 1) === 123) {
      i += 2;
      let braces = 1;
      while (i < n && braces > 0) {
        const ch = codeAt(s, i);
        if (ch === 39 || ch === 34) i = skipQuoted(s, i, ch);
        else if (ch === 96) i = skipTemplate(s, i);
        else if (ch === 123) {
          braces++;
          i++;
        } else if (ch === 125) {
          braces--;
          i++;
        } else i++;
      }
      continue;
    }
    i++;
  }
  return n;
}
/** Skips balanced `(...)` starting at `from` (`(`), honoring strings, templates, and comments. */
function skipBalancedParens(s: string, from: number): number {
  const n = s.length;
  if (from >= n || codeAt(s, from) !== 40) return -1;
  let depth = 0;
  let i = from;
  while (i < n) {
    const c = codeAt(s, i);
    if (c === 39 || c === 34) {
      i = skipQuoted(s, i, c);
      continue;
    }
    if (c === 96) {
      i = skipTemplate(s, i);
      continue;
    }
    if (c === 47 && i + 1 < n) {
      const next = codeAt(s, i + 1);
      if (next === 42) {
        i += 2;
        while (i + 1 < n && !(codeAt(s, i) === 42 && codeAt(s, i + 1) === 47)) i++;
        i = i + 1 < n ? i + 2 : n;
        continue;
      }
      if (next === 47) {
        i += 2;
        while (
          i < n &&
          codeAt(s, i) !== 10 &&
          codeAt(s, i) !== 13 &&
          codeAt(s, i) !== 0x2028 &&
          codeAt(s, i) !== 0x2029
        )
          i++;
        continue;
      }
    }
    if (c === 40) depth++;
    else if (c === 41) {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return -1;
}

/**
 * Extracts a function or class's static syntactic name. Returns `null` when a computed property
 * name (`[...]`) guarantees V8's `SharedFunctionInfo::Name` is empty (no `.name` fallback).
 */
export function parseFuncHeaderName(src: string, hasProto: boolean): string | null {
  const n = src.length;
  let i = skipWsComments(src, 0);
  if (i >= n) return '';
  const first = codeAt(src, i);
  if (first === 91) return null;
  if (first === 42) {
    i = skipWsComments(src, i + 1);
    const pn = readMethodPropName(src, i);
    if (pn === null) return null;
    if (pn !== undefined) {
      const afterMWs = skipWsComments(src, identEnd);
      if (afterMWs < n && codeAt(src, afterMWs) === 40) return pn === '' ? null : pn;
    }
    return '';
  }
  if (first === 39 || first === 34 || (first >= 48 && first <= 57) || first === 46) {
    const pn = readMethodPropName(src, i);
    if (pn !== undefined && pn !== null) {
      const afterMWs = skipWsComments(src, identEnd);
      if (afterMWs < n && codeAt(src, afterMWs) === 40) return pn === '' ? null : pn;
    }
    return '';
  }
  let hadAsync = false;
  let tok = readIdent(src, i);
  let next = identEnd;
  if (tok === 'async') {
    const afterAsync = skipWsComments(src, next);
    if (afterAsync < n && codeAt(src, afterAsync) === 40) {
      // Distinguish concise method `{ async() {} }` (body starts with `{`) from
      // anonymous async arrow `async (...) => ...` (followed by `=>`).
      const afterParams = skipBalancedParens(src, afterAsync);
      const afterBodyWs = afterParams >= 0 ? skipWsComments(src, afterParams) : n;
      return afterBodyWs < n && codeAt(src, afterBodyWs) === 123 ? 'async' : '';
    }
    if (afterAsync < n) {
      hadAsync = true;
      i = afterAsync;
      const c = codeAt(src, i);
      if (c === 91) return null;
      if (c === 42) {
        i = skipWsComments(src, i + 1);
        const pn = readMethodPropName(src, i);
        if (pn === null) return null;
        if (pn !== undefined) {
          const afterMWs = skipWsComments(src, identEnd);
          if (afterMWs < n && codeAt(src, afterMWs) === 40) return pn === '' ? null : pn;
        }
        return '';
      }
      if (c === 39 || c === 34 || (c >= 48 && c <= 57) || c === 46) {
        const pn = readMethodPropName(src, i);
        if (pn !== undefined && pn !== null) {
          const afterMWs = skipWsComments(src, identEnd);
          if (afterMWs < n && codeAt(src, afterMWs) === 40) return pn === '' ? null : pn;
        }
        return '';
      }
      tok = readIdent(src, i);
      next = identEnd;
    }
  }
  if (tok === 'function') {
    const afterFn = skipWsComments(src, next);
    if (afterFn < n && codeAt(src, afterFn) === 40) {
      // A concise method named `function` lacks an own `prototype` and has a JS body;
      // anonymous `function(){}` has `prototype`, and bound functions end with `{ [native code] }`.
      if (!hadAsync && !hasProto && !isNativeCodeBody(src)) return 'function';
      return '';
    }
    let j = afterFn;
    if (j < n && codeAt(src, j) === 42) j = skipWsComments(src, j + 1);
    if (j < n && codeAt(src, j) === 91) {
      const br = readBracketName(src, j);
      return br ?? '';
    }
    const name = readIdent(src, j);
    const afterName = identEnd;
    if (name === '') return '';
    if (name === 'get' || name === 'set') {
      const afterAcc = skipWsComments(src, afterName);
      if (afterAcc < n && codeAt(src, afterAcc) !== 40) {
        if (codeAt(src, afterAcc) === 91) {
          const br = readBracketName(src, afterAcc);
          if (br !== null) return `${name} ${br}`;
        }
        const prop = readIdent(src, afterAcc);
        if (prop !== '') return `${name} ${prop}`;
      }
    }
    return name;
  }
  if (tok === 'class') {
    const afterCls = skipWsComments(src, next);
    if (afterCls < n && codeAt(src, afterCls) === 40) return 'class';
    if (!hadAsync) {
      const name = readIdent(src, afterCls);
      return name === '' || name === 'extends' ? '' : name;
    }
    return '';
  }
  if (tok !== '') {
    const afterTok = skipWsComments(src, next);
    if (afterTok < n && codeAt(src, afterTok) === 40) return tok;
    if (!hadAsync && (tok === 'get' || tok === 'set') && afterTok < n) {
      const pn = readMethodPropName(src, afterTok);
      if (pn === null) return null;
      if (pn !== undefined) {
        const afterPropWs = skipWsComments(src, identEnd);
        if (afterPropWs < n && codeAt(src, afterPropWs) === 40) return `${tok} ${pn}`;
      }
    }
  }
  return '';
}
