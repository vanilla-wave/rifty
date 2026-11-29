/**
 * The bindings of Node's generated `events` (`src/events/bindings.ts`, ADR-0580), what io alone can
 * hold: the table binds exactly the generator's ids; `primordials` is the realm's one object, built
 * by Node's own `per_context/primordials.js` and equal to Node's; `captured` entries are the host
 * values themselves; Node's builtin loader re-evaluates a module whose evaluation threw. The
 * `process`/`util`/registry bindings and their mutants run over rifty's real modules:
 * `packages/runtime-js/tests/node-events-binding-mutants.test.ts`.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  BINDING_TABLE,
  boundIds,
  createNodeEventsSet,
  nodeEventsSet,
} from '../src/events/bindings.ts';
import createNodeEvents, { BINDINGS, PRIMORDIALS } from '../src/events/generated/node-events.js';
import { primordials } from '../src/primordials/node-primordials.ts';

type Fn = (...args: unknown[]) => unknown;
type Bag = Record<PropertyKey, unknown>;

/** Each key with its value's `typeof`, and `name`/`length` of a function (`String` of a symbol). */
const shape = (p: Bag): string[] =>
  Reflect.ownKeys(p)
    .map((k) => {
      const v = p[k];
      const detail =
        typeof v === 'function'
          ? `${(v as Fn).name}/${(v as Fn).length}`
          : typeof v === 'symbol'
            ? String(v)
            : '';
      return `${String(k)} ${typeof v} ${detail}`;
    })
    .sort();

describe('node:events bindings', () => {
  it("bind exactly the generator's ids", () => {
    expect(boundIds()).toEqual([...BINDINGS].sort());
  });

  it("the realm's set reads the realm's one primordials object", () => {
    expect(nodeEventsSet().inputs.primordials).toBe(primordials);
    expect(createNodeEventsSet().inputs.primordials).toBe(primordials);
    expect(Object.isFrozen(primordials)).toBe(true);
    expect(Object.getPrototypeOf(primordials)).toBeNull();
    for (const name of PRIMORDIALS) expect(primordials[name], name).not.toBeUndefined();
  });

  it("primordials equal Node's own (built without the snapshot), key for key", () => {
    if (process.version !== 'v24.16.0') return;
    const node = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--no-node-snapshot',
          '--expose-internals',
          '--no-warnings',
          '-e',
          `const { primordials } = require('internal/test/binding');
           const shape = ${shape.toString()};
           console.log(JSON.stringify(shape(primordials)));`,
        ],
        { encoding: 'utf8' },
      ),
    ) as string[];
    // Node's file run again on a fresh object also copies `Error.prepareStackTrace`, which Node's
    // bootstrap installs after its own build (measured: 813 keys vs 814, PR #471 round 3).
    expect(shape(primordials as Bag)).toEqual(
      [...node, 'ErrorPrepareStackTrace function prepareStackTrace/2'].sort(),
    );
  });

  it('captured entries are the host values themselves', () => {
    const set = createNodeEventsSet();
    expect(BINDING_TABLE['internal/process/task_queues']?.kind).toBe('captured');
    const tq = set.load('internal/process/task_queues') as { queueMicrotask: unknown };
    expect(tq.queueMicrotask).toBe(globalThis.queueMicrotask);
    expect(set.inputs.host.queueMicrotask).toBe(globalThis.queueMicrotask);
    expect(set.inputs.host.console).toBe(globalThis.console);
    expect(set.inputs.host.warn).toBe(globalThis.console.warn);
    expect(set.inputs.host.EventTarget).toBe(globalThis.EventTarget);
    expect(BINDING_TABLE['internal/v8/startup_snapshot']?.kind).toBe('captured');
    // rifty builds no startup snapshot; Node's reads its flag buffer (`0`).
    const snap = set.load('internal/v8/startup_snapshot') as {
      namespace: { isBuildingSnapshot(): unknown };
    };
    expect(snap.namespace.isBuildingSnapshot()).toBe(0);
  });

  it("Node's loader: a module whose evaluation threw is evaluated again on the next require", () => {
    let fail = true;
    const set = createNodeEventsSet();
    const bind = (id: string): unknown => {
      if (id === 'util' && fail) {
        fail = false;
        throw new Error('first util read fails');
      }
      return (BINDING_TABLE[id] as { make: (h: unknown) => unknown }).make(set.inputs.host);
    };
    const load = createNodeEvents(
      primordials,
      (id) => {
        throw new Error(id);
      },
      bind,
      set.inputs.process,
    );
    expect(() => load('events')).toThrow('first util read fails');
    const EE = load('events') as Fn & { prototype: { on: Fn } };
    expect(typeof EE).toBe('function');
    expect(typeof (load('internal/util/inspect') as { inspect?: unknown }).inspect).toBe(
      'function',
    );
  });

  describe('a host-side realm (no process registered, no guest): the fallback', () => {
    it("a MaxListeners warning goes to the host console in Node's text; it neither throws nor is lost", () => {
      const lines: unknown[][] = [];
      const warn = console.warn;
      console.warn = (...args: unknown[]) => {
        lines.push(args);
      };
      try {
        const EE = createNodeEventsSet().load('events') as new () => {
          setMaxListeners(n: number): { on(n: string, f: Fn): unknown };
        };
        const e = new EE().setMaxListeners(1);
        e.on('x', () => {});
        expect(() => e.on('x', () => {})).not.toThrow();
      } finally {
        console.warn = warn;
      }
      expect(lines).toEqual([
        [
          'MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 2 x listeners added to [EventEmitter]. MaxListeners is 1. Use emitter.setMaxListeners() to increase limit',
        ],
      ]);
    });

    it("process.nextTick runs the callback in a host microtask (a captured rejection's 'error')", async () => {
      const EE = createNodeEventsSet().load('events') as new (
        o: object,
      ) => {
        on(n: string, f: Fn): unknown;
        emit(n: string): unknown;
      };
      const seen: string[] = [];
      const e = new EE({ captureRejections: true });
      e.on('error', (err) => seen.push((err as Error).message));
      e.on('x', async () => {
        throw new Error('r');
      });
      e.emit('x');
      expect(seen).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(seen).toEqual(['r']);
    });
  });

  describe('host-side fallback: pinned rows and the mutants they kill', () => {
    type Ctor = new (
      o?: object,
    ) => {
      setMaxListeners(n: number): { on(n: string, f: Fn): unknown };
      on(n: string, f: Fn): unknown;
      emit(n: string): unknown;
    };
    const g = globalThis as unknown as Record<string, unknown>;
    /** The rows, each over a set made by `make` (created inside the row, after its host stand-ins). */
    const rows = async (make: () => ReturnType<typeof createNodeEventsSet>): Promise<string[]> => {
      const out: string[] = [];
      const warn = console.warn;
      // The console captured at set creation, not the one a later caller installs.
      console.warn = (...a: unknown[]) => out.push(`captured warn ${String(a[0]).slice(0, 27)}`);
      let EE = make().load('events') as Ctor;
      console.warn = () => out.push('live warn');
      const twice = () => {
        const e = new EE().setMaxListeners(1);
        e.on('x', () => {});
        e.on('x', () => {});
      };
      twice();
      // A throwing host console: no guest realm, so it propagates from addListener (Node defers its
      // own output to a tick: a guest realm's process does).
      console.warn = () => {
        throw new Error('host console throws');
      };
      EE = make().load('events') as Ctor;
      try {
        twice();
        out.push('no throw');
      } catch (error) {
        out.push((error as Error).message);
      }
      console.warn = warn;
      // `nextTick`: one host microtask, through the queueMicrotask captured at creation.
      EE = make().load('events') as Ctor;
      const savedQ = g.queueMicrotask;
      const then = Promise.prototype.then;
      let thens = 0;
      // Only a `then` called from inside a `nextTick` counts (any other caller — vitest's own — is not
      // the fallback's).
      Promise.prototype.then = function (this: Promise<unknown>, ...a: unknown[]) {
        if (/\bnextTick\b/.test(new Error().stack ?? '')) thens++;
        return Reflect.apply(then, this, a);
      } as typeof then;
      g.queueMicrotask = () => out.push('live queueMicrotask');
      const e = new EE({ captureRejections: true });
      e.on('error', (err) => out.push(`error ${(err as Error).message}`));
      // A thenable rejecting inside `then`: `nextTick` is called during `emit`, so the turn and the
      // `queueMicrotask` it reads are observable.
      e.on('c', () => ({ then: (_ok: unknown, no: (e: Error) => void) => no(new Error('r')) }));
      e.emit('c');
      out.push('sync end');
      g.queueMicrotask = savedQ;
      await new Promise((resolve) => setTimeout(resolve, 0));
      Promise.prototype.then = then;
      out.push(`then from nextTick ${thens}`);
      return out;
    };
    const real = () => createNodeEventsSet();
    it('the real fallback', async () => {
      expect(await rows(real)).toEqual([
        'captured warn MaxListenersExceededWarning',
        'host console throws',
        'sync end',
        'error r',
        'then from nextTick 0',
      ]);
    });
    const fallback =
      (over: Partial<Record<'nextTick' | 'emitWarning', (host: Host, a: unknown[]) => unknown>>) =>
      () =>
        createNodeEventsSet({
          process: (host) => ({
            nextTick: (...a: unknown[]) =>
              over.nextTick
                ? over.nextTick(host, a)
                : Reflect.apply(host.queueMicrotask, undefined, [
                    () => Reflect.apply(a[0] as Fn, undefined, a.slice(1)),
                  ]),
            emitWarning: (...a: unknown[]) =>
              over.emitWarning
                ? over.emitWarning(host, a)
                : Reflect.apply(host.warn, host.console, [
                    `${String((a[0] as Error).name)}: ${String((a[0] as Error).message)}`,
                  ]),
          }),
        });
    const MUTANTS: Record<string, () => ReturnType<typeof createNodeEventsSet>> = {
      'console.warn read live': fallback({
        emitWarning: (_h, a) => console.warn(`${(a[0] as Error).name}: ${(a[0] as Error).message}`),
      }),
      'a throwing console.warn swallowed': fallback({
        emitWarning: (h, a) => {
          try {
            return Reflect.apply(h.warn, h.console, [`${(a[0] as Error).name}`]);
          } catch {
            return undefined;
          }
        },
      }),
      'nextTick synchronous': fallback({
        nextTick: (_h, a) => Reflect.apply(a[0] as Fn, undefined, a.slice(1)),
      }),
      'nextTick through Promise.then': fallback({
        nextTick: (_h, a) =>
          Promise.resolve().then(() => Reflect.apply(a[0] as Fn, undefined, a.slice(1))),
      }),
      'nextTick through the live queueMicrotask': fallback({
        nextTick: (_h, a) =>
          (g.queueMicrotask as (f: () => void) => void)(() =>
            Reflect.apply(a[0] as Fn, undefined, a.slice(1)),
          ),
      }),
    };
    for (const [name, make] of Object.entries(MUTANTS))
      it(`mutant «${name}» changes a row`, async () => {
        expect(await rows(make)).not.toEqual(await rows(real));
      });
  });
});
