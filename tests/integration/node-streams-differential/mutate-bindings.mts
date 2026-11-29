// Mutation runner of the stream-core bindings (io streams/node/bindings.ts): every binding of
// bindings-vs-node.mts's table swapped, one at a time, for the wrong forms of its kind (live read,
// unsafe iterator, `instanceof` brand, no-op, wrong name/length, …), each run in a child of that
// probe; a mutant it prints `[]` for survives. On demand, not a CI lane. Writes bindings-mutants.txt.
// usage: node --import tsx mutate-bindings.mts   (exit 1 on a survivor or a stale declaration)
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Probe } from './bindings-vs-node.mts';

// Captured before the probe patches anything: a form's only live read is its defect.
const ReflectApply = Reflect.apply;
const ReflectConstruct = Reflect.construct;
const { defineProperty, getOwnPropertyDescriptor, getPrototypeOf, ownKeys } = Reflect;
const { create, freeze, getOwnPropertyDescriptors, setPrototypeOf } = Object;
const NativePromise = Promise;
const SymbolIterator: typeof Symbol.iterator = Symbol.iterator;
const ArrayIterator = Array.prototype[Symbol.iterator];
const ObjectToString = Object.prototype.toString;
const PromiseThen = Promise.prototype.then;
const PromiseResolve = Promise.resolve.bind(Promise);
const g = globalThis as unknown as Record<string, Record<PropertyKey, unknown>>;

type F = (...a: unknown[]) => unknown;
type Mod = Record<PropertyKey, unknown>;
interface Ctx {
  readonly loadBuiltin: (id: string) => Mod | null;
  readonly readBuiltinUncached: (id: string) => Mod | null;
}
interface Entry {
  readonly key: string;
  readonly probe: Probe;
}
interface Api {
  readonly primordials: Mod;
  readonly bindings: {
    readonly internalBinding: (id: string) => unknown;
    readonly bind: (id: string) => unknown;
    readonly process: Mod;
  };
}
/** A replacement: computed once (when the core first reads it), or a getter read each time. */
type Rep =
  | { readonly value: (orig: unknown, holder: Mod) => unknown }
  | { readonly get: () => unknown };
type Forms = Record<string, Rep>;

const lowerFirst = (s: string) => s[0]?.toLowerCase() + s.slice(1);
/** `f` with `like`'s name and length (or the given ones). */
function shaped<T extends object>(f: T, like: unknown, name?: string, length?: number): T {
  const l = like as { name?: string; length?: number } | undefined;
  defineProperty(f, 'name', { value: name ?? l?.name ?? '', configurable: true });
  defineProperty(f, 'length', { value: length ?? l?.length ?? 0, configurable: true });
  return f;
}
const val = (value: (orig: unknown, holder: Mod) => unknown): Rep => ({ value });
/** Forms every function binding has: its shape, a no-op, nothing. */
const common = (): Forms => ({
  name: val((o) => shaped(wrap(o as F), o, 'x')),
  length: val((o) => shaped(wrap(o as F), o, undefined, ((o as F).length ?? 0) + 1)),
  noop: val((o) => shaped(() => undefined, o)),
  undefined: val(() => undefined),
});
/** `o` behind a forwarding function (its own `prototype`: an instance is still `o`'s). */
function wrap(o: F): F {
  const w = function (this: unknown, ...a: unknown[]) {
    return new.target === undefined
      ? ReflectApply(o, this, a)
      : ReflectConstruct(o, a, new.target === w ? o : new.target);
  };
  if (typeof o.prototype === 'object') defineProperty(w, 'prototype', { value: o.prototype });
  return w;
}

const UNCURRIED =
  /^(Array|Function|Map|Object|Promise|RegExp|String|TypedArray)Prototype(Get)?(\w+)$/;
const proto = (ctor: string, live: boolean): Mod =>
  ctor === 'TypedArray'
    ? (getPrototypeOf(
        ((live ? g.Uint8Array : Uint8Array) as { prototype: object }).prototype,
      ) as Mod)
    : ((live ? g[ctor] : (globalThis as unknown as Record<string, Mod>)[ctor])?.prototype as Mod);
function primordialForms(name: string, p: Probe): Forms {
  if (p.same)
    return {
      'not-node-object': val((o) =>
        typeof o === 'function'
          ? shaped(wrap(o as F), o)
          : typeof o === 'symbol'
            ? Symbol(o.description)
            : typeof o === 'number'
              ? o + 1
              : {},
      ),
    };
  const u = UNCURRIED.exec(name);
  if (u) {
    const [, ctor, get, rest] = u as unknown as [string, string, string | undefined, string];
    const key: PropertyKey = rest.startsWith('Symbol')
      ? ((Symbol as unknown as Record<string, symbol>)[lowerFirst(rest.slice(6))] as symbol)
      : lowerFirst(rest);
    const pristine = proto(ctor, false);
    if (get) {
      const origGet = getOwnPropertyDescriptor(pristine, key)?.get as F;
      return {
        'live-proto': val((o) =>
          shaped(
            (self: unknown) =>
              ReflectApply(getOwnPropertyDescriptor(proto(ctor, true), key)?.get as F, self, []),
            o,
          ),
        ),
        'live-member': val((o) => shaped((self: unknown) => (self as Mod)[key], o)),
        'live-call': val((o) => shaped((self: unknown) => origGet.call(self), o)),
        ...common(),
      };
    }
    const origFn = pristine[key] as F;
    return {
      'live-proto': val((o) =>
        shaped(
          (self: unknown, ...a: unknown[]) => ReflectApply(proto(ctor, true)[key] as F, self, a),
          o,
        ),
      ),
      'live-member': val((o) =>
        shaped(
          (self: unknown, ...a: unknown[]) => ReflectApply((self as Mod)[key] as F, self, a),
          o,
        ),
      ),
      'live-apply': val((o) =>
        shaped((self: unknown, ...a: unknown[]) => origFn.apply(self, a), o),
      ),
      ...common(),
    };
  }
  const bound = /^Promise(Resolve|Reject|WithResolvers)$/.exec(name);
  if (bound) {
    const s = lowerFirst(bound[1] as string);
    return {
      'live-static': val((o) =>
        shaped((...a: unknown[]) => ReflectApply(g.Promise?.[s] as F, g.Promise, a), o),
      ),
      'static-read-live': val((o) =>
        shaped(
          (...a: unknown[]) =>
            ReflectApply((NativePromise as unknown as Mod)[s] as F, NativePromise, a),
          o,
        ),
      ),
      ...(name === 'PromiseResolve'
        ? { 'new-promise': val((o) => shaped((v: unknown) => new NativePromise((r) => r(v)), o)) }
        : {}),
      ...common(),
    };
  }
  const Base = ({ SafeMap: Map, SafeSet: Set } as Record<string, new () => object>)[name];
  if (Base) {
    const pristine = Base.prototype as Mod;
    return {
      'plain-subclass': val((o) => shaped(class extends Base {}, o)),
      // Node's makeSafe without its SafeIterator: the copied methods hand out native iterators.
      'unsafe-iterators': val((o) => {
        const C = class extends Base {};
        for (const k of ownKeys(pristine))
          if (!getOwnPropertyDescriptor(C.prototype, k))
            defineProperty(
              C.prototype,
              k,
              getOwnPropertyDescriptor(pristine, k) as PropertyDescriptor,
            );
        setPrototypeOf(C.prototype, null);
        freeze(C.prototype);
        return shaped(C, o);
      }),
      ...common(),
    };
  }
  const forms: Record<string, Forms> = {
    SafeArrayIterator: {
      'native-iterator': val((o) =>
        // biome-ignore lint/complexity/useArrowFunction: constructed with `new`.
        shaped(function (a: unknown[]) {
          return a[SymbolIterator]();
        }, o),
      ),
      'live-next': val((o) =>
        shaped(
          class {
            i: Iterator<unknown>;
            constructor(a: unknown[]) {
              this.i = ReflectApply(ArrayIterator, a, []) as Iterator<unknown>;
            }
            next() {
              return this.i.next();
            }
            [SymbolIterator]() {
              return this;
            }
          },
          o,
        ),
      ),
    },
    SafePromiseAllReturnVoid: {
      // Review round 2: `Promise.all(…).then`, read live.
      'live-all': val((o) =>
        shaped((promises: ArrayLike<unknown>, mapFn?: F) => {
          const list: unknown[] = [];
          for (let i = 0; i < promises.length; i++)
            list[i] = mapFn != null ? mapFn(promises[i], i) : promises[i];
          return ((g.Promise as unknown as PromiseConstructor).all(list) as Promise<unknown>).then(
            () => undefined,
          );
        }, o),
      ),
      'live-then': val((o) =>
        shaped(
          allReturnVoid((p, f, r) => PromiseResolve(p).then(f, r)),
          o,
        ),
      ),
      'live-resolve': val((o) =>
        shaped(
          allReturnVoid((p, f, r) =>
            ReflectApply(PromiseThen, (g.Promise as unknown as PromiseConstructor).resolve(p), [
              f,
              r,
            ]),
          ),
          o,
        ),
      ),
    },
    SafePromisePrototypeFinally: {
      'live-finally': val((o) => shaped((p: Promise<unknown>, f: () => void) => p.finally(f), o)),
      // Node's body with a native promise for SafePromise: its `finally` is the live one.
      'unsafe-promise': val((o) =>
        shaped(
          (p: Promise<unknown>, f: () => void) =>
            new NativePromise((a, b) =>
              new NativePromise((a2, b2) => ReflectApply(PromiseThen, p, [a2, b2]))
                .finally(f)
                .then(a, b),
            ),
          o,
        ),
      ),
    },
  };
  const own = forms[name];
  if (own === undefined) throw new Error(`no mutant forms for primordials.${name}`);
  return { ...own, ...common() };
}
/** Node's SafePromiseAllReturnVoid body, its per-promise subscription replaced. */
const allReturnVoid =
  (subscribe: (p: unknown, onFulfilled: () => void, reject: (e: unknown) => void) => unknown) =>
  (promises: ArrayLike<unknown>, mapFn?: F) =>
    new NativePromise<void>((resolve, reject) => {
      let pending = promises.length;
      if (pending === 0) resolve();
      const onFulfilled = () => {
        if (--pending === 0) resolve();
      };
      for (let i = 0; i < promises.length; i++)
        subscribe(mapFn != null ? mapFn(promises[i], i) : promises[i], onFulfilled, reject);
    });

/** Brand checks: the constructors an `instanceof` form tests, the tags, the live brand read. */
const TypedArray = getPrototypeOf(Uint8Array) as F;
const tagOf = (v: unknown) => ReflectApply(ObjectToString, v, []) as string;
const liveGet = (ctor: string, key: PropertyKey, v: unknown) => {
  try {
    (getOwnPropertyDescriptor((g[ctor] as Mod).prototype as object, key)?.get as F).call(v);
    return true;
  } catch {
    return false;
  }
};
const BRANDS: Record<string, { ctors: F[]; tags: string[]; live: (v: unknown) => boolean }> = {
  isBlob: {
    ctors: [Blob as unknown as F],
    tags: ['Blob'],
    live: (v) => liveGet('Blob', 'size', v),
  },
  isUint8Array: {
    ctors: [Uint8Array as unknown as F],
    tags: ['Uint8Array'],
    live: (v) =>
      ReflectApply(
        getOwnPropertyDescriptor(
          getPrototypeOf(g.Uint8Array?.prototype as object) as object,
          Symbol.toStringTag,
        )?.get as F,
        v,
        [],
      ) === 'Uint8Array',
  },
  isAnyArrayBuffer: {
    ctors: [ArrayBuffer as unknown as F, SharedArrayBuffer as unknown as F],
    tags: ['ArrayBuffer', 'SharedArrayBuffer'],
    live: (v) =>
      liveGet('ArrayBuffer', 'byteLength', v) || liveGet('SharedArrayBuffer', 'byteLength', v),
  },
  isArrayBufferView: {
    ctors: [TypedArray, DataView as unknown as F],
    tags: ['Uint8Array', 'DataView'],
    live: (v) => (g.ArrayBuffer?.isView as F)(v) as boolean,
  },
  isReadableStream: {
    ctors: [ReadableStream as unknown as F],
    tags: ['ReadableStream'],
    live: (v) => liveGet('ReadableStream', 'locked', v),
  },
  isWritableStream: {
    ctors: [WritableStream as unknown as F],
    tags: ['WritableStream'],
    live: (v) => liveGet('WritableStream', 'locked', v),
  },
};
function brandForms(member: string): Forms {
  const b = BRANDS[member];
  if (b === undefined) throw new Error(`no brand forms for ${member}`);
  return {
    instanceof: val((o) =>
      shaped((v: unknown) => {
        for (let i = 0; i < b.ctors.length; i++) if (v instanceof (b.ctors[i] as F)) return true;
        return false;
      }, o),
    ),
    tag: val((o) =>
      shaped((v: unknown) => {
        const t = tagOf(v);
        for (let i = 0; i < b.tags.length; i++) if (t === `[object ${b.tags[i]}]`) return true;
        return false;
      }, o),
    ),
    'live-brand': val((o) => shaped((v: unknown) => b.live(v), o)),
    'constant-false': val((o) => shaped(() => false, o)),
    'constant-true': val((o) => shaped(() => true, o)),
    ...common(),
  };
}
const readPath = (ctx: Ctx, path: readonly [string, ...PropertyKey[]]) => {
  let v: unknown = ctx.loadBuiltin(path[0]);
  for (let i = 1; i < path.length; i++) v = (v as Mod)[path[i] as PropertyKey];
  return v;
};
const gapForms = (kind: 'call' | 'new', feature: string): Forms => ({
  noop: val((o) => shaped(kind === 'new' ? class {} : () => undefined, o)),
  'plain-error': val((o) =>
    shaped(
      kind === 'new'
        ? class {
            constructor() {
              throw new Error(feature);
            }
          }
        : () => {
            throw new Error(feature);
          },
      o,
    ),
  ),
  undefined: val(() => undefined),
});
function memberForms(key: string, member: string, p: Probe, ctx: Ctx): Forms {
  if (p.same) {
    if (!(member in globalThis)) throw new Error(`${key}: no host global ${member}`);
    return {
      'live-global': { get: () => g[member] },
      'bind-time-global': val(() => g[member]),
      undefined: val(() => undefined),
    };
  }
  if (p.rifty)
    return {
      'other-module': val(() => ctx.loadBuiltin('path')),
      'fresh-copy': val((o) =>
        create(getPrototypeOf(o as object), getOwnPropertyDescriptors(o as object)),
      ),
      undefined: val(() => undefined),
    };
  const forms: Forms = {};
  if (p.relation) {
    const path = p.relation;
    Object.assign(forms, {
      'bind-time-read': val(() => readPath(ctx, path)),
      'live-read': { get: () => readPath(ctx, path) },
      ...common(),
    });
  }
  if (p.gap) Object.assign(forms, gapForms(p.gap[0], p.gap[1]));
  if (p.calls && !p.relation) Object.assign(forms, brandForms(member));
  if (p.symbol)
    Object.assign(forms, {
      registered: val((o) => Symbol.for((o as symbol).description ?? '')),
      renamed: val((o) => Symbol(`${(o as symbol).description}_`)),
      shared: val((o, holder) => {
        for (const k of ownKeys(holder))
          if (typeof holder[k] === 'symbol' && holder[k] !== o) return holder[k];
        throw new Error(`${key}: no other symbol`);
      }),
      undefined: val(() => undefined),
    });
  if (p.data === 'value') Object.assign(forms, { 'off-by-one': val((o) => (o as number) + 1) });
  if (p.data === 'table')
    Object.assign(forms, {
      'missing-key': val((o) => {
        const c = { ...(o as Mod) };
        delete c[Object.keys(c).at(-1) as string];
        return c;
      }),
      reordered: val((o) => Object.fromEntries(Object.entries(o as Mod).reverse())),
    });
  if (p.data === 'state')
    Object.assign(forms, {
      Uint32Array: val((o) => new Uint32Array((o as Int32Array).length)),
      longer: val((o) => new Int32Array((o as Int32Array).length + 1)),
    });
  if (member === 'FastBuffer') forms.Uint8Array = val(() => Uint8Array);
  if (member === 'FileHandle')
    forms['matches-all'] = val((o) =>
      shaped(
        class {
          static [Symbol.hasInstance]() {
            return true;
          }
          constructor() {
            new (o as new () => unknown)();
          }
        },
        o,
      ),
    );
  if (member === 'namespace')
    Object.assign(forms, {
      false: val(() => ({ isBuildingSnapshot: () => false })),
      undefined: val(() => undefined),
    });
  if (Object.keys(forms).length === 0) throw new Error(`no mutant forms for ${key}`);
  return forms;
}
function processForms(member: string, p: Probe, ctx: Ctx): Forms {
  const active = () => ctx.readBuiltinUncached('process') as Mod;
  if (p.process === 'call')
    return {
      'captured-member': val((o) => {
        let proc: Mod | undefined;
        let f: F | undefined;
        return shaped((...a: unknown[]) => {
          if (f === undefined) {
            proc = active();
            f = proc[member] as F;
          }
          return ReflectApply(f, proc, a);
        }, o);
      }),
      'cached-process': val((o) => {
        let proc: Mod | undefined;
        return shaped((...a: unknown[]) => {
          proc ??= active();
          return ReflectApply(proc[member] as F, proc, a);
        }, o);
      }),
      'live-apply': val((o) =>
        shaped((...a: unknown[]) => {
          const proc = active();
          return (proc[member] as F).apply(proc, a);
        }, o),
      ),
      // The bindings before N5: rest parameters, length 0.
      'length-0': val((o) =>
        shaped(
          (...a: unknown[]) => {
            const proc = active();
            return ReflectApply(proc[member] as F, proc, a);
          },
          o,
          undefined,
          0,
        ),
      ),
      noop: val((o) => shaped(() => undefined, o)),
      name: val((o) => shaped(wrap(o as F), o, 'x')),
    };
  if (p.process === 'read') {
    let done = false;
    let captured: unknown;
    let proc: Mod | undefined;
    return {
      undefined: { get: () => undefined },
      captured: {
        get: () => {
          if (!done) {
            captured = active()[member];
            done = true;
          }
          return captured;
        },
      },
      'cached-process': {
        get: () => {
          proc ??= active();
          return proc[member];
        },
      },
    };
  }
  throw new Error(`no mutant forms for process.${member}`);
}
const parse = (key: string) =>
  /^(\w+)(?:\(([^)]*)\))?\.?(.*)$/.exec(key) as unknown as [string, string, string, string];
function formsOf(e: Entry, ctx: Ctx): Forms {
  const [, kind, , member] = parse(e.key);
  if (kind === 'primordials') return primordialForms(member, e.probe);
  if (kind === 'process') return processForms(member, e.probe, ctx);
  return memberForms(e.key, member, e.probe, ctx);
}
const NO_CTX: Ctx = { loadBuiltin: () => null, readBuiltinUncached: () => null };

/** The mutants of the probe's table: `key~form`. */
export const mutantsOf = (entries: readonly Entry[]) =>
  entries.flatMap((e) =>
    Object.keys(formsOf(e, NO_CTX)).map((form) => ({ id: `${e.key}~${form}`, key: e.key, form })),
  );

/** The bindings with one binding replaced (a module-level substitution). */
export function applyMutant(api: Api, entries: readonly Entry[], id: string, ctx: Ctx): Api {
  const cut = id.lastIndexOf('~');
  const key = id.slice(0, cut);
  const entry = entries.find((e) => e.key === key);
  const rep = entry && formsOf(entry, ctx)[id.slice(cut + 1)];
  if (rep === undefined) throw new Error(`no mutant ${id}`);
  const [, kind, mod, member] = parse(key);
  const put = (target: object, holder: Mod, k: string) => {
    const d =
      'get' in rep
        ? { get: rep.get, enumerable: true, configurable: true }
        : {
            value: rep.value(holder[k], holder),
            enumerable: true,
            writable: true,
            configurable: true,
          };
    if (!defineProperty(target, k, d)) throw new Error(`${id}: ${k} not replaceable`);
  };
  const copy = (o: Mod) => create(getPrototypeOf(o), getOwnPropertyDescriptors(o)) as Mod;
  const b = api.bindings;
  if (kind === 'primordials') {
    const p = create(null) as Mod;
    for (const k of ownKeys(api.primordials)) p[k] = api.primordials[k];
    put(p, api.primordials, member);
    return { primordials: freeze(p), bindings: b };
  }
  if (kind === 'process') {
    const p = copy(b.process);
    put(p, b.process, member);
    return { primordials: api.primordials, bindings: { ...b, process: p } };
  }
  // A table entry: replaced when the core first reads that id.
  const orig = kind === 'bind' ? b.bind : b.internalBinding;
  let made: { v: unknown } | undefined;
  const read = (x: string): unknown => {
    if (x !== mod) return orig(x);
    if (made === undefined) {
      const o = orig(x) as Mod;
      if (member === '') made = { v: 'get' in rep ? rep.get() : rep.value(o, o) };
      else {
        const c = copy(o);
        put(c, o, member);
        made = { v: c };
      }
    }
    return made.v;
  };
  return {
    primordials: api.primordials,
    bindings: kind === 'bind' ? { ...b, bind: read } : { ...b, internalBinding: read },
  };
}

/**
 * Mutants no probe can tell from the binding, each with why. Only a form equal to the binding in
 * every observable way belongs here.
 */
const DECLARED: Record<string, string> = {
  'primordials.FunctionPrototypeSymbolHasInstance~live-proto':
    'Function.prototype[@@hasInstance] is non-writable, non-configurable: a live read is the original',
};

const here = dirname(fileURLToPath(import.meta.url));
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tsx = createRequire(import.meta.url).resolve('tsx');
  const probe = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ['--expose-internals', '--import', tsx, join(here, 'bindings-vs-node.mts'), ...args],
      { encoding: 'utf8', maxBuffer: 1 << 26 },
    );
  const base = probe();
  if (base.status !== 0 || base.stdout !== '[]')
    throw new Error(`the unmutated bindings differ: ${base.stdout}${base.stderr}`);
  const listed = probe('--list');
  if (listed.status !== 0) throw new Error(listed.stderr);
  const mutants = JSON.parse(listed.stdout) as { id: string; key: string; form: string }[];
  const rows: string[] = [];
  const bad: string[] = [];
  let killed = 0;
  let declared = 0;
  for (const m of mutants) {
    const r = probe('--mutant', m.id);
    let by: string | undefined;
    if (r.status !== 0)
      by = `exit ${r.status}: ${r.stderr.split('\n').find((l) => /Error/.test(l))}`;
    else if (r.stdout !== '[]') by = (JSON.parse(r.stdout) as string[])[0];
    const reason = DECLARED[m.id];
    if (by !== undefined && reason === undefined) {
      killed++;
      rows.push(`killed    ${m.id}  by  ${by.slice(0, 160)}`);
    } else if (by === undefined && reason !== undefined) {
      declared++;
      rows.push(`declared  ${m.id}  ${reason}`);
    } else {
      bad.push(m.id);
      rows.push(`${by === undefined ? 'SURVIVED' : 'STALE    '} ${m.id}${by ? `  by  ${by}` : ''}`);
    }
  }
  for (const id of Object.keys(DECLARED))
    if (!mutants.some((m) => m.id === id)) bad.push(`declared, not generated: ${id}`);
  const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  const dirty = execFileSync(
    'git',
    ['status', '--porcelain', '--', 'packages/io/src/streams/node', here],
    { encoding: 'utf8', cwd: join(here, '../../..') },
  ).trim();
  writeFileSync(
    join(here, 'bindings-mutants.txt'),
    [
      '# mutate-bindings.mts: each binding of bindings-vs-node.mts swapped for the wrong forms of its kind',
      `# node ${process.version}, ${new Date().toISOString().slice(0, 10)}, head ${head}${dirty ? ' + working tree' : ''}`,
      `# generated ${mutants.length}, killed ${killed}, declared ${declared}, survived or stale ${bad.length}`,
      ...rows,
      '',
    ].join('\n'),
  );
  process.stdout.write(
    `generated ${mutants.length}, killed ${killed}, declared ${declared}, bad ${bad.length}\n`,
  );
  if (bad.length > 0) {
    process.stdout.write(`${bad.join('\n')}\n`);
    process.exit(1);
  }
}
