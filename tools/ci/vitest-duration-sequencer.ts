// Root `sequence.sequencer` (vitest.config.ts; root-only in vitest 3: `ProjectConfig` omits it).
// The isolate-host project's files start by recorded duration, longest first: the lane's durations in
// test-durations.json, the same record its shard plan balances by (`shard-plan.mjs record`).
// Without a results cache (CI) vitest starts files by size, so the lane's longest file
// (exit-differential: 115 lines, ~12 min) started last and the pool ran one worker wide for its
// final 7–12 min. Order only: every file vitest selected runs; others keep vitest's order.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { vitestUnit } from './shard-plan.mjs';

export const ORDERED_LANE = 'isolate-host';
const DURATIONS = fileURLToPath(new URL('./test-durations.json', import.meta.url));

/**
 * Items whose `unitOf` is defined, re-sorted among their own positions: an unrecorded unit first
 * (an unknown cost is the safe side to start), then recorded seconds descending, ties by unit.
 * Items with no unit keep their place.
 */
export function orderByDurations<T>(
  items: readonly T[],
  unitOf: (item: T) => string | undefined,
  durations: Readonly<Record<string, number>>,
): T[] {
  const slots = items.flatMap((item, i) => (unitOf(item) === undefined ? [] : [i]));
  const weight = (unit: string) => durations[unit] ?? Number.POSITIVE_INFINITY;
  const sorted = slots
    .map((i) => ({ item: items[i] as T, unit: unitOf(items[i] as T) as string }))
    .sort((a, b) => {
      const [wa, wb] = [weight(a.unit), weight(b.unit)];
      if (wa !== wb) return wb > wa ? 1 : -1;
      return a.unit < b.unit ? -1 : a.unit > b.unit ? 1 : 0;
    });
  const out = [...items];
  slots.forEach((slot, k) => {
    out[slot] = (sorted[k] as { item: T }).item;
  });
  return out;
}

export default class DurationSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const base = await super.sort(files);
    const recorded = JSON.parse(readFileSync(DURATIONS, 'utf8')) as Record<
      string,
      Record<string, number>
    >;
    const root = this.ctx.config.root;
    return orderByDurations(
      base,
      (spec) =>
        spec.project.name === ORDERED_LANE
          ? vitestUnit(root, spec.moduleId, ORDERED_LANE)
          : undefined,
      recorded[ORDERED_LANE] ?? {},
    );
  }
}
