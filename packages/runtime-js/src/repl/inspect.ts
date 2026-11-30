/**
 * Minimal Node-style inspector for REPL output. Not as comprehensive as
 * `util.inspect`, but covers the common cases: primitives, objects, arrays,
 * functions, Errors, Buffers, and circular references.
 *
 * On the paths Node's generated `events` reaches (its `util` binding: the MaxListeners warning,
 * `ERR_INVALID_ARG_TYPE`, `ERR_UNHANDLED_ERROR`'s `inspect(er)`), so written against the realm's
 * shared primordials only (`tools/checks/primordials-only.mjs`): a guest's later
 * `Array.prototype.join = …` changes no printed value.
 */

import { type SafeWeakSetLike, getInspectMaxBytes, primordials } from '@riftydev/io';

const {
  ArrayIsArray,
  ArrayPrototypeJoin,
  ArrayPrototypePush,
  BooleanPrototype,
  DatePrototype,
  DatePrototypeToISOString,
  ErrorPrototype,
  MapPrototype,
  MapPrototypeForEach,
  MapPrototypeGetSize,
  MathMin,
  NumberPOSITIVE_INFINITY,
  NumberPrototype,
  NumberPrototypeToString,
  ObjectGetOwnPropertyDescriptor,
  ObjectGetOwnPropertySymbols,
  ObjectGetPrototypeOf,
  ObjectIs,
  ObjectKeys,
  ObjectPrototypeIsPrototypeOf,
  ObjectPrototypePropertyIsEnumerable,
  PromisePrototype,
  ReflectApply,
  RegExpPrototype,
  RegExpPrototypeExec,
  RegExpPrototypeToString,
  SafeWeakMap,
  SafeWeakSet,
  SetPrototype,
  SetPrototypeForEach,
  SetPrototypeGetSize,
  String: StringCtor,
  StringPrototype,
  StringPrototypeCodePointAt,
  StringPrototypeIncludes,
  StringPrototypePadStart,
  StringPrototypeSlice,
  StringPrototypeToUpperCase,
  SymbolFor,
  SymbolToStringTag,
  Uint8ArrayPrototype,
} = primordials;

// rifty's historical default nesting cap. Node's own default is 2; matching that
// (plus colors/getters/sorted/breakLength) is the broader inspect-options work
// owned by `util-surface-completions` — this module honours an explicit
// `options.depth` (the active divergence fixed here) and keeps the prior default.
const DEFAULT_DEPTH = 3;
const MAX_ARRAY_ITEMS = 30;
/** Longest dense array whose own keys are enumerated for its non-index keys. */
const DENSE_KEYS_LIMIT = 2 ** 16;
const MAX_OBJECT_KEYS = 30;
const MAX_STRING_LEN = 120;
/** io's Buffer brand (`buffer.ts` `BUFFER_BRAND`): `Buffer.isBuffer` without its live `Uint8Array` read. */
const BUFFER_BRAND = SymbolFor('@riftydev/io.Buffer');
/** The realm's Proxy identity, where installed (`internal/proxy-identity.ts`; read, never installed). */
const PROXY_IDENTITY = SymbolFor('rifty.proxy-identity');
const realm = globalThis as unknown as Record<symbol, { isProxy(v: unknown): boolean } | undefined>;

const join = (items: readonly string[], separator: string): string =>
  ArrayPrototypeJoin(items, separator);
const push = (items: string[], item: string): void => {
  ArrayPrototypePush(items, item);
};
const isBuffer = (value: unknown): boolean =>
  ObjectPrototypeIsPrototypeOf(Uint8ArrayPrototype, value) &&
  (value as Record<symbol, unknown>)[BUFFER_BRAND] === true;

/** A revoked Proxy: the one value `Array.isArray` throws for (no trap runs). */
function isRevokedProxy(value: unknown): boolean {
  try {
    ArrayIsArray(value);
    return false;
  } catch {
    return true;
  }
}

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
    return `[${label}: ${inspectValue(ReflectApply(get, holder, []), depth, context, maxDepth)}]`;
  } catch (error) {
    return `[${label}: <Inspection threw (${StringCtor((error as { message?: unknown } | null)?.message)})>]`;
  }
}

/** The first data `constructor` up the chain, read without running a getter; `null` for none. */
function constructorOf(obj: object): string | null {
  for (let o: object | null = obj; o !== null; o = ObjectGetPrototypeOf(o)) {
    const ctor = ObjectGetOwnPropertyDescriptor(o, 'constructor')?.value;
    if (typeof ctor !== 'function') continue;
    const name = ObjectGetOwnPropertyDescriptor(ctor, 'name')?.value;
    return typeof name === 'string' ? name : '';
  }
  return null;
}

interface InspectContext {
  readonly ancestors: SafeWeakSetLike;
  readonly referenceIds: { get(k: object): number | undefined; set(k: object, v: number): unknown };
  nextReferenceId: number;
  readonly getters?: boolean | 'get' | 'set' | undefined;
  readonly customInspect: boolean;
}

export interface InspectOptions {
  /** Nesting levels to render before collapsing to `[Object]`/`[Array]`. `null` = unlimited. */
  depth?: number | null;
  /** Node `getters`: run accessors and print `[Getter: <value>]`. */
  getters?: boolean | 'get' | 'set';
  /** Node `customInspect`; false (the fatal report's): no Buffer custom inspect, so no getter runs. */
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
      ? NumberPOSITIVE_INFINITY
      : typeof depthOpt === 'number'
        ? depthOpt
        : DEFAULT_DEPTH;
  return inspectValue(
    value,
    0,
    {
      ancestors: new SafeWeakSet(),
      referenceIds: new SafeWeakMap<object, number>(),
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
  if (type === 'number') return ObjectIs(value, -0) ? '-0' : StringCtor(value);
  if (type === 'boolean') return StringCtor(value);
  // Node renders bigints with a trailing `n` at every depth (`3n`, `{ a: 3n }`).
  if (type === 'bigint') return `${StringCtor(value)}n`;
  if (type === 'symbol') return StringCtor(value);
  if (isRevokedProxy(value)) return '<Revoked Proxy>';
  let whole = true;
  if (depth > maxDepth) {
    const text = collapsed(value as object, context);
    if (typeof text === 'string') return text;
    whole = text;
  }
  if (type === 'function') return formatFunction(value as (...args: unknown[]) => unknown);
  if (ObjectPrototypeIsPrototypeOf(ErrorPrototype, value)) return formatError(value as Error);
  if (ObjectPrototypeIsPrototypeOf(DatePrototype, value)) return DatePrototypeToISOString(value);
  if (ObjectPrototypeIsPrototypeOf(RegExpPrototype, value)) return RegExpPrototypeToString(value);
  if (ObjectPrototypeIsPrototypeOf(PromisePrototype, value)) return 'Promise { <pending> }';
  // Buffer renders as Node's `<Buffer 01 02 …>` hex, truncated at the live
  // `buffer.INSPECT_MAX_BYTES`. Checked before the generic Uint8Array/object
  // paths so a Buffer never falls through to a key dump.
  if (isBuffer(value)) return formatBuffer(value as Uint8Array, depth, context, maxDepth);
  if (ObjectPrototypeIsPrototypeOf(MapPrototype, value))
    return formatMap(value as Map<unknown, unknown>, depth, context, maxDepth);
  if (ObjectPrototypeIsPrototypeOf(SetPrototype, value))
    return formatSet(value as Set<unknown>, depth, context, maxDepth);
  if (ArrayIsArray(value)) return formatArray(value, depth, context, maxDepth);
  if (type === 'object')
    return whole ? formatObject(value as object, depth, context, maxDepth) : '[Object]';
  return StringCtor(value);
}

/**
 * A value past `depth`, before the branches by type: its circular mark; with own keys, Node's
 * `[Ctor]` whatever its type (the MaxListeners warning's `inspect(emitter, { depth: -1 })`), but a
 * RegExp, a Buffer and a boxed primitive (main's print). Otherwise the branches decide; for an object, `true` (no
 * keys, a named constructor, no `Symbol.toStringTag`) is Node's whole print, `false` main's
 * `[Object]`. A Proxy trap that throws reaches no caller (Node runs none:
 * runtime-js/format-inspect-proxy-traps); where the realm's Proxy identity is installed no `ownKeys` runs.
 */
function collapsed(value: object, context: InspectContext): string | boolean {
  const circular = circularReference(value, context);
  if (circular !== null) return circular;
  const readable = prototypes(value);
  if (readable === 'throws' && typeof value === 'object')
    return ArrayIsArray(value) ? '[Array]' : '[Object]';
  if (readable === 'byType' || realm[PROXY_IDENTITY]?.isProxy(value) === true) return false;
  try {
    const keys = hasKeys(value);
    const name = constructorOf(value);
    if (name === null || name === '') return false;
    return keys ? `[${name}]` : readable === 'plain';
  } catch {
    return false;
  }
}

/** What the branches by type find walking `value`'s prototypes; a Proxy's `getPrototypeOf` may throw. */
function prototypes(value: object): 'throws' | 'byType' | 'tagged' | 'plain' {
  let tagged = false;
  try {
    for (let o: object | null = value; o !== null; o = ObjectGetPrototypeOf(o)) {
      if (
        o === RegExpPrototype ||
        o === NumberPrototype ||
        o === StringPrototype ||
        o === BooleanPrototype ||
        ObjectGetOwnPropertyDescriptor(o, BUFFER_BRAND) !== undefined
      )
        return 'byType';
      if (ObjectGetOwnPropertyDescriptor(o, SymbolToStringTag) !== undefined) tagged = true;
    }
  } catch {
    return 'throws';
  }
  return tagged ? 'tagged' : 'plain';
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
  __proto__: null,
  8: '\\b',
  9: '\\t',
  10: '\\n',
  12: '\\f',
  13: '\\r',
} as unknown as Record<number, string>;

/**
 * Quote a string the way Node's inspector does: single quotes by default; double
 * quotes when the string holds a `'` but no `"`; backticks when it holds both
 * but no backtick; otherwise single quotes with `'` escaped. Backslash and
 * control characters are escaped.
 */
function quoteString(raw: string): string {
  const s = raw.length > MAX_STRING_LEN ? `${StringPrototypeSlice(raw, 0, MAX_STRING_LEN)}…` : raw;
  let quote = "'";
  if (StringPrototypeIncludes(s, "'")) {
    if (!StringPrototypeIncludes(s, '"')) quote = '"';
    else if (!StringPrototypeIncludes(s, '`')) quote = '`';
  }
  let out = quote;
  for (let i = 0; i < s.length; ) {
    const code = StringPrototypeCodePointAt(s, i) ?? 0;
    const width = code > 0xffff ? 2 : 1;
    const ch = StringPrototypeSlice(s, i, i + width);
    i += width;
    if (ch === '\\') out += '\\\\';
    else if (ch === quote) out += `\\${quote}`;
    else if (CONTROL_ESCAPES[code] !== undefined) out += CONTROL_ESCAPES[code];
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f))
      out += `\\x${StringPrototypePadStart(StringPrototypeToUpperCase(NumberPrototypeToString(code, 16)), 2, '0')}`;
    else out += ch;
  }
  return out + quote;
}

/** `<Buffer 01 02 …>` hex dump, truncated at the live `buffer.INSPECT_MAX_BYTES`. */
function formatBuffer(
  buf: Uint8Array,
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string {
  const max = getInspectMaxBytes();
  const shown = MathMin(buf.length, max);
  let hex = '';
  for (let i = 0; i < shown; i++) {
    hex +=
      (i ? ' ' : '') + StringPrototypePadStart(NumberPrototypeToString(buf[i] ?? 0, 16), 2, '0');
  }
  const more = buf.length > max ? `${hex ? ' ' : ''}... ${buf.length - max} more bytes` : '';
  // Node appends own ENUMERABLE non-index properties after the hex
  // (`<Buffer 01 02, foo: 'bar'>`); the integer indices are not shown.
  const keys = ObjectKeys(buf);
  const extra: string[] = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i] as string;
    if (RegExpPrototypeExec(/^\d+$/, k) !== null) continue;
    // Node's Buffer custom inspect reads each by value (a getter runs).
    if (context.customInspect) {
      push(
        extra,
        `${k}: ${inspectValue((buf as unknown as Record<string, unknown>)[k], depth + 1, context, maxDepth)}`,
      );
      continue;
    }
    const d = ObjectGetOwnPropertyDescriptor(buf, k);
    const text =
      d === undefined
        ? 'undefined'
        : (accessorText(d, buf, depth + 1, context, maxDepth) ??
          inspectValue(d.value, depth + 1, context, maxDepth));
    push(extra, `${k}: ${text}`);
  }
  const props = extra.length > 0 ? `, ${join(extra, ', ')}` : '';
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
    const d = ObjectGetOwnPropertyDescriptor(arr, key);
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
    if (ObjectGetOwnPropertyDescriptor(arr, index) === undefined) break;
    push(items, element(index));
    index += 1;
  }
  const more = (n: number) => `... ${n} more item${n > 1 ? 's' : ''}`;
  const holes = (n: number) => `<${n} empty item${n > 1 ? 's' : ''}>`;
  // Own keys are enumerated only where Node's output needs them: a hole, or an
  // array short enough to list its non-index keys (a longer dense one hides them).
  const sparse = index < length && items.length < MAX_ARRAY_ITEMS;
  const keys = sparse || length <= DENSE_KEYS_LIMIT ? ObjectKeys(arr) : null;
  if (keys !== null && sparse) {
    // Node `formatSpecialArray`: walk the own index keys; a run of holes is one entry.
    for (let k = index; k < keys.length && items.length < MAX_ARRAY_ITEMS; k += 1) {
      const key = keys[k] as string;
      if (!isArrayIndex(key)) break;
      const at = +key;
      if (at !== index) {
        push(items, holes(at - index));
        index = at;
        if (items.length === MAX_ARRAY_ITEMS) break;
      }
      push(items, element(key));
      index += 1;
    }
    const remaining = length - index;
    if (items.length !== MAX_ARRAY_ITEMS) {
      if (remaining > 0) push(items, holes(remaining));
    } else if (remaining > 0) push(items, more(remaining));
  } else if (index < length) push(items, more(length - index));
  // Node then lists the non-index own enumerable keys and symbols.
  const own = keys ?? [];
  for (let i = 0; i < own.length; i++) {
    const key = own[i] as string;
    if (!isArrayIndex(key)) push(items, `${propertyKeyText(key)}: ${element(key)}`);
  }
  const symbols = ObjectGetOwnPropertySymbols(arr);
  for (let i = 0; i < symbols.length; i++) {
    const symbol = symbols[i] as symbol;
    if (ObjectGetOwnPropertyDescriptor(arr, symbol)?.enumerable)
      push(items, `${StringCtor(symbol)}: ${element(symbol)}`);
  }
  context.ancestors.delete(arr);
  if (items.length === 0) return `${referencePrefix(arr, context)}[]`;
  return `${referencePrefix(arr, context)}[ ${join(items, ', ')} ]`;
}

/** An array index key (`0` … `2**32 - 2`), as V8 orders it first in `Object.keys`. */
function isArrayIndex(key: string): boolean {
  return RegExpPrototypeExec(/^(?:0|[1-9]\d*)$/u, key) !== null && +key <= 2 ** 32 - 2;
}

/** Node `formatProperty` key text: an identifier as is, else quoted. */
function propertyKeyText(key: string): string {
  return RegExpPrototypeExec(/^[a-zA-Z_][a-zA-Z_0-9]*$/u, key) !== null ? key : quoteString(key);
}

/** Node `getKeys` without `showHidden`: own enumerable string keys and symbols (rifty prints the former). */
function hasKeys(obj: object): boolean {
  if (ObjectKeys(obj).length > 0) return true;
  const symbols = ObjectGetOwnPropertySymbols(obj);
  for (let i = 0; i < symbols.length; i++)
    if (ObjectPrototypePropertyIsEnumerable(obj, symbols[i] as symbol)) return true;
  return false;
}

function formatObject(
  obj: object,
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string {
  const circular = circularReference(obj, context);
  if (circular !== null) return circular;
  context.ancestors.add(obj);
  const keys = ObjectKeys(obj);
  const name = constructorOf(obj);
  const ctor = name !== 'Object' ? name : '';
  const items: string[] = [];
  const shown = MathMin(keys.length, MAX_OBJECT_KEYS);
  for (let i = 0; i < shown; i++) {
    const k = keys[i] as string;
    const descriptor = ObjectGetOwnPropertyDescriptor(obj, k);
    const text =
      descriptor === undefined
        ? 'undefined'
        : (accessorText(descriptor, obj, depth + 1, context, maxDepth) ??
          inspectValue(descriptor.value, depth + 1, context, maxDepth));
    push(items, `${k}: ${text}`);
  }
  if (keys.length > MAX_OBJECT_KEYS) push(items, `... ${keys.length - MAX_OBJECT_KEYS} more keys`);
  context.ancestors.delete(obj);
  const prefix = ctor ? `${ctor} ` : '';
  const body = items.length === 0 ? '{}' : `{ ${join(items, ', ')} }`;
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
  const size = MapPrototypeGetSize(map);
  let i = 0;
  MapPrototypeForEach(map, (v, k) => {
    if (i > MAX_ARRAY_ITEMS) return;
    if (i === MAX_ARRAY_ITEMS) push(items, `... ${size - MAX_ARRAY_ITEMS} more`);
    else
      push(
        items,
        `${inspectValue(k, depth + 1, context, maxDepth)} => ${inspectValue(v, depth + 1, context, maxDepth)}`,
      );
    i += 1;
  });
  context.ancestors.delete(map);
  return `${referencePrefix(map, context)}Map(${size}) { ${join(items, ', ')} }`;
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
  const size = SetPrototypeGetSize(set);
  let i = 0;
  SetPrototypeForEach(set, (v) => {
    if (i > MAX_ARRAY_ITEMS) return;
    if (i === MAX_ARRAY_ITEMS) push(items, `... ${size - MAX_ARRAY_ITEMS} more`);
    else push(items, inspectValue(v, depth + 1, context, maxDepth));
    i += 1;
  });
  context.ancestors.delete(set);
  return `${referencePrefix(set, context)}Set(${size}) { ${join(items, ', ')} }`;
}

export function formatArgs(args: readonly unknown[]): string {
  let out = '';
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    out += (i > 0 ? ' ' : '') + (typeof a === 'string' ? a : inspect(a));
  }
  return out;
}
