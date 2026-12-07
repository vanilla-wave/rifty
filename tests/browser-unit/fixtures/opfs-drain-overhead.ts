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

/** Wall-clock projection, native OPFS latency included. Not a measure of
 * rifty: native calls stall 100–440 ms in clusters on every runner class
 * (#650; traps.md opfs-native-stall), so one round in five projects to 20–43 %
 * with vfs unchanged. Printed as "about X", never asserted. */
export function pendingFlushOverheadMs(sample: FlushOverheadSample): number {
  return medianProjectionMs(sample, (round) => [
    round.singlePendingFlushMeanMs,
    round.batchedPerOpMeanMs,
    round.singlePendingMkdirFlushMeanMs,
    round.batchedMkdirPerOpMeanMs,
  ]);
}

/** rifty's own per-op share (wall − native await) projected the same way: the
 * flush machinery line 179 always meant. Measured 0.4–1.1 % of faithfulMs in
 * 50 of 50 local rounds, stalled or quiet (#650 probe). */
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
