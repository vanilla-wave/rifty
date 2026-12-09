import { expect, it } from 'vitest';
import {
  type PendingProbeRound,
  type TimedPendingProbeRound,
  pendingFlushCostMinMs,
  pendingFlushJsOverheadMs,
  pendingFlushOverheadMinMs,
  pendingFlushOverheadMs,
} from '../../tests/browser-unit/fixtures/opfs-drain-overhead.ts';

// Actual Chromium148 Linux observations, CI36365591064 attempts1/2, unchanged550538dd7.
const observations = [
  {
    attempt: 1,
    faithfulMs: 75646,
    faithfulOpCount: 53622,
    faithfulMkdirCount: 26811,
    pendingProbeRounds: [
      {
        singlePendingFlushMeanMs: 1.586524999999965,
        batchedPerOpMeanMs: 1.3266000000000349,
        singlePendingMkdirFlushMeanMs: 0.3753250000000116,
        batchedMkdirPerOpMeanMs: 0.36440000000002326,
      },
    ],
    // 26,811 writes:6968.8491749981295ms; 26,811 mkdirs:292.9101749996879ms.
    actualPopulationMs: 7261.7593499978175,
  },
  {
    attempt: 2,
    faithfulMs: 94134,
    faithfulOpCount: 53622,
    faithfulMkdirCount: 26811,
    pendingProbeRounds: [
      {
        singlePendingFlushMeanMs: 2.1417499999998837,
        batchedPerOpMeanMs: 1.897850000000326,
        singlePendingMkdirFlushMeanMs: 0.4984249999996973,
        batchedMkdirPerOpMeanMs: 0.49285000000032597,
      },
    ],
    // 26,811 writes:6539.202899988141ms; 26,811 mkdirs:149.4713249831448ms.
    actualPopulationMs: 6688.674224971286,
  },
];
it.each(observations)(
  'counts each measured flush population once: actual CI attempt $attempt',
  (sample) => {
    expect(pendingFlushOverheadMs(sample)).toBeCloseTo(sample.actualPopulationMs, 6);
    expect(pendingFlushOverheadMs(sample)).toBeLessThanOrEqual(0.1 * sample.faithfulMs);
  },
);

function round(write: number, mkdir: number): PendingProbeRound {
  return {
    singlePendingFlushMeanMs: 1 + write,
    batchedPerOpMeanMs: 1,
    singlePendingMkdirFlushMeanMs: 1 + mkdir,
    batchedMkdirPerOpMeanMs: 1,
  };
}

it.each([
  { label: 'write-only', write: 1.1, mkdir: 0 },
  { label: 'mkdir-only', write: 0, mkdir: 1.1 },
  { label: 'common pending-call', write: 0.6, mkdir: 0.6 },
  { label: 'combined sub-budget shapes', write: 0.4, mkdir: 0.7 },
])('rejects real total overhead above10%: $label', ({ write, mkdir }) => {
  // A1000ms baseline, 100write+100mkdir calls: budget100ms.
  const cost = pendingFlushOverheadMs({
    faithfulOpCount: 200,
    faithfulMkdirCount: 100,
    pendingProbeRounds: [round(write, mkdir)],
  });
  expect(cost).toBeGreaterThan(100);
});

it('never credits a faster shape against another shape overhead', () => {
  expect(
    pendingFlushOverheadMs({
      faithfulOpCount: 200,
      faithfulMkdirCount: 100,
      pendingProbeRounds: [
        {
          singlePendingFlushMeanMs: 2.2,
          batchedPerOpMeanMs: 1,
          singlePendingMkdirFlushMeanMs: 0.1,
          batchedMkdirPerOpMeanMs: 1,
        },
      ],
    }),
  ).toBeCloseTo(120, 9);
});

// Actual main CI records where ONE 200-iteration probe window caught a runner
// stall and the projection ×26811 tripped the10% budget with the vfs code
// unchanged against the neighbouring green run (132137bca: write delta0.019,
// mkdir delta0.016):
//   run39375394764 (40837803b): mkdir0.9333 vs0.5583 → 11128 > 10846.8
//   run39888233973 (8874e47d6): write2.9911 vs2.0243 → 26330 > 12012.5
const quiet: PendingProbeRound = {
  singlePendingFlushMeanMs: 1.5930500000005123,
  batchedPerOpMeanMs: 1.5736250000004657,
  singlePendingMkdirFlushMeanMs: 0.5248749999993015,
  batchedMkdirPerOpMeanMs: 0.5086999999999534,
};
const stalledWrite: PendingProbeRound = {
  singlePendingFlushMeanMs: 2.991099999998696,
  batchedPerOpMeanMs: 2.024300000001676,
  singlePendingMkdirFlushMeanMs: 0.612675000000745,
  batchedMkdirPerOpMeanMs: 0.5973999999999069,
};
const stalledMkdir: PendingProbeRound = {
  singlePendingFlushMeanMs: 1.7157499999995343,
  batchedPerOpMeanMs: 1.67570000000007,
  singlePendingMkdirFlushMeanMs: 0.933300000000163,
  batchedMkdirPerOpMeanMs: 0.5582750000001397,
};
const population = { faithfulOpCount: 53622, faithfulMkdirCount: 26811 };

it('one-round samples reproduce both red main records', () => {
  expect(
    pendingFlushOverheadMs({ ...population, pendingProbeRounds: [stalledWrite] }),
  ).toBeGreaterThan(0.1 * 120125);
  expect(
    pendingFlushOverheadMs({ ...population, pendingProbeRounds: [stalledMkdir] }),
  ).toBeGreaterThan(0.1 * 108468);
});

it('median over five rounds survives two stalled windows of either shape', () => {
  const cost = pendingFlushOverheadMs({
    ...population,
    pendingProbeRounds: [quiet, stalledWrite, quiet, stalledMkdir, quiet],
  });
  const quietCost = pendingFlushOverheadMs({ ...population, pendingProbeRounds: [quiet] });
  expect(cost).toBeCloseTo(quietCost, 9);
  expect(cost).toBeLessThanOrEqual(0.1 * 97461);
});

it('median keeps a constant per-flush cost present in every round', () => {
  // +0.5ms on every awaited write flush ×26811 = 13405ms > 10% of any observed baseline.
  const costly: PendingProbeRound = {
    ...quiet,
    singlePendingFlushMeanMs: quiet.batchedPerOpMeanMs + 0.5,
  };
  const cost = pendingFlushOverheadMs({
    ...population,
    pendingProbeRounds: [costly, costly, costly, costly, costly],
  });
  expect(cost).toBeGreaterThan(0.1 * 120125);
});

it('median is order-independent and takes the upper middle of an even count', () => {
  const a = pendingFlushOverheadMs({
    ...population,
    pendingProbeRounds: [stalledWrite, quiet, stalledMkdir],
  });
  const b = pendingFlushOverheadMs({
    ...population,
    pendingProbeRounds: [quiet, stalledMkdir, stalledWrite],
  });
  expect(a).toBeCloseTo(b, 9);
  expect(a).toBeCloseTo(
    pendingFlushOverheadMs({ ...population, pendingProbeRounds: [stalledMkdir] }),
    9,
  );
  // Even count: the stricter (upper) middle — a tie never hides cost.
  expect(
    pendingFlushOverheadMs({ ...population, pendingProbeRounds: [quiet, stalledWrite] }),
  ).toBeCloseTo(pendingFlushOverheadMs({ ...population, pendingProbeRounds: [stalledWrite] }), 9);
});

it('refuses an empty round set', () => {
  expect(() => pendingFlushOverheadMs({ ...population, pendingProbeRounds: [] })).toThrow(/round/);
});

// Local #650 probe (10 runs, Chromium, WSL): wall − native per op stays
// 0.03–0.12 ms in every window; a native OPFS stall moves only the native part.
function timed(
  wall: Partial<PendingProbeRound>,
  native: readonly [number, number, number, number],
): TimedPendingProbeRound {
  return {
    ...quiet,
    ...wall,
    singlePendingNativeMeanMs: native[0],
    batchedNativeMeanMs: native[1],
    singlePendingMkdirNativeMeanMs: native[2],
    batchedMkdirNativeMeanMs: native[3],
  };
}
// Quiet: rifty's share ≈ 0.09 single vs 0.07 batched per write.
const quietTimed = timed({}, [1.503, 1.504, 0.47, 0.46]);
// Same round with a 300 ms native stall inside the single-write window.
const stalledTimed = timed({ singlePendingFlushMeanMs: quiet.singlePendingFlushMeanMs + 1.5 }, [
  1.503 + 1.5,
  1.504,
  0.47,
  0.46,
]);

it("a native OPFS stall moves the wall projection, not rifty's own share", () => {
  const wall = pendingFlushOverheadMs({ ...population, pendingProbeRounds: [stalledTimed] });
  expect(wall).toBeGreaterThan(0.1 * 100_000);
  const js = pendingFlushJsOverheadMs({ ...population, pendingProbeRounds: [stalledTimed] });
  expect(js).toBeCloseTo(
    pendingFlushJsOverheadMs({ ...population, pendingProbeRounds: [quietTimed] }),
    9,
  );
  expect(js).toBeLessThanOrEqual(0.1 * 100_000);
});

it('a CPU-only per-flush cost (no native call) reds the JS-only projection', () => {
  // +0.5 ms of rifty's own work on every awaited write flush, natives unchanged.
  const costly = timed(
    { singlePendingFlushMeanMs: quiet.singlePendingFlushMeanMs + 0.5 },
    [1.503, 1.504, 0.47, 0.46],
  );
  const js = pendingFlushJsOverheadMs({
    ...population,
    pendingProbeRounds: [costly, costly, costly, costly, costly],
  });
  expect(js).toBeGreaterThan(0.1 * 120125);
});

it('quietest windows: four stalled rounds leave the quiet projection', () => {
  const rounds = [stalledWrite, stalledMkdir, quiet, stalledWrite, stalledMkdir];
  expect(pendingFlushOverheadMinMs({ ...population, pendingProbeRounds: rounds })).toBeCloseTo(
    pendingFlushOverheadMs({ ...population, pendingProbeRounds: [quiet] }),
    9,
  );
});

it('quietest windows: a cost in every round survives a stall in one batched window', () => {
  // +0.5 ms per write flush in all five rounds; one round's batched window
  // stalls 200 ms (+1 ms/op) — a per-round min would clamp that round to 0.
  const costly = { ...quiet, singlePendingFlushMeanMs: quiet.batchedPerOpMeanMs + 0.5 };
  const batchedStall = { ...costly, batchedPerOpMeanMs: costly.batchedPerOpMeanMs + 1 };
  const rounds = [costly, costly, batchedStall, costly, costly];
  expect(pendingFlushOverheadMinMs({ ...population, pendingProbeRounds: rounds })).toBeGreaterThan(
    0.1 * 120125,
  );
});

it('quietest windows refuse an empty round set', () => {
  expect(() => pendingFlushOverheadMinMs({ ...population, pendingProbeRounds: [] })).toThrow(
    /round/,
  );
});

it('JS overlapping an in-flight native call: booked native, seen by the quietest-round wall', () => {
  // +0.5 ms of rifty JS at flush() entry while the op's first native call runs:
  // its settle waits, so wall and native grow together.
  const overlapped = timed({ singlePendingFlushMeanMs: quiet.singlePendingFlushMeanMs + 0.5 }, [
    1.503 + 0.5,
    1.504,
    0.47,
    0.46,
  ]);
  const sample = { ...population, pendingProbeRounds: [overlapped, overlapped, overlapped] };
  expect(pendingFlushJsOverheadMs(sample)).toBeCloseTo(
    pendingFlushJsOverheadMs({ ...population, pendingProbeRounds: [quietTimed] }),
    9,
  );
  expect(pendingFlushOverheadMinMs(sample)).toBeGreaterThan(0.1 * 120125);
});

it('per-flush cost for speedupNet: a constant pending-flush cost projects whole (#676)', () => {
  // c ms on every pending flush(): a single window pays c per op, a batched
  // window of k ops pays c/k per op — the plain delta keeps c/k × population
  // inside faithfulMs, which a slower flush() would turn into speedup.
  const k = 200;
  const c = 0.1;
  const costly: PendingProbeRound = {
    singlePendingFlushMeanMs: quiet.batchedPerOpMeanMs + c,
    batchedPerOpMeanMs: quiet.batchedPerOpMeanMs + c / k,
    singlePendingMkdirFlushMeanMs: quiet.batchedMkdirPerOpMeanMs + c,
    batchedMkdirPerOpMeanMs: quiet.batchedMkdirPerOpMeanMs + c / k,
  };
  const sample = { ...population, pendingProbeRounds: [costly, costly, costly, costly, costly] };
  expect(pendingFlushOverheadMinMs(sample)).toBeLessThan(population.faithfulOpCount * c);
  expect(pendingFlushCostMinMs(sample, k)).toBeCloseTo(population.faithfulOpCount * c, 6);
});
