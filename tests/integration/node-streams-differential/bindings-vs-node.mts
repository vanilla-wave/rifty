// Each stream-core binding rifty writes against Node's own (a Node child with --expose-internals),
// by the generated tables: every member of every `require` (`BINDINGS`) and `internalBinding`
// (`INTERNAL_BINDINGS`) id the bindings supply and every `process` member (the primordials are
// Node's own file: packages/io/tests/node-stream-bindings.test.ts). A binding without a probe, or a
// probe of no binding, is a difference. A captured host object, primordial or rifty module member
// is held to that source by identity; the rest is called on inputs derived from its type after a
// guest replaced every global Node's primordials and the bindings capture (each read through a
// getter that marks it, the value a delegating marker), its statics, prototype and iterator
// prototypes; the marks compare too. Brand inputs are each TypedArray kind, `DataView`, both buffers,
// `Blob`/`File` and the web streams, real, empty, subclassed, of another realm, `Object.create(prototype)`,
// a forged tag, behind a Proxy. The 14 globals a host installs are deleted before the bindings evaluate and
// restored before `coreBindings()`. Prints the differences as JSON (`DECLARED` excepted, ADR-0575 §2).
// usage: node --expose-internals --import tsx bindings-vs-node.mts [--list | --mutant ID | --collide]
//   (mutate-bindings.mts: --list prints the mutants this table yields, --mutant runs on one)
//   --collide: the bindings out of a bundle whose first module declares each of their top-level names,
//   so the bundler renames every one of them: a binding named by a declaration loses Node's name
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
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
const { loadBuiltin, readBuiltinUncached } = await load('packages/io/src/builtin-registry.ts');
const { NotImplementedError } = (await load('packages/io/src/errors.ts')) as {
  NotImplementedError: new (feature: string) => Error & { readonly feature: string };
};
// The host's web classes appear only after the bindings evaluate (the isolate guest installs them
// in `setUp()`); the bindings must take them when the core is created (S3, review round 4).
const HOST_INSTALLED = [
  'AbortController',
  'AbortSignal',
  'Blob',
  'File',
  'Event',
  'EventTarget',
  'ReadableStream',
  'WritableStream',
  'TransformStream',
  'ByteLengthQueuingStrategy',
  'CountQueuingStrategy',
  'TextEncoder',
  'TextDecoder',
  'queueMicrotask',
];
const installed = HOST_INSTALLED.map((n) => [n, getOwnPropertyDescriptor(globalThis, n)] as const);
for (const [n] of installed) deleteProperty(globalThis, n);
const bindingsAt = process.argv.indexOf('--bindings');
const collide = process.argv.includes('--collide');
/** See `--collide`; io's other modules stay outside the bundle, the realm's own. */
async function collidingBundle(): Promise<string> {
  const requireHere = createRequire(import.meta.url);
  const esbuild = requireHere('esbuild') as typeof import('esbuild');
  const acorn = createRequire(join(repo, 'packages/runtime-js/package.json'))('acorn') as {
    parse(text: string, o: object): { body: { type: string; [k: string]: unknown }[] };
  };
  const source = join(repo, 'packages/io/src/streams/node/bindings.ts');
  const { code } = await esbuild.transform(readFileSync(source, 'utf8'), { loader: 'ts' });
  const names: string[] = [];
  const declare = (p: { type: string; [k: string]: unknown }): void => {
    if (p.type === 'Identifier') names.push(p.name as string);
    if (p.type === 'ObjectPattern')
      for (const q of p.properties as { value: typeof p }[]) declare(q.value);
  };
  for (const st of acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'module' }).body) {
    const d = (st.declaration ?? st) as typeof st;
    if (d.type === 'FunctionDeclaration' || d.type === 'ClassDeclaration')
      declare(d.id as typeof st);
    if (d.type === 'VariableDeclaration')
      for (const v of d.declarations as { id: typeof st }[]) declare(v.id);
  }
  const dir = mkdtempSync(join(tmpdir(), 'node-streams-collide-'));
  const first = join(dir, 'first.mjs');
  writeFileSync(
    first,
    `${names.map((n) => `function ${n}() {}`).join('\n')}\nexport const kept = [${names.join()}];\n`,
  );
  const out = join(dir, 'bundle.mjs');
  const built = await esbuild.build({
    stdin: {
      contents: `export { kept } from ${JSON.stringify(first)};\nexport * from ${JSON.stringify(source)};`,
      resolveDir: dir,
    },
    bundle: true,
    format: 'esm',
    target: 'es2022',
    write: false,
    plugins: [
      {
        name: 'io-outside',
        setup: (b) =>
          b.onResolve({ filter: /^\.\.\/\.\.\// }, ({ path, resolveDir }) => ({
            path: pathToFileURL(join(resolveDir, path)).href,
            external: true,
          })),
      },
    ],
  });
  const text = (built.outputFiles[0] as { text: string }).text;
  const unrenamed = names.filter((n) => !new RegExp(`\\b${n}\\d+\\b`).test(text));
  if (names.length < 30 || unrenamed.length > 0)
    throw new Error(`--collide: ${names.length} names, not renamed: ${unrenamed.join()}`);
  writeFileSync(out, text);
  return out;
}
const real = await (collide
  ? import(pathToFileURL(await collidingBundle()).href)
  : bindingsAt < 0
    ? load('packages/io/src/streams/node/bindings.ts')
    : import(pathToFileURL(process.argv[bindingsAt + 1] as string).href));
for (const [n, d] of installed) if (d) defineProperty(globalThis, n, d);
/** The message `coreBindings()` throws while `name` is absent from the realm (N6, review round 5). */
const withoutGlobal = (name: string): string => {
  const d = getOwnPropertyDescriptor(globalThis, name) as PropertyDescriptor;
  deleteProperty(globalThis, name);
  try {
    real.coreBindings();
    return 'created';
  } catch (e) {
    return (e as Error).message;
  } finally {
    defineProperty(globalThis, name, d);
  }
};
/** As `withoutGlobal`, of a member of a rifty module the bindings re-bind. */
const withoutMember = (id: string, key: string): string => {
  const mod = loadBuiltin(id) as object;
  const d = getOwnPropertyDescriptor(mod, key) as PropertyDescriptor;
  deleteProperty(mod, key);
  try {
    real.coreBindings();
    return 'created';
  } catch (e) {
    return (e as Error).message;
  } finally {
    defineProperty(mod, key, d);
  }
};
const absentMembers = [
  'util.inspect',
  'util.format',
  'util.debuglog',
  'util/types.isPromise',
  'util/types.isNativeError',
  'buffer.Buffer',
].map((m) => [m, withoutMember(...(m.split('.') as [string, string]))] as const);
{
  // `Buffer[Symbol.species]` deleted is `%TypedArray%`'s: absent here is an own `undefined`.
  const B = (loadBuiltin('buffer') as Record<string, object>).Buffer as object;
  const d = getOwnPropertyDescriptor(B, Symbol.species);
  defineProperty(B, Symbol.species, { value: undefined, configurable: true });
  let message = 'created';
  try {
    real.coreBindings();
  } catch (e) {
    message = (e as Error).message;
  }
  if (d === undefined) deleteProperty(B, Symbol.species);
  else defineProperty(B, Symbol.species, d);
  absentMembers.push(['buffer.Buffer[Symbol.species]', message]);
}
const absences = (real.HOST_GLOBALS as readonly string[]).map(
  (n) => [n, withoutGlobal(n)] as const,
);
// This io copy's one primordials object: what the bindings hand the core.
const { primordials: GENERATED } = await load('packages/io/src/primordials/node-primordials.ts');
const {
  BINDINGS,
  INTERNAL_BINDINGS,
  PROCESS_MEMBERS,
  default: createNodeStreamCore,
} = (await load('packages/io/src/streams/node/generated/node-streams.js')) as Record<
  'BINDINGS' | 'INTERNAL_BINDINGS' | 'PROCESS_MEMBERS',
  readonly string[]
> & { default: (...a: unknown[]) => (id: string) => unknown };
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
  /** io's own value by identity (Node has no such binding): `@riftydev/io/errors`' `kIsNodeError`. */
  readonly own?: true;
  /** The rifty module itself (the registry's). */
  readonly rifty?: true;
  /** The registry module's member, read at each read (Node's core reads its module's). */
  readonly member?: true;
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

const P = GENERATED as Mod;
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
    ...(real.LOAD_GLOBALS as readonly string[]),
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
const SIZED = new Set(['DataView', 'ArrayBuffer', 'SharedArrayBuffer', 'Blob', 'File']);
const sized = (k: string) =>
  SIZED.has(k) || getPrototypeOf(valueOf(globalThis, k) as F) === TypedArray;
/** A `k` of `n` elements (bytes for buffers and views, one `'x'` for a blob). */
const make = (C: new (...a: unknown[]) => object, k: string, n = 1): object =>
  k === 'DataView'
    ? new C(new ArrayBuffer(n))
    : k === 'Blob'
      ? new C(n ? ['x'] : [])
      : k === 'File'
        ? new C(n ? ['x'] : [], 'f')
        : sized(k)
          ? new C(n)
          : new C();
const otherRealm = (k: string) =>
  k === 'DataView' ? 'new DataView(new ArrayBuffer(1))' : sized(k) ? `new ${k}(1)` : `new ${k}()`;
/** Each kind empty, with one element and subclassed (sized kinds), from another realm, behind a
 * Proxy, as `Object.create` of its prototype and as a forged tag; then the other values. */
const SAMPLES: readonly [string, () => unknown][] = [
  ...KINDS.flatMap((k): [string, () => unknown][] => {
    const C = g[k] as new (...a: unknown[]) => object;
    const Sub = class extends C {};
    const out: [string, () => unknown][] = sized(k)
      ? [
          [`${k} length 0`, () => make(C, k, 0)],
          [`${k} length 1`, () => make(C, k, 1)],
          [`${k} subclass length 0`, () => make(Sub, k, 0)],
          [`${k} subclass length 1`, () => make(Sub, k, 1)],
        ]
      : [
          [k, () => make(C, k)],
          [`${k} subclass`, () => make(Sub, k)],
        ];
    if (runInNewContext(`typeof ${k}`) === 'function')
      out.push([`${k} of another realm`, () => runInNewContext(otherRealm(k))]);
    out.push(
      [`Object.create(${k}.prototype)`, () => Object.create(C.prototype)],
      [`a ${k} tag`, () => ({ [Symbol.toStringTag]: k })],
      [`Proxy of ${k}`, () => new Proxy(make(C, k), {})],
    );
    return out;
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
/** Every bound member (`process` is no binding: each process has its own core, probed below). */
export const PROBES: Readonly<Record<string, Probe>> = {
  // rifty modules: the registry's module object (their behaviour is the differential's).
  'bind(rifty-io/errors).kIsNodeError': { own: true },
  'bind(async_hooks)': { rifty: true },
  'bind(events)': { rifty: true },
  'bind(fs)': { rifty: true },
  'bind(string_decoder)': { rifty: true },
  'bind(url)': { rifty: true },
  'bind(util)': { rifty: true },
  'bind(internal/abort_controller).AbortController': { host: 'AbortController' },
  'bind(internal/abort_controller).AbortSignal': { host: 'AbortSignal' },
  // zlib.js reads `symbols.owner_symbol` alone: a symbol, Node's description.
  'bind(internal/async_hooks).symbols': {
    scenario: (v) => {
      const sym = (v as { owner_symbol?: unknown }).owner_symbol;
      return typeof sym === 'symbol' ? `symbol ${sym.description}` : typeof sym;
    },
  },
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
  // zlib.js's `{ Buffer, kMaxLength }`: the live module's `Buffer`, Node's `kMaxLength` value.
  'bind(buffer).Buffer': { member: true },
  'bind(buffer).kMaxLength': { data: 'value' },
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
};
/**
 * Declared, each with why. Node's C++ `IsPromise`/`IsNativeError` read internal slots no JS check can; the binding
 * is rifty's `util/types` brand test, which a forged `Symbol.toStringTag` (`isPromise`) or an
 * `Object.create(Error.prototype)` (`isNativeError`) passes. The core reads `isPromise` only in
 * `promisify`'s DEP0174 test and `isNativeError` nowhere (its selection of `internal/util`).
 */
const DECLARED = new Set([
  'internalBinding(types).isPromise call 2: rifty returned boolean true / Node returned boolean false',
  'internalBinding(types).isNativeError call 1: rifty returned boolean true / Node returned boolean false',
  // TODO(backlog: runtime-js/stream-core-and-events-two-internal-errors)
  'internal/errors AbortError of events.once and of addAbortSignal: rifty two classes / Node one class',
]);

// --- the bindings under probe (one mutant applied, for mutate-bindings.mts) --------------------
interface Bindings {
  readonly internalBinding: (id: string) => unknown;
  readonly bind: (id: string) => unknown;
}
const entries = () => Object.entries(PROBES).map(([key, probe]) => ({ key, probe }));
const mode = process.argv[2];
if (mode === '--list') {
  const { mutantsOf } = await import('./mutate-bindings.mts');
  process.stdout.write(JSON.stringify(mutantsOf(entries())));
  process.exit(0);
}
/** The realm's bindings; no call after the second one below (it would hide what that one captured). */
const made: Bindings = real.coreBindings();
let api = made;
// Captured once (round 6, N2): a guest's later host globals and members reach no second call, and
// nothing bound after it (the `host` and `relation` probes below read what these hold now).
let secondCall = 'the same';
{
  const util = loadBuiltin('util') as object;
  const utilTypes = loadBuiltin('util/types') as object;
  const B = (loadBuiltin('buffer') as Record<string, object>).Buffer as object;
  const keys: (readonly [object, PropertyKey])[] = [
    ...(real.HOST_GLOBALS as readonly string[]).map((n) => [globalThis, n] as const),
    ...['inspect', 'format', 'debuglog'].map((n) => [util, n] as const),
    ...['isPromise', 'isNativeError'].map((n) => [utilTypes, n] as const),
    [B, Symbol.species],
  ];
  const held = keys.map(([o, n]) => [o, n, getOwnPropertyDescriptor(o, n)] as const);
  for (const [o, n] of held)
    defineProperty(o, n, { value: class Replaced {}, configurable: true, writable: true });
  if (real.coreBindings() !== made) secondCall = 'another object';
  for (const [o, n, d] of held)
    if (d === undefined) deleteProperty(o, n);
    else defineProperty(o, n, d);
}
if (mode === '--mutant') {
  const { applyMutant } = await import('./mutate-bindings.mts');
  api = applyMutant(api, entries(), process.argv[3] ?? '', { loadBuiltin });
}

// --- probes ----------------------------------------------------------------------------------
const out: string[] = [];
const differ = (key: string, field: string, x: string, y: string) => {
  if (x !== y) out.push(`${key} ${field}: rifty ${x} / Node ${y}`);
};
differ('coreBindings()', 'second call', secondCall, 'the same');
for (const [n, message] of [...absentMembers, ...absences])
  differ(
    `without ${n}`,
    'core bindings',
    message,
    `node-streams: this realm has no ${n} when the core is created`,
  );
/** A core as a host creates it (8c-i): over the realm's bindings (no mutant's) and its process. */
const coreOver = (proc: unknown) => createNodeStreamCore(made.internalBinding, made.bind, proc);
const riftyProcess = readBuiltinUncached('process') as Mod;
const core = coreOver(riftyProcess);
{
  // The core's modules hold io's one primordials object (no parameter carries another; its keys: the io
  // test): a Readable piped twice keeps its writers in a SafeSet of it.
  const { Readable, Writable } = core('stream') as Record<string, new (o: object) => Mod>;
  const r = new (Readable as new (o: object) => Mod & { pipe: F })({ read() {} });
  const sink = () =>
    new (Writable as new (o: object) => Mod)({ write: (_c: unknown, _e: unknown, cb: F) => cb() });
  r.pipe(sink());
  r.pipe(sink());
  const set = (r._readableState as Mod).awaitDrainWriters as object;
  if (getPrototypeOf(set) !== (GENERATED.SafeSet as { prototype: object }).prototype)
    out.push('primordials: the core’s modules hold another object (SafeSet)');
  if (createNodeStreamCore.length !== 3) out.push('primordials: the core takes another parameter');
}
{
  // The host's classes, installed after the bindings evaluated, reach the core (S3's repro).
  const run = async (stream: Mod) => {
    try {
      return show(
        await (
          ((stream.Readable as { from: F }).from([1]) as { map: F }).map((x: unknown) => x) as {
            toArray: F;
          }
        ).toArray(),
      );
    } catch (e) {
      return `threw ${show(e)}`;
    }
  };
  differ(
    'host installed after load',
    'Readable.from([1]).map(x => x).toArray()',
    await run(core('stream') as Mod),
    await run(require('node:stream')),
  );
}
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
  // `zlib`: the engine binding a host supplies (the isolate guest's, runtime-js `zlib-engine`, proven
  // against Node there); io's table names the gap, checked below.
  ...INTERNAL_BINDINGS.filter((id) => id !== 'zlib').map((id) => ['internalBinding', id] as const),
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
try {
  api.internalBinding('zlib');
  out.push('internalBinding(zlib): no gap');
} catch (e) {
  if ((e as Error).message !== 'Not implemented: zlib engine binding')
    out.push(`internalBinding(zlib): ${show(e)}`);
}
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

const nodeValue = (key: string): unknown => {
  const [, kind, id, member] = parse(key);
  if (kind === 'bind') return require(id as string)[member as string];
  return node.internalBinding(id as string)[member as string];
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
const nodeAll = new Map(
  [...ours.keys()].filter((k) => !PROBES[k]?.own).map((k) => [k, nodeValue(k)]),
);
for (const [key, v] of ours) {
  const p = PROBES[key];
  if (p === undefined) continue;
  try {
    if (p.own) {
      const { kIsNodeError } = await load('packages/io/src/errors.ts');
      if (v !== kIsNodeError) out.push(`${key}: not io/errors' kIsNodeError`);
      continue;
    }
    if (p.rifty) {
      if (v !== loadBuiltin(parse(key)[2])) out.push(`${key}: not the registry's module`);
      continue;
    }
    if (p.member) {
      // A guest's replacement of the module's member is what the next read sees.
      const [, , id, m] = parse(key) as unknown as [string, string, string, string];
      const mod = loadBuiltin(id) as Mod;
      const d = getOwnPropertyDescriptor(mod, m);
      const fresh = {};
      defineProperty(mod, m, { configurable: true, value: fresh });
      let seen: unknown;
      try {
        seen = (api.bind(id) as Mod)[m];
      } finally {
        if (d === undefined) deleteProperty(mod, m);
        else defineProperty(mod, m, d);
      }
      if (seen !== fresh) out.push(`${key}: not the registry module's member, read live`);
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
    a = await observe(key, p, v, 'rifty', ours);
    b = await observe(key, p, nodeValue(key), 'node', nodeAll);
    for (const f of new Set([...Object.keys(a), ...Object.keys(b)]))
      differ(key, f, a[f] ?? 'absent', b[f] ?? 'absent');
  } catch (e) {
    out.push(`${key}: probe threw ${show(e)}`);
  }
}
// `process` is no binding: a core is created over a process object (two real rifty processes in this
// realm, each its own core; Node's one process and its own stream core the oracle).
{
  const procs = [riftyProcess, new NodeProcess() as Mod];
  // A guest's recorder on `nextTick`; `destroy()` reaches it by the core's `process.nextTick(…)`.
  const receiverOf = (stream: Mod, proc: Mod) => {
    const seen: string[] = [];
    const d = getOwnPropertyDescriptor(proc, 'nextTick');
    const orig = proc.nextTick as F;
    defineProperty(proc, 'nextTick', {
      configurable: true,
      writable: true,
      value: function (this: unknown, ...a: unknown[]) {
        seen.push(this === proc ? 'the process' : typeof this);
        return ReflectApply(orig, this, a);
      },
    });
    try {
      new (stream.Readable as new (o: object) => { destroy: F })({ read() {} }).destroy();
    } finally {
      if (d === undefined) deleteProperty(proc, 'nextTick');
      else defineProperty(proc, 'nextTick', d);
    }
    return seen.join() || 'none';
  };
  const node1 = receiverOf(require('node:stream'), process as unknown as Mod);
  const cores = [core, coreOver(procs[1])];
  for (let i = 0; i < procs.length; i++)
    differ(
      `process #${i + 1}`,
      "core's nextTick receiver",
      receiverOf((cores[i] as typeof core)('stream') as Mod, procs[i] as Mod),
      node1,
    );
  // Over anything else creation throws by name (round 6, N1): no core is silent until its first call.
  const createdOver = (proc: unknown): string => {
    try {
      coreOver(proc);
      return 'created';
    } catch (e) {
      return `${(e as Error).name}: ${(e as Error).message}`;
    }
  };
  for (const [label, value] of [
    ['undefined', undefined],
    ['null', null],
    ['number', 1],
  ] as const)
    differ(
      `over ${label}`,
      'creation',
      createdOver(value),
      `TypeError: node-streams: the core is created over a process, not ${label}`,
    );
  for (const m of PROCESS_MEMBERS) {
    const partial = Object.fromEntries(PROCESS_MEMBERS.filter((x) => x !== m).map((x) => [x, 1]));
    differ(
      `over a process without ${m}`,
      'creation',
      createdOver(partial),
      m === 'noDeprecation' ? 'created' : `TypeError: node-streams: the process has no ${m}`,
    );
  }
  // The generated list of members the core reads: each is the real process's as it is Node's.
  for (const m of PROCESS_MEMBERS)
    differ(`process.${m}`, 'present', String(m in (procs[1] as Mod)), String(m in process));
}
// One `internal/errors` per process in Node; the core and io's generated `events` each select their own.
{
  const abortErrorOf = async (stream: Mod, events: Mod) => {
    const signal = () => AbortSignal.abort();
    const once = await (events.once as (...a: unknown[]) => Promise<unknown>)(
      new (events.EventEmitter as new () => object)(),
      'x',
      { signal: signal() },
    ).catch((e: unknown) => e);
    const r = new (stream.Readable as new (o: object) => { on: F })({ read() {} });
    const added = await new Promise((done) => {
      r.on('error', done);
      (stream.addAbortSignal as F)(signal(), r);
    });
    return `${(once as Error).constructor === (added as Error).constructor ? 'one class' : 'two classes'}`;
  };
  differ(
    'internal/errors',
    'AbortError of events.once and of addAbortSignal',
    await abortErrorOf(core('stream') as Mod, loadBuiltin('events') as Mod),
    await abortErrorOf(require('node:stream'), require('node:events')),
  );
}
for (const line of DECLARED) if (!out.includes(line)) out.push(`declared, not observed: ${line}`);
process.stdout.write(JSON.stringify(out.filter((line) => !DECLARED.has(line))));
