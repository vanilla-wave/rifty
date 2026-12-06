import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { depOptimizeErrors, shardErrors } from './run-shard.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { planShards, recordDurations, unitDurations } from './shard-plan.mjs';

const units = (n: number) => Array.from({ length: n }, (_, i) => `[p] › f${i}.spec.ts`);

describe('planShards (LPT)', () => {
  it('puts every unit in exactly one shard for any durations and shard count', () => {
    for (let total = 1; total <= 8; total++) {
      for (const n of [0, 1, 5, 23]) {
        const all = units(n);
        const durations = Object.fromEntries(all.map((u, i) => [u, (i * 37) % 11]));
        const plan: string[][] = planShards(all, durations, total);
        expect(plan).toHaveLength(total);
        expect(plan.flat().sort()).toEqual([...all].sort());
      }
    }
  });

  it('plans a unit missing from the recorded durations (new or renamed spec)', () => {
    const plan: string[][] = planShards(
      ['[p] › old.spec.ts', '[p] › new.spec.ts'],
      { '[p] › old.spec.ts': 60 },
      2,
    );
    expect(plan.flat().sort()).toEqual(['[p] › new.spec.ts', '[p] › old.spec.ts']);
  });

  it('balances by duration, not by file count', () => {
    const durations = {
      '[p] › big.spec.ts': 100,
      '[p] › s1.spec.ts': 30,
      '[p] › s2.spec.ts': 30,
      '[p] › s3.spec.ts': 30,
    };
    const plan: string[][] = planShards(Object.keys(durations), durations, 2);
    expect(plan).toContainEqual(['[p] › big.spec.ts']);
  });

  it('is a function of its inputs: input order never changes the plan', () => {
    const all = units(9);
    const durations = Object.fromEntries(all.map((u, i) => [u, i % 3]));
    expect(planShards([...all].reverse(), durations, 4)).toEqual(planShards(all, durations, 4));
  });

  it('refuses a shard total below 1', () => {
    expect(() => planShards(units(2), {}, 0)).toThrow(/shard total/);
  });
});

describe('recorded durations', () => {
  it('sums attempts per unit and replaces only the lanes a run reported', () => {
    const tests = [
      { unit: '[p] › a.spec.ts', start: 0, end: 1500 },
      { unit: '[p] › a.spec.ts', start: 2000, end: 2500 },
      { unit: '[p] › b.spec.ts', start: 0, end: 250 },
    ];
    expect(unitDurations(tests)).toEqual({ '[p] › a.spec.ts': 2, '[p] › b.spec.ts': 0.25 });
    const next = recordDurations({ lane: { '[p] › gone.spec.ts': 9 }, other: { x: 1 } }, [
      { lane: 'lane', durations: { '[p] › a.spec.ts': 2 } },
      { lane: 'lane', durations: { '[p] › b.spec.ts': 0.25 } },
    ]);
    expect(next).toEqual({
      lane: { '[p] › a.spec.ts': 2, '[p] › b.spec.ts': 0.3 },
      other: { x: 1 },
    });
  });
});

describe('shard verdicts', () => {
  const t = (id: string, start: number, end: number) => ({
    id,
    unit: id.split(' › ').slice(0, 2).join(' › '),
    start,
    end,
  });

  it('reds a zero-test shard and any plan/selection/execution mismatch', () => {
    expect(shardErrors([], { listed: [], tests: [] })).toEqual([
      'shard planned zero tests',
      'shard executed zero tests',
    ]);
    const errors = shardErrors(['[p] › a › x', '[p] › a › y'], {
      listed: ['[p] › a › x', '[p] › b › z'],
      tests: [t('[p] › a › x', 0, 1)],
    });
    expect(errors).toEqual([
      'planned, not selected: [p] › a › y',
      'selected, not planned: [p] › b › z',
      'selected, not executed: [p] › b › z',
    ]);
  });

  it('reds a dep re-optimize after the first test began and names the running test', () => {
    const tests = [t('[p] › a › x', 100, 200), t('[p] › a › y', 300, 400)];
    const log = [
      '50\t✨ new dependencies optimized: warm-up',
      '150\t✨ optimized dependencies changed. reloading',
      '250\t✨ new dependencies optimized: z',
      '',
    ].join('\n');
    const errors: string[] = depOptimizeErrors(log, tests);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('during [p] › a › x');
    expect(errors[1]).toContain('after [p] › a › x');
  });
});
