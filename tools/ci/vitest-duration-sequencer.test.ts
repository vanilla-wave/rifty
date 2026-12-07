import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ORDERED_LANE, orderByDurations } from './vitest-duration-sequencer.ts';

const unit = (s: string) => (s.startsWith('o:') ? s.slice(2) : undefined);

describe('orderByDurations (isolate-host file start order)', () => {
  it('starts the longest recorded file first, among the lane’s own positions only', () => {
    const items = ['x', 'o:a', 'y', 'o:b', 'o:c', 'z'];
    expect(orderByDurations(items, unit, { a: 1, b: 700, c: 30 })).toEqual([
      'x',
      'o:b',
      'y',
      'o:c',
      'o:a',
      'z',
    ]);
  });

  it('starts an unrecorded file before every recorded one; ties by unit', () => {
    expect(orderByDurations(['o:a', 'o:new2', 'o:b', 'o:new1'], unit, { a: 5, b: 5 })).toEqual([
      'o:new1',
      'o:new2',
      'o:a',
      'o:b',
    ]);
  });

  it('orders only: the same items, each once', () => {
    const items = ['o:a', 'x', 'o:b', 'o:c', 'y'];
    const out = orderByDurations(items, unit, { b: 3 });
    expect([...out].sort()).toEqual([...items].sort());
  });

  it('the lane’s durations are recorded under the key the shard plan and vitestUnit use', () => {
    const recorded = JSON.parse(
      readFileSync(new URL('./test-durations.json', import.meta.url), 'utf8'),
    ) as Record<string, Record<string, number>>;
    const keys = Object.keys(recorded[ORDERED_LANE] ?? {});
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys)
      expect(k).toMatch(/^\[isolate-host\] › packages\/isolate-(host|guest)\/tests\/.+\.test\.ts$/);
  });
});
