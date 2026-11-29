/**
 * The bindings of Node's generated `events` (`src/events/bindings.ts`, ADR-0580): the table binds
 * exactly the generator's ids; each primordial has live Node's `name`/`length`; each binding is
 * load-bearing — swapped for a wrong one (a mutant), a row Node's behaviour fixes goes wrong.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { boundIds, createNodeEventsSet } from '../src/events/bindings.ts';
import { BINDINGS, PRIMORDIALS } from '../src/events/generated/node-events.js';
import { nodePrimordials } from '../src/events/primordials.ts';
import { registerBuiltin } from '../src/index.ts';

type Fn = (...args: unknown[]) => unknown;
type Events = Fn & Record<string, Fn & Record<string, unknown>>;

describe('node:events bindings', () => {
  it("bind exactly the generator's ids", () => {
    expect(boundIds()).toEqual([...BINDINGS].sort());
  });

  it("primordials carry live Node's name and length", () => {
    if (process.version !== 'v24.16.0') return;
    const node = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--expose-internals',
          '-e',
          `const { primordials } = require('internal/test/binding');
           const names = ${JSON.stringify(PRIMORDIALS)};
           console.log(JSON.stringify(names.map((n) => { const v = primordials[n];
             return [n, typeof v, typeof v === 'function' ? v.name + '/' + v.length : typeof v === 'symbol' ? String(v) : ''];
           })));`,
        ],
        { encoding: 'utf8' },
      ),
    ) as [string, string, string][];
    const ours = nodePrimordials(PRIMORDIALS);
    const rifty = PRIMORDIALS.map((n) => {
      const v = ours[n];
      return [
        n,
        typeof v,
        typeof v === 'function'
          ? `${(v as Fn).name}/${(v as Fn).length}`
          : typeof v === 'symbol'
            ? String(v)
            : '',
      ];
    });
    expect(rifty).toEqual(node);
  });

  describe('each binding is load-bearing (a mutant turns its row wrong)', () => {
    const real = createNodeEventsSet()('events') as Events;

    it('util: the inspect in ERR_INVALID_ARG_TYPE (a null-prototype listener)', () => {
      registerBuiltin('process', () => process as unknown as Record<string, unknown>);
      const row = (ee: Events) => {
        try {
          new (ee as unknown as new () => { on(a: unknown, b: unknown): void })().on(
            'x',
            Object.create(null),
          );
        } catch (e) {
          return (e as Error).message;
        }
      };
      const mutant = createNodeEventsSet({
        modules: { util: () => ({ inspect: () => 'MUTANT', format: () => 'MUTANT' }) },
      })('events') as Events;
      expect(row(mutant)).not.toBe(row(real));
    });

    it('internal/event_target: setMaxListeners on a host EventTarget', () => {
      const row = (ee: Events) => {
        const target = new EventTarget();
        ee.setMaxListeners?.(3, target);
        return ee.getMaxListeners?.(target);
      };
      expect(row(real)).toBe(3);
      const mutant = createNodeEventsSet({
        modules: {
          'internal/event_target': () => ({
            isEventTarget: () => false,
            kEvents: Symbol('kEvents'),
            kResistStopPropagation: Symbol('kResistStopPropagation'),
          }),
        },
      })('events') as Events;
      expect(() => row(mutant)).toThrow(/ERR_INVALID_ARG_TYPE|must be an instance/);
    });

    it('internal/process/task_queues: addAbortListener on an aborted signal', async () => {
      const row = async (ee: Events) => {
        let called = false;
        ee.addAbortListener?.(AbortSignal.abort(), () => {
          called = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        return called;
      };
      expect(await row(real)).toBe(true);
      const mutant = createNodeEventsSet({
        modules: { 'internal/process/task_queues': () => ({ queueMicrotask: () => {} }) },
      })('events') as Events;
      expect(await row(mutant)).toBe(false);
    });

    it('async_hooks: EventEmitterAsyncResource is built on it', () => {
      registerBuiltin('async_hooks', () => ({
        AsyncResource: class AsyncResource {
          runInAsyncScope(fn: Fn, self: unknown, ...args: unknown[]) {
            return Reflect.apply(fn, self, args);
          }
        },
      }));
      const row = (ee: Events) => {
        const Ctor = ee.EventEmitterAsyncResource as unknown as new (
          o: object,
        ) => { emit(n: string): boolean };
        return new Ctor({ name: 'r' }).emit('x');
      };
      expect(row(real)).toBe(false);
      const mutant = createNodeEventsSet({
        modules: { async_hooks: () => ({ AsyncResource: undefined }) },
      })('events') as Events;
      expect(() => row(mutant)).toThrow();
    });

    it('process: the MaxListeners warning goes through its emitWarning', () => {
      const seen: unknown[] = [];
      const mutant = createNodeEventsSet({
        process: { nextTick: queueMicrotask, emitWarning: (w: unknown) => seen.push(w) },
      })('events') as Events;
      const ee = new (mutant as unknown as new () => { on(a: string, b: Fn): void })();
      for (let i = 0; i < 11; i++) ee.on('x', () => {});
      expect((seen[0] as Error).name).toBe('MaxListenersExceededWarning');
    });

    it('internal/v8/startup_snapshot, buffer: Node values; no node:events path observes them', () => {
      // `isBuildingSnapshot()` only picks how `HideStackFramesError` trims its stack, which the
      // validators' `hideStackFrames` capture redoes; `buffer` only reaches `SystemError`'s getters,
      // which node:events never constructs. Pinned to Node's values instead.
      const errors = createNodeEventsSet()('internal/v8/startup_snapshot') as {
        namespace: { isBuildingSnapshot(): unknown };
      };
      expect(errors.namespace.isBuildingSnapshot()).toBe(0);
    });
  });
});
