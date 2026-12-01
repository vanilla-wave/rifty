/**
 * In-process rows of PR #482's round-1 fixes over the generated `events` (ADR-0580):
 * - esbuild's `keepNames` helper defines `name` with a null-prototype descriptor, so a guest's
 *   `Object.prototype.get`/`writable`/… reaches no function Node's file creates at call time (the
 *   isolate/Workbench/SDK row: `node-events-rows/object-prototype-polluted.cjs`);
 * - `retireEventEmitterListeners` resets Node's own `kShapeMode`, never a guest's `Symbol('shapeMode')`.
 */
import { describe, expect, it } from 'vitest';
import { createNodeEventsSet } from '../src/events/bindings.ts';
import { EventEmitter, retireEventEmitterListeners } from '../src/index.ts';

type Fn = (...args: unknown[]) => unknown;
interface Events {
  new (): {
    on(n: string, f: Fn): unknown;
    once(n: string, f: Fn): unknown;
    emit(n: string, ...a: unknown[]): boolean;
    rawListeners(n: string): Fn[];
  };
  on(e: object, n: string): { next: Fn };
  once(e: object, n: string): Promise<unknown[]>;
  addAbortListener(s: AbortSignal, f: Fn): object;
}

describe('generated node:events under a polluted Object.prototype', () => {
  for (const [key, value] of [
    ['get', () => {}],
    ['set', () => {}],
    ['writable', true],
    ['enumerable', true],
  ] as const)
    it(`Object.prototype.${key}: functions made at call time get Node's name descriptor`, async () => {
      // A fresh set: its lazily loaded modules (`FixedQueue` for `on`) load under the pollution.
      const EE = createNodeEventsSet().load('events') as Events;
      const e = new EE();
      const seen: string[] = [];
      Object.defineProperty(Object.prototype, key, { value, writable: true, configurable: true });
      let once: Promise<unknown[]> | undefined;
      try {
        const it = EE.on(e, 'x');
        e.emit('x', 1);
        const d = Object.getOwnPropertyDescriptor(it.next, 'name') as PropertyDescriptor;
        seen.push(`${it.next.name} ${d.writable}/${d.enumerable}/${d.configurable}`);
        once = EE.once(e, 'y');
        const resolver = (e.rawListeners('y')[0] as Fn & { listener: Fn }).listener;
        const r = Object.getOwnPropertyDescriptor(resolver, 'name') as PropertyDescriptor;
        seen.push(`${resolver.name} ${r.writable}/${r.enumerable}/${r.configurable}`);
        e.emit('y', 2);
        e.once('w', () => {});
        seen.push((e.rawListeners('w')[0] as Fn).name);
        seen.push(typeof EE.addAbortListener(new AbortController().signal, () => {}));
      } finally {
        delete (Object.prototype as Record<string, unknown>)[key];
      }
      expect(seen).toEqual([
        'next false/false/true',
        'resolver false/false/true',
        'bound onceWrapper',
        'object',
      ]);
      expect(await once).toEqual([2]);
    });
});

describe('retireEventEmitterListeners', () => {
  it("resets Node's kShapeMode; a guest's own Symbol('shapeMode') is not touched", () => {
    const e = new EventEmitter();
    const guest = Symbol('shapeMode');
    const writes: unknown[] = [];
    Object.defineProperty(e, guest, {
      get: () => 'guest',
      set: (v) => writes.push(v),
      configurable: true,
    });
    e.on('x', () => {});
    retireEventEmitterListeners(e);
    expect(writes).toEqual([]);
    expect(e.listenerCount('x')).toBe(0);
    const own = Object.getOwnPropertySymbols(e).filter((s) => s.description === 'shapeMode');
    expect(
      own.map((s) => (s === guest ? 'guest' : (e as unknown as Record<symbol, unknown>)[s])),
    ).toEqual([false, 'guest']);
  });

  it("an old-style constructor's own Symbol('shapeMode') defined before init is not Node's", () => {
    const guest = Symbol('shapeMode');
    const writes: unknown[] = [];
    function Old(this: Record<symbol, unknown>) {
      Object.defineProperty(this, guest, {
        get: () => 'guest',
        set: (v) => writes.push(v),
        configurable: true,
      });
      (EventEmitter as unknown as (this: unknown) => void).call(this);
    }
    Old.prototype = Object.create(EventEmitter.prototype);
    const o = new (Old as unknown as new () => InstanceType<typeof EventEmitter>)();
    o.on('x', () => {});
    retireEventEmitterListeners(o);
    expect(writes).toEqual([]);
    const own = Object.getOwnPropertySymbols(o).filter((s) => s.description === 'shapeMode');
    expect(
      own.map((s) => (s === guest ? 'guest' : (o as unknown as Record<symbol, unknown>)[s])),
    ).toEqual(['guest', false]);
    // Never initialised (`Object.create(prototype)`): nothing to retire, as Node's removeAllListeners.
    const bare = Object.create(EventEmitter.prototype) as InstanceType<typeof EventEmitter>;
    expect(() => retireEventEmitterListeners(bare)).not.toThrow();
    expect(Object.getOwnPropertySymbols(bare)).toEqual([]);
  });
});
