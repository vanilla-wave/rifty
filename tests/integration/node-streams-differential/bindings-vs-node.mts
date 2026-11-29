// Each stream-core binding rifty writes against Node's own (a Node child with --expose-internals),
// by the generated tables: every member of every `require` (`BINDINGS`) and `internalBinding`
// (`INTERNAL_BINDINGS`) id the bindings supply and every `process` member (the primordials are
// Node's own file: packages/io/tests/node-stream-bindings.test.ts). A binding without a probe, or a
// probe of no binding, is a difference. A captured host object, primordial or rifty module member
// is held to that source by identity; the rest is called on inputs derived from its type after a
// guest replaced every global Node's primordials and the bindings capture (each read through a
// getter that marks it, the value a delegating marker), its statics, prototype and iterator
// prototypes; the marks compare too. Prints the differences as JSON.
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
const PromiseThen = Promise.prototype.then;
const PromiseResolve = Promise.resolve.bind(Promise);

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
const { BINDINGS, INTERNAL_BINDINGS } = (await load(
  'packages/io/src/streams/node/generated/node-streams.js',
)) as Record<'BINDINGS' | 'INTERNAL_BINDINGS', readonly string[]>;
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
  /** The host global itself, captured at load (Node's internal is Node's global). */
  readonly host?: string;
  /** The primordial itself. */
  readonly primordial?: string;
  /** The rifty module itself (the registry's). */
  readonly rifty?: true;
  /** A rifty member as it was when the core was created; Node's internal is Node's public one. */
  readonly relation?: Path;
  /** A hand-written brand check: every sample under the guest patch. */
  readonly brand?: true;
  /** A rifty module's behaviour against Node's on these inputs (no guest patch). */
  readonly calls?: readonly (() => unknown[])[];
  /** A run over the binding under the guest patch, on `input()` made before it. */
  readonly scenario?: (value: unknown, input: unknown) => unknown;
  readonly input?: () => unknown;
  readonly view?: (raw: unknown, side: Side, input: unknown) => unknown;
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
/** A guest's global: read through a getter that marks it, a constructor replaced by a marker. */
function patchGlobal(name: string): Restore | undefined {
  const d = getOwnPropertyDescriptor(globalThis, name);
  const v = d?.value as unknown;
  if (d === undefined || !d.configurable || v === null) return undefined;
  if (typeof v !== 'function' && typeof v !== 'object') return undefined;
  const replacement = typeof v === 'function' ? marker(`globalThis.${name}`, v as F) : v;
  defineProperty(globalThis, name, {
    get: () => {
      mark(`globalThis.${name} get`);
      return replacement;
    },
    configurable: true,
    enumerable: d.enumerable,
  });
  return () => defineProperty(globalThis, name, d);
}

const P = real.primordials as Mod;
const upperFirst = (s: string) => (s[0] ?? '').toUpperCase() + s.slice(1);
const valueOf = (o: object, k: PropertyKey) => getOwnPropertyDescriptor(o, k)?.value as unknown;
/** A global Node's primordials capture: the global itself, or a static of it. */
const capturedByNode = (k: string) => {
  const v = valueOf(globalThis, k);
  if (v === globalThis || v === null || (typeof v !== 'function' && typeof v !== 'object'))
    return false;
  if (P[k] === v) return true;
  return ownKeys(v as object).some(
    (m) => typeof m === 'string' && P[`${k}${upperFirst(m)}`] === valueOf(v as object, m),
  );
};
const GLOBALS = [
  ...new Set([
    ...ownKeys(globalThis).filter((k): k is string => typeof k === 'string' && capturedByNode(k)),
    ...(real.HOST_GLOBALS as readonly string[]),
  ]),
];
/** Each global's statics and prototype, its constructor chain (`%TypedArray%`), its iterators'. */
const PATCHED: readonly [string, object][] = (() => {
  const seen = new Set<object>();
  const out: [string, object][] = [];
  const add = (label: string, o: unknown) => {
    if ((typeof o === 'object' || typeof o === 'function') && o !== null && !seen.has(o)) {
      seen.add(o);
      out.push([label, o]);
    }
  };
  for (const n of GLOBALS) {
    const v = valueOf(globalThis, n);
    add(n, v);
    if (typeof v !== 'function') continue;
    const proto = (v as { prototype?: object }).prototype;
    add(`${n}.prototype`, proto);
    for (let c = getPrototypeOf(v); c && c !== Function.prototype; c = getPrototypeOf(c))
      if (typeof c === 'function') {
        add(`%${c.name}%`, c);
        add(`%${c.name}%.prototype`, (c as { prototype?: object }).prototype);
      }
    if (proto && typeof valueOf(proto, SymbolIterator) === 'function') {
      try {
        const inst = n === 'String' ? '' : new (v as unknown as new () => Iterable<unknown>)();
        let label = `%${n}IteratorPrototype%`;
        for (
          let p = getPrototypeOf(inst[SymbolIterator]());
          p && p !== Object.prototype;
          p = getPrototypeOf(p)
        ) {
          add(label, p);
          label = `${label}.[[Prototype]]`;
        }
      } catch {}
    }
  }
  return out;
})();
function intrinsics(): Restore[] {
  const out: Restore[] = [];
  for (const [label, o] of PATCHED)
    for (const k of ownKeys(o)) {
      // `constructor` kept: `await` reads it; `prepareStackTrace` is the loader's hook.
      if (k === 'constructor' || k === 'prepareStackTrace') continue;
      const r = patch(o, k, `${label}${typeof k === 'symbol' ? `[${k.description}]` : `.${k}`}`);
      if (r) out.push(r);
    }
  for (const n of GLOBALS) {
    const r = patchGlobal(n);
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
  try {
    try {
      value = body();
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
  return { how, value, marks: JSON.stringify(marks) };
}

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

// --- samples, by type ------------------------------------------------------------------------
const g = globalThis as unknown as Record<string, new (...a: unknown[]) => object>;
const TypedArray = getPrototypeOf(Uint8Array);
/** Every TypedArray kind of this realm, `DataView`, the buffers, `Blob`/`File`, the web streams. */
const KINDS = [
  ...ownKeys(globalThis).filter(
    (k): k is string =>
      typeof k === 'string' &&
      typeof valueOf(globalThis, k) === 'function' &&
      getPrototypeOf(valueOf(globalThis, k) as F) === TypedArray,
  ),
  'DataView',
  'ArrayBuffer',
  'SharedArrayBuffer',
  'Blob',
  'File',
  'ReadableStream',
  'WritableStream',
  'TransformStream',
].filter((k) => typeof valueOf(globalThis, k) === 'function');
const ARGS: Record<string, string> = {
  DataView: 'new ArrayBuffer(2)',
  Blob: "['x']",
  File: "['x'], 'f'",
  ReadableStream: '',
  WritableStream: '',
  TransformStream: '',
};
const argsOf = (k: string) => ARGS[k] ?? '2';
const make = (C: new (...a: unknown[]) => object, k: string): object =>
  k === 'DataView'
    ? new C(new ArrayBuffer(2))
    : k === 'Blob'
      ? new C(['x'])
      : k === 'File'
        ? new C(['x'], 'f')
        : ARGS[k] === ''
          ? new C()
          : new C(2);
const SAMPLES: readonly [string, () => unknown][] = [
  ...KINDS.flatMap((k): [string, () => unknown][] => {
    const C = g[k] as new (...a: unknown[]) => object;
    const other = runInNewContext(`typeof ${k}`) === 'function';
    return [
      [k, () => make(C, k)],
      [`${k} subclass`, () => make(class extends C {}, k)],
      ...(other
        ? [
            [`${k} of another realm`, () => runInNewContext(`new ${k}(${argsOf(k)})`)] as [
              string,
              () => unknown,
            ],
          ]
        : []),
      [`Object.create(${k}.prototype)`, () => Object.create(C.prototype)],
      [`a ${k} tag`, () => ({ [Symbol.toStringTag]: k })],
      [`Proxy of ${k}`, () => new Proxy(make(C, k), {})],
    ];
  }),
  ['Buffer', () => Buffer.alloc(1)],
  // ES2024 options (the lib this repo types against is older).
  ['resizable ArrayBuffer', () => Reflect.construct(ArrayBuffer, [1, { maxByteLength: 2 }])],
  [
    'growable SharedArrayBuffer',
    () => Reflect.construct(SharedArrayBuffer, [1, { maxByteLength: 2 }]),
  ],
  ['undefined', () => undefined],
  ['null', () => null],
  ['string', () => 'str'],
  ['number', () => 1],
  ['object', () => ({})],
  ['array', () => []],
  ['function', () => () => {}],
];
const cases = (...t: (() => unknown[])[]) => t;

// --- the table ---------------------------------------------------------------------------------
/** Every bound member and every `process` member. */
export const PROBES: Readonly<Record<string, Probe>> = {
  // rifty modules: the registry's module object (their behaviour is the differential's).
  'bind(async_hooks)': { rifty: true },
  'bind(buffer)': { rifty: true },
  'bind(events)': { rifty: true },
  'bind(fs)': { rifty: true },
  'bind(string_decoder)': { rifty: true },
  'bind(url)': { rifty: true },
  'bind(util)': { rifty: true },
  'bind(internal/abort_controller).AbortController': { host: 'AbortController' },
  'bind(internal/abort_controller).AbortSignal': { host: 'AbortSignal' },
  'bind(internal/blob).isBlob': { brand: true },
  'bind(internal/buffer).FastBuffer': {
    relation: ['buffer', 'Buffer', Symbol.species],
    input: () => new ArrayBuffer(4),
    scenario: (C, ab) => new (C as new (...a: unknown[]) => Uint8Array)(ab, 1, 2),
    view: (v, side, ab) => {
      const B = (side === 'rifty' ? loadBuiltin('buffer') : require('node:buffer')).Buffer;
      const b = v as Uint8Array;
      return `${b.length} ${b.byteOffset} ${getPrototypeOf(b) === B.prototype} shares=${b.buffer === ab}`;
    },
  },
  'bind(internal/encoding).TextEncoder': { host: 'TextEncoder' },
  'bind(internal/event_target).kResistStopPropagation': { symbol: true },
  // A host `EventTarget` ignores it (named gap, header): its identity is all a probe has.
  'bind(internal/event_target).kWeakHandler': { symbol: true },
  // No rifty FileHandle: nothing is an instance (named gap).
  'bind(internal/fs/promises).FileHandle': {
    gap: ['new', 'fs.promises.FileHandle'],
    input: () => SAMPLES.map(([, f]) => f()),
    scenario: (C, s) => {
      const list = s as unknown[];
      const r: boolean[] = [];
      for (let i = 0; i < list.length; i++) r[i] = list[i] instanceof (C as F);
      return r;
    },
  },
  'bind(internal/fs/promises).kRef': { symbol: true },
  'bind(internal/fs/promises).kUnref': { symbol: true },
  'bind(internal/process/task_queues).queueMicrotask': { host: 'queueMicrotask' },
  'bind(internal/process/warning).emitWarningSync': {
    gap: ['call', 'process.emitWarningSync'],
  },
  'bind(internal/util/debuglog).debuglog': { relation: ['util', 'debuglog'] },
  'bind(internal/util/inspect).inspect': {
    relation: ['util', 'inspect'],
    calls: cases(
      () => ['x'],
      () => [[1, { a: 2 }]],
      () => [new Map([[1, 2]])],
      () => [Symbol('s')],
    ),
  },
  'bind(internal/util/inspect).format': {
    relation: ['util', 'format'],
    calls: cases(() => ['%s %d %j', 'a', 2, { b: 1 }]),
  },
  'bind(internal/util/types).isAnyArrayBuffer': { brand: true },
  'bind(internal/util/types).isArrayBufferView': { primordial: 'ArrayBufferIsView' },
  'bind(internal/util/types).isUint8Array': { brand: true },
  'bind(internal/v8/startup_snapshot).namespace': {
    scenario: (ns) => (ns as { isBuildingSnapshot: F }).isBuildingSnapshot(),
  },
  'bind(internal/webstreams/queuingstrategies).ByteLengthQueuingStrategy': {
    host: 'ByteLengthQueuingStrategy',
  },
  'bind(internal/webstreams/queuingstrategies).CountQueuingStrategy': {
    host: 'CountQueuingStrategy',
  },
  'bind(internal/webstreams/readablestream).ReadableStream': { host: 'ReadableStream' },
  'bind(internal/webstreams/readablestream).isReadableStream': { brand: true },
  'bind(internal/webstreams/writablestream).WritableStream': { host: 'WritableStream' },
  'bind(internal/webstreams/writablestream).isWritableStream': { brand: true },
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
    calls: cases(
      () => [Promise.resolve()],
      () => [{ then() {} }],
      () => [{ [Symbol.toStringTag]: 'Promise' }],
    ),
  },
  'internalBinding(types).isNativeError': {
    relation: ['util/types', 'isNativeError'],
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
 * `Object.create(Error.prototype)` (`isNativeError`) passes. The core reads `isPromise` only in
 * `promisify`'s DEP0174 test and `isNativeError` nowhere (its selection of `internal/util`). Every
 * `process` call reads the active process through io's registry, whose `startsWith` is live
 * (header of bindings.ts; `p1`).
 */
const DECLARED = new Set([
  'internalBinding(types).isPromise call 2: rifty returned boolean true / Node returned boolean false',
  'internalBinding(types).isNativeError call 1: rifty returned boolean true / Node returned boolean false',
  'process.nextTick marks: rifty ["String.prototype.startsWith","process.nextTick"] / Node ["process.nextTick"]',
  'process.emitWarning marks: rifty ["String.prototype.startsWith","process.emitWarning"] / Node ["process.emitWarning"]',
]);

// --- the bindings under probe (one mutant applied, for mutate-bindings.mts) --------------------
interface Bindings {
  readonly primordials: Mod;
  readonly internalBinding: (id: string) => unknown;
  readonly bind: (id: string) => unknown;
  readonly process: Mod;
}
const entries = () => Object.entries(PROBES).map(([key, probe]) => ({ key, probe }));
const mode = process.argv[2];
if (mode === '--list') {
  const { mutantsOf } = await import('./mutate-bindings.mts');
  process.stdout.write(JSON.stringify(mutantsOf(entries())));
  process.exit(0);
}
let api: Bindings = real.coreBindings();
if (mode === '--mutant') {
  const { applyMutant } = await import('./mutate-bindings.mts');
  api = applyMutant(api, entries(), process.argv[3] ?? '', { loadBuiltin, readBuiltinUncached });
}

// --- probes ----------------------------------------------------------------------------------
const out: string[] = [];
const differ = (key: string, field: string, x: string, y: string) => {
  if (x !== y) out.push(`${key} ${field}: rifty ${x} / Node ${y}`);
};
// The core is created over the object Node's file built (its keys: the io test).
if (api.primordials !== P) out.push('primordials: not the object Node’s file built');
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
const hostBefore = new Map(GLOBALS.map((n) => [n, valueOf(globalThis, n)]));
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
      bound[i] = (t[0] === 'bind' ? api.bind(t[1]) : api.internalBinding(t[1])) as Mod;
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
    v = api.bind(id);
  } catch (e) {
    v = e;
  }
  ours.set(`bind(${id})`, v);
}
for (const k of Object.keys(api.process)) ours.set(`process.${k}`, api.process[k]);

const nodeValue = (key: string): unknown => {
  const [, kind, id, member] = parse(key);
  if (kind === 'bind') return require(id as string)[member as string];
  if (kind === 'internalBinding') return node.internalBinding(id as string)[member as string];
  return (process as unknown as Mod)[member as string];
};

// Coverage: each binding has a probe, each probe a binding.
for (const key of ours.keys()) if (!(key in PROBES)) out.push(`${key}: no probe`);
for (const key of Object.keys(PROBES)) if (!ours.has(key)) out.push(`${key}: probe of no binding`);

const tick = () => new Promise((r) => setImmediate(r));
/** Every sample through the predicate in one guest-patched run. */
async function brandOf(v: unknown) {
  const o: Record<string, string> = { shape: shape(v) };
  const w = await windowed(intrinsics, () => {
    const s = SAMPLES.map(([, f]) => f());
    return () => {
      const r: unknown[] = [];
      for (let i = 0; i < s.length; i++) {
        try {
          r[i] = (v as F)(s[i]);
        } catch (e) {
          r[i] = e;
        }
      }
      return r;
    };
  });
  const r = w.value as unknown[];
  SAMPLES.forEach(([label], i) => {
    o[`call ${label}`] = show(r?.[i]);
  });
  o.marks = w.marks;
  return o;
}
async function callsOf(v: unknown, ins: readonly (() => unknown[])[]) {
  const o: Record<string, string> = {};
  for (let i = 0; i < ins.length; i++) {
    let args: unknown[] = [];
    const w = await windowed(
      () => [],
      () => {
        args = (ins[i] as () => unknown[])();
        return () => ReflectApply(v as F, undefined, args);
      },
    );
    o[`call ${i}`] = `${w.how} ${show(w.value)}`;
  }
  return o;
}
/** One side's observation. */
async function observe(key: string, p: Probe, v: unknown, side: Side, all: Map<string, unknown>) {
  const o: Record<string, string> = {};
  if (p.host !== undefined)
    o.source = String(
      v === (side === 'rifty' ? hostBefore.get(p.host) : valueOf(globalThis, p.host)),
    );
  if (p.primordial !== undefined)
    o.source = String(v === (side === 'rifty' ? P : node.primordials)[p.primordial]);
  if (p.relation) {
    const before = publicsBefore.get(p.relation) as Record<Side, unknown>;
    o.relation = String(v === before[side]);
  }
  if (p.brand) Object.assign(o, await brandOf(v));
  if (p.calls) Object.assign(o, await callsOf(v, p.calls));
  if (p.scenario) {
    if (!p.relation && !p.gap) o.shape = shape(v);
    let input: unknown;
    const w = await windowed(intrinsics, () => {
      input = p.input?.();
      return () => p.scenario?.(v, input);
    });
    o.scenario = `${w.how} ${show(p.view && w.how === 'returned' ? p.view(w.value, side, input) : w.value)}`;
    o['scenario marks'] = w.marks;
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
/**
 * The core's `process.X(…)`: a guest replaced X on the process the program sees; the call reaches
 * it, with that process as receiver, before any promise job runs (a job counter ticks meanwhile).
 */
async function processCall(member: string, side: Side) {
  const log: unknown[] = [];
  const calledAs: string[] = [];
  let jobs = 0;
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
  const guest = (target: object) => () => {
    const d = getOwnPropertyDescriptor(target, member);
    const orig = (target as Mod)[member] as F;
    defineProperty(target, member, {
      configurable: true,
      value: function (this: unknown, ...a: unknown[]) {
        calledAs[calledAs.length] =
          `this=${this === target ? 'the process' : typeof this} after ${jobs} jobs`;
        mark(`process.${member}`);
        const was = armed;
        armed = false;
        try {
          return ReflectApply(orig, this, a);
        } finally {
          armed = was;
        }
      },
    });
    return [
      ...intrinsics(),
      () => (d === undefined ? deleteProperty(target, member) : defineProperty(target, member, d)),
    ];
  };
  const jobCounter = () => {
    const step = () => {
      if (++jobs < 8) ReflectApply(PromiseThen, PromiseResolve(), [step]);
    };
    ReflectApply(PromiseThen, PromiseResolve(), [step]);
  };
  let w: Awaited<ReturnType<typeof windowed>>;
  if (side === 'rifty') {
    const b = api.process;
    // A first call on this realm's process (a binding caching it keeps that one) …
    const loud = quiet(readBuiltinUncached('process'));
    ReflectApply(b[member] as F, b, member === 'nextTick' ? [() => {}] : args);
    loud();
    // … then the next run's process is the active one, its member replaced by the guest.
    const next = new NodeProcess();
    quiet(next);
    registerBuiltin('process', () => next);
    w = await windowed(guest(next), () => {
      jobCounter();
      return () => ReflectApply(b[member] as F, b, args);
    });
    await tick();
    rt.refreshRuntimeJsProcessBuiltin();
  } else {
    const loud = quiet(process);
    w = await windowed(guest(process), () => {
      jobCounter();
      return () => ReflectApply((process as unknown as Mod)[member] as F, process, args);
    });
    await tick();
    loud();
  }
  await tick();
  return {
    result: `${w.how} ${show(w.value)}`,
    marks: w.marks,
    'called as': calledAs.join('; '),
    callback: show(log),
  };
}
async function processRead(member: string, side: Side) {
  const sentinel = { guest: member };
  let r: unknown;
  if (side === 'rifty') {
    const b = api.process;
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
