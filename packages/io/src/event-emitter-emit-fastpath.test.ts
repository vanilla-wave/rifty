/**
 * In-flight `emit` (perf-guard #2, 2026-06-05, re-based on Node's file): Node's emit takes no
 * snapshot — a listener array being emitted is copied only when a listener mutates it
 * (`kEmitting`, `ensureMutableListenerArray`), so added/removed listeners do not perturb the
 * in-flight iteration, and a later emit sees the change. Cost: the emit micro-benchmark (PR).
 */
import { describe, expect, it } from 'vitest';
import { EventEmitter } from './event-emitter.ts';

describe('EventEmitter in-flight emit', () => {
  it('a listener added or removed during emit changes the next emit, not this one', () => {
    const ee = new EventEmitter();
    const calls: string[] = [];
    const b = (): void => {
      calls.push('b');
    };
    ee.on('x', () => {
      calls.push('a');
      ee.removeListener('x', b);
      ee.on('x', () => calls.push('c'));
    });
    ee.on('x', b);
    ee.emit('x');
    expect(calls).toEqual(['a', 'b']);
    calls.length = 0;
    ee.emit('x');
    expect(calls).toEqual(['a', 'c']);
  });

  it('a once listener fires once on the single-listener path', () => {
    const ee = new EventEmitter();
    let fired = 0;
    ee.once('data', () => {
      fired++;
    });
    ee.emit('data');
    ee.emit('data');
    expect(fired).toBe(1);
    expect(ee.listenerCount('data')).toBe(0);
  });
});
