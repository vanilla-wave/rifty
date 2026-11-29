/**
 * Minimal Node-style inspector for REPL output. Not as comprehensive as
 * `util.inspect`, but covers the common cases: primitives, objects, arrays,
 * functions, Errors, Buffers, and circular references.
 */

import { Buffer, getInspectMaxBytes } from '@riftydev/io';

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
const PromiseConstructorPrimordial = Promise;
const promiseThenPrimordial = Promise.prototype.then;
const promiseResolvePrimordial = Promise.resolve;
const reflectApplyPrimordial = Reflect.apply;
const getOwnPropertyDescriptorPrimordial = Object.getOwnPropertyDescriptor;
const getPrototypeOfPrimordial = Object.getPrototypeOf;

const datePrimordialToISOString = Date.prototype.toISOString;
const regExpPrimordialToString = RegExp.prototype.toString;

// Captured at load (before guest code) for the path Node's events reaches — `inspect(value,
// { depth: -1 })` of an emitter or a listener (MaxListeners warning, `ERR_INVALID_ARG_TYPE`): the
// type dispatch, `formatObject`, the circular bookkeeping. The rest of this file reads intrinsics
// live (declared: backlog runtime-js/post-guest-paths-use-replaceable-intrinsics).
const uncurry =
  <A extends unknown[], R>(fn: (...args: A) => R) =>
  (self: unknown, ...args: A): R =>
    reflectApplyPrimordial(fn, self, args) as R;
const isPrototypeOf = /* @__PURE__ */ uncurry(
  Object.prototype.isPrototypeOf as (v: unknown) => boolean,
);
const objectIs = Object.is;
const objectKeys = Object.keys;
const arrayIsArray = Array.isArray;
const arraySlice = /* @__PURE__ */ uncurry(
  Array.prototype.slice as (a?: number, b?: number) => unknown[],
);
const arrayMap = /* @__PURE__ */ uncurry(
  Array.prototype.map as (f: (v: string) => string) => string[],
) as (self: readonly string[], f: (v: string) => string) => string[];
const arrayJoin = /* @__PURE__ */ uncurry(Array.prototype.join as (sep: string) => string);
const arrayPush = /* @__PURE__ */ uncurry(Array.prototype.push as (...v: unknown[]) => number);
const StringCtor = String;
const bufferIsBuffer = /* @__PURE__ */ (() => Buffer.isBuffer)();
const weakSetHas = /* @__PURE__ */ uncurry(WeakSet.prototype.has as (v: object) => boolean);
const weakSetAdd = /* @__PURE__ */ uncurry(WeakSet.prototype.add as (v: object) => unknown);
const weakSetDelete = /* @__PURE__ */ uncurry(WeakSet.prototype.delete as (v: object) => boolean);
const weakMapGet = /* @__PURE__ */ uncurry(
  WeakMap.prototype.get as (k: object) => number | undefined,
);
const weakMapSet = /* @__PURE__ */ uncurry(
  WeakMap.prototype.set as (k: object, v: number) => unknown,
);
const ErrorPrototype = Error.prototype;
const DatePrototype = Date.prototype;
const RegExpPrototype = RegExp.prototype;
const PromisePrototype = Promise.prototype;
const MapPrototype = Map.prototype;
const SetPrototype = Set.prototype;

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

/** The first data `constructor` up the chain, read without running a getter; `null` for none. */
function constructorOf(obj: object): string | null {
  for (let o: object | null = obj; o !== null; o = getPrototypeOfPrimordial(o)) {
    const ctor = getOwnPropertyDescriptorPrimordial(o, 'constructor')?.value;
    if (typeof ctor !== 'function') continue;
    const name = getOwnPropertyDescriptorPrimordial(ctor, 'name')?.value;
    return typeof name === 'string' ? name : '';
  }
  return null;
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
  if (type === 'number') return objectIs(value, -0) ? '-0' : StringCtor(value);
  if (type === 'boolean') return StringCtor(value);
  // Node renders bigints with a trailing `n` at every depth (`3n`, `{ a: 3n }`).
  if (type === 'bigint') return `${StringCtor(value)}n`;
  if (type === 'symbol') return StringCtor(value);
  if (type === 'function') return formatFunction(value as (...args: unknown[]) => unknown);
  if (isPrototypeOf(ErrorPrototype, value)) return formatError(value as Error);
  if (isPrototypeOf(DatePrototype, value))
    return reflectApplyPrimordial(datePrimordialToISOString, value, []);
  if (isPrototypeOf(RegExpPrototype, value))
    return reflectApplyPrimordial(regExpPrimordialToString, value, []);
  if (isPrototypeOf(PromisePrototype, value)) return 'Promise { <pending> }';
  // Buffer renders as Node's `<Buffer 01 02 …>` hex, truncated at the live
  // `buffer.INSPECT_MAX_BYTES`. Checked before the generic Uint8Array/object
  // paths so a Buffer never falls through to a key dump.
  if (bufferIsBuffer(value)) return formatBuffer(value as Uint8Array, depth, context, maxDepth);
  if (isPrototypeOf(MapPrototype, value))
    return formatMap(value as Map<unknown, unknown>, depth, context, maxDepth);
  if (isPrototypeOf(SetPrototype, value))
    return formatSet(value as Set<unknown>, depth, context, maxDepth);
  if (arrayIsArray(value)) return formatArray(value, depth, context, maxDepth);
  if (type === 'object') return formatObject(value as object, depth, context, maxDepth);
  return StringCtor(value);
}

function circularReference(value: object, context: InspectContext): string | null {
  if (!weakSetHas(context.ancestors, value)) return null;
  let id = weakMapGet(context.referenceIds, value);
  if (id === undefined) {
    id = context.nextReferenceId++;
    weakMapSet(context.referenceIds, value, id);
  }
  return `[Circular *${id}]`;
}

function referencePrefix(value: object, context: InspectContext): string {
  const id = weakMapGet(context.referenceIds, value);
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
  let out = quote;
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '\\') out += '\\\\';
    else if (ch === quote) out += `\\${quote}`;
    else if (CONTROL_ESCAPES[code] !== undefined) out += CONTROL_ESCAPES[code];
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f))
      out += `\\x${code.toString(16).toUpperCase().padStart(2, '0')}`;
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
  const shown = Math.min(buf.length, max);
  let hex = '';
  for (let i = 0; i < shown; i++) {
    hex += (i ? ' ' : '') + (buf[i] ?? 0).toString(16).padStart(2, '0');
  }
  const more = buf.length > max ? `${hex ? ' ' : ''}... ${buf.length - max} more bytes` : '';
  // Node appends own ENUMERABLE non-index properties after the hex
  // (`<Buffer 01 02, foo: 'bar'>`); the integer indices are not shown.
  const extra = Object.keys(buf)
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

function formatObject(
  obj: object,
  depth: number,
  context: InspectContext,
  maxDepth: number,
): string {
  const circular = circularReference(obj, context);
  if (circular !== null) return circular;
  const name = constructorOf(obj) ?? '';
  // Node's `[Object: null prototype]`: an object whose own prototype is `null` (a chain that ends
  // without a constructor further up prints Node's `<Ctor> <[proto]>` form: not modelled).
  const nullProto = getPrototypeOfPrimordial(obj) === null;
  // Node `formatRaw`: an object with no keys prints whole at any depth; past it, `getCtxName` names
  // it (`[Object: null prototype]` for a null prototype). Symbol keys are not counted, as rifty prints
  // none (Node counts enumerable ones: declared, runtime-js/util-surface-completions). A Proxy's
  // `ownKeys` that throws past the depth names it too (Node reads its target, no trap; rifty cannot
  // see through a Proxy: declared, same owner).
  if (depth > maxDepth) {
    let keyless = false;
    try {
      keyless = objectKeys(obj).length === 0;
    } catch {}
    if (!keyless)
      return nullProto ? '[Object: null prototype]' : `[${name !== '' ? name : 'Object'}]`;
  }
  const keys = objectKeys(obj);
  weakSetAdd(context.ancestors, obj);
  const ctor = name !== 'Object' ? name : '';
  const items = arrayMap(arraySlice(keys, 0, MAX_OBJECT_KEYS) as string[], (k) => {
    const descriptor = getOwnPropertyDescriptorPrimordial(obj, k);
    const text =
      descriptor === undefined
        ? 'undefined'
        : (accessorText(descriptor, obj, depth + 1, context, maxDepth) ??
          inspectValue(descriptor.value, depth + 1, context, maxDepth));
    return `${k}: ${text}`;
  });
  if (keys.length > MAX_OBJECT_KEYS)
    arrayPush(items, `... ${keys.length - MAX_OBJECT_KEYS} more keys`);
  weakSetDelete(context.ancestors, obj);
  const prefix = nullProto ? '[Object: null prototype] ' : ctor ? `${ctor} ` : '';
  const body = items.length === 0 ? '{}' : `{ ${arrayJoin(items, ', ')} }`;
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

/** Node CLI `-p`'s deferred one-argument console formatting. */
export async function formatNodeEvalPrintValue(value: unknown): Promise<string> {
  if (!(value instanceof PromiseConstructorPrimordial)) {
    return typeof value === 'string' ? value : inspect(value);
  }
  const snapshot = await snapshotPromise(value);
  if (snapshot.kind === 'pending') return 'Promise { <pending> }';
  if (snapshot.kind === 'fulfilled') return `Promise { ${inspect(snapshot.value)} }`;
  const reason = formatNodeEvalRejectedReason(snapshot.reason).replaceAll('\n', '\n  ');
  return `Promise {\n  <rejected> ${reason}\n}`;
}
