/**
 * Binding mutation runner of Node's generated `events` (ADR-0580; review round 1 of PR #482, B1):
 * every binding in io's `events/bindings.ts` gets mutants: the `process` forwards
 * (`PROCESS_METHODS`) one list per member (live read, dropped receiver/arguments, a microtask of
 * delay, a swallowed throw, a target or member cached at first call, the cached registry entry,
 * a live `Reflect.apply`); a `registry` entry of `BINDING_TABLE` gets its kind's mutant (a copy of
 * the module), derived from the table; a `captured` or hand-written entry its own per-id list (a
 * brand by `instanceof`/a live global/never, …) — an entry with no list makes the runner throw
 * «no mutants for binding» (fail-closed). Each mutant set runs the kill rows below over rifty's real
 * modules (this realm's `process`, `util`, `async_hooks`, `buffer`); the real set's rows equal
 * `EXPECTED` (so the unmutated bindings are tested too), and the runner fails on a mutant whose
 * rows all equal the real set's.
 * `primordials` is Node's own object (identity held by io's `node-events-bindings.test.ts`), so it
 * has no mutants here; neither has a host-side realm's fallback (no process registered: io's test).
 */
import { loadBuiltin } from '@riftydev/io';
import { kIsNodeError } from '@riftydev/io/errors';
import { describe, expect, it } from 'vitest';
import {
  BINDING_TABLE,
  type Host,
  PROCESS_METHODS,
  activeProcess,
  createNodeEventsSet,
  hostSideUtil,
} from '../../io/src/events/bindings.ts';
import { ensureRuntimeJsBuiltinsRegistered } from '../src/builtins/index.ts';
import {
  readActiveNodeProcessBootstrap,
  setActiveNodeProcessBootstrap,
} from '../src/builtins/process-bootstrap-identity.ts';
import { NodeProcess } from '../src/builtins/process.ts';

type Fn = (...args: unknown[]) => unknown;
type Mod = Record<string, unknown>;
type Overrides = NonNullable<Parameters<typeof createNodeEventsSet>[0]>;
type Set = ReturnType<typeof createNodeEventsSet>;
interface Emitter {
  on(name: string, f: unknown): Emitter;
  emit(name: string, ...args: unknown[]): boolean;
  setMaxListeners(n: number): Emitter;
}
interface Events {
  new (opts?: object): Emitter;
  addAbortListener(signal: AbortSignal, f: () => void): object;
  setMaxListeners(n: number, ...targets: object[]): void;
  getMaxListeners(target: object): number;
  EventEmitterAsyncResource: new (opts: object) => { asyncResource: unknown };
}

ensureRuntimeJsBuiltinsRegistered();
const ReflectApply = Reflect.apply;
const { getOwnPropertyDescriptor: Gopd, getPrototypeOf: Gpo } = Object;
const Str = String;
const HasInstance = Function.prototype[Symbol.hasInstance];
const events = (set: Set) => set.load('events') as Events;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const message = (f: () => unknown): string => {
  try {
    f();
    return 'no throw';
  } catch (e) {
    return `throws ${(e as Error).message}`;
  }
};
/** A promise-job counter: its value when a callback runs dates it against the microtask queue. */
function ticker(): () => number {
  let t = 0;
  const step = (): void => {
    t++;
    if (t < 64) void Promise.resolve().then(step);
  };
  void Promise.resolve().then(step);
  return () => t;
}

/** Runs `body` with `p` the active process (a same-realm child), then restores the previous one. */
async function asActive<T>(p: object, body: () => Promise<T> | T): Promise<T> {
  const before = readActiveNodeProcessBootstrap()?.process ?? null;
  setActiveNodeProcessBootstrap(p);
  try {
    return await body();
  } finally {
    setActiveNodeProcessBootstrap(before);
  }
}

/** Kill rows: each an observable the bindings' contract fixes (ADR-0580 §Bindings). */
const ROWS: Readonly<Record<string, (set: Set) => Promise<string>>> = {
  async 'process.nextTick: per call, receiver, arguments, turn'(set) {
    const EE = events(set);
    const a = new NodeProcess();
    const b = new NodeProcess();
    const who = (self: unknown) => (self === a ? 'A' : self === b ? 'B' : String(self));
    const seen: string[] = [];
    let now = () => 0;
    const recorder = (label: string) =>
      function (this: unknown, ...args: unknown[]) {
        seen.push(`${label} this=${who(this)} args=${args.length} t=${now()}`);
      };
    const capture = async () => {
      const e = new EE({ captureRejections: true });
      e.on('error', (err: Error) => seen.push(`error ${err.message} t=${now()}`));
      e.on('x', async () => {
        throw new Error('r');
      });
      now = ticker();
      e.emit('x', 1);
      await settle();
    };
    await asActive(a, async () => {
      (a as unknown as Mod).nextTick = recorder('A');
      await capture();
      (a as unknown as Mod).nextTick = recorder('A replaced');
      await capture();
      // A thenable rejecting inside `then`: Node's `addCatch` turns a throw of the forward into `'error'`.
      // It throws only inside the call (a mutant calling later is recorded, not left uncaught).
      let armed = true;
      (a as unknown as Mod).nextTick = () => {
        if (armed) throw new Error('guest nextTick throws');
        seen.push('late nextTick');
      };
      const e = new EE({ captureRejections: true });
      e.on('error', (err: Error) => seen.push(`sync error ${err.message}`));
      e.on('x', () => ({ then: (_ok: unknown, no: (e: Error) => void) => no(new Error('t')) }));
      e.emit('x');
      armed = false;
      await settle();
    });
    await asActive(b, async () => {
      (b as unknown as Mod).nextTick = recorder('B');
      await capture();
    });
    return seen.join('; ');
  },

  async 'process.emitWarning: per call, receiver, arguments, its throw'(set) {
    const EE = events(set);
    const a = new NodeProcess();
    const b = new NodeProcess();
    const who = (self: unknown) => (self === a ? 'A' : self === b ? 'B' : String(self));
    const seen: string[] = [];
    const twice = () => {
      const e = new EE().setMaxListeners(1);
      e.on('x', () => {});
      e.on('x', () => {});
    };
    const recorder = (label: string) =>
      function (this: unknown, ...args: unknown[]) {
        seen.push(`${label} this=${who(this)} ${(args[0] as Error).name} args=${args.length}`);
      };
    await asActive(a, async () => {
      (a as unknown as Mod).emitWarning = recorder('A');
      twice();
      let armed = true;
      (a as unknown as Mod).emitWarning = () => {
        if (armed) throw new Error('guest emitWarning throws');
        seen.push('late emitWarning');
      };
      seen.push(message(twice));
      armed = false;
      await settle();
    });
    await asActive(b, () => {
      (b as unknown as Mod).emitWarning = recorder('B');
      twice();
    });
    return seen.join('; ');
  },

  async 'util: inspect captured at bind, not the public slot'(set) {
    const EE = events(set);
    const util = loadBuiltin('util') as Mod;
    const { inspect, format } = util;
    // `format` is bound for `internal/errors`' printf messages, none of which node:events throws.
    const row = () => message(() => new EE().emit('error', { a: 1 }));
    const real = row();
    util.inspect = () => 'GUEST inspect';
    util.format = () => 'GUEST format';
    try {
      return [real, row()].join('; ');
    } finally {
      util.inspect = inspect;
      util.format = format;
    }
  },

  async 'util: inspect(emitter, { depth: -1 }) by Node’s constructor-name rule'(set) {
    const EE = events(set);
    const process = new NodeProcess();
    const seen: string[] = [];
    (process as unknown as Mod).emitWarning = (w: Error) =>
      seen.push(/added to (.*?)\. Max/s.exec(w.message)?.[1] ?? w.message);
    const past = (
      label: string,
      e: Emitter,
      around: (add: () => void) => void = (add) => add(),
    ) => {
      e.setMaxListeners(1).on('x', () => {});
      const thrown = message(() => around(() => e.on('x', () => {})));
      if (thrown !== 'no throw') seen.push(thrown);
      seen.push(label);
    };
    const bare = (proto: object | null) => {
      const o = Object.create(proto);
      for (const k of ['on', 'emit', 'setMaxListeners', 'addListener'] as const)
        Object.defineProperty(o, k, { value: (EE.prototype as unknown as Mod)[k] });
      ReflectApply(EE as unknown as Fn, o, []);
      return o as Emitter;
    };
    const replaced = (obj: object, key: string, value: unknown) => (add: () => void) => {
      const saved = Object.getOwnPropertyDescriptor(obj, key) as PropertyDescriptor;
      Object.defineProperty(obj, key, { ...saved, value });
      try {
        add();
      } finally {
        Object.defineProperty(obj, key, saved);
      }
    };
    const boom = () => {
      throw new Error('replaced');
    };
    await asActive(process, () => {
      class Named extends EE {}
      past('named', new Named());
      past('anonymous', new (class extends EE {})());
      past('own constructor', Object.assign(new Named(), { constructor: function Custom() {} }));
      past(
        'own accessor',
        Object.defineProperty(new Named(), 'constructor', { get: () => EE }),
      );
      class Never extends EE {
        static override [Symbol.hasInstance](): boolean {
          return false;
        }
      }
      past('hasInstance false', new Never());
      past('null prototype', bare(null));
      past('complex prototype', bare(Object.create(null)));
      past('throwing trap', new Proxy(new Named(), { getPrototypeOf: boom }));
      let reads = 0;
      const ownKeys = (t: object) => {
        reads++;
        return Reflect.ownKeys(t);
      };
      past('no keys read', new Proxy(new Named(), { ownKeys }));
      seen.push(String(reads));
      past('getPrototypeOf', new (class extends EE {})(), replaced(Object, 'getPrototypeOf', boom));
      past(
        'getOwnPropertyDescriptor',
        new Named(),
        replaced(Object, 'getOwnPropertyDescriptor', boom),
      );
      past('String', new Named(), replaced(globalThis, 'String', boom));
      past('Reflect.get', new Named(), replaced(Reflect, 'get', boom));
    });
    return seen.join(' ');
  },

  async 'internal/event_target: the brand of the captured EventTarget'(set) {
    const EE = events(set);
    const et = new EventTarget();
    const g = globalThis as unknown as Mod;
    const Saved = g.EventTarget;
    const seen = [message(() => EE.setMaxListeners(3, et)), String(EE.getMaxListeners(et))];
    g.EventTarget = class EventTarget {};
    try {
      seen.push(message(() => EE.setMaxListeners(4, et)));
    } finally {
      g.EventTarget = Saved;
    }
    Object.defineProperty(EventTarget, Symbol.hasInstance, {
      value: () => false,
      configurable: true,
    });
    try {
      seen.push(message(() => EE.setMaxListeners(5, et)));
    } finally {
      delete (EventTarget as unknown as Mod)[Symbol.hasInstance as unknown as string];
    }
    seen.push(message(() => EE.setMaxListeners(6, { constructor: EventTarget })));
    return seen.join('; ');
  },

  async 'internal/process/task_queues: queueMicrotask captured, its turn'(set) {
    const EE = events(set);
    const now = ticker();
    let at = -1;
    EE.addAbortListener(AbortSignal.abort(), () => {
      at = now();
    });
    await settle();
    const g = globalThis as unknown as Mod;
    const saved = g.queueMicrotask as Fn;
    let guest = 0;
    g.queueMicrotask = (...args: unknown[]) => {
      guest++;
      return ReflectApply(saved, undefined, args);
    };
    try {
      EE.addAbortListener(AbortSignal.abort(), () => {});
    } finally {
      g.queueMicrotask = saved;
    }
    await settle();
    return `listener t=${at}; guest queueMicrotask calls ${guest}`;
  },

  async 'registry: async_hooks and buffer are the realm modules'(set) {
    const EE = events(set);
    const { AsyncResource } = loadBuiltin('async_hooks') as { AsyncResource: Fn };
    const r = new EE.EventEmitterAsyncResource({ name: 'r' });
    return [
      `async_hooks ${set.load('async_hooks') === loadBuiltin('async_hooks')}`,
      `buffer ${set.load('buffer') === loadBuiltin('buffer')}`,
      `asyncResource is rifty's AsyncResource ${r.asyncResource instanceof AsyncResource}`,
    ].join('; ');
  },

  async "rifty/io-errors: an ERR_* carries the realm's kIsNodeError (ADR-0581)"(set) {
    const EE = events(set);
    try {
      new EE().on('x', 1);
      return 'no throw';
    } catch (error) {
      return `realm kIsNodeError ${(error as Record<symbol, unknown>)[kIsNodeError] === true}`;
    }
  },

  async 'process: read per call, not the registry cache a guest require fills'(set) {
    const EE = events(set);
    const a = new NodeProcess();
    const b = new NodeProcess();
    const seen: string[] = [];
    const recorder = (label: string) =>
      function (this: unknown) {
        seen.push(`${label} this=${this === a ? 'A' : this === b ? 'B' : String(this)}`);
      };
    (a as unknown as Mod).emitWarning = recorder('A');
    (b as unknown as Mod).emitWarning = recorder('B');
    const twice = () => {
      const e = new EE().setMaxListeners(1);
      e.on('x', () => {});
      e.on('x', () => {});
    };
    await asActive(a, () => {
      loadBuiltin('process'); // a guest `require('process')` caches A in the registry
      twice();
    });
    await asActive(b, () => twice());
    return seen.join('; ');
  },

  async 'process: the forwards run with Reflect.apply (Function.prototype.call around the warning) replaced'(
    set,
  ) {
    const EE = events(set);
    const a = new NodeProcess();
    const seen: string[] = [];
    (a as unknown as Mod).emitWarning = function (this: unknown) {
      seen.push(`warning this=${this === a}`);
    };
    (a as unknown as Mod).nextTick = function (this: unknown) {
      seen.push(`nextTick this=${this === a}`);
    };
    const R = Reflect as unknown as Mod;
    const F = Function.prototype as unknown as Mod;
    const saved = { apply: R.apply, call: F.call };
    await asActive(a, async () => {
      const boom = () => {
        throw new Error('replaced');
      };
      // The emitters exist first: Node's constructor itself calls `init.call` live.
      const e = new EE().setMaxListeners(1);
      e.on('x', () => {});
      const c = new EE({ captureRejections: true });
      c.on('error', (err: Error) => seen.push(`error ${err.message}`));
      c.on('x', () => ({ then: (_ok: unknown, no: (e: Error) => void) => no(new Error('t')) }));
      // Both halves run with Reflect.apply replaced. Function.prototype.call only around the
      // warning: Node's own `addCatch` reads `then.call` live (node:events v24.16.0:367), and
      // Function.prototype.apply not at all: Node's `emit` reads `handler.apply` live.
      R.apply = boom;
      F.call = boom;
      try {
        e.on('x', () => {});
        F.call = saved.call;
        c.emit('x');
      } catch (error) {
        seen.push(`throws ${(error as Error).message}`);
      } finally {
        R.apply = saved.apply;
        F.call = saved.call;
      }
    });
    return seen.join('; ');
  },

  async 'internal/v8/startup_snapshot: a validator error writes Error.stackTraceLimit as Node'(
    set,
  ) {
    const EE = events(set);
    const saved = Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit') as PropertyDescriptor;
    const writes: unknown[] = [];
    let limit = 10;
    Object.defineProperty(Error, 'stackTraceLimit', {
      configurable: true,
      get: () => limit,
      set: (v) => {
        writes.push(v);
        limit = v;
      },
    });
    try {
      return `${message(() => new EE().on('x', 1))}; writes ${writes.join(',')}`;
    } finally {
      Object.defineProperty(Error, 'stackTraceLimit', saved);
    }
  },
};

/**
 * The real bindings' rows (rifty's observations; their Node-visible parts are Node's: parity
 * `events/process-util-replaced`, `inspect-intrinsics-replaced`, `poison-all`).
 */
const EXPECTED: Readonly<Record<string, string>> = {
  'internal/event_target: the brand of the captured EventTarget':
    'no throw; 3; no throw; no throw; throws The "eventTargets" argument must be an instance of EventEmitter or EventTarget. Received an instance of EventTarget',
  'internal/process/task_queues: queueMicrotask captured, its turn':
    'listener t=1; guest queueMicrotask calls 0',
  'internal/v8/startup_snapshot: a validator error writes Error.stackTraceLimit as Node':
    'throws The "listener" argument must be of type function. Received type number (1); writes 0,10',
  'process.emitWarning: per call, receiver, arguments, its throw':
    'A this=A MaxListenersExceededWarning args=1; throws guest emitWarning throws; B this=B MaxListenersExceededWarning args=1',
  'process.nextTick: per call, receiver, arguments, turn':
    'A this=A args=5 t=1; A replaced this=A args=5 t=1; sync error guest nextTick throws; B this=B args=5 t=1',
  'process: read per call, not the registry cache a guest require fills': 'A this=A; B this=B',
  'process: the forwards run with Reflect.apply (Function.prototype.call around the warning) replaced':
    'warning this=true; nextTick this=true',
  'registry: async_hooks and buffer are the realm modules':
    "async_hooks true; buffer true; asyncResource is rifty's AsyncResource true",
  "rifty/io-errors: an ERR_* carries the realm's kIsNodeError (ADR-0581)":
    'realm kIsNodeError true',
  'util: inspect captured at bind, not the public slot':
    'throws Unhandled error. ({ a: 1 }); throws Unhandled error. ({ a: 1 })',
  'util: inspect(emitter, { depth: -1 }) by Node’s constructor-name rule':
    '[Named] named [EventEmitter] anonymous [Named] own constructor [Named] own accessor [EventEmitter] hasInstance false [Object: null prototype] null prototype [Object <Complex prototype>] complex prototype [Object] throwing trap [Named] no keys read 0 [EventEmitter] getPrototypeOf [Named] getOwnPropertyDescriptor [Named] String [Named] Reflect.get',
};

/** The process forwards' mutants: each changes one thing the real forward does per call. */
function processMutants(): Record<string, Overrides> {
  const forward =
    (method: string, how: (p: Mod, args: unknown[], host: Host) => unknown) =>
    (host: Host): Fn =>
    (...args) => {
      const p = activeProcess() as Mod;
      return how(p, args, host);
    };
  const real = (method: string) => (p: Mod, args: unknown[]) =>
    ReflectApply(p[method] as Fn, p, args);
  const ops: Record<string, (method: string) => (host: Host) => Fn> = {
    'target cached at first call': (method) => () => {
      let cached: Mod | undefined;
      return (...args) => {
        cached ??= activeProcess() as Mod;
        return real(method)(cached, args);
      };
    },
    'target from the cached registry entry': (method) =>
      forward(method, (_p, args) => {
        const cached = loadBuiltin('process') as Mod;
        return ReflectApply(cached[method] as Fn, cached, args);
      }),
    'a live Reflect.apply':
      (method) =>
      () =>
      (...args) => {
        const p = activeProcess() as Mod;
        return Reflect.apply(p[method] as Fn, p, args);
      },
    'receiver dropped': (method) =>
      forward(method, (p, args) => ReflectApply(p[method] as Fn, undefined, args)),
    'member read once': (method) => () => {
      let fn: Fn | undefined;
      return (...args) => {
        const p = activeProcess() as Mod;
        fn ??= p[method] as Fn;
        return ReflectApply(fn, p, args);
      };
    },
    'one microtask later': (method) =>
      forward(method, (p, args, host) =>
        ReflectApply(host.queueMicrotask, undefined, [() => real(method)(p, args)]),
      ),
    'throw swallowed': (method) =>
      forward(method, (p, args) => {
        try {
          return real(method)(p, args);
        } catch {
          return undefined;
        }
      }),
    'arguments dropped': (method) => forward(method, (p) => real(method)(p, [])),
    'never forwarded (host fallback)': (method) =>
      forward(method, (_p, args, host) =>
        method === 'nextTick'
          ? ReflectApply(host.queueMicrotask, undefined, [
              () => ReflectApply(args[0] as Fn, undefined, args.slice(1)),
            ])
          : undefined,
      ),
  };
  const out: Record<string, Overrides> = {};
  for (const method of PROCESS_METHODS)
    for (const [op, make] of Object.entries(ops))
      out[`process.${method}: ${op}`] = {
        process: (host) => {
          const binding: Record<string, Fn> = {};
          for (const m of PROCESS_METHODS)
            binding[m] = m === method ? make(m)(host) : forward(m, real(m))(host);
          return binding;
        },
      };
  return out;
}

/** The table's mutants by kind (`captured`, `registry`, `rifty`). */
function tableMutants(): Record<string, Overrides> {
  const out: Record<string, Overrides> = {};
  const g = globalThis as unknown as Mod;
  for (const [id, entry] of Object.entries(BINDING_TABLE)) {
    const real = entry.make;
    const add = (op: string, make: (host: Host) => unknown) => {
      out[`${id}: ${op}`] = { modules: { [id]: make } };
    };
    if (entry.kind === 'registry') {
      add('a copy of the module', (host) => ({ ...(real(host) as Mod) }));
    } else if (id === 'internal/process/task_queues') {
      add('read live', () => ({
        queueMicrotask: (...args: unknown[]) =>
          ReflectApply(g.queueMicrotask as Fn, undefined, args),
      }));
      add('one microtask later', (host) => ({
        queueMicrotask: (cb: () => void) => host.queueMicrotask(() => host.queueMicrotask(cb)),
      }));
      add('dropped', () => ({ queueMicrotask: () => {} }));
    } else if (id === 'rifty/io-errors') {
      add('a module-local symbol', () => ({ kIsNodeError: Symbol('kIsNodeError') }));
    } else if (id === 'internal/v8/startup_snapshot') {
      add('building a snapshot', () => ({ namespace: { isBuildingSnapshot: () => 1 } }));
    } else if (id === 'util') {
      const util = () => loadBuiltin('util') as Record<string, Fn>;
      add('read live', () => ({
        inspect: (...args: unknown[]) => ReflectApply(util().inspect as Fn, undefined, args),
        format: (...args: unknown[]) => ReflectApply(util().format as Fn, undefined, args),
      }));
      add("a host-side realm's stand-in", () => hostSideUtil);
      // The namer's mutants: each changes one clause of Node's `getConstructorName` rule.
      const name = (change: {
        empty?: boolean;
        instance?: 'none' | 'ordinary';
        read?: (o: object) => unknown;
        up?: (o: object) => object | null;
        str?: (v: unknown) => string;
        nullName?: string;
        complex?: string;
        throws?: boolean;
        keys?: boolean;
      }): Fn => {
        const read = change.read ?? ((o: object) => Gopd(o, 'constructor')?.value as unknown);
        const rule = (value: object): string => {
          if (change.keys) Reflect.ownKeys(value);
          let first: object | null | undefined;
          try {
            for (let o: object | null = value; o !== null; ) {
              const c = read(o) as (Fn & { [Symbol.hasInstance](v: unknown): boolean }) | undefined;
              const is = (): boolean =>
                change.instance === 'none' ||
                (change.instance === 'ordinary'
                  ? HasInstance.call(c as Fn, value)
                  : value instanceof (c as Fn));
              if (typeof c === 'function' && (change.empty || c.name !== '') && is())
                return `[${(change.str ?? Str)(c.name)}]`;
              o = (change.up ?? Gpo)(o) as object | null;
              if (first === undefined) first = o;
            }
          } catch (error) {
            if (change.throws) throw error;
            return '[Object]';
          }
          return first === null
            ? (change.nullName ?? '[Object: null prototype]')
            : (change.complex ?? '[Object <Complex prototype>]');
        };
        return (v, o) =>
          (o as { depth?: unknown } | undefined)?.depth === -1
            ? rule(v as object)
            : ReflectApply((real({} as Host) as Record<string, Fn>).inspect as Fn, undefined, [
                v,
                o,
              ]);
      };
      const namer = (op: string, inspect: Fn) =>
        add(`namer ${op}`, (host) => ({ ...(real(host) as Mod), inspect }));
      namer('takes an empty name', name({ empty: true }));
      namer('checks no instance', name({ instance: 'none' }));
      namer('ignores Symbol.hasInstance', name({ instance: 'ordinary' }));
      namer('runs a constructor accessor', name({ read: (o) => (o as Mod).constructor }));
      namer('prints a null prototype as [Object]', name({ nullName: '[Object]' }));
      namer(
        'prints a complex prototype as a null one',
        name({ complex: '[Object: null prototype]' }),
      );
      namer('lets a trap throw', name({ throws: true }));
      namer('reads the keys', name({ keys: true }));
      namer('reads Object.getPrototypeOf live', name({ up: (o) => Object.getPrototypeOf(o) }));
      namer(
        'reads Object.getOwnPropertyDescriptor live',
        name({ read: (o) => Object.getOwnPropertyDescriptor(o, 'constructor')?.value }),
      );
      namer('reads String live', name({ str: (v) => String(v) }));
      namer('is rifty’s public inspect', (v, o) => (util().inspect as Fn)(v, o));
    } else if (id === 'internal/event_target') {
      const symbols = (host: Host) => {
        const r = real(host) as Mod;
        return { kEvents: r.kEvents, kResistStopPropagation: r.kResistStopPropagation };
      };
      add('brand read from the live global', (host) => ({
        ...symbols(host),
        isEventTarget: (v: unknown) =>
          Object.prototype.isPrototypeOf.call(
            (g.EventTarget as { prototype: object }).prototype,
            v as object,
          ),
      }));
      add('brand by instanceof', (host) => ({
        ...symbols(host),
        isEventTarget: (v: unknown) => v instanceof (host.EventTarget as unknown as Fn),
      }));
      add('brand never', (host) => ({ ...symbols(host), isEventTarget: () => false }));
    } else throw new Error(`mutation runner: no mutants for binding ${id} (${entry.kind})`);
  }
  return out;
}

describe('node:events bindings: every mutant changes a row the real bindings fix', () => {
  const mutants = { ...processMutants(), ...tableMutants() };

  it('the runner covers every binding of the table and every process member', () => {
    const covered = new Set(Object.keys(mutants).map((k) => k.slice(0, k.indexOf(':'))));
    expect([...covered].sort()).toEqual(
      [...Object.keys(BINDING_TABLE), ...PROCESS_METHODS.map((m) => `process.${m}`)].sort(),
    );
  });

  it('no mutant survives', async () => {
    const run = async (set: Set) => {
      const out: Record<string, string> = {};
      for (const [name, row] of Object.entries(ROWS))
        out[name] = await row(set).catch((e: Error) => `row throws ${e.message}`);
      return out;
    };
    const real = await run(createNodeEventsSet());
    expect(real).toEqual(EXPECTED);
    const killed: string[] = [];
    const survivors: string[] = [];
    for (const [name, overrides] of Object.entries(mutants)) {
      const got = await run(createNodeEventsSet(overrides));
      const by = Object.keys(ROWS).filter((r) => got[r] !== real[r]);
      (by.length > 0 ? killed : survivors).push(`${name} → ${by.join(' | ') || 'SURVIVES'}`);
    }
    console.log(
      `binding mutants: ${killed.length} killed, ${survivors.length} survive\n${[...killed, ...survivors].join('\n')}`,
    );
    expect(survivors).toEqual([]);
  });
});
