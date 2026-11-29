// Mutation runner of the stream-core bindings rifty writes (io streams/node/bindings.ts; the
// primordials are Node's own file): every binding of bindings-vs-node.mts's table swapped, one at a
// time, for the wrong forms of its kind (live read, `instanceof` brand, a sibling type accepted,
// wrong receiver, deferred call, independent copy, no-op, wrong name/length, …), each run in a child
// of that probe; a mutant it prints `[]` for survives. On demand, not a CI lane.
// usage: node --import tsx mutate-bindings.mts [--parts N] [--lock FILE]
//   runs the mutants in N parts, each a child (under `flock FILE` when given), and writes
//   bindings-mutants.txt; exit 1 on a survivor or a stale declaration.
//   (internal: --part I/N --out FILE runs part I and writes its rows as JSON)
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  readonly process: Mod;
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
  readonly live: (v: unknown) => boolean;
}
const BRANDS: Record<string, Brand> = {
  isBlob: {
    ctors: ['Blob'],
    tags: ['Blob'],
    sibling: 'ReadableStream',
    live: (v) => liveGet('Blob', 'size', v),
  },
  isUint8Array: {
    ctors: ['Uint8Array'],
    tags: ['Uint8Array'],
    sibling: 'Uint8ClampedArray',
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
    live: (v) =>
      liveGet('ArrayBuffer', 'byteLength', v) || liveGet('SharedArrayBuffer', 'byteLength', v),
  },
  isReadableStream: {
    ctors: ['ReadableStream'],
    tags: ['ReadableStream'],
    sibling: 'TransformStream',
    live: (v) => liveGet('ReadableStream', 'locked', v),
  },
  isWritableStream: {
    ctors: ['WritableStream'],
    tags: ['WritableStream'],
    sibling: 'TransformStream',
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
  if (member === 'FastBuffer')
    Object.assign(forms, {
      Uint8Array: val(() => Uint8Array),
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
      // Review round 3: the wrong receiver.
      'receiver-undefined': val((o) =>
        shaped((...a: unknown[]) => ReflectApply(active()[member] as F, undefined, a), o),
      ),
      'receiver-binding': val((o, holder) =>
        shaped((...a: unknown[]) => ReflectApply(active()[member] as F, holder, a), o),
      ),
      // A call one microtask later (captured `queueMicrotask`).
      deferred: val((o) =>
        shaped((...a: unknown[]) => {
          const proc = active();
          queueMicrotaskCaptured(() => ReflectApply(proc[member] as F, proc, a));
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
export function applyMutant(
  b: Bindings,
  entries: readonly Entry[],
  id: string,
  ctx: Ctx,
): Bindings {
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
            value: rep.value(holder[k], target as Mod),
            enumerable: true,
            writable: true,
            configurable: true,
          };
    if (!defineProperty(target, k, d)) throw new Error(`${id}: ${k} not replaceable`);
  };
  const copy = (o: Mod) => create(getPrototypeOf(o), getOwnPropertyDescriptors(o)) as Mod;
  if (kind === 'process') {
    const p = copy(b.process);
    put(p, b.process, member);
    return { ...b, process: p };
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
const listMutants = () => {
  const listed = probe('--list');
  if (listed.status !== 0) throw new Error(listed.stderr);
  return JSON.parse(listed.stdout) as { id: string; key: string; form: string }[];
};
/** Part `i` of `n`: every n-th mutant from the i-th, each in its own probe child. */
const runPart = (i: number, n: number): Row[] =>
  listMutants()
    .filter((_, k) => k % n === i - 1)
    .map((m) => {
      const r = probe('--mutant', m.id);
      if (r.status !== 0) {
        const line = r.stderr.split('\n').find((l) => /Error/.test(l));
        return { id: m.id, by: `exit ${r.status}: ${line}` };
      }
      if (r.stdout !== '[]') return { id: m.id, by: (JSON.parse(r.stdout) as string[])[0] };
      return { id: m.id };
    });
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const part = arg('--part');
  if (part !== undefined) {
    const [i, n] = part.split('/').map(Number) as [number, number];
    writeFileSync(arg('--out') as string, JSON.stringify(runPart(i, n)));
    process.exit(0);
  }
  const base = probe();
  if (base.status !== 0 || base.stdout !== '[]')
    throw new Error(`the unmutated bindings differ: ${base.stdout}${base.stderr}`);
  const parts = Number(arg('--parts') ?? '1');
  const lock = arg('--lock');
  const dir = mkdtempSync(join(tmpdir(), 'rifty-mutants-'));
  const results: Row[] = [];
  for (let i = 1; i <= parts; i++) {
    const out = join(dir, `${i}.json`);
    const self = [process.execPath, '--import', tsx, fileURLToPath(import.meta.url)];
    const cmd = [
      ...(lock ? ['flock', lock] : []),
      ...self,
      '--part',
      `${i}/${parts}`,
      '--out',
      out,
    ];
    const r = spawnSync(cmd[0] as string, cmd.slice(1), { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`part ${i}/${parts} exited ${r.status}`);
    results.push(...(JSON.parse(readFileSync(out, 'utf8')) as Row[]));
    process.stdout.write(`part ${i}/${parts}: ${results.length} mutants run\n`);
  }
  const mutants = listMutants();
  const byId = new Map(results.map((r) => [r.id, r]));
  const rows: string[] = [];
  const bad: string[] = [];
  let killed = 0;
  let declared = 0;
  for (const m of mutants) {
    const r = byId.get(m.id);
    const reason = DECLARED[m.id];
    if (r === undefined) {
      bad.push(m.id);
      rows.push(`NOT RUN   ${m.id}`);
    } else if (r.by !== undefined && reason === undefined) {
      killed++;
      rows.push(`killed    ${m.id}  by  ${r.by.slice(0, 160)}`);
    } else if (r.by === undefined && reason !== undefined) {
      declared++;
      rows.push(`declared  ${m.id}  ${reason}`);
    } else {
      bad.push(m.id);
      rows.push(
        `${r.by === undefined ? 'SURVIVED' : 'STALE    '} ${m.id}${r.by ? `  by  ${r.by}` : ''}`,
      );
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
      `# node ${process.version}, ${new Date().toISOString().slice(0, 10)}, HEAD ${head}${dirty ? ' + working tree' : ''}, ${parts} part(s)`,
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
