// Each stream-core binding against Node's own (a Node child with --expose-internals), by the
// generated tables: every primordial (`PRIMORDIALS` and the bindings' extra), every member of every
// `require` (`BINDINGS`) and `internalBinding` (`INTERNAL_BINDINGS`) id the bindings supply, every
// `process` member. A binding without a probe, or a probe of no binding, is a difference. Where
// Node's binding is safe, the call runs after a guest replaced the intrinsics, host globals and
// public members it could read by delegating markers (live Node completes); the marks compare too.
// Prints the differences as JSON.
// usage: node --expose-internals --import tsx bindings-vs-node.mts [--list | --mutant ID]
//   (mutate-bindings.mts: --list prints the mutants this table yields, --mutant runs on one)
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { types } from 'node:util';
import { runInNewContext } from 'node:vm';

// The harness's own intrinsics, before any patch.
const ReflectApply = Reflect.apply;
const ReflectConstruct = Reflect.construct;
const { defineProperty, deleteProperty, getOwnPropertyDescriptor, getPrototypeOf, ownKeys } =
  Reflect;
const setPrototypeOf = Object.setPrototypeOf;
const { isAnyArrayBuffer, isPromise } = types;
const SymbolIterator: typeof Symbol.iterator = Symbol.iterator;
const keyFor = Symbol.keyFor;

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');
const load = (p: string) => import(pathToFileURL(join(repo, p)).href);
const rt = await load('packages/runtime-js/src/builtins/index.ts');
rt.ensureRuntimeJsBuiltinsRegistered();
const { NodeProcess } = await load('packages/runtime-js/src/builtins/process.ts');
const { loadBuiltin, readBuiltinUncached, registerBuiltin } = await load(
  'packages/io/src/builtin-registry.ts',
);
const { NotImplementedError } = (await load('packages/io/src/errors.ts')) as {
  NotImplementedError: new (feature: string) => Error & { readonly feature: string };
};
const real = await load('packages/io/src/streams/node/bindings.ts');
const { PRIMORDIALS, BINDINGS, INTERNAL_BINDINGS } = (await load(
  'packages/io/src/streams/node/generated/node-streams.js',
)) as Record<'PRIMORDIALS' | 'BINDINGS' | 'INTERNAL_BINDINGS', readonly string[]>;
const require = createRequire(import.meta.url);
const emitWarning = process.emitWarning;
process.emitWarning = () => {};
const node = require('internal/test/binding') as {
  primordials: Record<string, unknown>;
  internalBinding: (id: string) => Record<string, unknown>;
};
process.emitWarning = emitWarning;

type F = (...a: unknown[]) => unknown;
type Mod = Record<PropertyKey, unknown>;
type Side = 'rifty' | 'node';
type Restore = () => void;
type Path = readonly [string, ...PropertyKey[]];
export interface Probe {
  /** Node's very object. */
  readonly same?: true;
  /** The rifty module itself (the registry's). */
  readonly rifty?: true;
  /** Calls, each on fresh inputs under the guest patch (`guest: false`: a rifty module behind). */
  readonly calls?: readonly (() => unknown[])[];
  readonly guest?: false;
  /** A run over the binding under the guest patch; `view` maps its result after the patch. */
  readonly scenario?: (value: unknown, side: Side) => unknown;
  readonly view?: (raw: unknown, side: Side) => unknown;
  /** Node's internal is this public member as it was before a guest replaced it. */
  readonly relation?: Path;
  /** rifty's named gap: calling (or constructing) throws `NotImplementedError(feature)`. */
  readonly gap?: readonly ['call' | 'new', string];
  readonly symbol?: true;
  readonly data?: 'value' | 'table' | 'state';
  /** A `process` member as the core uses it: a member call, or a read. */
  readonly process?: 'call' | 'read';
}

// --- guest patch: delegating markers --------------------------------------------------------
let armed = false;
let marks: string[] = [];
const mark = (label: string) => {
  if (armed) marks[marks.length] = label;
};
/** `orig` behind a marker; `inner`: what `orig` itself reads is not marked (a rifty module). */
function marker(label: string, orig: F, inner = false): F {
  const m = function (this: unknown, ...a: unknown[]) {
    mark(label);
    const was = armed;
    if (inner) armed = false;
    try {
      return new.target === undefined
        ? ReflectApply(orig, this, a)
        : ReflectConstruct(orig, a, new.target === m ? orig : new.target);
    } finally {
      armed = was;
    }
  };
  if (typeof orig.prototype === 'object') defineProperty(m, 'prototype', { value: orig.prototype });
  setPrototypeOf(m, orig);
  return m;
}
/** Replace `obj[key]` (a function or an accessor) by markers; undefined if it cannot be. */
function patch(obj: object, key: PropertyKey, label: string): Restore | undefined {
  const d = getOwnPropertyDescriptor(obj, key);
  if (d === undefined || !d.configurable) return undefined;
  const next: PropertyDescriptor = { ...d };
  if (d.get || d.set) {
    if (d.get) next.get = marker(`${label} get`, d.get);
    if (d.set) next.set = marker(`${label} set`, d.set);
  } else if (typeof d.value === 'function') next.value = marker(label, d.value);
  else return undefined;
  defineProperty(obj, key, next);
  return () => defineProperty(obj, key, d);
}
/** A guest's `obj[key] = …` of a delegating marker (own, whether or not it was). */
function assign(obj: object, key: PropertyKey, label: string, inner = false): Restore {
  const d = getOwnPropertyDescriptor(obj, key);
  const orig = (obj as Mod)[key];
  if (typeof orig !== 'function') throw new Error(`${label}: not a function`);
  if (!defineProperty(obj, key, { value: marker(label, orig as F, inner), configurable: true }))
    throw new Error(`${label}: not replaceable`);
  return () => (d === undefined ? deleteProperty(obj, key) : defineProperty(obj, key, d));
}
const TypedArray = getPrototypeOf(Uint8Array) as F;
const INTRINSICS: readonly [string, object][] = [
  ['Array.prototype', Array.prototype],
  ['%ArrayIteratorPrototype%', getPrototypeOf([][SymbolIterator]()) as object],
  ['Function.prototype', Function.prototype],
  ['Map.prototype', Map.prototype],
  ['%MapIteratorPrototype%', getPrototypeOf(new Map().entries()) as object],
  ['Set.prototype', Set.prototype],
  ['%SetIteratorPrototype%', getPrototypeOf(new Set().values()) as object],
  ['Object.prototype', Object.prototype],
  ['Object', Object],
  ['Promise.prototype', Promise.prototype],
  ['Promise', Promise],
  ['RegExp.prototype', RegExp.prototype],
  ['String.prototype', String.prototype],
  ['%TypedArray%.prototype', TypedArray.prototype as object],
  ['%TypedArray%', TypedArray],
  ['ArrayBuffer.prototype', ArrayBuffer.prototype],
  ['ArrayBuffer', ArrayBuffer],
  ['SharedArrayBuffer.prototype', SharedArrayBuffer.prototype],
  ['Reflect', Reflect],
  ['Symbol', Symbol],
  ['Error', Error],
  ['Number', Number],
  ['JSON', JSON],
  ['Math', Math],
  ['Blob.prototype', Blob.prototype],
  ['ReadableStream.prototype', ReadableStream.prototype],
  ['WritableStream.prototype', WritableStream.prototype],
];
const HOST_GLOBALS = [
  'AbortController',
  'AbortSignal',
  'TextEncoder',
  'ReadableStream',
  'WritableStream',
  'ByteLengthQueuingStrategy',
  'CountQueuingStrategy',
  'queueMicrotask',
  'Promise',
  'Int32Array',
  'Uint8Array',
  'Blob',
  'ArrayBuffer',
  'SharedArrayBuffer',
  'DataView',
  'Map',
  'Set',
  'Array',
  'Object',
  'String',
  'Symbol',
  'Error',
  'TypeError',
  'RangeError',
  'AggregateError',
  'Number',
  'Boolean',
];
function intrinsics(): Restore[] {
  const out: Restore[] = [];
  for (const [label, o] of INTRINSICS)
    for (const k of ownKeys(o)) {
      // `constructor` kept: `await` reads it; `prepareStackTrace` is the loader's hook.
      if (k === 'constructor' || k === 'prepareStackTrace') continue;
      const r = patch(o, k, `${label}${typeof k === 'symbol' ? `[${k.description}]` : `.${k}`}`);
      if (r) out.push(r);
    }
  for (const n of HOST_GLOBALS) {
    const r = patch(globalThis, n, `globalThis.${n}`);
    if (r) out.push(r);
  }
  return out;
}

/** `make()`'s body with `install`'s patches, settled; marks recorded only inside. */
async function windowed(install: () => Restore[], make: () => () => unknown) {
  await new Promise((r) => setImmediate(r));
  const body = make();
  const restores = install();
  marks = [];
  armed = true;
  let how = 'returned';
  let value: unknown;
  let raw: unknown;
  try {
    try {
      value = body();
      raw = value;
      if (isPromise(value)) {
        try {
          value = await value;
          how = 'resolved';
        } catch (e) {
          value = e;
          how = 'rejected';
        }
      }
    } catch (e) {
      value = e;
      how = 'threw';
    }
  } finally {
    armed = false;
    for (let i = restores.length - 1; i >= 0; i--) (restores[i] as Restore)();
  }
  return { how, value, raw, marks: JSON.stringify(marks) };
}
const none = () => [];

/** A value as text: errors by class and message, views by bytes. */
function show(v: unknown): string {
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (typeof v === 'function') return `function ${v.name}/${v.length}`;
  if (typeof v === 'symbol') return String(v);
  if (isPromise(v)) return 'Promise';
  if (ArrayBuffer.isView(v))
    return `${Object.prototype.toString.call(v)} ${Array.from(v as Uint8Array).join()}`;
  if (isAnyArrayBuffer(v)) return `${Object.prototype.toString.call(v)} ${v.byteLength}`;
  if (Array.isArray(v)) return `[${v.map(show).join(', ')}]`;
  if (typeof v === 'object' && v !== null) {
    try {
      return `${v.constructor?.name ?? 'null-proto'} ${JSON.stringify(v)}`;
    } catch {
      return `${v.constructor?.name} (unserialisable)`;
    }
  }
  return `${typeof v} ${String(v)}`;
}
const shape = (v: unknown) => (typeof v === 'function' ? `${v.name}/${v.length}` : typeof v);

// --- inputs ------------------------------------------------------------------------------------
const u8 = () => new Uint8Array([1, 2, 3, 4]).subarray(1, 3);
const fn = function sample(this: unknown, a: unknown) {
  return [this, a];
};
const samples = (): unknown[] => [
  new Uint8Array(2),
  Buffer.alloc(1),
  new Uint16Array(1),
  new DataView(new ArrayBuffer(1)),
  new ArrayBuffer(1),
  new SharedArrayBuffer(1),
  runInNewContext('new Uint8Array(2)'),
  runInNewContext('new ArrayBuffer(1)'),
  { [Symbol.toStringTag]: 'Uint8Array' },
  Object.create(Uint8Array.prototype),
  Object.create(ArrayBuffer.prototype),
  new Blob(['x']),
  Object.create(Blob.prototype),
  new ReadableStream(),
  Object.create(ReadableStream.prototype),
  new WritableStream(),
  Object.create(WritableStream.prototype),
  {},
  null,
  'str',
];
const each = samples().map((_, i) => () => [samples()[i]]);
const cases = (...t: (() => unknown[])[]) => t;

// --- the table ---------------------------------------------------------------------------------
/** Every primordial not Node's very object, every bound member, every `process` member. */
export const PROBES: Readonly<Record<string, Probe>> = {
  'primordials.ArrayPrototypeFilter': {
    calls: cases(
      () => [[1, 2, 3], (x: number) => x > 1],
      () => [{ length: 2, 0: 'a', 1: 'b' }, () => true],
    ),
  },
  'primordials.ArrayPrototypeIncludes': {
    calls: cases(
      () => [[1, Number.NaN], Number.NaN],
      () => [[1, 2], 2, 2],
      () => [[1, 2], 1, 1],
    ),
  },
  'primordials.ArrayPrototypeIndexOf': {
    calls: cases(
      () => [[1, 2, 1], 1, 1],
      () => [[Number.NaN], Number.NaN],
    ),
  },
  'primordials.ArrayPrototypeJoin': {
    calls: cases(
      () => [[1, null, 'a']],
      () => [[1, 2], '-'],
    ),
  },
  'primordials.ArrayPrototypeMap': {
    calls: cases(() => [[1, 2], (x: number, i: number) => x + i]),
  },
  'primordials.ArrayPrototypePop': {
    calls: cases(
      () => [[1, 2]],
      () => [[]],
    ),
  },
  'primordials.ArrayPrototypePush': { calls: cases(() => [[1], 2, 3]) },
  'primordials.ArrayPrototypeSlice': {
    calls: cases(
      () => [[1, 2, 3], 1],
      () => [[1, 2, 3], -2, -1],
    ),
  },
  'primordials.ArrayPrototypeSplice': { calls: cases(() => [[1, 2, 3], 1, 1, 'x']) },
  'primordials.ArrayPrototypeUnshift': { calls: cases(() => [[2], 0, 1]) },
  'primordials.FunctionPrototypeBind': { calls: cases(() => [fn, 'self', 'arg']) },
  'primordials.FunctionPrototypeCall': {
    calls: cases(
      () => [fn, 'self', 'arg'],
      () => [Math.max, null, 1, 3],
    ),
  },
  'primordials.FunctionPrototypeSymbolHasInstance': {
    calls: cases(
      () => [Array, []],
      () => [Array, {}],
      // A class whose `instanceof` lies: Node's reads the ordinary prototype chain.
      () => [Object.defineProperty(class Any {}, Symbol.hasInstance, { value: () => true }), {}],
    ),
  },
  'primordials.MapPrototypeGet': {
    calls: cases(
      () => [new Map([[1, 'a']]), 1],
      () => [new Map(), 2],
    ),
  },
  'primordials.ObjectPrototypeHasOwnProperty': {
    calls: cases(
      () => [{ a: 1 }, 'a'],
      () => [Object.create({ a: 1 }), 'a'],
    ),
  },
  'primordials.PromisePrototypeThen': {
    calls: cases(
      () => [Promise.resolve(1), (x: number) => x + 1],
      () => [Promise.reject(new Error('r')), null, (e: Error) => `c ${e.message}`],
      () => [{ then: () => 'thenable' }, () => 1],
    ),
  },
  'primordials.PromiseReject': { calls: cases(() => [new Error('x')]) },
  'primordials.PromiseResolve': {
    calls: cases(
      () => [1],
      () => [Promise.resolve(2)],
      () => [{ then: (r: F) => r(3) }],
    ),
  },
  'primordials.PromiseWithResolvers': { calls: cases(() => []) },
  'primordials.RegExpPrototypeExec': {
    calls: cases(
      () => [/b(c)/, 'abc'],
      () => [/x/, 'abc'],
    ),
  },
  'primordials.StringPrototypeEndsWith': {
    calls: cases(
      () => ['abc', 'c'],
      () => ['abc', 'b', 2],
    ),
  },
  'primordials.StringPrototypeIncludes': {
    calls: cases(
      () => ['abc', 'b'],
      () => ['abc', 'a', 1],
    ),
  },
  'primordials.StringPrototypeIndexOf': { calls: cases(() => ['abca', 'a', 1]) },
  'primordials.StringPrototypeSlice': { calls: cases(() => ['abcdef', 1, -1]) },
  'primordials.StringPrototypeStartsWith': { calls: cases(() => ['abc', 'b', 1]) },
  'primordials.StringPrototypeToLowerCase': { calls: cases(() => ['AbÇ']) },
  'primordials.TypedArrayPrototypeGetBuffer': {
    calls: cases(
      () => [u8()],
      () => [{}],
    ),
  },
  'primordials.TypedArrayPrototypeGetByteLength': {
    calls: cases(
      () => [u8()],
      () => [new DataView(new ArrayBuffer(2))],
    ),
  },
  'primordials.TypedArrayPrototypeGetByteOffset': {
    calls: cases(
      () => [u8()],
      () => [new Uint8Array(4)],
    ),
  },
  'primordials.TypedArrayPrototypeGetSymbolToStringTag': { calls: each },
  'primordials.TypedArrayPrototypeIncludes': {
    calls: cases(
      () => [u8(), 2],
      () => [u8(), 1],
    ),
  },
  'primordials.TypedArrayPrototypeSet': { calls: cases(() => [new Uint8Array(4), [9, 9], 1]) },
  'primordials.SafeArrayIterator': {
    scenario: (C) => {
      const S = C as new (a: unknown[]) => Iterator<unknown> & Iterable<unknown>;
      const r: unknown[] = [];
      const it = new S([1, 2]);
      r[0] = it.next();
      r[1] = it.next();
      r[2] = it.next();
      r[3] = it[SymbolIterator]() === it;
      for (const x of new S([3])) r[4] = x;
      return r;
    },
  },
  'primordials.SafeMap': {
    scenario: (C) => {
      const m = new (C as MapConstructor)([[1, 'a']]);
      const r: unknown[] = [];
      m.set(2, 'b');
      r[0] = m.get(1);
      r[1] = m.has(2);
      r[2] = m.size;
      r[3] = m.delete(2);
      const e = m.entries();
      r[4] = e.next();
      r[5] = e.next();
      r[6] = m.keys().next();
      r[7] = m.values().next();
      r[8] = m[SymbolIterator]().next();
      m.forEach((v, k) => {
        r[9] = [k, v];
      });
      m.clear();
      r[10] = m.size;
      return r;
    },
  },
  'primordials.SafeSet': {
    scenario: (C) => {
      const s = new (C as SetConstructor)([1]);
      const r: unknown[] = [];
      s.add(2);
      r[0] = s.has(2);
      r[1] = s.size;
      r[2] = s.delete(2);
      const e = s.entries();
      r[3] = e.next();
      r[4] = e.next();
      r[5] = s.keys().next();
      r[6] = s.values().next();
      r[7] = s[SymbolIterator]().next();
      // biome-ignore lint/complexity/noForEach: the probed method.
      s.forEach((v) => {
        r[8] = v;
      });
      s.clear();
      r[9] = s.size;
      return r;
    },
  },
  'primordials.SafePromiseAllReturnVoid': {
    calls: cases(
      () => [[]],
      () => [[Promise.resolve(1), 2]],
      () => [[Promise.reject(new Error('r'))]],
      () => [[1, 2], (x: number) => Promise.resolve(x)],
    ),
  },
  // `finally` also by its callback: called once on fulfilment and on rejection, the value kept.
  'primordials.SafePromisePrototypeFinally': {
    calls: cases(
      () => [Promise.resolve(1), function onFinally() {}],
      () => [Promise.reject(new Error('r')), () => 'ignored'],
      () => {
        const log: string[] = [];
        return [
          Promise.resolve(2),
          () => {
            log[log.length] = 'called';
          },
          log,
        ];
      },
    ),
  },
  // rifty modules: the registry's module object (their behaviour is the differential's).
  'bind(async_hooks)': { rifty: true },
  'bind(buffer)': { rifty: true },
  'bind(events)': { rifty: true },
  'bind(fs)': { rifty: true },
  'bind(string_decoder)': { rifty: true },
  'bind(url)': { rifty: true },
  'bind(util)': { rifty: true },
  'bind(internal/abort_controller).AbortController': { same: true },
  'bind(internal/abort_controller).AbortSignal': { same: true },
  'bind(internal/blob).isBlob': { calls: each },
  'bind(internal/buffer).FastBuffer': {
    relation: ['buffer', 'Buffer', Symbol.species],
    scenario: (C) => new (C as new (...a: unknown[]) => Uint8Array)(new ArrayBuffer(4), 1, 2),
    view: (v, side) => {
      const B = (side === 'rifty' ? loadBuiltin('buffer') : require('node:buffer')).Buffer;
      const b = v as Uint8Array;
      return `${b.length} ${b.byteOffset} ${getPrototypeOf(b) === B.prototype}`;
    },
  },
  'bind(internal/encoding).TextEncoder': { same: true },
  'bind(internal/event_target).kResistStopPropagation': { symbol: true },
  // A host `EventTarget` ignores it (named gap, header): its identity is all a probe has.
  'bind(internal/event_target).kWeakHandler': { symbol: true },
  // No rifty FileHandle: nothing is an instance (named gap).
  'bind(internal/fs/promises).FileHandle': {
    gap: ['new', 'fs.promises.FileHandle'],
    scenario: (C) => {
      const s = samples();
      const r: boolean[] = [];
      for (let i = 0; i < s.length; i++) r[i] = s[i] instanceof (C as F);
      return r;
    },
  },
  'bind(internal/fs/promises).kRef': { symbol: true },
  'bind(internal/fs/promises).kUnref': { symbol: true },
  'bind(internal/process/task_queues).queueMicrotask': { same: true },
  'bind(internal/process/warning).emitWarningSync': {
    gap: ['call', 'process.emitWarningSync'],
  },
  'bind(internal/util/debuglog).debuglog': { relation: ['util', 'debuglog'] },
  'bind(internal/util/inspect).inspect': {
    relation: ['util', 'inspect'],
    guest: false,
    calls: cases(
      () => ['x'],
      () => [[1, { a: 2 }]],
      () => [new Map([[1, 2]])],
      () => [Symbol('s')],
    ),
  },
  'bind(internal/util/inspect).format': {
    relation: ['util', 'format'],
    guest: false,
    calls: cases(() => ['%s %d %j', 'a', 2, { b: 1 }]),
  },
  'bind(internal/util/types).isAnyArrayBuffer': { calls: each },
  'bind(internal/util/types).isArrayBufferView': { calls: each },
  'bind(internal/util/types).isUint8Array': { calls: each },
  'bind(internal/v8/startup_snapshot).namespace': {
    scenario: (ns) => (ns as { isBuildingSnapshot: F }).isBuildingSnapshot(),
  },
  'bind(internal/webstreams/queuingstrategies).ByteLengthQueuingStrategy': { same: true },
  'bind(internal/webstreams/queuingstrategies).CountQueuingStrategy': { same: true },
  'bind(internal/webstreams/readablestream).ReadableStream': { same: true },
  'bind(internal/webstreams/readablestream).isReadableStream': { calls: each },
  'bind(internal/webstreams/writablestream).WritableStream': { same: true },
  'bind(internal/webstreams/writablestream).isWritableStream': { calls: each },
  'internalBinding(constants).zlib': { data: 'table' },
  'internalBinding(stream_wrap).WriteWrap': { gap: ['new', 'stream_wrap.WriteWrap'] },
  'internalBinding(stream_wrap).ShutdownWrap': { gap: ['new', 'stream_wrap.ShutdownWrap'] },
  'internalBinding(stream_wrap).kReadBytesOrError': { data: 'value' },
  'internalBinding(stream_wrap).kArrayBufferOffset': { data: 'value' },
  'internalBinding(stream_wrap).kBytesWritten': { data: 'value' },
  'internalBinding(stream_wrap).kLastWriteWasAsync': { data: 'value' },
  'internalBinding(stream_wrap).streamBaseState': { data: 'state' },
  // C++ IsPromise/IsNativeError: rifty's `util/types` (declared below).
  'internalBinding(types).isPromise': {
    relation: ['util/types', 'isPromise'],
    guest: false,
    calls: cases(
      () => [Promise.resolve()],
      () => [{ then() {} }],
      () => [{ [Symbol.toStringTag]: 'Promise' }],
    ),
  },
  'internalBinding(types).isNativeError': {
    relation: ['util/types', 'isNativeError'],
    guest: false,
    calls: cases(
      () => [new TypeError('x')],
      () => [Object.create(Error.prototype)],
      () => [{ [Symbol.toStringTag]: 'Error' }],
    ),
  },
  'internalBinding(uv).UV_EOF': { data: 'value' },
  'internalBinding(uv).errname': { gap: ['call', 'uv.errname'] },
  'internalBinding(uv).getErrorMap': { gap: ['call', 'uv.getErrorMap'] },
  'process.nextTick': { process: 'call' },
  'process.emitWarning': { process: 'call' },
  'process.platform': { process: 'read' },
  'process.noDeprecation': { process: 'read' },
  'process.stdout': { process: 'read' },
  'process.stderr': { process: 'read' },
};
/**
 * Declared: Node's C++ `IsPromise`/`IsNativeError` read internal slots no JS check can; the binding
 * is rifty's `util/types` brand test, which a forged `Symbol.toStringTag` (`isPromise`) or an
 * `Object.create(Error.prototype)` (`isNativeError`) passes. The core reads `isPromise` only in `promisify`'s DEP0174
 * test and `isNativeError` nowhere (its selection of `internal/util`). Every `process` call reads
 * the active process through io's registry, whose `startsWith` is live (header of bindings.ts; `p1`).
 */
const DECLARED = new Set([
  'internalBinding(types).isPromise call 2: rifty returned boolean true / Node returned boolean false',
  'internalBinding(types).isNativeError call 1: rifty returned boolean true / Node returned boolean false',
  'process.nextTick marks: rifty ["String.prototype.startsWith","process.nextTick"] / Node ["process.nextTick"]',
  'process.emitWarning marks: rifty ["String.prototype.startsWith","process.emitWarning"] / Node ["process.emitWarning"]',
]);

// --- the bindings under probe (one mutant applied, for mutate-bindings.mts) --------------------
interface Bindings {
  readonly internalBinding: (id: string) => unknown;
  readonly bind: (id: string) => unknown;
  readonly process: Mod;
}
interface Api {
  readonly primordials: Mod;
  readonly bindings: Bindings;
}
const primordialKeys = [
  ...new Set([...PRIMORDIALS, ...Object.keys(real.primordials as Mod)]),
].sort();
/** Every binding the table must cover, with its probe (identical primordials: `same`). */
const entries = () =>
  [
    ...primordialKeys.map((n) => ({
      key: `primordials.${n}`,
      probe:
        (real.primordials as Mod)[n] === node.primordials[n]
          ? ({ same: true } as Probe)
          : PROBES[`primordials.${n}`],
    })),
    ...Object.entries(PROBES)
      .filter(([k]) => !k.startsWith('primordials.'))
      .map(([key, probe]) => ({ key, probe })),
  ].filter((e): e is { key: string; probe: Probe } => e.probe !== undefined);
const mode = process.argv[2];
if (mode === '--list') {
  const { mutantsOf } = await import('./mutate-bindings.mts');
  process.stdout.write(JSON.stringify(mutantsOf(entries())));
  process.exit(0);
}
let api: Api = { primordials: real.primordials, bindings: real.coreBindings() };
if (mode === '--mutant') {
  const { applyMutant } = await import('./mutate-bindings.mts');
  api = applyMutant(api, entries(), process.argv[3] ?? '', { loadBuiltin, readBuiltinUncached });
}

// --- probes ----------------------------------------------------------------------------------
const out: string[] = [];
const differ = (key: string, field: string, x: string, y: string) => {
  if (x !== y) out.push(`${key} ${field}: rifty ${x} / Node ${y}`);
};
const parse = (key: string) => /^(\w+)(?:\(([^)]*)\))?\.?(.*)$/.exec(key) as RegExpExecArray;
const isRiftyModule = (id: string) => PROBES[`bind(${id})`]?.rifty === true;
const resolve = (side: Side, path: Path) => {
  let holder = (side === 'rifty' ? loadBuiltin(path[0]) : require(path[0])) as Mod;
  for (let i = 1; i < path.length - 1; i++) holder = holder[path[i] as PropertyKey] as Mod;
  const key = path[path.length - 1] as PropertyKey;
  return { holder, key, value: holder[key] };
};
const relations = Object.values(PROBES).flatMap((p) => (p.relation ? [p.relation] : []));
const publicsBefore = new Map(
  relations.map((p) => [p, { rifty: resolve('rifty', p).value, node: resolve('node', p).value }]),
);
/** A guest replaced each public member a relation names, on both sides. */
const publics = (): Restore[] =>
  relations.flatMap((p) =>
    (['rifty', 'node'] as const).map((side) => {
      const { holder, key } = resolve(side, p);
      const r = patch(holder, key, `${side} ${p.map(String).join('.')}`);
      if (r === undefined) throw new Error(`${side} ${p.join('.')}: not replaceable`);
      return r;
    }),
  );

// First read of every bound id the core reads at its module load: after the guest patch.
const tableIds = [
  ...BINDINGS.filter((id) => !isRiftyModule(id)).map((id) => ['bind', id] as const),
  ...INTERNAL_BINDINGS.map((id) => ['internalBinding', id] as const),
];
const bound: Mod[] = [];
const first = await windowed(
  () => [...intrinsics(), ...publics()],
  () => () => {
    for (let i = 0; i < tableIds.length; i++) {
      // No destructuring here: it reads the (patched) array iterator.
      const t = tableIds[i] as (typeof tableIds)[number];
      bound[i] = (
        t[0] === 'bind' ? api.bindings.bind(t[1]) : api.bindings.internalBinding(t[1])
      ) as Mod;
    }
    // Members (a getter included) read inside the patch too.
    const vals: unknown[][] = [];
    for (let i = 0; i < bound.length; i++) {
      const o = bound[i] as Mod;
      const ks = ownKeys(o);
      const v: unknown[] = [];
      for (let j = 0; j < ks.length; j++) v[j] = o[ks[j] as PropertyKey];
      vals[i] = v;
    }
    return vals;
  },
);
if (first.how !== 'returned') out.push(`first read: ${first.how} ${show(first.value)}`);
differ('first read', 'marks', first.marks, '[]');
const ours = new Map<string, unknown>();
tableIds.forEach(([kind, id], i) => {
  const o = bound[i] as Mod;
  const vals = (first.value as unknown[][] | undefined)?.[i] ?? [];
  ownKeys(o ?? {}).forEach((k, j) => ours.set(`${kind}(${id}).${String(k)}`, vals[j]));
});
for (const id of BINDINGS.filter(isRiftyModule)) {
  let v: unknown;
  try {
    v = api.bindings.bind(id);
  } catch (e) {
    v = e;
  }
  ours.set(`bind(${id})`, v);
}
for (const n of primordialKeys) ours.set(`primordials.${n}`, api.primordials[n]);
for (const k of Object.keys(api.bindings.process))
  ours.set(`process.${k}`, api.bindings.process[k]);

const nodeValue = (key: string): unknown => {
  const [, kind, id, member] = parse(key);
  if (kind === 'primordials') return node.primordials[member as string];
  if (kind === 'bind') return require(id as string)[member as string];
  if (kind === 'internalBinding') return node.internalBinding(id as string)[member as string];
  return (process as unknown as Mod)[member as string];
};

// Coverage: each binding has a probe, each probe a binding.
for (const key of ours.keys())
  if (!(key in PROBES) && !(key.startsWith('primordials.') && ours.get(key) === nodeValue(key)))
    out.push(`${key}: no probe`);
for (const key of Object.keys(PROBES)) if (!ours.has(key)) out.push(`${key}: probe of no binding`);

const tick = () => new Promise((r) => setImmediate(r));
async function callsOf(v: unknown, p: Probe, ins: readonly (() => unknown[])[]) {
  const o: Record<string, string> = {};
  for (let i = 0; i < ins.length; i++) {
    let args: unknown[] = [];
    const w = await windowed(p.guest === false ? none : intrinsics, () => {
      args = (ins[i] as () => unknown[])();
      return () => ReflectApply(v as F, undefined, args);
    });
    // A binding that drops a rejected input must not end the probe (unhandled): its result shows.
    for (const a of args.flat()) if (isPromise(a)) (a as Promise<unknown>).catch(() => {});
    const same = args.findIndex((a) => a === w.raw && typeof a === 'object');
    o[`call ${i}`] = `${w.how} ${show(w.value)}${same < 0 ? '' : ` =arg${same}`}`;
    o[`args ${i}`] = show(args);
    if (p.guest !== false) o[`marks ${i}`] = w.marks;
  }
  return o;
}
/** One side's observation of a call/scenario/symbol/data probe. */
async function observe(key: string, p: Probe, v: unknown, side: Side, all: Map<string, unknown>) {
  const o: Record<string, string> = {};
  if ((p.calls || p.scenario) && !p.relation && !p.gap) o.shape = shape(v);
  if (p.calls) Object.assign(o, await callsOf(v, p, p.calls));
  if (p.scenario) {
    const w = await windowed(intrinsics, () => () => p.scenario?.(v, side));
    o.scenario = `${w.how} ${show(p.view && w.how === 'returned' ? p.view(w.value, side) : w.value)}`;
    o['scenario marks'] = w.marks;
  }
  if (p.relation) {
    const before = publicsBefore.get(p.relation) as Record<Side, unknown>;
    o.relation = String(v === before[side]);
  }
  if (p.symbol) {
    const sym = typeof v === 'symbol' ? v : undefined;
    let twins = 0;
    for (const [k, x] of all) if (k !== key && PROBES[k]?.symbol && x === v) twins++;
    o.symbol = `${typeof v} ${String(v)} registered=${sym !== undefined && keyFor(sym) !== undefined} shared=${twins}`;
  }
  if (p.data === 'value') o.data = show(v);
  if (p.data === 'table')
    o.data = JSON.stringify(Object.entries(v as Mod).map(([k, x]) => [k, String(x)]));
  if (p.data === 'state')
    o.data = `${Object.prototype.toString.call(v)} ${(v as Int32Array).length}`;
  return o;
}
async function processCall(member: string, side: Side) {
  const log: unknown[] = [];
  const args =
    member === 'nextTick'
      ? [(a: unknown, b: unknown) => log.push(a, b), 1, 2]
      : ['probe', 'DeprecationWarning'];
  const quiet = (p: object) => {
    const d = getOwnPropertyDescriptor(p, 'noDeprecation');
    defineProperty(p, 'noDeprecation', { value: true, configurable: true });
    return () =>
      d === undefined ? deleteProperty(p, 'noDeprecation') : defineProperty(p, 'noDeprecation', d);
  };
  let w: Awaited<ReturnType<typeof windowed>>;
  if (side === 'rifty') {
    const b = api.bindings.process;
    // A first call on this realm's process (a binding caching it keeps that one) …
    const loud = quiet(readBuiltinUncached('process'));
    ReflectApply(b[member] as F, b, member === 'nextTick' ? [() => {}] : args);
    loud();
    // … then the next run's process is the active one, its member replaced by the guest.
    const next = new NodeProcess();
    quiet(next);
    registerBuiltin('process', () => next);
    w = await windowed(
      () => [...intrinsics(), assign(next, member, `process.${member}`, true)],
      () => () => ReflectApply(b[member] as F, b, args),
    );
    await tick();
    rt.refreshRuntimeJsProcessBuiltin();
  } else {
    const loud = quiet(process);
    w = await windowed(
      () => [...intrinsics(), assign(process, member, `process.${member}`, true)],
      () => () => ReflectApply((process as unknown as Mod)[member] as F, process, args),
    );
    await tick();
    loud();
  }
  await tick();
  return { result: `${w.how} ${show(w.value)}`, marks: w.marks, callback: show(log) };
}
async function processRead(member: string, side: Side) {
  const sentinel = { guest: member };
  let r: unknown;
  if (side === 'rifty') {
    const b = api.bindings.process;
    void b[member];
    const next = new NodeProcess();
    defineProperty(next, member, { value: sentinel, configurable: true });
    registerBuiltin('process', () => next);
    r = b[member];
    rt.refreshRuntimeJsProcessBuiltin();
  } else {
    const d = getOwnPropertyDescriptor(process, member);
    defineProperty(process, member, { value: sentinel, configurable: true });
    r = (process as unknown as Mod)[member];
    if (d === undefined) deleteProperty(process, member);
    else defineProperty(process, member, d);
  }
  return { read: r === sentinel ? "the guest's value" : show(r) };
}

const nodeAll = new Map([...ours.keys()].map((k) => [k, nodeValue(k)]));
for (const [key, v] of ours) {
  const p = PROBES[key];
  if (p === undefined) continue;
  try {
    if (p.same) {
      if (v !== nodeValue(key)) out.push(`${key}: not Node's object`);
      continue;
    }
    if (p.rifty) {
      if (v !== loadBuiltin(parse(key)[2])) out.push(`${key}: not the registry's module`);
      continue;
    }
    if (p.gap) {
      let e: unknown;
      try {
        if (p.gap[0] === 'new') new (v as new () => unknown)();
        else (v as F)();
      } catch (x) {
        e = x;
      }
      if (!(e instanceof NotImplementedError && e.feature === p.gap[1]))
        out.push(
          `${key}: not the named gap ${p.gap[1]} (${e === undefined ? 'no throw' : show(e)})`,
        );
    }
    let a: Record<string, string>;
    let b: Record<string, string>;
    if (p.process === 'call') {
      a = { shape: shape(v), ...(await processCall(parse(key)[3] as string, 'rifty')) };
      b = { shape: shape(nodeValue(key)), ...(await processCall(parse(key)[3] as string, 'node')) };
    } else if (p.process === 'read') {
      a = await processRead(parse(key)[3] as string, 'rifty');
      b = await processRead(parse(key)[3] as string, 'node');
    } else {
      a = await observe(key, p, v, 'rifty', ours);
      b = await observe(key, p, nodeValue(key), 'node', nodeAll);
    }
    for (const f of new Set([...Object.keys(a), ...Object.keys(b)]))
      differ(key, f, a[f] ?? 'absent', b[f] ?? 'absent');
  } catch (e) {
    out.push(`${key}: probe threw ${show(e)}`);
  }
}
for (const line of DECLARED) if (!out.includes(line)) out.push(`declared, not observed: ${line}`);
process.stdout.write(JSON.stringify(out.filter((line) => !DECLARED.has(line))));
