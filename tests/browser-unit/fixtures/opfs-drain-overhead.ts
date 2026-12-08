/** One probe round: K single-pending awaited flushes vs K ops under ONE flush,
 * for writes and mkdirs, measured back-to-back on the same drained instance. */
export interface PendingProbeRound {
  readonly singlePendingFlushMeanMs: number;
  readonly batchedPerOpMeanMs: number;
  readonly singlePendingMkdirFlushMeanMs: number;
  readonly batchedMkdirPerOpMeanMs: number;
}

/** The same round plus each window's per-op time spent awaiting native OPFS
 * calls (opfs-call-observer.ts; windows are serial, so the sum is busy time). */
export interface TimedPendingProbeRound extends PendingProbeRound {
  readonly singlePendingNativeMeanMs: number;
  readonly batchedNativeMeanMs: number;
  readonly singlePendingMkdirNativeMeanMs: number;
  readonly batchedMkdirNativeMeanMs: number;
}

export interface FlushOverheadSample<Round extends PendingProbeRound = PendingProbeRound> {
  readonly faithfulOpCount: number;
  readonly faithfulMkdirCount: number;
  readonly pendingProbeRounds: ReadonlyArray<Round>;
}

/** Per-op cost of the four windows: single write, batched write, single mkdir, batched mkdir. */
type Shapes = readonly [number, number, number, number];

/** Sum each shape's positive per-call delta over its actual faithful-loop
 * population — one round's projection of flush-machinery overhead. */
function projectMs(sample: FlushOverheadSample<PendingProbeRound>, shapes: Shapes): number {
  const [single, batched, singleMkdir, batchedMkdir] = shapes;
  const writeCalls = sample.faithfulOpCount - sample.faithfulMkdirCount;
  return (
    Math.max(0, single - batched) * writeCalls +
    Math.max(0, singleMkdir - batchedMkdir) * sample.faithfulMkdirCount
  );
}

/** Median over rounds of the per-round projection. Even counts take the upper
 * middle — the stricter side. */
function medianProjectionMs<Round extends PendingProbeRound>(
  sample: FlushOverheadSample<Round>,
  shapes: (round: Round) => Shapes,
): number {
  if (sample.pendingProbeRounds.length === 0)
    throw new Error('pendingFlushOverheadMs: no probe rounds');
  const costs = sample.pendingProbeRounds
    .map((round) => projectMs(sample, shapes(round)))
    .sort((a, b) => a - b);
  return costs[Math.floor(costs.length / 2)] as number;
}

const wallShapes = (round: PendingProbeRound): Shapes => [
  round.singlePendingFlushMeanMs,
  round.batchedPerOpMeanMs,
  round.singlePendingMkdirFlushMeanMs,
  round.batchedMkdirPerOpMeanMs,
];

/** Wall-clock projection, native OPFS latency included. Not a measure of
 * rifty: native calls stall 100–440 ms in clusters on every runner class
 * (#650; traps.md opfs-native-stall), so one round in five projects to 20–43 %
 * with vfs unchanged. Printed as "about X", never asserted. */
export function pendingFlushOverheadMs(sample: FlushOverheadSample): number {
  return medianProjectionMs(sample, wallShapes);
}

/** Wall-clock projection of each window kind's quietest round (min single −
 * min batched, per shape). A stall only lengthens a window: one stall at most
 * lifts a kind's min to its next-quietest window; a large shift needs all five
 * windows of one kind stalled — single: false red, batched: false green (a
 * per-round min would let ONE batched stall zero the delta). A
 * pending-path cost present in every single window stays. Covers what
 * wall − native books as native: rifty JS running while a native call is in
 * flight (flush() is entered with the op's first call already started),
 * timers, unobserved native APIs. */
export function pendingFlushOverheadMinMs(sample: FlushOverheadSample): number {
  if (sample.pendingProbeRounds.length === 0)
    throw new Error('pendingFlushOverheadMinMs: no probe rounds');
  const shapes = sample.pendingProbeRounds.map(wallShapes);
  const quietest = (i: number): number => Math.min(...shapes.map((s) => s[i] as number));
  return projectMs(sample, [quietest(0), quietest(1), quietest(2), quietest(3)]);
}

/** The faithful loop's per-flush cost, for speedupNet: the quietest-window
 * projection scaled by k/(k−1) — a batched window of k ops still pays one
 * flush, so single − batched sees c(1 − 1/k) of a per-flush cost c; scaled,
 * a constant c projects to exactly population × c. */
export function pendingFlushCostMinMs(sample: FlushOverheadSample, k: number): number {
  return (pendingFlushOverheadMinMs(sample) * k) / (k - 1);
}

/** rifty's own per-op share (wall − native await) projected the same way: the
 * flush machinery line 179 always meant. Measured 0.4–1.1 % of faithfulMs in
 * 50 of 50 local rounds, stalled or quiet (#650 probe). Blind to rifty JS that
 * runs while a native call is in flight — its settle reaction waits, so that
 * time is booked native (pendingFlushOverheadMinMs sees it). */
export function pendingFlushJsOverheadMs(
  sample: FlushOverheadSample<TimedPendingProbeRound>,
): number {
  return medianProjectionMs(sample, (round) => [
    round.singlePendingFlushMeanMs - round.singlePendingNativeMeanMs,
    round.batchedPerOpMeanMs - round.batchedNativeMeanMs,
    round.singlePendingMkdirFlushMeanMs - round.singlePendingMkdirNativeMeanMs,
    round.batchedMkdirPerOpMeanMs - round.batchedMkdirNativeMeanMs,
  ]);
}
