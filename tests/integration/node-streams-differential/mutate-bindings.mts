// Mutation runner of the stream-core bindings rifty writes (io streams/node/bindings.ts; the
// primordials are Node's own file): every binding of bindings-vs-node.mts's table swapped, one at a
// time, for the wrong forms of its kind (live read, `instanceof` brand, a sibling type accepted, the
// empty one rejected, independent copy, no-op, wrong name/length, …), plus source-level
// regressions of bindings.ts (`SOURCE`: primordials, capture moment, one core per process); each run in a child of
// that probe; a mutant it prints `[]` for survives. On demand, not a CI lane.
// usage: node --import tsx mutate-bindings.mts [--lock FILE] [--lock-wait S] [--part-minutes M]
//          [--unlocked-on-timeout]
//   runs the mutants in parts of at most M minutes (default 12), each a child under
//   `flock -w S FILE` (default 900 s) when --lock is given; a lock not taken in S seconds stops the
//   run (exit 2), or with --unlocked-on-timeout runs that part unlocked and records the load. Writes
//   bindings-mutants.txt; exit 1 on a survivor or a stale declaration.
//   (internal: --from K --until MS --out FILE runs mutants from K until MS and writes its rows)
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Probe } from './bindings-vs-node.mts';

// Captured before the probe patches anything: a form's only live read is its defect.
const ReflectApply = Reflect.apply;
const ReflectConstruct = Reflect.construct;
const { defineProperty, getOwnPropertyDescriptor, getPrototypeOf, ownKeys } = Reflect;
const { create, getOwnPropertyDescriptors } = Object;
const ObjectToString = Object.prototype.toString;
const ArrayBufferSlice = ArrayBuffer.prototype.slice;
const WeakMapCtor = WeakMap;
const queueMicrotaskCaptured = queueMicrotask;
// A form's value is made when the core first reads its id, under the probe's guest patch: only
// these, captured now, so the form's own construction reads nothing live.
const SymbolCtor = Symbol;
const SymbolFor = Symbol.for;
const SymbolHasInstance: typeof Symbol.hasInstance = Symbol.hasInstance;
const symbolDescription = getOwnPropertyDescriptor(Symbol.prototype, 'description')?.get as F;
const typedArrayLength = getOwnPropertyDescriptor(
  getPrototypeOf(Uint8Array.prototype) as object,
  'length',
)?.get as F;
const { keys: ObjectKeys } = Object;
const Uint8ArrayCtor = Uint8Array;
const Uint32ArrayCtor = Uint32Array;
const Int32ArrayCtor = Int32Array;
const descriptionOf = (o: unknown) => ReflectApply(symbolDescription, o, []) as string;
const lengthOf = (o: unknown) => ReflectApply(typedArrayLength, o, []) as number;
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
interface Bindings {
  readonly primordials: Mod;
  readonly internalBinding: (id: string) => unknown;
  readonly bind: (id: string) => unknown;
}
/** A replacement: computed once (when the core first reads it), or a getter read each time. */
type Rep =
  | { readonly value: (orig: unknown, holder: Mod) => unknown }
  | { readonly get: () => unknown };
type Forms = Record<string, Rep>;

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

/** Brand checks: the constructors an `instanceof` form tests, the tags, a sibling, the brand read. */
const tagOf = (v: unknown) => ReflectApply(ObjectToString, v, []) as string;
const SIZES = [
  getOwnPropertyDescriptor(getPrototypeOf(Uint8Array.prototype) as object, 'byteLength')?.get,
  getOwnPropertyDescriptor(DataView.prototype, 'byteLength')?.get,
  getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')?.get,
  getOwnPropertyDescriptor(SharedArrayBuffer.prototype, 'byteLength')?.get,
  getOwnPropertyDescriptor(Blob.prototype, 'size')?.get,
] as F[];
/** The byte length or size a captured getter reads; undefined for a value of none. */
const sizeOf = (v: unknown): unknown => {
  for (let i = 0; i < SIZES.length; i++) {
    try {
      return ReflectApply(SIZES[i] as F, v, []);
    } catch {}
  }
  return undefined;
};
const liveGet = (ctor: string, key: PropertyKey, v: unknown) => {
  try {
    (getOwnPropertyDescriptor((g[ctor] as Mod).prototype as object, key)?.get as F).call(v);
    return true;
  } catch {
    return false;
  }
};
interface Brand {
  readonly ctors: readonly string[];
  readonly tags: readonly string[];
  /** A neighbour type a wrong check also accepts (review round 3: `Uint8ClampedArray`). */
  readonly sibling: string;
  /** Its kinds have a size: a wrong check rejects the empty one (review round 4). */
  readonly sized: boolean;
  readonly live: (v: unknown) => boolean;
}
const BRANDS: Record<string, Brand> = {
  isBlob: {
    ctors: ['Blob'],
    tags: ['Blob'],
    sibling: 'ReadableStream',
    sized: true,
    live: (v) => liveGet('Blob', 'size', v),
  },
  isUint8Array: {
    ctors: ['Uint8Array'],
    tags: ['Uint8Array'],
    sibling: 'Uint8ClampedArray',
    sized: true,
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
    ctors: ['ArrayBuffer', 'SharedArrayBuffer'],
    tags: ['ArrayBuffer', 'SharedArrayBuffer'],
    sibling: 'DataView',
    sized: true,
    live: (v) =>
      liveGet('ArrayBuffer', 'byteLength', v) || liveGet('SharedArrayBuffer', 'byteLength', v),
  },
  isReadableStream: {
    ctors: ['ReadableStream'],
    tags: ['ReadableStream'],
    sibling: 'TransformStream',
    sized: false,
    live: (v) => liveGet('ReadableStream', 'locked', v),
  },
  isWritableStream: {
    ctors: ['WritableStream'],
    tags: ['WritableStream'],
    sibling: 'TransformStream',
    sized: false,
    live: (v) => liveGet('WritableStream', 'locked', v),
  },
};
function brandForms(member: string): Forms {
  const b = BRANDS[member];
  if (b === undefined) throw new Error(`no brand forms for ${member}`);
  const ctors = b.ctors.map((n) => g[n] as unknown as F);
  const tags = [...b.tags];
  const sibling = `[object ${b.sibling}]`;
  return {
    instanceof: val((o) =>
      shaped((v: unknown) => {
        for (let i = 0; i < ctors.length; i++) if (v instanceof (ctors[i] as F)) return true;
        return false;
      }, o),
    ),
    // Review round 3: `instanceof` on the live global.
    'live-instanceof': val((o) =>
      shaped((v: unknown) => {
        for (let i = 0; i < b.ctors.length; i++)
          if (v instanceof (g[b.ctors[i] as string] as unknown as F)) return true;
        return false;
      }, o),
    ),
    tag: val((o) =>
      shaped((v: unknown) => {
        const t = tagOf(v);
        for (let i = 0; i < tags.length; i++) if (t === `[object ${tags[i]}]`) return true;
        return false;
      }, o),
    ),
    'accepts-sibling': val((o) =>
      shaped((v: unknown) => (o as F)(v) === true || tagOf(v) === sibling, o),
    ),
    'live-brand': val((o) => shaped((v: unknown) => b.live(v), o)),
    ...(b.sized
      ? {
          'rejects-empty': val((o) =>
            shaped((v: unknown) => (o as F)(v) === true && sizeOf(v) !== 0, o),
          ),
        }
      : {}),
    // Review round 3: `branded()`'s catch path reads `WeakMap.prototype.get` live.
    'catch-reads-live': val((o) => {
      const seen = new WeakMapCtor<object, boolean>();
      return shaped((v: unknown) => {
        if ((o as F)(v) === true) return true;
        if (typeof v !== 'object' || v === null) return false;
        return ReflectApply((g.WeakMap?.prototype as { get: F }).get, seen, [v]) === true;
      }, o);
    }),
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
  if (p.host !== undefined) {
    const name = p.host;
    if (!(name in globalThis)) throw new Error(`${key}: no host global ${name}`);
    return {
      'live-global': { get: () => g[name] },
      'bind-time-global': val(() => g[name]),
      wrapped: val((o) => shaped(wrap(o as F), o)),
      undefined: val(() => undefined),
    };
  }
  if (p.primordial === 'ArrayBufferIsView')
    return {
      'live-static': val((o) => shaped((v: unknown) => (g.ArrayBuffer?.isView as F)(v), o)),
      wrapped: val((o) => shaped(wrap(o as F), o)),
      undefined: val(() => undefined),
    };
  if (p.own)
    return {
      'fresh-symbol': val((o) => SymbolCtor(descriptionOf(o))),
      registered: val((o) => SymbolFor(descriptionOf(o))),
      undefined: val(() => undefined),
    };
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
  if (p.brand) Object.assign(forms, brandForms(member));
  if (p.symbol)
    Object.assign(forms, {
      registered: val((o) => SymbolFor(descriptionOf(o))),
      renamed: val((o) => SymbolCtor(`${descriptionOf(o)}_`)),
      shared: val((o, holder) => {
        const ks = ownKeys(holder);
        for (let i = 0; i < ks.length; i++) {
          const v = holder[ks[i] as PropertyKey];
          if (typeof v === 'symbol' && v !== o) return v;
        }
        throw new Error(`${key}: no other symbol`);
      }),
      undefined: val(() => undefined),
    });
  if (p.data === 'value') Object.assign(forms, { 'off-by-one': val((o) => (o as number) + 1) });
  if (p.data === 'table')
    Object.assign(forms, {
      'missing-key': val((o) => {
        const ks = ObjectKeys(o as Mod);
        const c: Mod = {};
        for (let i = 0; i < ks.length - 1; i++) c[ks[i] as string] = (o as Mod)[ks[i] as string];
        return c;
      }),
      reordered: val((o) => {
        const ks = ObjectKeys(o as Mod);
        const c: Mod = {};
        for (let i = ks.length - 1; i >= 0; i--) c[ks[i] as string] = (o as Mod)[ks[i] as string];
        return c;
      }),
    });
  if (p.data === 'state')
    Object.assign(forms, {
      Uint32Array: val((o) => new Uint32ArrayCtor(lengthOf(o))),
      longer: val((o) => new Int32ArrayCtor(lengthOf(o) + 1)),
    });
  if (member === 'FastBuffer')
    Object.assign(forms, {
      Uint8Array: val(() => Uint8ArrayCtor),
      // Review round 3: an equal view on an independent copy of the buffer.
      'independent-copy': val((o) => {
        const B = o as new (...a: unknown[]) => Uint8Array;
        return shaped(
          class extends B {
            constructor(...a: unknown[]) {
              const ab = a[0];
              super(
                typeof ab === 'object' && ab !== null
                  ? ReflectApply(ArrayBufferSlice, ab, [0])
                  : ab,
                a[1],
                a[2],
              );
            }
          },
          o,
        );
      }),
    });
  if (member === 'FileHandle')
    forms['matches-all'] = val((o) =>
      shaped(
        class {
          static [SymbolHasInstance]() {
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
const parse = (key: string) =>
  /^(\w+)(?:\(([^)]*)\))?\.?(.*)$/.exec(key) as unknown as [string, string, string, string];
function formsOf(e: Entry, ctx: Ctx): Forms {
  const [, kind, , member] = parse(e.key);
  return memberForms(e.key, member, e.probe, ctx);
}
const NO_CTX: Ctx = { loadBuiltin: () => null, readBuiltinUncached: () => null };

/** The mutants of the probe's table: `key~form`. */
export const mutantsOf = (entries: readonly Entry[]) =>
  entries.flatMap((e) =>
    Object.keys(formsOf(e, NO_CTX)).map((form) => ({ id: `${e.key}~${form}`, key: e.key, form })),
  );

/** The bindings with one binding replaced (a module-level substitution). */
export function applyMutant(
  b: Bindings,
  entries: readonly Entry[],
  id: string,
  ctx: Ctx,
): Bindings {
  const cut = id.lastIndexOf('~');
  const key = id.slice(0, cut);
  const entry = entries.find((e) => e.key === key);
  const form = id.slice(cut + 1);
  // A control: the substitution path with the binding unchanged (it must survive).
  const unchanged: Rep = val((o) => o);
  const rep = entry && (form === 'control' ? unchanged : formsOf(entry, ctx)[form]);
  if (rep === undefined) throw new Error(`no mutant ${id}`);
  const [, kind, mod, member] = parse(key);
  const put = (target: object, holder: Mod, k: string) => {
    const d =
      'get' in rep
        ? { get: rep.get, enumerable: true, configurable: true }
        : {
            value: rep.value(holder[k], target as Mod),
            enumerable: true,
            writable: true,
            configurable: true,
          };
    if (!defineProperty(target, k, d)) throw new Error(`${id}: ${k} not replaceable`);
  };
  /** `o`'s own properties on a fresh, unfrozen object (one of them is then replaced). */
  const copy = (o: Mod) => {
    const c = create(getPrototypeOf(o)) as Mod;
    const ds = getOwnPropertyDescriptors(o);
    // An index loop: the core's first read runs under the guest patch (no array iterator here).
    const ks = ownKeys(ds);
    for (let i = 0; i < ks.length; i++) {
      const k = ks[i] as string;
      defineProperty(c, k, { ...ds[k], configurable: true });
    }
    return c;
  };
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
  return kind === 'bind' ? { ...b, bind: read } : { ...b, internalBinding: read };
}

/**
 * Mutants no probe can tell from the binding, each with why. Only a form equal to the binding in
 * every observable way belongs here.
 */
const DECLARED: Record<string, string> = {};

interface Row {
  readonly id: string;
  readonly by?: string;
}
const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');
const BINDINGS_TS = join(repo, 'packages/io/src/streams/node/bindings.ts');
/** A source-level change of bindings.ts: `[pattern, replacement]` pairs, each pattern present once. */
type Edit = readonly [string, string];
const REBUILT = `import type { SafeMapLike } from '../../primordials/node-primordials.ts';
import nodePrimordials from '../../primordials/generated/primordials.js';
const primordials: Readonly<Record<string, unknown>> = (() => {
  const p: Record<string, unknown> = {};
  nodePrimordials(undefined, p);
  return p;
})();`;
const PRIMORDIALS_IMPORT =
  "import { type SafeMapLike, primordials } from '../../primordials/node-primordials.ts';";
/**
 * Regressions no module-level substitution can express (review round 4): the core created over a
 * same-shaped rebuild of the primordials (S2), one whose `SafePromisePrototypeFinally` swallows a
 * callback's throw (S2), the host's classes captured at load (S3).
 */
const SOURCE: Record<string, readonly Edit[]> = {
  'source~primordials-rebuilt': [[PRIMORDIALS_IMPORT, REBUILT]],
  'source~primordials-rebuilt-finally-swallows': [
    [
      PRIMORDIALS_IMPORT,
      `import type { SafeMapLike } from '../../primordials/node-primordials.ts';
import nodePrimordials from '../../primordials/generated/primordials.js';
const primordials: Readonly<Record<string, unknown>> = (() => {
  const built: Record<string, unknown> = {};
  nodePrimordials(undefined, built);
  const p: Record<PropertyKey, unknown> = Object.create(null);
  for (const k of Reflect.ownKeys(built)) p[k] = built[k];
  const finallyOf = built.SafePromisePrototypeFinally as (a: unknown, f: () => void) => unknown;
  p.SafePromisePrototypeFinally = (a: unknown, f: () => void) =>
    finallyOf(a, () => {
      try {
        f();
      } catch {}
    });
  return Object.freeze(p) as Record<string, unknown>;
})();`,
    ],
  ],
  'source~host-at-load': [
    [
      'let hostAtCreation: ReturnType<typeof captureHost> | undefined;',
      'let hostAtCreation: ReturnType<typeof captureHost> | undefined = captureHost();',
    ],
    ['    hostAtCreation = captureHost();\n', ''],
  ],
  // Review round 4, the `process` decision: one core per realm, with the first process.
  'source~stale-process': [
    ['  let load = cores.get(p);', '  let load = cores.get(cores);'],
    ['    cores.set(p, load);', '    cores.set(cores, load);'],
  ],
  // A forwarding object as the core's `process` (round 4's getters, any Proxy).
  'source~forwarding-object': [
    [
      'createNodeStreamCore(b.primordials, b.internalBinding, b.bind, p)',
      'createNodeStreamCore(b.primordials, b.internalBinding, b.bind, new Proxy({}, { get: (_t, k) => active()[k as string] }))',
    ],
  ],
  // The cores keyed by the pid (every same-realm `NodeProcess` is pid 1), not the process.
  'source~cores-keyed-by-pid': [
    [
      'const cores = /* @__PURE__ */ new SafeWeakMap<object, (id: string) => unknown>();',
      'const cores = new Map<unknown, (id: string) => unknown>();',
    ],
    ['  let load = cores.get(p);', '  let load = cores.get(p.pid);'],
    ['    cores.set(p, load);', '    cores.set(p.pid, load);'],
  ],
};
/** bindings.ts with `edits`, its relative imports made absolute, in `dir`. */
function writeSource(id: string, dir: string): string {
  let text = readFileSync(BINDINGS_TS, 'utf8');
  for (const [from, to] of SOURCE[id] ?? []) {
    if (text.split(from).length !== 2) throw new Error(`${id}: pattern not found once: ${from}`);
    text = text.replace(from, to);
  }
  text = text.replace(
    /from '(\.\.?\/[^']+)'/g,
    (_, rel: string) => `from '${pathToFileURL(resolve(dirname(BINDINGS_TS), rel)).href}'`,
  );
  const file = join(dir, `${id.replace(/\W/g, '_')}.mts`);
  writeFileSync(file, text);
  return file;
}
const tsx = createRequire(import.meta.url).resolve('tsx');
const probe = (...args: string[]) =>
  spawnSync(
    process.execPath,
    ['--expose-internals', '--import', tsx, join(here, 'bindings-vs-node.mts'), ...args],
    { encoding: 'utf8', maxBuffer: 1 << 26 },
  );
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
/**
 * Controls: one per substitution path (a member of `bind`, of `internalBinding`, a whole rifty
 * module), the binding unchanged. One killed means the runner's own machinery
 * (not the form) is what a probe sees.
 */
const CONTROLS = [
  'bind(internal/blob).isBlob~control',
  'internalBinding(uv).UV_EOF~control',
  'bind(buffer)~control',
];
const listMutants = (): string[] => {
  const listed = probe('--list');
  if (listed.status !== 0) throw new Error(listed.stderr);
  return [
    ...(JSON.parse(listed.stdout) as { id: string }[]).map((m) => m.id),
    ...Object.keys(SOURCE),
    ...CONTROLS,
  ];
};
function runOne(id: string, dir: string): Row {
  const r = id in SOURCE ? probe('--bindings', writeSource(id, dir)) : probe('--mutant', id);
  if (r.status !== 0) {
    const line = r.stderr.split('\n').find((l) => /Error/.test(l));
    return { id, by: `exit ${r.status}: ${line}` };
  }
  if (r.stdout !== '[]') return { id, by: (JSON.parse(r.stdout) as string[])[0] };
  return { id };
}
const loadavg = () => {
  try {
    return readFileSync('/proc/loadavg', 'utf8').trim();
  } catch {
    return 'unknown';
  }
};
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const from = arg('--from');
  if (from !== undefined) {
    // A part: mutants from `from` until the deadline, at least one.
    const ids = listMutants();
    const until = Number(arg('--until'));
    const dir = mkdtempSync(join(tmpdir(), 'rifty-mutant-src-'));
    const rows: Row[] = [];
    let k = Number(from);
    do rows.push(runOne(ids[k++] as string, dir));
    while (k < ids.length && Date.now() < until);
    writeFileSync(arg('--out') as string, JSON.stringify({ rows, next: k }));
    process.exit(0);
  }
  const base = probe();
  if (base.status !== 0 || base.stdout !== '[]')
    throw new Error(`the unmutated bindings differ: ${base.stdout}${base.stderr}`);
  const lock = arg('--lock');
  const wait = Number(arg('--lock-wait') ?? '900');
  const minutes = Number(arg('--part-minutes') ?? '12');
  const unlockedOnTimeout = process.argv.includes('--unlocked-on-timeout');
  const ids = listMutants();
  const dir = mkdtempSync(join(tmpdir(), 'rifty-mutants-'));
  const self = [process.execPath, '--import', tsx, fileURLToPath(import.meta.url)];
  const results: Row[] = [];
  const unlocked: string[] = [];
  let parts = 0;
  for (let k = 0; k < ids.length; ) {
    const out = join(dir, `${++parts}.json`);
    // The deadline starts when the part holds the lock (`date` inside it).
    const part = [...self, '--from', String(k), '--out', out, '--until'];
    const budget = minutes * 60_000;
    const run = (locked: boolean) => {
      const cmd = locked
        ? [
            'flock',
            '-w',
            String(wait),
            '-E',
            '75',
            lock as string,
            'sh',
            '-c',
            `exec "$@" $(( $(date +%s%3N) + ${budget} ))`,
            'part',
            ...part,
          ]
        : ['sh', '-c', `exec "$@" $(( $(date +%s%3N) + ${budget} ))`, 'part', ...part];
      return spawnSync(cmd[0] as string, cmd.slice(1), { stdio: 'inherit' }).status;
    };
    let status = run(lock !== undefined);
    if (status === 75) {
      const msg = `part ${parts}: ${lock} not taken in ${wait} s (load ${loadavg()})`;
      if (!unlockedOnTimeout) {
        process.stderr.write(`${msg}; stopped (--unlocked-on-timeout runs it unlocked)\n`);
        process.exit(2);
      }
      process.stderr.write(`${msg}; running unlocked\n`);
      unlocked.push(`part ${parts} unlocked, load ${loadavg()}`);
      status = run(false);
    }
    if (status !== 0) throw new Error(`part ${parts} exited ${status}`);
    const { rows, next } = JSON.parse(readFileSync(out, 'utf8')) as { rows: Row[]; next: number };
    results.push(...rows);
    k = next;
    process.stdout.write(`part ${parts}: ${k}/${ids.length} mutants run\n`);
  }
  const byId = new Map(results.map((r) => [r.id, r]));
  const lines: string[] = [];
  const bad: string[] = [];
  let killed = 0;
  let declared = 0;
  let controls = 0;
  for (const id of ids) {
    const r = byId.get(id);
    const reason = DECLARED[id];
    if (CONTROLS.includes(id)) {
      if (r?.by === undefined && r !== undefined) controls++;
      else bad.push(id);
      lines.push(
        `${r?.by === undefined ? 'control  ' : 'CONTROL KILLED'} ${id}${r?.by ? `  by  ${r.by}` : ''}`,
      );
    } else if (r === undefined) {
      bad.push(id);
      lines.push(`NOT RUN   ${id}`);
    } else if (r.by !== undefined && reason === undefined) {
      killed++;
      lines.push(`killed    ${id}  by  ${r.by.slice(0, 160)}`);
    } else if (r.by === undefined && reason !== undefined) {
      declared++;
      lines.push(`declared  ${id}  ${reason}`);
    } else {
      bad.push(id);
      lines.push(
        `${r.by === undefined ? 'SURVIVED' : 'STALE    '} ${id}${r.by ? `  by  ${r.by}` : ''}`,
      );
    }
  }
  for (const id of Object.keys(DECLARED))
    if (!ids.includes(id)) bad.push(`declared, not generated: ${id}`);
  const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  const dirty = execFileSync(
    'git',
    ['status', '--porcelain', '--', 'packages/io/src/streams/node', here],
    { encoding: 'utf8', cwd: repo },
  ).trim();
  writeFileSync(
    join(here, 'bindings-mutants.txt'),
    [
      '# mutate-bindings.mts: each binding of bindings-vs-node.mts swapped for the wrong forms of its kind',
      `# node ${process.version}, ${new Date().toISOString().slice(0, 10)}, HEAD ${head}${dirty ? ' + working tree' : ''}, ${parts} part(s) of at most ${minutes} min${lock ? ` under ${lock}` : ''}`,
      ...unlocked.map((u) => `# ${u}`),
      `# generated ${ids.length - CONTROLS.length}, killed ${killed}, declared ${declared}, survived or stale ${bad.length}; controls ${controls}/${CONTROLS.length} unchanged`,
      ...lines,
      '',
    ].join('\n'),
  );
  process.stdout.write(
    `generated ${ids.length - CONTROLS.length}, killed ${killed}, declared ${declared}, controls ${controls}/${CONTROLS.length}, bad ${bad.length}\n`,
  );
  if (bad.length > 0) {
    process.stdout.write(`${bad.join('\n')}\n`);
    process.exit(1);
  }
}
