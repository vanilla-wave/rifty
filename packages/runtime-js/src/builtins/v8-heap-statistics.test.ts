import { NotImplementedError } from '@riftydev/io';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHROMIUM_HEAP_FIELDS,
  HEAP_STATISTICS_FIELDS,
  getHeapStatistics,
  heapStatisticsOf,
  installEngineHeapStatistics,
} from './v8-heap-statistics.ts';

// `performance.memory` is Chromium-only: absent in Node, so it is supplied here (an absent browser API).
function withChromiumMemory(memory: object | undefined): void {
  Object.defineProperty(performance, 'memory', { value: memory, configurable: true });
}

/** Which fields read and which throw: no quantity reaches a verdict (the values are the host's). */
function readable(statistics: Record<string, number>): string[] {
  return HEAP_STATISTICS_FIELDS.filter((field) => {
    try {
      void statistics[field];
      return true;
    } catch (error) {
      expect(error).toBeInstanceOf(NotImplementedError);
      expect((error as Error).message).toMatch(`v8.getHeapStatistics.${field}`);
      return false;
    }
  });
}

afterEach(() => {
  Reflect.deleteProperty(performance, 'memory');
  installEngineHeapStatistics(null);
});

describe('v8.getHeapStatistics', () => {
  it("Chromium's performance.memory carries three of Node's fields", () => {
    expect(CHROMIUM_HEAP_FIELDS).toEqual([
      ['heap_size_limit', 'jsHeapSizeLimit'],
      ['total_heap_size', 'totalJSHeapSize'],
      ['used_heap_size', 'usedJSHeapSize'],
    ]);
  });

  it("Node's 14 fields in order; a field given is a plain value, every other throws when read", () => {
    const statistics = heapStatisticsOf({ heap_size_limit: 5, malloced_memory: 6 });
    expect(Object.keys(statistics)).toEqual([...HEAP_STATISTICS_FIELDS]);
    expect(Object.getOwnPropertyDescriptor(statistics, 'malloced_memory')).toEqual({
      value: 6,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    expect(readable(statistics)).toEqual(['heap_size_limit', 'malloced_memory']);
  });

  it('no reading at all: every field throws when read, none is invented', () => {
    expect(readable(getHeapStatistics())).toEqual([]);
  });

  it('Chromium with no installed reading: the three performance.memory fields read', () => {
    withChromiumMemory({ jsHeapSizeLimit: 1, totalJSHeapSize: 1, usedJSHeapSize: 1 });
    expect(readable(getHeapStatistics())).toEqual([
      'total_heap_size',
      'used_heap_size',
      'heap_size_limit',
    ]);
  });

  it('an installed engine reading wins over performance.memory', () => {
    withChromiumMemory({ jsHeapSizeLimit: 1, totalJSHeapSize: 1, usedJSHeapSize: 1 });
    installEngineHeapStatistics(() => ({ peak_malloced_memory: 1, external_memory: 1 }));
    expect(readable(getHeapStatistics())).toEqual(['peak_malloced_memory', 'external_memory']);
  });
});
