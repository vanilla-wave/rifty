/**
 * `v8.getHeapStatistics()` from what the engine lets this host read (an OS
 * reading, AGENTS §Fidelity): a host may install its engine's reading (the
 * parity harness: `node:v8`; the isolate host installs none yet); with none, Chromium's
 * `performance.memory` supplies `heap_size_limit`, `total_heap_size` and
 * `used_heap_size`. A field with no source is a getter that throws, never a
 * made-up number.
 */

import { NotImplementedError } from '@riftydev/io';

/** Node 24's fields, in its order. */
export const HEAP_STATISTICS_FIELDS = [
  'total_heap_size',
  'total_heap_size_executable',
  'total_physical_size',
  'total_available_size',
  'used_heap_size',
  'heap_size_limit',
  'malloced_memory',
  'peak_malloced_memory',
  'does_zap_garbage',
  'number_of_native_contexts',
  'number_of_detached_contexts',
  'total_global_handles_size',
  'used_global_handles_size',
  'external_memory',
] as const;

export type HeapStatisticsField = (typeof HEAP_STATISTICS_FIELDS)[number];
export type EngineHeapReading = () => Partial<Record<HeapStatisticsField, number>>;

const SOURCE = Symbol.for('rifty.runtime-js.engine-heap-statistics.v1');

/** Install (or with `null` remove) this realm's engine heap reading. */
export function installEngineHeapStatistics(read: EngineHeapReading | null): void {
  Object.defineProperty(globalThis, SOURCE, { value: read, configurable: true, writable: true });
}

export interface ChromiumMemory {
  readonly jsHeapSizeLimit: number;
  readonly totalJSHeapSize: number;
  readonly usedJSHeapSize: number;
}

/** Node's field ← Chromium's `performance.memory` field: the three it carries. */
export const CHROMIUM_HEAP_FIELDS = [
  ['heap_size_limit', 'jsHeapSizeLimit'],
  ['total_heap_size', 'totalJSHeapSize'],
  ['used_heap_size', 'usedJSHeapSize'],
] as const satisfies readonly (readonly [HeapStatisticsField, keyof ChromiumMemory])[];

function chromiumHeapFields(
  memory: ChromiumMemory | undefined,
): Partial<Record<HeapStatisticsField, number>> {
  if (memory === undefined) return {};
  return Object.fromEntries(
    CHROMIUM_HEAP_FIELDS.map(([node, chromium]) => [node, memory[chromium]]),
  );
}

/** Node's object over `fields`: a field it lacks is a getter that throws. */
export function heapStatisticsOf(
  fields: Partial<Record<HeapStatisticsField, number>>,
): Record<HeapStatisticsField, number> {
  const statistics = {} as Record<HeapStatisticsField, number>;
  for (const field of HEAP_STATISTICS_FIELDS) {
    const value = fields[field];
    if (typeof value === 'number') {
      Object.defineProperty(statistics, field, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      continue;
    }
    Object.defineProperty(statistics, field, {
      enumerable: true,
      configurable: true,
      get(): never {
        throw new NotImplementedError(
          `v8.getHeapStatistics.${field}`,
          'this host gives no engine reading for it',
        );
      },
    });
  }
  return statistics;
}

export function getHeapStatistics(): Record<HeapStatisticsField, number> {
  const installed = (globalThis as { [SOURCE]?: EngineHeapReading | null })[SOURCE];
  if (installed != null) return heapStatisticsOf(installed());
  const performance = globalThis.performance as { memory?: ChromiumMemory } | undefined;
  return heapStatisticsOf(chromiumHeapFields(performance?.memory));
}
