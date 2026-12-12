/**
 * Single-segment glob matching (ADR-0091 part 2). Scope: ONE path segment —
 * `*` (any run incl. empty, never `/`), `?` (one non-`/` Unicode code point,
 * matching `C.UTF-8`), `[…]` char class with code-point ranges and `[!…]`/`[^…]`
 * negation. NO `**`, NO braces, NO multi-segment globbing. One rule decides
 * whether a character is a pattern metacharacter: quoted characters (from `'…'`,
 * `"…"`, unquoted `\`, `~`) are always literal; unquoted characters are pattern
 * characters (with an unquoted `\` — from `$VAR` or a direct string caller —
 * escaping the next character).
 */

import { escapeRegExp } from './_shared.ts';

/** A pattern string paired with optional per-character quoting provenance (ADR-0091). */
export interface GlobPattern {
  readonly value: string;
  readonly quotedChars?: readonly boolean[];
}

function asPattern(input: string | GlobPattern): {
  readonly pattern: string;
  readonly quoted: readonly boolean[] | undefined;
} {
  return typeof input === 'string'
    ? { pattern: input, quoted: undefined }
    : { pattern: input.value, quoted: input.quotedChars };
}

/** Single decision point: `true` iff `pattern[i]` is unquoted (eligible as a pattern char). */
export function isUnquotedPatternChar(
  quoted: readonly boolean[] | undefined,
  index: number,
): boolean {
  return quoted?.[index] !== true;
}

/**
 * `true` iff `input` contains an unquoted, unescaped `*`, `?`, or complete `[…]`.
 * Quoted characters are literal; an unquoted `\` escapes the next character.
 */
export function hasGlobMeta(input: string | GlobPattern): boolean {
  const { pattern, quoted } = asPattern(input);
  for (let i = 0; i < pattern.length; i++) {
    if (!isUnquotedPatternChar(quoted, i)) continue;
    const c = pattern[i]!;
    if (c === '\\') {
      i++; // unquoted backslash escapes the next char
      continue;
    }
    if (c === '*' || c === '?') return true;
    if (c === '[' && findClassEnd(pattern, i, quoted) !== -1) return true;
  }
  return false;
}

/**
 * Translate ONE glob segment into an anchored RegExp source. `*` -> `[^/]*`,
 * `?` -> `[^/]`, `[…]` -> a char class (`!`/`^` negate when unquoted). An
 * unterminated `[` is literal. Quoted characters are always literal; an
 * unquoted `\` escapes the next char literally.
 */
function segmentToRegExpSource(input: string | GlobPattern): string {
  const { pattern, quoted } = asPattern(input);
  let src = '';
  let i = 0;
  const n = pattern.length;
  while (i < n) {
    const c = pattern[i]!;
    if (!isUnquotedPatternChar(quoted, i)) {
      src += escapeRegExp(c);
      i++;
      continue;
    }
    if (c === '\\') {
      const nextCp = pattern.codePointAt(i + 1);
      if (nextCp === undefined) {
        src += '\\\\'; // trailing unquoted backslash → literal backslash
        i++;
      } else {
        const next = String.fromCodePoint(nextCp);
        src += escapeRegExp(next);
        i += 1 + next.length;
      }
      continue;
    }
    if (c === '*') {
      src += '[^/]*';
      i++;
      continue;
    }
    if (c === '?') {
      src += '[^/]';
      i++;
      continue;
    }
    if (c === '[') {
      const close = findClassEnd(pattern, i, quoted);
      if (close === -1) {
        src += '\\[';
        i++;
        continue;
      }
      src += classToRegExp(pattern, i + 1, close, quoted);
      i = close + 1;
      continue;
    }
    src += escapeRegExp(c);
    i++;
  }
  return `^${src}$`;
}

/**
 * Index of the unquoted `]` closing the class opened at `open` (`pattern[open] === '['`),
 * or -1 if none. A leading unquoted `]` (or right after unquoted `!`/`^`) is a literal member.
 */
function findClassEnd(pattern: string, open: number, quoted?: readonly boolean[]): number {
  let i = open + 1;
  if (
    i < pattern.length &&
    isUnquotedPatternChar(quoted, i) &&
    (pattern[i] === '!' || pattern[i] === '^')
  ) {
    i++;
  }
  if (i < pattern.length && isUnquotedPatternChar(quoted, i) && pattern[i] === ']') {
    i++; // leading unquoted ] is a member
  }
  for (; i < pattern.length; i++) {
    if (!isUnquotedPatternChar(quoted, i)) continue;
    if (pattern[i] === '\\') {
      i++;
      continue;
    }
    if (pattern[i] === ']') return i;
  }
  return -1;
}

/** Build a RegExp char-class source from `pattern.slice(start, end)` honoring per-char quoting. */
function classToRegExp(
  pattern: string,
  start: number,
  end: number,
  quoted?: readonly boolean[],
): string {
  let i = start;
  let negate = false;
  if (i < end && isUnquotedPatternChar(quoted, i) && (pattern[i] === '!' || pattern[i] === '^')) {
    negate = true;
    i++;
  }
  const nextChar = (): string => {
    if (isUnquotedPatternChar(quoted, i) && pattern[i] === '\\' && i + 1 < end) {
      i++;
    }
    const ch = String.fromCodePoint(pattern.codePointAt(i)!);
    i += ch.length;
    return ch;
  };
  let inner = '';
  while (i < end) {
    const first = nextChar();
    // Range a-z: only when `-` is unquoted and followed by an end char.
    if (i + 1 < end && isUnquotedPatternChar(quoted, i) && pattern[i] === '-') {
      i++; // consume '-'
      inner += `${escapeClassChar(first)}-${escapeClassChar(nextChar())}`;
      continue;
    }
    inner += escapeClassChar(first);
  }
  // Exclude `/` from a negated class so `[^a]` never matches a path separator.
  return negate ? `[^/${inner}]` : `[${inner}]`;
}

/** Escape a char for use inside a RegExp `[…]` (only `]`, `\`, `^`, `-` matter). */
function escapeClassChar(c: string): string {
  return /[\]\\^-]/.test(c) ? `\\${c}` : c;
}

/**
 * Match ONE path segment `name` against a glob `pattern`. Anchored: the whole
 * name must match. `/` never matches `*`/`?`/`[…]` (single-segment scope).
 */
export function matchSegment(pattern: string | GlobPattern, name: string): boolean {
  return new RegExp(segmentToRegExpSource(pattern), 'u').test(name);
}
