/**
 * Node-compatible `node:path` (POSIX flavour). Built on the same primitives as
 * `@riftydev/vfs/path`, plus the methods specific to the Node API.
 */
import { normalizePath, isAbsolute as vfsIsAbsolute } from '@riftydev/vfs';
import { invalidArgTypeMessage } from '../internal/node-received.ts';
import { win32 as nodeWin32 } from './path-node/bindings.ts';
import { getProcessCwd } from './process.ts';

export interface ParsedPath {
  root: string;
  dir: string;
  base: string;
  ext: string;
  name: string;
}

/** Node's `validateString`/`validateObject` (`ERR_INVALID_ARG_TYPE`). */
function argType(name: string, expected: string, value: unknown): TypeError {
  return Object.assign(new TypeError(invalidArgTypeMessage(name, expected, value)), {
    code: 'ERR_INVALID_ARG_TYPE',
  });
}
function validateString(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string') throw argType(name, 'string', value);
}

export const sep = '/';
export const delimiter = ':';

export function join(...parts: string[]): string {
  for (const part of parts) validateString(part, 'path');
  const joined = parts.filter((part) => part.length > 0).join('/');
  return normalize(joined);
}

export function resolve(...parts: string[]): string {
  let result = '/';
  let lastAbsolute = false;
  // Walk from the last argument backward — Node `path.resolve` interprets
  // arguments right-to-left, taking each segment as the new "absolute root"
  // until an absolute one is found.
  const collected: string[] = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    validateString(part, `paths[${i}]`);
    if (part === '') continue;
    collected.unshift(part);
    if (vfsIsAbsolute(part)) {
      lastAbsolute = true;
      break;
    }
  }
  if (!lastAbsolute) {
    // Node parity: relative resolution anchors at process.cwd() (defaults to
    // '/workspace', see process.ts) — fs.resolvePath already does; keep in sync.
    collected.unshift(getProcessCwd());
  }
  result = normalizePath(collected.join('/'));
  if (!vfsIsAbsolute(result)) result = `/${result}`;
  return result;
}

export function normalize(p: string): string {
  validateString(p, 'path');
  if (p === '' || p === '.') return '.';
  const trailing = p.endsWith('/') && p !== '/';
  const out = normalizePath(p);
  if (trailing && !out.endsWith('/')) return `${out}/`;
  return out;
}
export function isAbsolute(p: string): boolean {
  validateString(p, 'path');
  return vfsIsAbsolute(p);
}

// `dirname`/`basename`/`extname`/`parse`/`format`: Node 24.16.0's posix string cuts (lib/path.js),
// nothing collapsed (parity: path/dirname-basename-raw).

export function dirname(p: string): string {
  validateString(p, 'path');
  if (p.length === 0) return '.';
  const hasRoot = p[0] === '/';
  let end = -1;
  let matchedSlash = true;
  for (let i = p.length - 1; i >= 1; --i) {
    if (p[i] === '/') {
      if (!matchedSlash) {
        end = i;
        break;
      }
    } else matchedSlash = false;
  }
  if (end === -1) return hasRoot ? '/' : '.';
  if (hasRoot && end === 1) return '//';
  return p.slice(0, end);
}

export function basename(p: string, suffix?: string): string {
  if (suffix !== undefined) validateString(suffix, 'suffix');
  validateString(p, 'path');
  let start = 0;
  let end = -1;
  let matchedSlash = true;
  if (suffix !== undefined && suffix.length > 0 && suffix.length <= p.length) {
    if (suffix === p) return '';
    let extIdx = suffix.length - 1;
    let firstNonSlashEnd = -1;
    for (let i = p.length - 1; i >= 0; --i) {
      if (p[i] === '/') {
        if (!matchedSlash) {
          start = i + 1;
          break;
        }
      } else {
        if (firstNonSlashEnd === -1) {
          matchedSlash = false;
          firstNonSlashEnd = i + 1;
        }
        if (extIdx >= 0) {
          if (p[i] === suffix[extIdx]) {
            if (--extIdx === -1) end = i;
          } else {
            extIdx = -1;
            end = firstNonSlashEnd;
          }
        }
      }
    }
    if (start === end) end = firstNonSlashEnd;
    else if (end === -1) end = p.length;
    return p.slice(start, end);
  }
  for (let i = p.length - 1; i >= 0; --i) {
    if (p[i] === '/') {
      if (!matchedSlash) {
        start = i + 1;
        break;
      }
    } else if (end === -1) {
      matchedSlash = false;
      end = i + 1;
    }
  }
  return end === -1 ? '' : p.slice(start, end);
}

/** The last name's extent and its last dot (Node's `extname`/`parse` scan, from `from`). */
function lastName(p: string, from: number) {
  let startDot = -1;
  let startPart = 0;
  let end = -1;
  let matchedSlash = true;
  // 0: no dot seen past the first; 1: a dot run; -1: a char before the dot.
  let preDotState = 0;
  for (let i = p.length - 1; i >= from; --i) {
    const c = p[i];
    if (c === '/') {
      if (!matchedSlash) {
        startPart = i + 1;
        break;
      }
      continue;
    }
    if (end === -1) {
      matchedSlash = false;
      end = i + 1;
    }
    if (c === '.') {
      if (startDot === -1) startDot = i;
      else if (preDotState !== 1) preDotState = 1;
    } else if (startDot !== -1) preDotState = -1;
  }
  const noExt =
    startDot === -1 ||
    end === -1 ||
    preDotState === 0 ||
    (preDotState === 1 && startDot === end - 1 && startDot === startPart + 1);
  return { startDot, startPart, end, noExt };
}

export function extname(p: string): string {
  validateString(p, 'path');
  const { startDot, end, noExt } = lastName(p, 0);
  return noExt ? '' : p.slice(startDot, end);
}

export function relative(from: string, to: string): string {
  validateString(from, 'from');
  validateString(to, 'to');
  const fromAbs = resolve(from);
  const toAbs = resolve(to);
  if (fromAbs === toAbs) return '';
  const fromParts = fromAbs.split('/').filter(Boolean);
  const toParts = toAbs.split('/').filter(Boolean);
  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common++;
  }
  const ups = fromParts.length - common;
  const down = toParts.slice(common);
  const segments: string[] = [];
  for (let i = 0; i < ups; i++) segments.push('..');
  segments.push(...down);
  return segments.join('/') || '.';
}

export function parse(p: string): ParsedPath {
  validateString(p, 'path');
  const ret = { root: '', dir: '', base: '', ext: '', name: '' };
  if (p.length === 0) return ret;
  const absolute = p[0] === '/';
  if (absolute) ret.root = '/';
  const { startDot, startPart, end, noExt } = lastName(p, absolute ? 1 : 0);
  if (end !== -1) {
    const start = startPart === 0 && absolute ? 1 : startPart;
    ret.base = p.slice(start, end);
    if (noExt) ret.name = ret.base;
    else {
      ret.name = p.slice(start, startDot);
      ret.ext = p.slice(startDot, end);
    }
  }
  if (startPart > 0) ret.dir = p.slice(0, startPart - 1);
  else if (absolute) ret.dir = '/';
  return ret;
}

export function format(o: Partial<ParsedPath>): string {
  if (o === null || typeof o !== 'object' || Array.isArray(o))
    throw argType('pathObject', 'object', o);
  const dir = o.dir || o.root;
  const ext = o.ext ? `${o.ext[0] === '.' ? '' : '.'}${o.ext}` : '';
  const base = o.base || `${o.name || ''}${ext}`;
  if (!dir) return base;
  return dir === o.root ? `${dir}${base}` : `${dir}/${base}`;
}

// `path.toNamespacedPath` (v9): on POSIX Node returns the input verbatim.
export function toNamespacedPath(p: string): string {
  return p;
}

export const posix = {
  sep,
  delimiter,
  join,
  resolve,
  normalize,
  isAbsolute,
  dirname,
  basename,
  extname,
  relative,
  parse,
  format,
  toNamespacedPath,
};

// Node's `path.win32` object (generated from Node's `lib/path.js`); its `posix` is this module's.
export const win32: Record<string, unknown> = nodeWin32;
win32.posix = posix;

const path = {
  sep,
  delimiter,
  join,
  resolve,
  normalize,
  isAbsolute,
  dirname,
  basename,
  extname,
  relative,
  parse,
  format,
  toNamespacedPath,
  posix,
  win32,
};
export default path;
