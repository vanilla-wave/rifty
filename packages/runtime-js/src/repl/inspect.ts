/**
 * Minimal Node-style inspector for REPL output. Not as comprehensive as
 * `util.inspect`, but covers the common cases: primitives, objects, arrays,
 * functions, Errors, Buffers, and circular references.
 */

import { Buffer, getInspectMaxBytes, primordials } from '@riftydev/io';
import { isDate } from '../builtins/util-types.ts';

// rifty's historical default nesting cap. Node's own default is 2; matching that
// (plus colors/getters/sorted/breakLength) is the broader inspect-options work
// owned by `util-surface-completions` — this module honours an explicit
// `options.depth` (the active divergence fixed here) and keeps the prior default.
const DEFAULT_DEPTH = 3;
const MAX_ARRAY_ITEMS = 30;
/** Longest dense array or typed array whose own keys are enumerated for its non-index keys. */
const DENSE_KEYS_LIMIT = 2 ** 16;
const MAX_OBJECT_KEYS = 30;
const MAX_STRING_LEN = 120;
const PromiseConstructorPrimordial = Promise;
const promiseThenPrimordial = Promise.prototype.then;
const promiseResolvePrimordial = Promise.resolve;
const reflectApplyPrimordial = Reflect.apply;
const getOwnPropertyDescriptorPrimordial = Object.getOwnPropertyDescriptor;
const getPrototypeOfPrimordial = Object.getPrototypeOf;

const datePrototype = Date.prototype;
const objectPrototype = Object.prototype;
const datePrimordialGetTime = Date.prototype.getTime;
const datePrimordialToISOString = Date.prototype.toISOString;
const numberIsNaNPrimordial = Number.isNaN;
const toStringTagPrimordial = Symbol.toStringTag;
const symbolToStringPrimordial = Symbol.prototype.toString;
const symbolsOf = Object.getOwnPropertySymbols;
const filterSymbols = primordials.ArrayPrototypeFilter as (
  symbols: symbol[],
  keep: (key: symbol) => boolean,
) => ArrayLike<symbol>;
const appendSymbols = primordials.ArrayPrototypePushApply as (
  keys: (string | symbol)[],
  symbols: ArrayLike<symbol>,
) => number;
const regExpPrimordialToString = RegExp.prototype.toString;

/**
 * An accessor as Node's `formatProperty`: `[Getter]`/`[Setter]`/`[Getter/Setter]`,
 * never run — unless the `getters` option asks (`[Getter: <value>]`).
 */
function accessorText(
  descriptor: PropertyDescriptor,
  holder: object,
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string | null {
  const { get, set } = descriptor;
  if (get === undefined && set === undefined) return null;
  const label =
    get !== undefined && set !== undefined ? 'Getter/Setter' : get ? 'Getter' : 'Setter';
  const run =
    get !== undefined &&
    (context.getters === true ||
      (context.getters === 'get' && set === undefined) ||
      (context.getters === 'set' && set !== undefined));
  if (!run) return `[${label}]`;
  try {
    return `[${label}: ${inspectValue(reflectApplyPrimordial(get, holder, []), depth, context, maxDepth)}]`;
  } catch (error) {
    return `[${label}: <Inspection threw (${(error as Error)?.message})>]`;
  }
}

/**
 * A typed array past {@link DENSE_KEYS_LIMIT}: its length and its first keys, else null. Its string
 * keys are not listed: V8 gives JS no list of them without one string per index
 * (`getOwnNonIndexProperties` is native), so its non-index keys do not print
 * (`backlog/runtime-js/inspect-long-typed-array-extra-keys`). One top-level name: each costs
 * `guest.js` heap (`backlog/perf/isolate-guest-bundle-minify-whitespace`).
 */
const longTypedArray = (() => {
  const prototype = getPrototypeOfPrimordial(Uint8Array.prototype) as object;
  const getter = (key: PropertyKey) =>
    getOwnPropertyDescriptorPrimordial(prototype, key)?.get as () => unknown;
  const tag = getter(Symbol.toStringTag);
  const lengthOf = getter('length');
  // Made at load and frozen: no guest setter or replaced intrinsic builds it, none can alter it.
  const firstKeys = Object.freeze(Object.keys(new Uint8Array(MAX_OBJECT_KEYS)));
  return (value: object): { length: number; firstKeys: readonly string[] } | null => {
    if (reflectApplyPrimordial(tag, value, []) === undefined) return null;
    const length = reflectApplyPrimordial(lengthOf, value, []) as number;
    return length > DENSE_KEYS_LIMIT ? { length, firstKeys } : null;
  };
})();

/** The first data `constructor` up the chain, read without running a getter. */
function constructorNameOf(obj: object): string {
  for (let o: object | null = obj; o !== null; o = getPrototypeOfPrimordial(o)) {
    const ctor = getOwnPropertyDescriptorPrimordial(o, 'constructor')?.value;
    if (typeof ctor !== 'function') continue;
    const name = getOwnPropertyDescriptorPrimordial(ctor, 'name')?.value;
    return typeof name === 'string' ? name : '';
  }
  return '';
}

interface InspectContext {
  readonly ancestors: WeakSet<object>;
  readonly referenceIds: WeakMap<object, number>;
  nextReferenceId: number;
  readonly getters?: boolean | 'get' | 'set' | undefined;
  readonly customInspect: boolean;
}

export interface InspectOptions {
  /** Nesting levels to render before collapsing to `[Object]`/`[Array]`. `null` = unlimited. */
  depth?: number | null;
  /** Node `getters`: run accessors and print `[Getter: <value>]`. */
  getters?: boolean | 'get' | 'set';
  /** Node `customInspect`; false (the fatal report's) skips Buffer's custom property reads. */
  customInspect?: boolean;
}

/**
 * `util.inspect(value[, options])`. The 2nd argument is an OPTIONS object, NOT
 * the internal recursion counter — `util.inspect(obj, { depth: null })` no
 * longer misreads `{ depth: null }` as `depth = NaN`. `depth: null` = unlimited.
 * Other options (colors/getters/sorted/breakLength/…) are tracked separately in
 * `util-surface-completions`.
 */
export function inspect(value: unknown, options?: InspectOptions): string {
  const depthOpt = options?.depth;
  const maxDepth =
    depthOpt === null
      ? Number.POSITIVE_INFINITY
      : typeof depthOpt === 'number'
        ? depthOpt
        : DEFAULT_DEPTH;
  return inspectValue(
    value,
    0,
    {
      ancestors: new WeakSet(),
      referenceIds: new WeakMap(),
      nextReferenceId: 1,
      getters: options?.getters,
      customInspect: options?.customInspect !== false,
    },
    maxDepth,
  );
}

function inspectValue(
  value: unknown,
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'string') return quoteString(value as string);
  // Node prints negative zero as `-0` (`String(-0)` is `'0'`).
  if (type === 'number') return Object.is(value, -0) ? '-0' : String(value);
  if (type === 'boolean') return String(value);
  // Node renders bigints with a trailing `n` at every depth (`3n`, `{ a: 3n }`).
  if (type === 'bigint') return `${String(value)}n`;
  if (type === 'symbol') return (value as symbol).toString();
  if (type === 'function') return formatFunction(value as (...args: unknown[]) => unknown);
  if (value instanceof Error) return formatError(value);
  const date = isDate(value);
  if (
    date ||
    value === datePrototype ||
    primordials.ObjectPrototypeIsPrototypeOf(datePrototype, value)
  ) {
    return formatDate(value as object, date, depth, context, maxDepth);
  }
  if (value instanceof RegExp) return reflectApplyPrimordial(regExpPrimordialToString, value, []);
  if (value instanceof Promise) return 'Promise { <pending> }';
  // Buffer renders as Node's `<Buffer 01 02 …>` hex, truncated at the live
  // `buffer.INSPECT_MAX_BYTES`. Checked before the generic Uint8Array/object
  // paths so a Buffer never falls through to a key dump.
  if (Buffer.isBuffer(value)) return formatBuffer(value as Uint8Array, depth, context, maxDepth);
  if (value instanceof Map) return formatMap(value, depth, context, maxDepth);
  if (value instanceof Set) return formatSet(value, depth, context, maxDepth);
  if (Array.isArray(value)) return formatArray(value, depth, context, maxDepth);
  if (type === 'object') return formatObject(value as object, depth, context, maxDepth);
  return String(value);
}

function circularReference(value: object, context: InspectContext): string | null {
  if (!context.ancestors.has(value)) return null;
  let id = context.referenceIds.get(value);
  if (id === undefined) {
    id = context.nextReferenceId++;
    context.referenceIds.set(value, id);
  }
  return `[Circular *${id}]`;
}

function referencePrefix(value: object, context: InspectContext): string {
  const id = context.referenceIds.get(value);
  return id === undefined ? '' : `<ref *${id}> `;
}

// Per-codepoint control-character escapes, matching Node's `strEscape` meta map.
const CONTROL_ESCAPES: Record<number, string> = {
  8: '\\b',
  9: '\\t',
  10: '\\n',
  12: '\\f',
  13: '\\r',
};

/**
 * Quote a string the way Node's inspector does: single quotes by default; double
 * quotes when the string holds a `'` but no `"`; backticks when it holds both
 * but no backtick; otherwise single quotes with `'` escaped. Backslash and
 * control characters are escaped.
 */
function quoteString(raw: string): string {
  const s = raw.length > MAX_STRING_LEN ? `${raw.slice(0, MAX_STRING_LEN)}…` : raw;
  let quote = "'";
  if (s.includes("'")) {
    if (!s.includes('"')) quote = '"';
    else if (!s.includes('`')) quote = '`';
  }
  return quote + escapeText(s, quote) + quote;
}

function escapeText(s: string, quote: string): string {
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '\\') out += '\\\\';
    else if (ch === quote) out += `\\${quote}`;
    else if (CONTROL_ESCAPES[code] !== undefined) out += CONTROL_ESCAPES[code];
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f))
      out += `\\x${code.toString(16).toUpperCase().padStart(2, '0')}`;
    else out += ch;
  }
  return out;
}

/** `<Buffer 01 02 …>` hex dump, truncated at the live `buffer.INSPECT_MAX_BYTES`. */
function formatBuffer(
  buf: Uint8Array,
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string {
  const max = getInspectMaxBytes();
  const shown = Math.min(buf.length, max);
  let hex = '';
  for (let i = 0; i < shown; i++) {
    hex += (i ? ' ' : '') + (buf[i] ?? 0).toString(16).padStart(2, '0');
  }
  const more = buf.length > max ? `${hex ? ' ' : ''}... ${buf.length - max} more bytes` : '';
  // Node appends own ENUMERABLE non-index properties after the hex
  // (`<Buffer 01 02, foo: 'bar'>`); the integer indices are not shown.
  const extra = (longTypedArray(buf) === null ? Object.keys(buf) : [])
    .filter((k) => !/^\d+$/.test(k))
    .map((k) => {
      // Node's Buffer custom inspect reads each by value (a getter runs).
      if (context.customInspect)
        return `${k}: ${inspectValue((buf as unknown as Record<string, unknown>)[k], depth + 1, context, maxDepth)}`;
      const d = getOwnPropertyDescriptorPrimordial(buf, k);
      const text =
        d === undefined
          ? 'undefined'
          : (accessorText(d, buf, depth + 1, context, maxDepth) ??
            inspectValue(d.value, depth + 1, context, maxDepth));
      return `${k}: ${text}`;
    });
  const props = extra.length > 0 ? `, ${extra.join(', ')}` : '';
  return `<Buffer ${hex}${more}${props}>`;
}

function formatFunction(fn: (...args: unknown[]) => unknown): string {
  const name = fn.name || '(anonymous)';
  return `[Function: ${name}]`;
}

function formatError(err: Error): string {
  return err.stack ?? `${err.name}: ${err.message}`;
}

function formatArray(
  arr: readonly unknown[],
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string {
  const circular = circularReference(arr, context);
  if (circular !== null) return circular;
  if (depth > maxDepth) return '[Array]';
  context.ancestors.add(arr);
  const element = (key: number | string | symbol): string => {
    const d = getOwnPropertyDescriptorPrimordial(arr, key);
    if (d === undefined) return 'undefined';
    return (
      accessorText(d, arr, depth + 1, context, maxDepth) ??
      inspectValue(d.value, depth + 1, context, maxDepth)
    );
  };
  const items: string[] = [];
  const length = arr.length;
  let index = 0;
  while (index < length && items.length < MAX_ARRAY_ITEMS) {
    if (getOwnPropertyDescriptorPrimordial(arr, index) === undefined) break;
    items.push(element(index));
    index += 1;
  }
  const more = (n: number) => `... ${n} more item${n > 1 ? 's' : ''}`;
  const holes = (n: number) => `<${n} empty item${n > 1 ? 's' : ''}>`;
  // Own keys are enumerated only where Node's output needs them: a hole, or an
  // array short enough to list its non-index keys (a longer dense one hides them).
  const sparse = index < length && items.length < MAX_ARRAY_ITEMS;
  const keys = sparse || length <= DENSE_KEYS_LIMIT ? Object.keys(arr) : null;
  if (keys !== null && sparse) {
    // Node `formatSpecialArray`: walk the own index keys; a run of holes is one entry.
    for (let k = index; k < keys.length && items.length < MAX_ARRAY_ITEMS; k += 1) {
      const key = keys[k] as string;
      if (!isArrayIndex(key)) break;
      const at = Number(key);
      if (at !== index) {
        items.push(holes(at - index));
        index = at;
        if (items.length === MAX_ARRAY_ITEMS) break;
      }
      items.push(element(key));
      index += 1;
    }
    const remaining = length - index;
    if (items.length !== MAX_ARRAY_ITEMS) {
      if (remaining > 0) items.push(holes(remaining));
    } else if (remaining > 0) items.push(more(remaining));
  } else if (index < length) items.push(more(length - index));
  // Node then lists the non-index own enumerable keys and symbols.
  for (const key of keys ?? []) {
    if (!isArrayIndex(key)) items.push(`${propertyKeyText(key)}: ${element(key)}`);
  }
  for (const symbol of Object.getOwnPropertySymbols(arr)) {
    if (getOwnPropertyDescriptorPrimordial(arr, symbol)?.enumerable)
      items.push(`${symbol.toString()}: ${element(symbol)}`);
  }
  context.ancestors.delete(arr);
  if (items.length === 0) return `${referencePrefix(arr, context)}[]`;
  return `${referencePrefix(arr, context)}[ ${items.join(', ')} ]`;
}

/** An array index key (`0` … `2**32 - 2`), as V8 orders it first in `Object.keys`. */
function isArrayIndex(key: string): boolean {
  return /^(?:0|[1-9]\d*)$/u.test(key) && Number(key) <= 2 ** 32 - 2;
}

/** Node `formatProperty` key text: an identifier as is, else quoted. */
function propertyKeyText(key: string): string {
  return /^[a-zA-Z_][a-zA-Z_0-9]*$/u.test(key) ? key : quoteString(key);
}

/** Node trusts inherited built-in prototypes, but tests other constructor candidates. */
function dateConstructorName(value: object): string | null {
  for (let p: object | null = value; p !== null; p = getPrototypeOfPrimordial(p)) {
    if (p === datePrototype && p !== value) return 'Date';
    if (p === objectPrototype) return 'Object';
    const ctor: unknown = getOwnPropertyDescriptorPrimordial(p, 'constructor')?.value;
    if (typeof ctor !== 'function' || ctor.name === '') continue;
    try {
      if (!(value instanceof ctor)) continue;
    } catch {
      continue;
    }
    return primordials.String(ctor.name);
  }
  return null;
}

/** Node reads the tag before collecting keys, even with getters off or past depth. */
function dateTag(value: object): string {
  let text: unknown;
  try {
    text = primordials.ReflectGet(value, toStringTagPrimordial);
  } catch {
    return '';
  }
  return typeof text === 'string' &&
    text &&
    !getOwnPropertyDescriptorPrimordial(value, toStringTagPrimordial)?.enumerable
    ? text
    : '';
}

function datePrefix(name: string | null, text: string, fallback: string): string {
  if (name === null) {
    const extra = text && text !== fallback ? ` [${text}]` : '';
    return `[${fallback}: null prototype]${extra}`;
  }
  if (!text) return name;
  // Node getPrefix omits a tag already ending a word of the constructor name.
  const at = name.indexOf(text);
  const next = name[at + text.length];
  if (at >= 0 && (next === undefined || next !== next.toLowerCase())) return name;
  return `${name} [${text}]`;
}

/** Node's getKeys runs ArraySpeciesCreate only for a nonempty list of symbols. */
function dateKeys(value: object): (string | symbol)[] {
  const symbols = symbolsOf(value);
  const keys: (string | symbol)[] = primordials.ObjectKeys(value);
  if (symbols.length !== 0) {
    const visible = filterSymbols(
      symbols,
      (key) => getOwnPropertyDescriptorPrimordial(value, key)?.enumerable === true,
    );
    appendSymbols(keys, visible);
  }
  return keys;
}

function dateKeyText(key: string | symbol): string {
  if (typeof key === 'string') return key === '__proto__' ? "['__proto__']" : propertyKeyText(key);
  const text = reflectApplyPrimordial(symbolToStringPrimordial, key, []);
  return escapeText(text, "'").replace(
    /[\ud800-\udfff]/gu,
    (ch) => `\\u${ch.charCodeAt(0).toString(16)}`,
  );
}

/** Date.prototype in the chain gives a name, but only a Date slot gives a timestamp. */
function formatDate(
  value: object,
  hasSlot: boolean,
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string {
  const circular = circularReference(value, context);
  if (circular !== null) return circular;
  const constructor = dateConstructorName(value);
  const tag = dateTag(value);
  const keys = dateKeys(value);
  const collapsed = keys.length > 0 && depth > maxDepth;
  const fallback = hasSlot && !(collapsed && tag === 'Date') ? 'Date' : 'Object';
  const name = datePrefix(constructor, tag, fallback);
  if (collapsed) return constructor === null ? name : `[${name}]`;
  let base = name === 'Object' ? '' : name;
  if (hasSlot && constructor !== 'Object') {
    const time = reflectApplyPrimordial(datePrimordialGetTime, value, []);
    const stamp = numberIsNaNPrimordial(time)
      ? 'Invalid Date'
      : reflectApplyPrimordial(datePrimordialToISOString, value, []);
    base = name === 'Date' ? stamp : `${name} ${stamp}`;
    if (keys.length === 0) return base;
  }
  const prefix = base ? `${base} ` : '';
  if (keys.length === 0) return `${prefix}{}`;
  context.ancestors.add(value);
  let items = '';
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i] as string | symbol;
    if (i) items += ', ';
    items += `${dateKeyText(key)}: ${propertyValue(value, key, depth, context, maxDepth)}`;
  }
  context.ancestors.delete(value);
  return `${referencePrefix(value, context)}${prefix}{ ${items} }`;
}

function propertyValue(
  obj: object,
  key: PropertyKey,
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string {
  const descriptor = getOwnPropertyDescriptorPrimordial(obj, key);
  if (descriptor === undefined) return 'undefined';
  return (
    accessorText(descriptor, obj, depth + 1, context, maxDepth) ??
    inspectValue(descriptor.value, depth + 1, context, maxDepth)
  );
}

function formatObject(
  obj: object,
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string {
  const circular = circularReference(obj, context);
  if (circular !== null) return circular;
  if (depth > maxDepth) return '[Object]';
  context.ancestors.add(obj);
  const long = longTypedArray(obj);
  const keys = long === null ? Object.keys(obj) : long.firstKeys;
  const count = long === null ? keys.length : long.length;
  const name = constructorNameOf(obj);
  const ctor = name !== 'Object' ? name : '';
  const items = keys
    .slice(0, MAX_OBJECT_KEYS)
    .map((k) => `${k}: ${propertyValue(obj, k, depth, context, maxDepth)}`);
  if (count > MAX_OBJECT_KEYS) items.push(`... ${count - MAX_OBJECT_KEYS} more keys`);
  context.ancestors.delete(obj);
  const prefix = ctor ? `${ctor} ` : '';
  const body = items.length === 0 ? '{}' : `{ ${items.join(', ')} }`;
  return `${referencePrefix(obj, context)}${prefix}${body}`;
}

function formatMap(
  map: Map<unknown, unknown>,
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string {
  const circular = circularReference(map, context);
  if (circular !== null) return circular;
  if (depth > maxDepth) return '[Map]';
  context.ancestors.add(map);
  const items: string[] = [];
  let i = 0;
  for (const [k, v] of map) {
    if (i >= MAX_ARRAY_ITEMS) {
      items.push(`... ${map.size - MAX_ARRAY_ITEMS} more`);
      break;
    }
    items.push(
      `${inspectValue(k, depth + 1, context, maxDepth)} => ${inspectValue(
        v,
        depth + 1,
        context,
        maxDepth,
      )}`,
    );
    i += 1;
  }
  context.ancestors.delete(map);
  return `${referencePrefix(map, context)}Map(${map.size}) { ${items.join(', ')} }`;
}

function formatSet(
  set: Set<unknown>,
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string {
  const circular = circularReference(set, context);
  if (circular !== null) return circular;
  if (depth > maxDepth) return '[Set]';
  context.ancestors.add(set);
  const items: string[] = [];
  let i = 0;
  for (const v of set) {
    if (i >= MAX_ARRAY_ITEMS) {
      items.push(`... ${set.size - MAX_ARRAY_ITEMS} more`);
      break;
    }
    items.push(inspectValue(v, depth + 1, context, maxDepth));
    i += 1;
  }
  context.ancestors.delete(set);
  return `${referencePrefix(set, context)}Set(${set.size}) { ${items.join(', ')} }`;
}

export function formatArgs(args: readonly unknown[]): string {
  return args.map((a) => (typeof a === 'string' ? a : inspect(a))).join(' ');
}

type PromiseSnapshot =
  | { readonly kind: 'pending' }
  | { readonly kind: 'fulfilled'; readonly value: unknown }
  | { readonly kind: 'rejected'; readonly reason: unknown };

async function snapshotPromise(promise: Promise<unknown>): Promise<PromiseSnapshot> {
  let snapshot: PromiseSnapshot = { kind: 'pending' };
  reflectApplyPrimordial(promiseThenPrimordial, promise, [
    (value: unknown) => {
      snapshot = { kind: 'fulfilled', value };
    },
    (reason: unknown) => {
      snapshot = { kind: 'rejected', reason };
    },
  ]);
  await reflectApplyPrimordial(promiseResolvePrimordial, PromiseConstructorPrimordial, []);
  return snapshot;
}

function formatNodeEvalRejectedReason(reason: unknown): string {
  if (!(reason instanceof Error)) return inspect(reason);
  const stack = reason.stack ?? `${reason.name}: ${reason.message}`;
  const title = stack.split('\n', 1)[0] ?? `${reason.name}: ${reason.message}`;
  const frame = /(?:^|\n)\s+at (?:eval \()?\[eval\]:(\d+):(\d+)\)?(?:\n|$)/u.exec(stack);
  if (frame === null) return inspect(reason);
  return `${title}\n    at [eval]:${frame[1]}:${frame[2]}`;
}

const formatPrintPlain = (value: unknown): string =>
  typeof value === 'string' ? value : inspect(value);

/** `-p`'s line for a value read at once; null for a promise (its state needs a snapshot turn). */
export function formatNodeEvalPrintValueNow(value: unknown): string | null {
  return value instanceof PromiseConstructorPrimordial ? null : formatPrintPlain(value);
}

/** Node CLI `-p`'s deferred one-argument console formatting. */
export async function formatNodeEvalPrintValue(value: unknown): Promise<string> {
  if (!(value instanceof PromiseConstructorPrimordial)) return formatPrintPlain(value);
  const snapshot = await snapshotPromise(value);
  if (snapshot.kind === 'pending') return 'Promise { <pending> }';
  if (snapshot.kind === 'fulfilled') return `Promise { ${inspect(snapshot.value)} }`;
  const reason = formatNodeEvalRejectedReason(snapshot.reason).replaceAll('\n', '\n  ');
  return `Promise {\n  <rejected> ${reason}\n}`;
}
