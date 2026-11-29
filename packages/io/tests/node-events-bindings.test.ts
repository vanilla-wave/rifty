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
});
